import { promises as fs } from "fs";
import path from "path";
import { NextResponse } from "next/server";
import type { ClipJob } from "@/lib/clip-types";
import { CLIPS_DIR, DATA_DIR, readJson, withFileLock, writeJson } from "@/lib/store";
import { publishTikTokVideo, readTikTokTokens, tiktokConfigured } from "@/lib/tiktok";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type PublishedEntry = {
  key: string;
  status: "published" | "error" | "missing";
  jobId: string;
  clipIndex: number;
  title: string;
  videoId?: string;
  url?: string;
  privacy?: string;
  error?: string;
  tiktok?: { status: string; publishId?: string; privacy?: string; error?: string };
  at: string;
};

const PUBLISHED_FILE = path.join(DATA_DIR, "published.json");

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  if (!tiktokConfigured() || !(await readTikTokTokens())) {
    return fail("Collega prima TikTok dal sito (Collegamenti).", 409);
  }

  let body: { key?: string };
  try {
    body = (await request.json()) as { key?: string };
  } catch {
    return fail("Richiesta non valida.");
  }
  const key = String(body.key ?? "").trim();
  if (!key) return fail("Video non indicato.");

  const published = await readJson<{ entries?: PublishedEntry[] }>(PUBLISHED_FILE, { entries: [] });
  const entries = published.entries ?? [];
  const entry = entries.find((item) => item.key === key);
  if (!entry) return fail("Video non trovato.", 404);
  if (entry.status !== "published") return fail("Il video non è stato pubblicato su YouTube.");

  const [jobId, file] = key.split(":");
  if (!jobId || !file) return fail("Video non valido.");
  const filePath = path.join(CLIPS_DIR, jobId, file);
  let bytes: Buffer;
  try {
    bytes = await fs.readFile(filePath);
  } catch {
    return fail("Il file del video non è presente nella cartella dell’app.", 404);
  }

  const jobsFile = await readJson<{ jobs?: ClipJob[] }>(path.join(DATA_DIR, "jobs.json"), {
    jobs: [],
  });
  const job = (jobsFile.jobs ?? []).find((item) => item.id === entry.jobId);
  const clip = job?.clips.find((item) => item.index === entry.clipIndex);
  const tags = (clip?.hashtags ?? []).map((tag) => `#${tag.replace(/^#/, "")}`).join(" ");
  const caption = [entry.title, clip?.caption ?? "", tags].filter(Boolean).join("\n\n");

  try {
    const video = new File([new Uint8Array(bytes)], path.basename(file), { type: "video/mp4" });
    const result = await publishTikTokVideo(video, caption);
    if (result.status === "FAILED") {
      const message = result.failReason || "TikTok non ha pubblicato il video.";
      await saveTikTok(entries, key, { status: "error", error: message.slice(0, 300) });
      return fail(message, 502);
    }
    await saveTikTok(entries, key, {
      status: result.status,
      publishId: result.publishId,
      privacy: result.privacy,
    });
    return NextResponse.json({
      status: result.status,
      publishId: result.publishId,
      privacy: result.privacy,
      message:
        result.privacy === "SELF_ONLY"
          ? "TikTok ha ricevuto il video. È privato: potrai renderlo pubblico dall’app TikTok."
          : result.status === "PUBLISH_COMPLETE"
            ? "TikTok ha completato la pubblicazione."
            : "TikTok sta elaborando il video. Controlla l’app tra poco.",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "TikTok non ha pubblicato il video.";
    await saveTikTok(entries, key, { status: "error", error: message.slice(0, 300) });
    return fail(message, 502);
  }
}

async function saveTikTok(
  entries: PublishedEntry[],
  key: string,
  data: { status: string; publishId?: string; privacy?: string; error?: string },
): Promise<void> {
  await withFileLock(PUBLISHED_FILE, async () => {
    const fresh = await readJson<{ entries?: PublishedEntry[] }>(PUBLISHED_FILE, { entries: [] });
    const list = fresh.entries ?? entries;
    const found = list.find((item) => item.key === key);
    if (found) {
      found.tiktok = data;
      await writeJson(PUBLISHED_FILE, { entries: list });
    }
  });
}
