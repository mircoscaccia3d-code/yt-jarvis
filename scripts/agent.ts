/**
 * Agente YT Jarvis: gira da solo (GitHub Actions o a mano).
 * 1. Controlla i canali seguiti con "edit automatici".
 * 2. Cerca i video più visti della nicchia e li usa come base.
 * 3. Aspetta che gli edit siano pronti.
 * 4. Pubblica l'edit più importante sul canale YouTube collegato.
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import { addChannel, checkChannels, listChannels } from "../lib/channels";
import { createJob, listJobs, waitForJobs } from "../lib/clips";
import type { Clip, ClipJob } from "../lib/clip-types";
import { CLIPS_DIR, DATA_DIR, readJson, writeJson } from "../lib/store";
import { readTokens } from "../lib/youtube-auth";
import { uploadYouTubeVideo, type YouTubePrivacy } from "../lib/youtube-upload";
import { publishTikTokVideo, readTikTokTokens, tiktokConfigured } from "../lib/tiktok";
import { searchVideos } from "../lib/youtube";
import { aiJson } from "../lib/ai-providers";
import { dayKind, generateWanVideo, wanDailyClaim, wanSessionExists, WAN_VIDEO_CREDITS } from "../lib/wan";

const PUBLISHED_FILE = path.join(DATA_DIR, "published.json");
const AGENT_FILE = path.join(DATA_DIR, "agent.json");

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

type PublishedFile = { entries: PublishedEntry[] };

type AgentState = {
  usedVideoIds: string[];
  lastRunAt: string | null;
};

function log(message: string): void {
  console.log(`[agente] ${message}`);
}

async function loadEnvLocal(): Promise<void> {
  try {
    const raw = await fs.readFile(path.join(process.cwd(), ".env.local"), "utf8");
    for (const line of raw.split(/\r?\n/)) {
      if (line.trim().startsWith("#")) continue;
      const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
      if (!match) continue;
      let value = match[2];
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (process.env[match[1]] === undefined) process.env[match[1]] = value;
    }
  } catch {
    // Nessun .env.local: uso solo le variabili d'ambiente (GitHub Actions).
  }
}

function reportConfig(): void {
  const names = [
    "YOUTUBE_API_KEY",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "YOUTUBE_TOKEN_JSON",
    "OPENAI_API_KEY",
    "OPENAI_BASE_URL",
    "OPENAI_MODEL",
    "TIKTOK_CLIENT_KEY",
    "TIKTOK_CLIENT_SECRET",
  ];
  const present = names.filter((name) => Boolean(process.env[name]?.trim()));
  const missing = names.filter((name) => !process.env[name]?.trim());
  log(`Configurazione presente: ${present.join(", ") || "nessuna"}.`);
  if (missing.length > 0) log(`Variabili mancanti: ${missing.join(", ")}.`);
}

async function bootstrapToken(): Promise<void> {
  const raw = process.env.YOUTUBE_TOKEN_JSON?.trim();
  if (!raw) return;
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error("Il secret YOUTUBE_TOKEN_JSON non e' un JSON valido.");
  }
  if (!data.refresh_token && !data.access_token) {
    throw new Error("Il secret YOUTUBE_TOKEN_JSON non contiene un token YouTube valido.");
  }
  await fs.writeFile(
    path.join(process.cwd(), ".youtube-token.json"),
    JSON.stringify(data, null, 2),
    { mode: 0o600 },
  );
  log("Token YouTube caricato dal secret.");
}

async function bootstrapCookies(): Promise<void> {
  const raw = process.env.YTDLP_COOKIES?.trim();
  if (!raw) return;
  const content = raw.includes("\t") ? raw : Buffer.from(raw, "base64").toString("utf8");
  if (!content.includes("\t")) throw new Error("Il secret YTDLP_COOKIES non contiene cookie validi.");
  const file = path.join(DATA_DIR, "yt-cookies.txt");
  await fs.writeFile(file, content, { mode: 0o600 });
  process.env.YTDLP_COOKIES_FILE = file;
  log("Cookie YouTube caricati dal secret.");
}

function publishPrivacy(): YouTubePrivacy {
  const value = process.env.AGENT_PRIVACY?.trim().toLowerCase() || "public";
  return value === "unlisted" || value === "private" ? value : "public";
}

function publishTop(): number {
  const n = Math.round(Number(process.env.AGENT_PUBLISH_TOP || 1));
  return Number.isFinite(n) ? Math.min(5, Math.max(1, n)) : 1;
}

function nicheVideosPerRun(): number {
  const n = Math.round(Number(process.env.AGENT_VIDEOS_PER_RUN || 1));
  return Number.isFinite(n) ? Math.min(3, Math.max(0, n)) : 1;
}

function clipMeta(clip: Clip): {
  title: string;
  description: string;
  tags: string[];
  tiktokCaption: string;
} {
  const hashtags = clip.hashtags.length > 0 ? clip.hashtags : ["anime", "animeedit"];
  const tagLine = hashtags.map((tag) => `#${tag}`).join(" ");
  const description = [clip.caption, tagLine, "#Shorts"].filter(Boolean).join("\n\n").slice(0, 5000);
  const tags = [...new Set([...hashtags, "Shorts"])].slice(0, 30);
  const tiktokCaption = [clip.title, clip.caption, tagLine]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 2200);
  return { title: clip.title.slice(0, 100), description, tags, tiktokCaption };
}

type WanClip = { prompt: string; title: string; caption: string; hashtags: string[] };

async function wanClipMeta(niche: string): Promise<WanClip> {
  const fallback: WanClip = {
    prompt: `Cinematic anime style short: an epic sword duel at sunset between two samurai silhouettes, dramatic clouds, dynamic camera moves, sakura petals in the wind, high contrast, vibrant colors. Niche: ${niche}. Original characters, no logos, no text.`,
    title: `Scena anime creata con AI (${niche})`,
    caption: "Scena anime creata con l'intelligenza artificiale. Guarda fino alla fine!",
    hashtags: ["anime", "animeedit", "ai"],
  };
  try {
    const out = await aiJson<{ prompt?: string; title?: string; caption?: string; hashtags?: string[] }>(
      "Sei un creator di short video anime in italiano. Rispondi solo con JSON valido.",
      `Scrivi un prompt in inglese per generare con Wan 3.0 (text-to-video, 5 secondi, 720P) una scena originale in stile anime per la nicchia "${niche}". Descrivi soggetto, azione, ambientazione, luce e movimento di camera. Non citare personaggi o opere protette da copyright.
Poi scrivi titolo (max 90 caratteri), didascalia breve (max 200 caratteri) e 4-5 hashtag, in italiano, per YouTube Shorts e TikTok.
JSON: {"prompt":"...","title":"...","caption":"...","hashtags":["..."]}`,
    );
    if (out && out.prompt && out.title) {
      return {
        prompt: String(out.prompt),
        title: String(out.title).slice(0, 100),
        caption: String(out.caption ?? fallback.caption).slice(0, 300),
        hashtags: (out.hashtags ?? fallback.hashtags).map((h) => String(h).replace(/^#/, "")).slice(0, 6),
      };
    }
  } catch (error) {
    log(`Gemini non ha preparato il testo per Wan (${error instanceof Error ? error.message : error}); uso il testo base.`);
  }
  return fallback;
}

/** Giorno festivo: crea il video con Wan 3.0 e lo pubblica su YouTube e TikTok. */
async function publishWanVideo(niche: string): Promise<void> {
  const meta = await wanClipMeta(niche);
  const id = `wan-${new Date().toISOString().slice(0, 10)}`;
  const file = path.join(CLIPS_DIR, id, "clip-1.mp4");
  const key = `${id}:clip-1.mp4`;
  const published = await readJson<PublishedFile>(PUBLISHED_FILE, { entries: [] });
  const entries = published.entries ?? [];
  if (entries.some((entry) => entry.key === key)) {
    log(`Video Wan di oggi (${key}) gia' pubblicato.`);
    return;
  }
  log("Genero il video con Wan 3.0...");
  const gen = await generateWanVideo(meta.prompt, file);
  const base: PublishedEntry = {
    key,
    status: "missing",
    jobId: id,
    clipIndex: 1,
    title: meta.title,
    at: new Date().toISOString(),
  };
  if (!gen.ok) {
    entries.push({ ...base, status: "error", error: `Wan: ${gen.error}`.slice(0, 300) });
    log(`Video Wan non creato: ${gen.error}`);
    await writeJson(PUBLISHED_FILE, { entries });
    return;
  }
  const privacy = publishPrivacy();
  const hashtags = meta.hashtags.length > 0 ? meta.hashtags : ["anime", "animeedit"];
  const tagLine = hashtags.map((tag) => `#${tag}`).join(" ");
  const entry: PublishedEntry = { ...base, status: "missing" };
  entries.push(entry);
  try {
    const bytes = new Uint8Array(await fs.readFile(file));
    const uploaded = await uploadYouTubeVideo({
      bytes,
      mimeType: "video/mp4",
      title: meta.title.slice(0, 100),
      description: [meta.caption, tagLine, "#Shorts"].filter(Boolean).join("\n\n").slice(0, 5000),
      tags: [...new Set([...hashtags, "Shorts"])].slice(0, 30),
      privacyStatus: privacy,
    });
    entry.status = "published";
    entry.videoId = uploaded.id;
    entry.url = uploaded.url;
    entry.privacy = privacy;
    log(`Pubblicato su YouTube (Wan): "${meta.title}" -> ${uploaded.url} (${privacy}).`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    entry.status = "error";
    entry.error = message.slice(0, 300);
    log(`Pubblicazione YouTube non riuscita per "${meta.title}": ${message}`);
  }
  if (tiktokConfigured() && (await readTikTokTokens())) {
    try {
      const bytes = new Uint8Array(await fs.readFile(file));
      const caption = [meta.title, meta.caption, tagLine].filter(Boolean).join("\n").slice(0, 2000);
      const tt = await publishTikTokVideo(new File([bytes], "clip-1.mp4", { type: "video/mp4" }), caption);
      entry.tiktok = { status: tt.status, publishId: tt.publishId, privacy: tt.privacy };
      log(tt.status === "FAILED" ? `TikTok non riuscito: ${tt.failReason ?? "motivo sconosciuto"}.` : `TikTok: video Wan inviato (${tt.status}).`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      entry.tiktok = { status: "error", error: message.slice(0, 300) };
      log(`TikTok non riuscito: ${message}`);
    }
  }
  await writeJson(PUBLISHED_FILE, { entries });
}

async function main(): Promise<void> {
  await loadEnvLocal();
  reportConfig();
  await bootstrapToken();

  for (const dir of [
    DATA_DIR,
    CLIPS_DIR,
    path.join(DATA_DIR, "work"),
    path.join(DATA_DIR, "uploads"),
  ]) {
    await fs.mkdir(dir, { recursive: true });
  }

  if (!(await readTokens())) {
    throw new Error(
      "YouTube non è collegato: aggiungi il secret YOUTUBE_TOKEN_JSON con il contenuto del file .youtube-token.json.",
    );
  }
  await bootstrapCookies();

  // Wan AI: ogni giorno riscuote il bonus giornaliero e controlla i crediti.
  let wanCredits: number | null = null;
  if (await wanSessionExists()) {
    const wan = await wanDailyClaim();
    if (wan.ok) {
      wanCredits = wan.credits;
      log(`Wan AI: bonus giornaliero riscosso. Crediti disponibili: ${wan.credits ?? "?"}.`);
    } else {
      log(`Wan AI: bonus giornaliero non riscosso (${wan.error ?? "motivo sconosciuto"}).`);
    }
  } else {
    log("Wan AI: non collegato su questo computer (bonus giornaliero saltato).");
  }
  const kind = dayKind();
  const useWan = kind === "festivo" && wanCredits !== null && wanCredits >= WAN_VIDEO_CREDITS;
  if (kind === "festivo") {
    log(
      useWan
        ? `Oggi e' un giorno festivo: creo il video con Wan 3.0 (${wanCredits} crediti).`
        : `Oggi e' un giorno festivo, ma i crediti Wan non bastano (${wanCredits ?? "?"}/${WAN_VIDEO_CREDITS}): uso l'edit con Gemini.`,
    );
  } else {
    log("Oggi e' un giorno feriale: creo il video con Gemini (edit dei video della nicchia).");
  }

  // Canali scritti a mano (campo "canali" del pulsante Run workflow su GitHub).
  const extra = (process.env.AGENT_ADD_CHANNELS ?? "")
    .split(/[,\n]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  for (const item of extra) {
    try {
      const channel = await addChannel(item, true);
      log(`Canale seguito: ${channel.title} (edit automatici attivi).`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/già seguito|gia seguito/i.test(message)) log(`Canale già seguito: ${item}.`);
      else log(`Canale ${item} non aggiunto: ${message}`);
    }
  }

  const state = await readJson<AgentState>(AGENT_FILE, { usedVideoIds: [], lastRunAt: null });
  const used = new Set(state.usedVideoIds ?? []);

  const channels = await listChannels();
  const autoChannels = channels.filter((channel) => channel.autoClip);
  log(`Canali seguiti: ${channels.length} (con edit automatici: ${autoChannels.length}).`);

  if (channels.length > 0) {
    const results = await checkChannels();
    for (const result of results) {
      if (result.error) log(`${result.title}: controllo non riuscito (${result.error}).`);
      else {
        log(
          `${result.title}: ${result.newVideos.length} video nuovi, ${result.startedJobs} lavori avviati.`,
        );
      }
      for (const video of result.newVideos) used.add(video.id);
    }
  }

  if (useWan) {
    await publishWanVideo((process.env.AGENT_NICHE ?? "anime edit").trim() || "anime edit");
    await writeJson(AGENT_FILE, {
      usedVideoIds: [...used].slice(-500),
      lastRunAt: new Date().toISOString(),
    });
    log("Fine.");
    return;
  }

  // Video più visti della nicchia: diventano la base dei nuovi edit.
  const niche = (process.env.AGENT_NICHE ?? "").trim();
  const wantNiche = nicheVideosPerRun();
  if (niche && wantNiche > 0) {
    log(`Cerco i video più visti della nicchia "${niche}"...`);
    try {
      const found = await searchVideos(niche, 25);
      const sorted = [...found]
        .filter((video) => video.durationSec >= 5 && video.durationSec <= 7200)
        .sort((a, b) => b.views - a.views);
      // Tengo solo i video che parlano davvero della nicchia (es. "anime" e "edit" in titolo, tag o descrizione).
      const tokens = niche
        .toLowerCase()
        .split(/\s+/)
        .filter((token) => token.length >= 3);
      const matches = (video: (typeof sorted)[number]): boolean => {
        const text = `${video.title} ${video.description} ${video.tags.join(" ")}`.toLowerCase();
        return tokens.every((token) => text.includes(token));
      };
      const inNiche = sorted.filter(matches);
      // Preferisco i video che nel titolo hanno la nicchia o la parola edit/amv.
      const preferred = inNiche.filter((video) => {
        const title = video.title.toLowerCase();
        return tokens.every((token) => title.includes(token)) || /\b(edit|edits|amv)\b/i.test(title);
      });
      const pool = preferred.length > 0 ? preferred : inNiche.length > 0 ? inNiche : sorted;
      const picks = pool.filter((video) => !used.has(video.id)).slice(0, wantNiche);
      log(
        `Trovati ${sorted.length} video (${inNiche.length} della nicchia); scelgo ${picks.length} non ancora usati.`,
      );
      for (const video of picks) {
        used.add(video.id);
        try {
          const job = await createJob({ url: video.url, clips: 3 });
          log(
            `Base scelta: "${video.title}" (${video.views.toLocaleString("it-IT")} viste) -> lavoro ${job.id}.`,
          );
        } catch (error) {
          log(
            `Video "${video.title}" non avviato: ${error instanceof Error ? error.message : error}`,
          );
        }
      }
      if (picks.length === 0) log("Nessun nuovo video della nicchia da rielaborare.");
    } catch (error) {
      log(`Ricerca nella nicchia non riuscita: ${error instanceof Error ? error.message : error}`);
    }
  }

  log("Aspetto che gli edit finiscano...");
  await waitForJobs();

  const jobs = await listJobs();
  for (const job of jobs) {
    if (job.videoId) used.add(job.videoId);
    if (job.status === "error") {
      log(`Lavoro ${job.id} "${job.title}": errore: ${job.error ?? "sconosciuto"}.`);
    }
  }
  const done = jobs.filter((job) => job.status === "done");
  log(`Edit pronti: ${done.length}.`);

  const published = await readJson<PublishedFile>(PUBLISHED_FILE, { entries: [] });
  const entries = published.entries ?? [];
  const seen = new Set(entries.map((entry) => entry.key));
  const top = publishTop();
  const privacy = publishPrivacy();

  const queue: { job: ClipJob; clip: Clip }[] = [];
  for (const job of done) {
    for (const clip of job.clips.slice(0, top)) {
      const key = `${job.id}:${clip.file}`;
      if (!seen.has(key)) queue.push({ job, clip });
    }
  }
  log(`Edit da pubblicare: ${queue.length}.`);
  const tiktokReady = tiktokConfigured() && Boolean(await readTikTokTokens());
  if (!tiktokReady) log("TikTok non collegato o senza chiavi: pubblico solo su YouTube.");

  for (const { job, clip } of queue) {
    const key = `${job.id}:${clip.file}`;
    const filePath = path.join(CLIPS_DIR, job.id, clip.file);
    const exists = await fs
      .access(filePath)
      .then(() => true)
      .catch(() => false);
    const base: PublishedEntry = {
      key,
      status: "missing",
      jobId: job.id,
      clipIndex: clip.index,
      title: clip.title,
      at: new Date().toISOString(),
    };
    if (!exists) {
      entries.push({ ...base, error: "File dell'edit non presente in questa esecuzione." });
      seen.add(key);
      log(`Edit ${clip.index} "${clip.title}": file non trovato, salto.`);
      continue;
    }
    const meta = clipMeta(clip);
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = new Uint8Array(await fs.readFile(filePath));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      entries.push({ ...base, status: "error", error: message.slice(0, 300) });
      seen.add(key);
      log(`Edit ${clip.index} "${clip.title}": file non leggibile (${message}), salto.`);
      await writeJson(PUBLISHED_FILE, { entries });
      continue;
    }
    try {
      const uploaded = await uploadYouTubeVideo({
        bytes,
        mimeType: "video/mp4",
        title: meta.title,
        description: meta.description,
        tags: meta.tags,
        privacyStatus: privacy,
      });
      entries.push({
        ...base,
        status: "published",
        videoId: uploaded.id,
        url: uploaded.url,
        privacy,
      });
      seen.add(key);
      log(`Pubblicato: "${meta.title}" -> ${uploaded.url} (${privacy}).`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      entries.push({ ...base, status: "error", error: message.slice(0, 300) });
      seen.add(key);
      log(`Pubblicazione non riuscita per "${meta.title}": ${message}`);
    }

    // Pubblicazione anche su TikTok, se l'account e' collegato nel sito.
    if (tiktokReady) {
      try {
        const file = new File([bytes], path.basename(filePath), { type: "video/mp4" });
        const tt = await publishTikTokVideo(file, meta.tiktokCaption);
        const last = entries[entries.length - 1];
        if (last && last.key === key) {
          last.tiktok = { status: tt.status, publishId: tt.publishId, privacy: tt.privacy };
        }
        if (tt.status === "FAILED") {
          log(`TikTok non riuscito per "${meta.title}": ${tt.failReason ?? "motivo sconosciuto"}.`);
        } else {
          log(
            `TikTok: "${meta.title}" inviato (${tt.status}, ${tt.privacy === "PUBLIC_TO_EVERYONE" ? "pubblico" : tt.privacy === "SELF_ONLY" ? "privato fino all'approvazione TikTok" : tt.privacy}).`,
          );
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const last = entries[entries.length - 1];
        if (last && last.key === key) last.tiktok = { status: "error", error: message.slice(0, 300) };
        log(`TikTok non riuscito per "${meta.title}": ${message}`);
      }
    }
    await writeJson(PUBLISHED_FILE, { entries });
  }

  await writeJson(PUBLISHED_FILE, { entries });
  await writeJson(AGENT_FILE, {
    usedVideoIds: [...used].slice(-500),
    lastRunAt: new Date().toISOString(),
  });
  log("Fine.");
}

main().catch((error) => {
  console.error("[agente] Errore:", error instanceof Error ? error.message : error);
  process.exit(1);
});
