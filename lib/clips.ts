import { randomBytes } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { aiJson } from "./ai-providers";
import type { Clip, ClipJob, ClipStatus, ClipsStatus } from "./clip-types";
import {
  buildCandidates,
  fillDialogue,
  normalizeEnergy,
  parseAnimeEpisode,
  parseRmsLog,
  parseSceneCuts,
  type EditCandidate,
} from "./edit-analysis";
import { ollamaJson, ollamaStatus } from "./ollama";
import { CLIPS_DIR, DATA_DIR, UPLOADS_DIR, WORK_DIR, ensureDir, readJson, writeJson } from "./store";
import {
  FFMPEG,
  FFPROBE,
  VENV_PY,
  WHISPER_PIECES_SCRIPT,
  WHISPER_SCRIPT,
  YTDLP,
  exists,
  run,
} from "./tools";
import { parseJson3, parseVtt, type TranscriptSegment } from "./transcript";

const JOBS_FILE = path.join(DATA_DIR, "jobs.json");
const MAX_DURATION_SEC = 2 * 60 * 60;
const MIN_DURATION_SEC = 5;
const MAX_JOBS = 40;
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024;

/** Opzioni extra per yt-dlp (cookie e client YouTube), utili sui server di GitHub Actions. */
function ytdlpExtraArgs(): string[] {
  const args: string[] = [];
  const cookies = process.env.YTDLP_COOKIES_FILE?.trim();
  if (cookies) args.push("--cookies", cookies);
  const extractor = process.env.YTDLP_EXTRACTOR_ARGS?.trim();
  if (extractor) args.push("--extractor-args", extractor);
  return args;
}

type JobStore = {
  jobs: Map<string, ClipJob>;
  queue: string[];
  running: boolean;
  loaded: boolean;
};

const g = globalThis as unknown as { __jarvisJobStore?: JobStore };

function store(): JobStore {
  if (!g.__jarvisJobStore) {
    g.__jarvisJobStore = { jobs: new Map(), queue: [], running: false, loaded: false };
  }
  return g.__jarvisJobStore;
}

function isActive(status: ClipStatus): boolean {
  return (
    status === "queued" ||
    status === "downloading" ||
    status === "transcribing" ||
    status === "choosing" ||
    status === "cutting"
  );
}

function cleanText(value: unknown, maxLength: number): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function toEpisode(value: unknown): number | null {
  const number = Math.round(Number(value));
  return Number.isFinite(number) && number >= 1 && number <= 9999 ? number : null;
}

function clampInt(value: number, low: number, high: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(high, Math.max(low, Math.round(value)));
}

const NON_LATIN_SCRIPT = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

/** Testo in italiano (o almeno in alfabeto latino): evita titoli in giapponese. */
function latinText(value: unknown, maxLength: number): string {
  const text = cleanText(value, maxLength);
  if (!text) return "";
  if (NON_LATIN_SCRIPT.test(text)) return "";
  if (!/[A-Za-zÀ-ÖØ-öø-ÿ]/.test(text)) return "";
  return text;
}

function sanitizeHashtags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((tag) =>
      String(tag)
        .replace(/^#+/, "")
        .replace(/[^\p{L}\p{N}_]/gu, "")
        .trim(),
    )
    .filter((tag) => Boolean(tag) && !NON_LATIN_SCRIPT.test(tag))
    .slice(0, 5);
}

async function persist(): Promise<void> {
  const s = store();
  const jobs = [...s.jobs.values()]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, MAX_JOBS);
  const keep = new Set(jobs.map((job) => job.id));
  for (const id of [...s.jobs.keys()]) {
    if (!keep.has(id)) s.jobs.delete(id);
  }
  await writeJson(JOBS_FILE, { jobs });
}

async function loadJobs(): Promise<void> {
  const s = store();
  if (s.loaded) return;
  s.loaded = true;
  const data = await readJson<{ jobs?: ClipJob[] }>(JOBS_FILE, { jobs: [] });
  let changed = false;
  for (const job of data.jobs ?? []) {
    if (isActive(job.status)) {
      job.status = "error";
      job.error = "Il lavoro si è interrotto perché il sito è stato riavviato. Avvia di nuovo l'edit.";
      job.step = "Interrotto";
      changed = true;
    }
    if (!job.sourceType) job.sourceType = "youtube";
    if (typeof job.includeSubtitles !== "boolean") job.includeSubtitles = false;
    s.jobs.set(job.id, job);
  }
  if (changed) await persist();
}

export async function listJobs(): Promise<ClipJob[]> {
  await loadJobs();
  return [...store().jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getJob(id: string): Promise<ClipJob | null> {
  await loadJobs();
  return store().jobs.get(id) ?? null;
}

/** Aspetta che tutti i lavori in coda siano finiti (per l'agente automatico). */
export async function waitForJobs(): Promise<void> {
  await loadJobs();
  for (;;) {
    const s = store();
    if (!s.running && s.queue.length === 0) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  await persist();
}

export async function removeJob(id: string): Promise<void> {
  await loadJobs();
  store().jobs.delete(id);
  await persist();
  await fs.rm(path.join(CLIPS_DIR, id), { recursive: true, force: true });
  await fs.rm(path.join(WORK_DIR, id), { recursive: true, force: true });
  await fs.rm(path.join(UPLOADS_DIR, id), { recursive: true, force: true });
}

export function normalizeYouTubeUrl(raw: string): string | null {
  const input = raw.trim();
  if (!input) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(input)) return `https://www.youtube.com/watch?v=${input}`;
  try {
    const url = new URL(input);
    const host = url.hostname.replace(/^www\./, "").replace(/^m\./, "");
    if (host === "youtu.be") {
      const id = url.pathname.split("/").filter(Boolean)[0];
      return id && /^[A-Za-z0-9_-]{11}$/.test(id)
        ? `https://www.youtube.com/watch?v=${id}`
        : null;
    }
    if (host === "youtube.com" || host === "music.youtube.com") {
      const v = url.searchParams.get("v");
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return `https://www.youtube.com/watch?v=${v}`;
      const match = url.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})/);
      if (match) return `https://www.youtube.com/watch?v=${match[1]}`;
    }
  } catch {
    return null;
  }
  return null;
}

