import { randomBytes } from "crypto";
import { createWriteStream, promises as fs } from "fs";
import path from "path";
import { Readable, Transform } from "stream";
import { pipeline } from "stream/promises";
import { NextResponse } from "next/server";
import { MAX_UPLOAD_BYTES, createFileJob } from "@/lib/clips";
import { UPLOADS_DIR, ensureDir } from "@/lib/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const EXTENSIONS = new Set([".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi", ".ts", ".flv", ".wmv"]);

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const fileName = path.basename((url.searchParams.get("name") ?? "").trim());
  const extension = path.extname(fileName).toLowerCase();
  if (!fileName || !EXTENSIONS.has(extension)) {
    return fail("Formato non supportato. Carica un file video (MP4, MKV, WEBM, MOV…).");
  }

  const anime = (url.searchParams.get("anime") ?? "").trim();
  if (!anime) return fail("Scrivi il nome dell'anime.");

  const episode = Math.round(Number(url.searchParams.get("episode") ?? 0));
  if (!Number.isFinite(episode) || episode < 1 || episode > 9999) {
    return fail("Scrivi un numero di episodio valido.");
  }

  const clips = Number(url.searchParams.get("clips") ?? 3);
  const subtitles = url.searchParams.get("subtitles") === "1";

  const declaredSize = Number(request.headers.get("content-length") ?? 0);
  if (declaredSize > MAX_UPLOAD_BYTES) {
    return fail("Il file è troppo grande: il massimo è 2 GB.", 413);
  }
  if (!request.body) return fail("File mancante.");

  const id = randomBytes(5).toString("hex");
  const dir = path.join(UPLOADS_DIR, id);
  await ensureDir(dir);
  const target = path.join(dir, `source${extension}`);
  let total = 0;

  try {
    const source = Readable.fromWeb(
      request.body as unknown as import("stream/web").ReadableStream<Uint8Array>,
    );
    const limiter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        total += chunk.length;
        if (total > MAX_UPLOAD_BYTES) callback(new Error("TOO_LARGE"));
        else callback(null, chunk);
      },
    });
    await pipeline(source, limiter, createWriteStream(target));
    if (total <= 0) throw new Error("EMPTY");
    const job = await createFileJob({ id, fileName, anime, episode, clips, subtitles });
    return NextResponse.json({ job });
  } catch (error) {
    await fs.rm(dir, { recursive: true, force: true });
    const message = error instanceof Error ? error.message : "";
    if (message === "TOO_LARGE") return fail("Il file è troppo grande: il massimo è 2 GB.", 413);
    if (message === "EMPTY") return fail("Il file è vuoto.");
    return fail(message || "Caricamento non riuscito.");
  }
}
