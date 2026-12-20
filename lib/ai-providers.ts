type GeminiConfig = { key: string; base: string; model: string };

function geminiConfig(): GeminiConfig | null {
  const key = process.env.GEMINI_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim();
  if (!key) return null;
  return {
    key,
    base: (
      process.env.GEMINI_BASE_URL?.trim() ||
      process.env.OPENAI_BASE_URL?.trim() ||
      "https://generativelanguage.googleapis.com/v1beta/openai"
    ).replace(/\/$/, ""),
    model:
      process.env.GEMINI_MODEL?.trim() ||
      process.env.OPENAI_MODEL?.trim() ||
      "gemini-3.8-flash",
  };
}

export function aiStatus() {
  const gemini = geminiConfig();
  return {
    gemini: { configured: Boolean(gemini), model: gemini?.model ?? "gemini" },
  };
}

function errorText(status: number, detail: string): string {
  if (status === 401 || status === 403) {
    return "Chiave AI non valida o senza permesso. Controlla la chiave in .env.local.";
  }
  if (status === 404) {
    return "Modello AI non disponibile. Controlla il nome del modello in .env.local.";
  }
  if (status === 429) {
    return "Quota AI esaurita. Riprova più tardi.";
  }
  return `AI: errore ${status}. ${detail.slice(0, 200)}`;
}

export async function aiText(system: string, user: string): Promise<string> {
  const config = geminiConfig();
  if (!config) throw new Error("Manca la chiave Gemini. Aggiungila in .env.local.");

  const body = {
    model: config.model,
    temperature: 0.4,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  };
  const send = (withReasoning: boolean) =>
    fetch(`${config.base}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.key}`,
      },
      body: JSON.stringify(withReasoning ? { ...body, reasoning_effort: "low" } : body),
      cache: "no-store",
    });

  let res = await send(true);
  if (res.status === 400) {
    const detail = await res.text();
    if (/reasoning/i.test(detail)) res = await send(false);
    else throw new Error(errorText(400, detail));
  }
  if (!res.ok) throw new Error(errorText(res.status, await res.text()));

  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("L’AI non ha restituito testo. Riprova.");
  return text;
}

function parseLooseJson<T>(text: string): T | null {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  const candidates = [cleaned];
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start >= 0 && end > start) candidates.push(cleaned.slice(start, end + 1));
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as T;
    } catch {
      // provo il prossimo
    }
  }
  return null;
}

/** Chiede all'AI una risposta JSON. Restituisce null se non riesce (per l'agente automatico). */
export async function aiJson<T>(system: string, user: string): Promise<T | null> {
  const config = geminiConfig();
  if (!config) return null;

  const send = (withFormat: boolean, withReasoning: boolean) =>
    fetch(`${config.base}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.key}`,
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0.3,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        ...(withFormat ? { response_format: { type: "json_object" } } : {}),
        ...(withReasoning ? { reasoning_effort: "low" } : {}),
      }),
      cache: "no-store",
    });

  let res = await send(true, true);
  if (res.status === 400) {
    const detail = await res.text();
    if (/reasoning/i.test(detail)) res = await send(true, false);
    else if (/response_format|json_object/i.test(detail)) res = await send(false, true);
    if (res.status === 400) res = await send(false, false);
  }
  if (!res.ok) return null;
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = data.choices?.[0]?.message?.content?.trim() ?? "";
  if (!text) return null;
  return parseLooseJson<T>(text);
}