export async function createJob(input: {
  url: string;
  clips?: number;
  channelId?: string | null;
  anime?: string | null;
  episode?: number | null;
  subtitles?: boolean;
}): Promise<ClipJob> {
  const url = normalizeYouTubeUrl(input.url);
  if (!url) throw new Error("Incolla un link YouTube valido (video, Shorts o youtu.be).");

  await loadJobs();
  const s = store();
  const requested = Math.min(5, Math.max(1, Math.round(Number(input.clips) || 3)));
  const now = new Date().toISOString();
  const job: ClipJob = {
    id: randomBytes(5).toString("hex"),
    sourceType: "youtube",
    sourceUrl: url,
    fileName: null,
    videoId: null,
    title: "Video YouTube",
    channel: null,
    thumbnail: null,
    durationSec: 0,
    anime: cleanText(input.anime, 70) || null,
    episode: toEpisode(input.episode),
    includeSubtitles: Boolean(input.subtitles),
    requestedClips: requested,
    status: "queued",
    step: "In coda…",
    progress: 2,
    error: null,
    clips: [],
    transcriptSource: null,
    createdAt: now,
    updatedAt: now,
    channelId: input.channelId ?? null,
  };
  s.jobs.set(job.id, job);
  await persist();
  s.queue.push(job.id);
  if (!s.running) void drain();
  return job;
}

export async function createFileJob(input: {
  id: string;
  fileName: string;
  anime: string;
  episode: number;
  clips?: number;
  subtitles?: boolean;
}): Promise<ClipJob> {
  if (!/^[a-f0-9]{8,32}$/.test(input.id)) throw new Error("Richiesta non valida.");
  const fileName = path
    .basename(input.fileName)
    .replace(/[\u0000-\u001f]/g, "")
    .slice(0, 160);
  const anime = cleanText(input.anime, 70);
  const episode = toEpisode(input.episode);
  if (!anime) throw new Error("Scrivi il nome dell'anime.");
  if (!episode) throw new Error("Scrivi un numero di episodio valido.");

  const dir = path.join(UPLOADS_DIR, input.id);
  const entries = await fs.readdir(dir).catch(() => [] as string[]);
  if (!entries.some((name) => /^source\.[a-z0-9]+$/i.test(name))) {
    throw new Error("Il file caricato non è disponibile. Caricalo di nuovo.");
  }

  await loadJobs();
  const s = store();
  const requested = Math.min(5, Math.max(1, Math.round(Number(input.clips) || 3)));
  const now = new Date().toISOString();
  const title =
    cleanText(fileName.replace(/\.[a-z0-9]+$/i, "").replace(/[._]+/g, " "), 140) || "Video locale";
  const job: ClipJob = {
    id: input.id,
    sourceType: "file",
    sourceUrl: "",
    fileName,
    videoId: null,
    title,
    channel: null,
    thumbnail: null,
    durationSec: 0,
    anime,
    episode,
    includeSubtitles: Boolean(input.subtitles),
    requestedClips: requested,
    status: "queued",
    step: "In coda…",
    progress: 2,
    error: null,
    clips: [],
    transcriptSource: null,
    createdAt: now,
    updatedAt: now,
    channelId: null,
  };
  s.jobs.set(job.id, job);
  await persist();
  s.queue.push(job.id);
  if (!s.running) void drain();
  return job;
}

async function drain(): Promise<void> {
  const s = store();
  if (s.running) return;
  s.running = true;
  try {
    while (s.queue.length > 0) {
      const id = s.queue.shift();
      if (!id) continue;
      try {
        await processJob(id);
      } catch (error) {
        await failJob(id, error);
      }
    }
  } finally {
    s.running = false;
  }
}

async function setJob(id: string, patch: Partial<ClipJob>, persistNow = true): Promise<void> {
  const job = store().jobs.get(id);
  if (!job) return;
  Object.assign(job, patch, { updatedAt: new Date().toISOString() });
  if (persistNow) await persist();
}

async function failJob(id: string, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : "Errore sconosciuto.";
  await setJob(id, { status: "error", step: "Errore", error: message.slice(0, 600) });
  await fs.rm(path.join(WORK_DIR, id), { recursive: true, force: true });
  await fs.rm(path.join(UPLOADS_DIR, id), { recursive: true, force: true });
}

type YtMeta = {
  id?: string;
  title?: string;
  uploader?: string;
  channel?: string;
  duration?: number;
  thumbnail?: string;
  description?: string;
  language?: string | null;
  subtitles?: Record<string, unknown>;
  automatic_captions?: Record<string, unknown>;
};

