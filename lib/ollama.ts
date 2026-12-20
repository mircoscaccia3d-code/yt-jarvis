export function ollamaConfig() {
  return {
    url: (process.env.OLLAMA_URL?.trim() || "http://127.0.0.1:11434").replace(/\/$/, ""),
    model: process.env.OLLAMA_MODEL?.trim() || "qwen3.5:4b",
  };
}

export async function ollamaStatus(): Promise<{ ok: boolean; model: string; reason?: string }> {
  const { url, model } = ollamaConfig();
  try {
    const res = await fetch(`${url}/api/tags`, {
      cache: "no-store",
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return { ok: false, model, reason: "Ollama non risponde" };
    const data = (await res.json()) as { models?: { name?: string }[] };
    const names = (data.models ?? []).map((item) => item.name ?? "");
    const found = names.some(
      (name) => name === model || name === `${model}:latest` || name.startsWith(`${model}:`),
    );
    if (!found) return { ok: false, model, reason: `manca il modello Ollama ${model}` };
    return { ok: true, model };
  } catch {
    return { ok: false, model, reason: "Ollama non è acceso" };
  }
}

export async function ollamaJson<T>(
  system: string,
  user: string,
  schema: object,
  timeoutMs = 300_000,
): Promise<T> {
  const { url, model } = ollamaConfig();

  let res: Response;
  try {
    res = await fetch(`${url}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        stream: false,
        think: false,
        format: schema,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        options: { temperature: 0.3, num_ctx: 8192, num_predict: 1600 },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error("Ollama ci ha messo troppo tempo. Riprova con un video più corto.");
    }
    throw new Error("Ollama non è acceso. Avvialo e riprova.");
  }

  if (!res.ok) {
    let detail = "";
    try {
      const body = (await res.json()) as { error?: string };
      detail = body.error ?? "";
    } catch {
      detail = "";
    }
    if (res.status === 404) {
      throw new Error(`Il modello Ollama "${model}" non è disponibile. Controlla OLLAMA_MODEL.`);
    }
    throw new Error(`Ollama: errore ${res.status}${detail ? ` (${detail.slice(0, 160)})` : ""}`);
  }

  const data = (await res.json()) as { message?: { content?: string }; error?: string };
  const text = data.message?.content?.trim() ?? "";
  if (!text) throw new Error("L'AI non ha restituito una risposta.");
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error("L'AI ha risposto in un formato non valido.");
  }
}
