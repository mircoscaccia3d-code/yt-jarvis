import { NextResponse } from "next/server";
import { publishTikTokVideo } from "@/lib/tiktok";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_BYTES = 100 * 1024 * 1024;

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail("Invio non valido. Riprova.");
  }

  const file = form.get("file");
  if (!file || typeof file === "string") return fail("Scegli un file video.");
  if (file.size <= 0) return fail("Il file video è vuoto.");
  if (file.size > MAX_BYTES) return fail("Il video è troppo grande. Massimo 100 MB.");

  const caption = String(form.get("caption") ?? "").trim();
  if (!caption) return fail("Scrivi una descrizione per TikTok.");

  try {
    const result = await publishTikTokVideo(file, caption);
    if (result.status === "FAILED") {
      return fail(result.failReason || "TikTok non ha pubblicato il video.", 502);
    }
    return NextResponse.json({
      publishId: result.publishId,
      status: result.status,
      message:
        result.status === "PUBLISH_COMPLETE"
          ? "TikTok ha completato la pubblicazione."
          : "TikTok sta elaborando il video. Controlla l’app tra poco.",
    });
  } catch (error) {
    return fail(
      error instanceof Error ? error.message : "TikTok non ha pubblicato il video.",
      502,
    );
  }
}