type Meta = {
  id: string | null;
  title: string;
  channel: string | null;
  thumbnail: string | null;
  durationSec: number;
  language: string | null;
  description: string;
  subtitles: Record<string, unknown>;
  automatic: Record<string, unknown>;
  hasAudio?: boolean;
};

async function fetchMetadata(url: string): Promise<Meta> {
  const { stdout } = await run(
    YTDLP,
    ["--no-playlist", "--no-warnings", "--skip-download", ...ytdlpExtraArgs(), "--dump-single-json", url],
    { timeoutMs: 120_000 },
  );
  const start = stdout.indexOf("{");
  if (start < 0) throw new Error("YouTube non ha restituito i dati del video.");
  const data = JSON.parse(stdout.slice(start)) as YtMeta;
  return {
    id: data.id ?? null,
    title: cleanText(data.title, 140) || "Video YouTube",
    channel: data.channel ?? data.uploader ?? null,
    thumbnail: data.thumbnail ?? null,
    durationSec: Number(data.duration ?? 0) || 0,
    language: data.language ?? null,
    description: String(data.description ?? ""),
    subtitles: data.subtitles ?? {},
    automatic: data.automatic_captions ?? {},
  };
}

function pickSubtitleLang(meta: Meta): string | null {
  const keys = [
    ...new Set([...Object.keys(meta.subtitles), ...Object.keys(meta.automatic)]),
  ].filter((key) => !key.startsWith("live_chat"));
  if (keys.length === 0) return null;

  // Per gli anime edit preferisco italiano o inglese, poi la lingua originale del video.
  const wanted: string[] = ["it", "it-orig", "it-IT", "en", "en-orig", "en-US", "en-GB"];
  if (meta.language && !wanted.includes(meta.language)) {
    wanted.push(meta.language, `${meta.language}-orig`, meta.language.split("-")[0]);
  }

  for (const lang of wanted) {
    if (keys.includes(lang)) return lang;
    const prefix = keys.find((key) => key.startsWith(`${lang}-`));
    if (prefix) return prefix;
  }
  return keys[0] ?? null;
}

async function probeLocalVideo(filePath: string): Promise<{ durationSec: number; hasAudio: boolean }> {
  const { stdout } = await run(
    FFPROBE,
    ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", filePath],
    { timeoutMs: 60_000 },
  );
  let data: { format?: { duration?: string }; streams?: { codec_type?: string }[] } = {};
  try {
    data = JSON.parse(stdout) as typeof data;
  } catch {
    data = {};
  }
  const streams = data.streams ?? [];
  if (!streams.some((stream) => stream.codec_type === "video")) {
    throw new Error("Il file non contiene un video.");
  }
  return {
    durationSec: Number(data.format?.duration ?? 0) || 0,
    hasAudio: streams.some((stream) => stream.codec_type === "audio"),
  };
}

/** Volume dell'audio ogni 0,5 secondi, per trovare i momenti più forti. */
async function extractEnergy(videoPath: string): Promise<{ t: number; db: number }[]> {
  try {
    const { stdout } = await run(
      FFMPEG,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        videoPath,
        "-vn",
        "-af",
        "aresample=8000,asetnsamples=n=4000:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-",
        "-f",
        "null",
        "-",
      ],
      { timeoutMs: 10 * 60 * 1000 },
    );
    return parseRmsLog(stdout);
  } catch {
    return [];
  }
}

/** Cambi scena del video (4 controlli al secondo). */
async function extractSceneCuts(videoPath: string, durationSec: number): Promise<number[]> {
  try {
    const { stderr } = await run(
      FFMPEG,
      [
        "-hide_banner",
        "-nostats",
        "-i",
        videoPath,
        "-an",
        "-vf",
        "fps=4,scale=160:-2,select='gt(scene,0.25)',showinfo",
        "-f",
        "null",
        "-",
      ],
      { timeoutMs: 12 * 60 * 1000 },
    );
    return parseSceneCuts(stderr, durationSec);
  } catch {
    return [];
  }
}

/** Trascrive con Whisper solo i brevi pezzi scelti, non tutto il video. */
async function transcribeCandidates(
  work: string,
  videoPath: string,
  candidates: EditCandidate[],
): Promise<TranscriptSegment[]> {
  if (!(await exists(VENV_PY)) || !(await exists(WHISPER_PIECES_SCRIPT))) return [];

  const pieces: { file: string; offset: number }[] = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const file = `piece-${i + 1}.wav`;
    try {
      await run(
        FFMPEG,
        [
          "-y",
          "-hide_banner",
          "-loglevel",
          "error",
          "-ss",
          candidate.start.toFixed(2),
          "-t",
          Math.max(0.5, candidate.end - candidate.start).toFixed(2),
          "-i",
          videoPath,
          "-vn",
          "-ac",
          "1",
          "-ar",
          "16000",
          "-c:a",
          "pcm_s16le",
          path.join(work, file),
        ],
        { cwd: work, timeoutMs: 3 * 60 * 1000 },
      );
      pieces.push({ file, offset: candidate.start });
    } catch {
      // Pezzo senza audio: salto.
    }
  }
  if (pieces.length === 0) return [];

  const manifest = path.join(work, "whisper-pieces.json");
  const out = path.join(work, "whisper-out.json");
  await fs.writeFile(manifest, JSON.stringify({ pieces }), "utf8");
  const model = process.env.WHISPER_MODEL?.trim() || "small";
  await run(VENV_PY, [WHISPER_PIECES_SCRIPT, manifest, out, model], {
    cwd: work,
    timeoutMs: 40 * 60 * 1000,
    env: { PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
  });

  const data = JSON.parse(await fs.readFile(out, "utf8")) as {
    pieces?: { offset?: number; segments?: { start?: number; end?: number; text?: string }[] }[];
  };
  const segments: TranscriptSegment[] = [];
  for (const piece of data.pieces ?? []) {
    for (const seg of piece.segments ?? []) {
      const start = Number(seg.start ?? 0);
      const end = Number(seg.end ?? 0);
      const text = String(seg.text ?? "").trim();
      if (text && end > start) segments.push({ start, end, text });
    }
  }
  return segments.sort((a, b) => a.start - b.start);
}

