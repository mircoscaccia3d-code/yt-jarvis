import { NextResponse } from "next/server";
import { aiStatus, aiText } from "@/lib/ai-providers";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Digest = {
  niche?: string;
  keywords?: { word?: string; count?: number }[];
  tags?: string[];
  videos?: { title?: string; platform?: string; views?: number; likes?: number }[];
  sources?: { platform?: string; count?: number }[];
  notes?: string[];
  totalVideos?: number;
  medianViews?: number;
};

function clean(value: string, limit: number): string {
  return value.replace(/[<>]/g, "").trim().slice(0, limit);
}

export async function POST(request: Request) {
  let body: Digest;
  try {
    body = (await request.json()) as Digest;
  } catch {
    return NextResponse.json({ error: "Richiesta non valida." }, { status: 400 });
  }

  if (!aiStatus().gemini.configured) {
    return NextResponse.json(
      {
        error: "Manca la chiave Gemini. Aggiungila in .env.local.",
        missingEnv: "GEMINI_API_KEY",
      },
      { status: 400 },
    );
  }

  const niche = clean(String(body.niche ?? ""), 200);
  if (!niche) return NextResponse.json({ error: "Nicchia mancante." }, { status: 400 });

  const keywords = (body.keywords ?? [])
    .slice(0, 20)
    .map((item) => `${clean(String(item.word ?? ""), 40)} (${Number(item.count ?? 0)})`)
    .join(", ");
  const tags = (body.tags ?? []).slice(0, 12).map((tag) => `#${clean(String(tag), 40)}`).join(", ");
  const videos = (body.videos ?? [])
    .slice(0, 10)
    .map(
      (video) =>
        `[${clean(String(video.platform ?? ""), 20)}] ${clean(String(video.title ?? ""), 120)} — ${
          Number(video.views ?? 0)
        } viste, ${Number(video.likes ?? 0)} like`,
    )
    .join("\n");
  const sources = (body.sources ?? [])
    .map((source) => `${clean(String(source.platform ?? ""), 20)}: ${Number(source.count ?? 0)} video`)
    .join(", ");
  const notes = (body.notes ?? []).slice(0, 5).map((note) => clean(String(note), 200)).join("\n");

  const system = [
    "Sei un analista di contenuti short-form.",
    "Scrivi in italiano semplice e diretto.",
    "Rispondi con 5 punti numerati, massimo 25 parole per punto.",
    "Usa solo i dati forniti. Non inventare numeri.",
    "Parla di: cosa funziona, formato, parole chiave da riusare, angolo per il prossimo video, cosa evitare.",
  ].join(" ");

  const user = [
    `NICCHIA: ${niche}`,
    `VIDEO ANALIZZATI: ${Number(body.totalVideos ?? 0)}`,
    `VISTE MEDIANE: ${Number(body.medianViews ?? 0)}`,
    `FONTI: ${sources || "nessuna"}`,
    `PAROLE CHIAVE PIÙ USATE: ${keywords || "nessuna"}`,
    `TAG: ${tags || "nessuno"}`,
    "VIDEO PIÙ VIRALI:",
    videos || "nessun video",
    notes ? `NOTE DELLA SCANSIONE:\n${notes}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const text = await aiText(system, user);
    return NextResponse.json({ text });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Analisi AI non riuscita." },
      { status: 502 },
    );
  }
}
