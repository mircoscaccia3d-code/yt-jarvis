import { NextResponse } from "next/server";
import { uploadYouTubeVideo, YouTubeUploadError, type YouTubePrivacy } from "@/lib/youtube-upload";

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

  const title = String(form.get("title") ?? "").trim().slice(0, 100);
  const description = String(form.get("description") ?? "").trim().slice(0, 5000);
  const rawTags = String(form.get("tags") ?? "");
  const privacy = String(form.get("privacy") ?? "public");
  const schedule = String(form.get("schedule") ?? "").trim();

  if (!title) return fail("Scrivi un titolo per YouTube.");

  const allowed = ["public", "unlisted", "private"];
  let privacyStatus: YouTubePrivacy = allowed.includes(privacy)
    ? (privacy as YouTubePrivacy)
    : "public";
  let publishAt: string | undefined;

  if (schedule) {
    const date = new Date(schedule);
    if (Number.isNaN(date.getTime())) return fail("Data di pubblicazione non valida.");
    if (date.getTime() <= Date.now() + 60_000) {
      return fail("Scegli una data futura per la programmazione.");
    }
    privacyStatus = "private";
    publishAt = date.toISOString();
  }

  const tags = rawTags
    .split(",")
    .map((tag) => tag.trim().replace(/^#/, ""))
    .filter(Boolean)
    .slice(0, 30);

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const uploaded = await uploadYouTubeVideo({
      bytes,
      mimeType: file.type || "video/mp4",
      title,
      description,
      tags,
      privacyStatus,
      publishAt,
    });

    return NextResponse.json({
      id: uploaded.id,
      url: uploaded.url,
      publishAt: publishAt ?? null,
      privacy: privacyStatus,
    });
  } catch (error) {
    if (error instanceof YouTubeUploadError) return fail(error.message, error.status);
    return fail(
      error instanceof Error ? error.message : "YouTube non è collegato. Vai in Collegamenti.",
      401,
    );
  }
}