type AiEdit = {
  index?: unknown;
  title?: unknown;
  hook?: unknown;
  caption?: unknown;
  hashtags?: unknown;
  importance?: unknown;
  reason?: unknown;
};

type AiResult = {
  anime?: unknown;
  episode?: unknown;
  edits?: unknown;
};

const EDIT_SCHEMA = {
  type: "object",
  properties: {
    anime: { type: "string" },
    episode: { type: "integer" },
    edits: {
      type: "array",
      items: {
        type: "object",
        properties: {
          index: { type: "integer" },
          title: { type: "string" },
          hook: { type: "string" },
          caption: { type: "string" },
          hashtags: { type: "array", items: { type: "string" } },
          importance: { type: "integer" },
          reason: { type: "string" },
        },
        required: ["index", "title", "hook", "caption", "hashtags", "importance", "reason"],
      },
    },
  },
  required: ["anime", "episode", "edits"],
};

async function askEditor(input: {
  title: string;
  channel: string | null;
  anime: string | null;
  episode: number | null;
  candidates: EditCandidate[];
  requested: number;
}): Promise<AiResult | null> {
  const { candidates, requested } = input;
  const lines = candidates.map((candidate, i) => {
    const dialogue =
      candidate.dialogue.length > 230 ? `${candidate.dialogue.slice(0, 229)}…` : candidate.dialogue;
    return `${i + 1}. [da ${candidate.start.toFixed(1)}s a ${candidate.end.toFixed(1)}s] energia ${candidate.avgEnergy.toFixed(2)}, cambi scena ${candidate.cuts}, forza ${candidate.baseScore}\nDialogo originale: ${dialogue}`;
  });

  const system = `Sei un editor di anime edit per TikTok, Reels e YouTube Shorts.
Ricevi un elenco numerato di momenti candidati di un video: inizio, fine, energia audio, numero di cambi scena e dialogo.
Scegli i ${requested} momenti più importanti e spettacolari (o meno, se non bastano) e assegnagli un'importanza da 0 a 100.
Regole:
- Usa solo gli indici dell'elenco, una volta ciascuno.
- Metti in "edits" solo i momenti scelti, ordinati dal più importante al meno importante.
- SCRIVI SEMPRE IN ITALIANO: titolo, hook, caption, motivo e hashtag. Anche se il dialogo è in giapponese o in un'altra lingua, traduci tu. Non copiare mai il testo originale giapponese.
- Non copiare il titolo del video originale: inventa un titolo breve e diverso per ogni edit.
- "title": titolo breve in italiano, massimo 55 caratteri, adatto a un anime edit.
- "hook": frase breve in italiano che incuriosisce, massimo 70 caratteri.
- "caption": didascalia in italiano pronta da pubblicare, massimo 200 caratteri.
- "hashtags": da 3 a 5 hashtag in italiano o in inglese, senza il simbolo #.
- "importance": importanza da 0 a 100.
- "reason": motivo breve in italiano, massimo 140 caratteri. Cita energia, cambi scena o dialogo.
- Se un momento non ha dialogo, descrivilo come scena d'azione o momento visivo, senza inventare dettagli.
- "anime" ed "episode": se sono già nei dati noti, ripetili. Se mancano, ricavali solo se compaiono chiaramente nel titolo del video; altrimenti anime="" ed episode=0. Non inventare.
- Rispondi solo con il JSON richiesto.`;

  const user = `Dati noti:
Titolo video: ${input.title}
Canale: ${input.channel ?? "file locale"}
Anime noto: ${input.anime ?? "sconosciuto"}
Episodio noto: ${input.episode ?? "sconosciuto"}

Momenti candidati:
${lines.join("\n\n")}

Ricorda: rispondi in italiano, anche se il dialogo originale è in giapponese.`;

  const askCloud = async (): Promise<AiResult | null> => {
    try {
      const result = await aiJson<AiResult>(system, user);
      return result && typeof result === "object" ? result : null;
    } catch (error) {
      console.warn(
        "L'AI cloud non ha scelto gli edit:",
        error instanceof Error ? error.message : error,
      );
      return null;
    }
  };

  const mode = process.env.EDITOR_AI?.trim().toLowerCase();
  if (mode === "cloud") {
    const cloud = await askCloud();
    if (cloud) return cloud;
  }

  try {
    const result = await ollamaJson<AiResult>(system, user, EDIT_SCHEMA);
    return result && typeof result === "object" ? result : null;
  } catch (error) {
    console.warn(
      "Ollama non ha scelto gli edit:",
      error instanceof Error ? error.message : error,
    );
  }

  if (mode !== "cloud") {
    const cloud = await askCloud();
    if (cloud) return cloud;
  }
  return null;
}

type ChosenEdit = {
  candidate: EditCandidate;
  title: string;
  hook: string;
  caption: string;
  hashtags: string[];
  importance: number;
  reason: string;
};

function fallbackTitle(candidate: EditCandidate): string {
  if (candidate.dialogue.startsWith("Nessun dialogo")) return "Scena ad alta energia";
  if (NON_LATIN_SCRIPT.test(candidate.dialogue) || !/[A-Za-zÀ-ÖØ-öø-ÿ]/.test(candidate.dialogue)) {
    return "Scena ad alta energia";
  }
  const clean = candidate.dialogue
    .replace(/^[\s\-–—"«]+/, "")
    .replace(/\s+/g, " ")
    .trim();
  const first = clean.split(/(?<=[.!?…])\s/)[0] || clean;
  const words = first.split(" ").slice(0, 8);
  let title = words.join(" ").replace(/[.,;:!?…]+$/, "");
  if (title.length > 52) title = `${title.slice(0, 51).trimEnd()}…`;
  return title || "Momento importante";
}

function buildChosen(
  candidates: EditCandidate[],
  ai: AiResult | null,
  requested: number,
  videoTitle: string,
): ChosenEdit[] {
  const videoNorm = videoTitle.toLowerCase().replace(/\s+/g, " ").trim();
  const numWanted = Math.min(requested, candidates.length);
  const used = new Set<number>();
  const picks: { index: number; edit: AiEdit | null; aiImportance: number }[] = [];
  const rawEdits = ai && Array.isArray(ai.edits) ? (ai.edits as AiEdit[]) : [];

  for (const edit of rawEdits) {
    if (!edit || typeof edit !== "object") continue;
    const number = Math.round(Number(edit.index));
    if (!Number.isFinite(number) || number < 1 || number > candidates.length || used.has(number - 1)) {
      continue;
    }
    used.add(number - 1);
    picks.push({
      index: number - 1,
      edit,
      aiImportance: clampInt(Number(edit.importance), 0, 100),
    });
    if (picks.length >= numWanted) break;
  }

  for (let i = 0; i < candidates.length && picks.length < numWanted; i += 1) {
    if (used.has(i)) continue;
    used.add(i);
    picks.push({ index: i, edit: null, aiImportance: Math.round(candidates[i].baseScore) });
  }

  const chosen = picks.map(({ index, edit, aiImportance }) => {
    const candidate = candidates[index];
    let title = latinText(edit?.title, 55) || fallbackTitle(candidate);
    const titleNorm = title.toLowerCase().replace(/\s+/g, " ").trim();
    const copiesVideoTitle = titleNorm.length >= 20 && videoNorm.startsWith(titleNorm.slice(0, 24));
    const looksLikeSource = /\b(sub\s*ita|episodio\s*\d+|ep\s*\d+|stagione\s*\d+)\b/i.test(title);
    if (copiesVideoTitle || looksLikeSource) {
      const hookText = latinText(edit?.hook, 75) || "";
      let fromHook = hookText.replace(/[.!?…]+$/, "").trim();
      if (fromHook.length > 55) fromHook = `${fromHook.slice(0, 54).trimEnd()}…`;
      title = fromHook.length >= 8 ? fromHook : fallbackTitle(candidate);
    }
    const hook = latinText(edit?.hook, 75) || title;
    const caption = latinText(edit?.caption, 220) || title;
    const hashtags = sanitizeHashtags(edit?.hashtags);
    const importance = Math.max(
      0,
      Math.min(100, Math.round(aiImportance * 0.6 + candidate.baseScore * 0.4)),
    );
    const reason =
      cleanText(edit?.reason, 160) ||
      (candidate.cuts >= 4
        ? "Scena ad alta energia, con molti cambi scena."
        : "Momento importante scelto da audio, scene e dialoghi.");
    return {
      candidate,
      title,
      hook,
      caption,
      hashtags: hashtags.length > 0 ? hashtags : ["anime", "animeedit", "otaku"],
      importance,
      reason,
    };
  });

  return chosen.sort((a, b) => b.importance - a.importance || a.candidate.start - b.candidate.start);
}

function assTime(seconds: number): string {
  const total = Math.max(0, seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = Math.floor(total % 60);
  const centis = Math.floor((total - Math.floor(total)) * 100);
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(centis).padStart(2, "0")}`;
}

function splitCaption(text: string, maxWords = 5, maxChars = 34): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const chunks: string[] = [];
  let current: string[] = [];
  for (const word of words) {
    const candidate = [...current, word].join(" ");
    if (current.length > 0 && (current.length >= maxWords || candidate.length > maxChars)) {
      chunks.push(current.join(" "));
      current = [word];
    } else {
      current.push(word);
    }
  }
  if (current.length > 0) chunks.push(current.join(" "));
  return chunks;
}

function escAss(text: string): string {
  return text
    .replace(/\\/g, "")
    .replace(/[{}]/g, "")
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildAss(input: {
  segments: TranscriptSegment[];
  clipStart: number;
  clipEnd: number;
  title: string;
  anime: string | null;
  episode: number | null;
  withCaptions: boolean;
}): string {
  const duration = Math.max(0.1, input.clipEnd - input.clipStart);
  const introEnd = Math.min(3.2, duration);
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Tag,Arial Black,44,&H0033E1FF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,2,0,1,6,0,8,70,70,170,1
Style: Title,Arial Black,70,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,8,2,8,80,80,235,1
Style: Caption,Arial Black,70,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,7,3,2,60,60,430,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const events: string[] = [];

  const tagParts: string[] = [];
  if (input.anime) tagParts.push(input.anime.toUpperCase());
  if (input.episode) tagParts.push(`EP ${input.episode}`);
  if (tagParts.length === 0) tagParts.push("ANIME EDIT");
  const tag = escAss(tagParts.join(" · ")).slice(0, 44);
  events.push(
    `Dialogue: 0,${assTime(0)},${assTime(introEnd)},Tag,,0,0,0,,{\\fad(150,250)}${tag}`,
  );

  const titleLines = splitCaption(escAss(input.title.toUpperCase()), 3, 22).slice(0, 3);
  if (titleLines.length > 0) {
    events.push(
      `Dialogue: 0,${assTime(0)},${assTime(introEnd)},Title,,0,0,0,,{\\fad(200,300)}${titleLines.join("\\N")}`,
    );
  }

  if (input.withCaptions) {
    for (const segment of input.segments) {
      const start = Math.max(segment.start, input.clipStart);
      const end = Math.min(segment.end, input.clipEnd);
      if (end - start < 0.25) continue;
      const chunks = splitCaption(segment.text, 3, 18);
      if (chunks.length === 0) continue;
      const totalChars = chunks.reduce((sum, chunk) => sum + chunk.length, 0) || 1;
      let cursor = start;
      for (const chunk of chunks) {
        const chunkDuration = ((end - start) * chunk.length) / totalChars;
        const chunkEnd = Math.min(end, cursor + chunkDuration);
        const text = escAss(chunk.toUpperCase());
        if (text && chunkEnd - cursor > 0.08) {
          events.push(
            `Dialogue: 0,${assTime(cursor - input.clipStart)},${assTime(chunkEnd - input.clipStart)},Caption,,0,0,0,,${text}`,
          );
        }
        cursor = chunkEnd;
      }
    }
  }

  return `${header}${events.join("\n")}\n`;
}

async function cutClip(input: {
  videoPath: string;
  workDir: string;
  outPath: string;
  index: number;
  candidate: ChosenEdit;
  segments: TranscriptSegment[];
  anime: string | null;
  episode: number | null;
  withCaptions: boolean;
}): Promise<void> {
  const { videoPath, workDir, outPath, index, candidate, segments, anime, episode, withCaptions } =
    input;
  const clipStart = candidate.candidate.start;
  const clipEnd = candidate.candidate.end;
  const duration = Math.max(0.5, clipEnd - clipStart);

  const assName = `edit-${index}.ass`;
  const ass = buildAss({
    segments,
    clipStart,
    clipEnd,
    title: candidate.title,
    anime,
    episode,
    withCaptions,
  });
  await fs.writeFile(path.join(workDir, assName), ass, "utf8");

  const totalFrames = Math.max(1, Math.round(duration * 30));
  const rest = Math.max(1, totalFrames - 16);
  const zoom = `if(lt(on,16),1.28-0.20*on/16,1.08+0.07*min(1,(on-16)/${rest}))`;
  const fadeOut = Math.max(0, duration - 0.35);
  const filters = [
    "crop=w='trunc(min(iw,ih*9/16)/2)*2':h='trunc(min(ih,iw*16/9)/2)*2':x='(iw-ow)/2':y='(ih-oh)/2'",
    "scale=1080:1920:flags=lanczos",
    "fps=30",
    `zoompan=z='${zoom}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=1080x1920:fps=30`,
    "eq=contrast=1.12:saturation=1.28:brightness=0.015",
    "unsharp=5:5:0.6:5:5:0",
    `ass=${assName}`,
    "fade=t=in:st=0:d=0.2:color=white",
    `fade=t=out:st=${fadeOut.toFixed(2)}:d=0.35:color=white`,
  ];

  await run(
    FFMPEG,
    [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-ss",
      clipStart.toFixed(2),
      "-t",
      duration.toFixed(2),
      "-i",
      videoPath,
      "-vf",
      filters.join(","),
      "-af",
      `afade=t=in:st=0:d=0.08,afade=t=out:st=${fadeOut.toFixed(2)}:d=0.35`,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "22",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      outPath,
    ],
    { cwd: workDir, timeoutMs: 20 * 60 * 1000 },
  );
}

async function processJob(id: string): Promise<void> {
  const job = store().jobs.get(id);
  if (!job) return;

  const work = path.join(WORK_DIR, id);
  const outDir = path.join(CLIPS_DIR, id);
  await ensureDir(work);
  await ensureDir(outDir);

  try {
    let videoPath = "";
    let meta: Meta;

    await setJob(id, {
      status: "downloading",
      step: job.sourceType === "file" ? "Controllo il file caricato…" : "Leggo le informazioni del video…",
      progress: 5,
      error: null,
    });

    if (job.sourceType === "file") {
      const uploadDir = path.join(UPLOADS_DIR, id);
      const uploadFiles = await fs.readdir(uploadDir).catch(() => [] as string[]);
      const sourceFile = uploadFiles.find((name) => /^source\.[a-z0-9]+$/i.test(name));
      if (!sourceFile) throw new Error("Il file caricato non è più disponibile. Caricalo di nuovo.");
      videoPath = path.join(uploadDir, sourceFile);
      const probe = await probeLocalVideo(videoPath);
      if (probe.durationSec <= 0) throw new Error("Non riesco a leggere la durata del video.");
      if (probe.durationSec > MAX_DURATION_SEC) {
        throw new Error(
          `Video troppo lungo (${Math.round(probe.durationSec / 60)} minuti). Il massimo è 120 minuti.`,
        );
      }
      if (probe.durationSec < MIN_DURATION_SEC) {
        throw new Error("Il video è troppo corto: servono almeno 5 secondi.");
      }
      meta = {
        id: null,
        title: job.title,
        channel: null,
        thumbnail: null,
        durationSec: probe.durationSec,
        language: null,
        description: "",
        subtitles: {},
        automatic: {},
        hasAudio: probe.hasAudio,
      };
      await setJob(id, {
        title: meta.title,
        durationSec: meta.durationSec,
        step: "File pronto. Analizzo audio e scene…",
        progress: 40,
      });
    } else {
      meta = await fetchMetadata(job.sourceUrl);
      if (meta.durationSec > MAX_DURATION_SEC) {
        throw new Error(
          `Video troppo lungo (${Math.round(meta.durationSec / 60)} minuti). Il massimo è 120 minuti.`,
        );
      }
      if (meta.durationSec > 0 && meta.durationSec < MIN_DURATION_SEC) {
        throw new Error("Il video è troppo corto: servono almeno 5 secondi.");
      }
      await setJob(id, {
        videoId: meta.id,
        title: meta.title,
        channel: meta.channel,
        thumbnail: meta.thumbnail,
        durationSec: meta.durationSec,
        step: "Scarico il video…",
        progress: 10,
      });

      let lastProgressWrite = 0;
      const subLang = pickSubtitleLang(meta);
      const baseArgs = [
        "--no-playlist",
        "--no-warnings",
        "--newline",
        ...ytdlpExtraArgs(),
        "--merge-output-format",
        "mp4",
        "-o",
        "source.%(ext)s",
      ];
      // YouTube a volte blocca il primo flusso (errore 403): riprovo con i formati HLS.
      const formats = [
        "bv*[height<=1080][protocol=https]+ba[protocol=https]/bv*[height<=1080][protocol=sabr]+ba[protocol=sabr]/b[height<=1080][protocol=https]/b[protocol=https]/b",
        "bv*[height<=720][protocol^=m3u8][vcodec^=avc]+ba[protocol^=m3u8]/b[height<=720][protocol^=m3u8]/b[protocol^=m3u8]/b",
      ];
      let downloadError: unknown = null;
      let downloaded = false;
      for (const format of formats) {
        try {
          await run(YTDLP, [...baseArgs, "-f", format, job.sourceUrl], {
            cwd: work,
            timeoutMs: 25 * 60 * 1000,
            onLine: (line) => {
              const match = /\[download\]\s+(\d+(?:\.\d+)?)%/.exec(line);
              if (!match) return;
              const current = store().jobs.get(id);
              if (!current) return;
              const percent = Number(match[1]);
              current.progress = Math.min(44, Math.round(10 + percent * 0.34));
              current.step = `Scarico il video… ${percent.toFixed(0)}%`;
              const now = Date.now();
              if (now - lastProgressWrite > 1500) {
                lastProgressWrite = now;
                void persist();
              }
            },
          });
          downloaded = true;
          break;
        } catch (error) {
          downloadError = error;
          // Tolgo i file parziali prima di riprovare.
          for (const file of await fs.readdir(work).catch(() => [] as string[])) {
            if (file.startsWith("source.")) await fs.rm(path.join(work, file), { force: true });
          }
        }
      }
      if (!downloaded) {
        throw downloadError instanceof Error
          ? downloadError
          : new Error("Non sono riuscito a scaricare il video.");
      }

      // I sottotitoli di YouTube sono un extra: se YouTube limita le richieste
      // (errore 429) l'edit si fa lo stesso, con Whisper che trascrive l'audio.
      if (subLang) {
        try {
          await run(
            YTDLP,
            [
              "--no-playlist",
              "--no-warnings",
              "--skip-download",
              ...ytdlpExtraArgs(),
              "--write-subs",
              "--write-auto-subs",
              "--sub-langs",
              subLang,
              "--sub-format",
              "json3/vtt/best",
              "-o",
              "source.%(ext)s",
              job.sourceUrl,
            ],
            { cwd: work, timeoutMs: 2 * 60 * 1000 },
          );
        } catch {
          // Nessun sottotitolo scaricato: si continua con Whisper.
        }
      }

      const downloadFiles = await fs.readdir(work);
      const videoName =
        downloadFiles.find((file) => /^source\.mp4$/i.test(file)) ??
        downloadFiles.find((file) => /^source\.(mkv|webm|mov)$/i.test(file));
      if (!videoName) throw new Error("Non sono riuscito a scaricare il video.");
      videoPath = path.join(work, videoName);
    }

    // Anime ed episodio: prima dal form, poi dal titolo o dalla descrizione.
    const parsed = parseAnimeEpisode(meta.title, meta.description);
    let anime: string | null = job.anime ?? parsed.anime;
    let episode: number | null = job.episode ?? parsed.episode;
    if (anime !== job.anime || episode !== job.episode) {
      await setJob(id, { anime, episode });
    }

    await setJob(id, {
      status: "transcribing",
      step: "Analizzo audio e scene del video…",
      progress: 46,
    });

    // Sottotitoli già presenti su YouTube (se ci sono).
    let segments: TranscriptSegment[] = [];
    let transcriptSource: "youtube" | "whisper" | null = null;
    if (job.sourceType === "youtube") {
      const workFiles = await fs.readdir(work);
      const subFile =
        workFiles.find((file) => file.endsWith(".json3")) ??
        workFiles.find((file) => file.endsWith(".vtt"));
      if (subFile) {
        try {
          const raw = await fs.readFile(path.join(work, subFile), "utf8");
          const parsedSegments = subFile.endsWith(".json3") ? parseJson3(raw) : parseVtt(raw);
          if (parsedSegments.length >= 3) {
            segments = parsedSegments;
            transcriptSource = "youtube";
          }
        } catch {
          segments = [];
        }
      }
    }

    const totalDuration =
      meta.durationSec > 0
        ? meta.durationSec
        : segments.length > 0
          ? Math.ceil(segments[segments.length - 1].end) + 1
          : 0;
    if (totalDuration <= 0) throw new Error("Non riesco a leggere la durata del video.");

    const [rawEnergy, cuts] = await Promise.all([
      meta.hasAudio === false
        ? Promise.resolve([] as { t: number; db: number }[])
        : extractEnergy(videoPath),
      extractSceneCuts(videoPath, totalDuration),
    ]);
    const energy = normalizeEnergy(rawEnergy);
    let candidates = buildCandidates({
      durationSec: totalDuration,
      energy,
      cuts,
      minNeeded: job.requestedClips,
      maxCandidates: 10,
    });
    if (candidates.length === 0) {
      throw new Error("Non riesco a trovare momenti adatti in questo video.");
    }

    if (segments.length === 0) {
      await setJob(id, {
        step: "Scrivo i dialoghi dei momenti scelti con Whisper…",
        progress: 50,
      });
      try {
        segments = await transcribeCandidates(work, videoPath, candidates);
        if (segments.length > 0) transcriptSource = "whisper";
      } catch (error) {
        console.warn(
          "Whisper non disponibile per il lavoro",
          id,
          error instanceof Error ? error.message : error,
        );
        segments = [];
      }
    }

    candidates = fillDialogue(candidates, segments);

    await setJob(id, {
      status: "choosing",
      transcriptSource,
      step: "L'AI sceglie gli edit più importanti…",
      progress: 58,
    });

    const ai = await askEditor({
      title: meta.title,
      channel: meta.channel,
      anime,
      episode,
      candidates,
      requested: Math.min(job.requestedClips, candidates.length),
    });

    if (!anime) {
      const aiAnime = cleanText(ai?.anime, 70);
      if (aiAnime && !/^(sconosciuto|unknown|n\/a|nessuno)$/i.test(aiAnime)) anime = aiAnime;
    }
    if (!episode) {
      const aiEpisode = toEpisode(ai?.episode);
      if (aiEpisode) episode = aiEpisode;
    }

    const chosen = buildChosen(candidates, ai, job.requestedClips, meta.title);
    if (chosen.length === 0) {
      throw new Error("L'AI non ha trovato momenti adatti in questo video.");
    }

    await setJob(id, {
      status: "cutting",
      anime,
      episode,
      step: `Ho scelto ${chosen.length} edit. Li monto in verticale…`,
      progress: 68,
    });

    const clips: Clip[] = [];
    for (let i = 0; i < chosen.length; i += 1) {
      const pick = chosen[i];
      const index = i + 1;
      await setJob(
        id,
        {
          step: `Monto l'edit ${index} di ${chosen.length}…`,
          progress: Math.round(68 + (i / chosen.length) * 28),
        },
        false,
      );
      const file = `clip-${index}.mp4`;
      await cutClip({
        videoPath,
        workDir: work,
        outPath: path.join(outDir, file),
        index,
        candidate: pick,
        segments,
        anime,
        episode,
        withCaptions: job.includeSubtitles,
      });
      clips.push({
        index,
        title: pick.title,
        hook: pick.hook,
        caption: pick.caption,
        hashtags: pick.hashtags,
        start: pick.candidate.start,
        end: pick.candidate.end,
        importance: pick.importance,
        reason: pick.reason,
        anime,
        episode,
        file,
        url: `/api/clips/${id}/file/${file}`,
        durationSec: Math.round(pick.candidate.end - pick.candidate.start),
      });
      await setJob(id, {
        clips: [...clips],
        progress: Math.round(68 + ((i + 1) / chosen.length) * 28),
      });
    }

    await setJob(id, {
      status: "done",
      step: "Fatto. Gli edit sono pronti.",
      progress: 100,
      clips,
      anime,
      episode,
    });
    await fs.rm(work, { recursive: true, force: true });
    if (job.sourceType === "file") {
      await fs.rm(path.join(UPLOADS_DIR, id), { recursive: true, force: true });
    }
  } catch (error) {
    await failJob(id, error);
  }
}

export async function clipsStatus(): Promise<ClipsStatus> {
  const missing: string[] = [];
  if (!(await exists(FFMPEG))) missing.push("ffmpeg");
  if (!(await exists(YTDLP))) missing.push("yt-dlp");
  if (
    !(await exists(VENV_PY)) ||
    !(await exists(WHISPER_SCRIPT)) ||
    !(await exists(WHISPER_PIECES_SCRIPT))
  ) {
    missing.push("Whisper");
  }
  const ollama = await ollamaStatus();
  if (!ollama.ok) missing.push(ollama.reason ?? "Ollama");
  return {
    ready: missing.length === 0,
    ollama: ollama.ok,
    model: ollama.model,
    missing,
  };
}
