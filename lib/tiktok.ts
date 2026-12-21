import { promises as fs } from "fs";
import path from "path";
import { createHash, randomBytes } from "crypto";
import type { SocialVideo } from "./types";
import { hashtags } from "./report";

const TOKEN_FILE = path.join(process.cwd(), ".tiktok-token.json");
const STATE_FILE = path.join(process.cwd(), ".tiktok-oauth-state.json");
const AUTH_URL = "https://www.tiktok.com/v2/auth/authorize/";
const TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/";
const API = "https://open.tiktokapis.com/v2";

export type TikTokTokens = {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  refresh_expires_at: number;
  open_id: string;
  display_name?: string;
  scope?: string;
};

export function tiktokConfigured(): boolean {
  return Boolean(
    process.env.TIKTOK_CLIENT_KEY?.trim() && process.env.TIKTOK_CLIENT_SECRET?.trim(),
  );
}

function credentials() {
  return {
    key: process.env.TIKTOK_CLIENT_KEY!.trim(),
    secret: process.env.TIKTOK_CLIENT_SECRET!.trim(),
  };
}

export function tiktokRedirect(request: Request): string {
  const fixed = process.env.TIKTOK_REDIRECT_URI?.trim();
  if (fixed) return fixed;
  const host = request.headers.get("host") ?? "127.0.0.1:3000";
  const proto = request.headers.get("x-forwarded-proto") ?? "http";
  return `${proto}://${host}/api/tiktok/callback`;
}

// Permessi chiesti a TikTok. video.list c'e' solo se TIKTOK_SCOPES lo include:
// senza Display API approvata TikTok rifiuta il permesso e il login non parte.
function tiktokScopes(): string {
  const custom = process.env.TIKTOK_SCOPES?.trim();
  if (custom) return custom;
  return "user.info.basic,video.publish";
}

export function tiktokAuthUrl(redirect: string, state: string, codeChallenge: string): string {
  const params = new URLSearchParams({
    client_key: credentials().key,
    scope: tiktokScopes(),
    response_type: "code",
    redirect_uri: redirect,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  });
  return `${AUTH_URL}?${params.toString()}`;
}

// Flusso Login Kit "Desktop": PKCE obbligatorio, code_challenge = SHA256 esadecimale del verifier.
export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("hex");
  return { verifier, challenge };
}

export async function readTikTokTokens(): Promise<TikTokTokens | null> {
  try {
    const raw = await fs.readFile(TOKEN_FILE, "utf8");
    return JSON.parse(raw) as TikTokTokens;
  } catch {
    return null;
  }
}

export async function saveTikTokTokens(tokens: TikTokTokens): Promise<void> {
  await fs.writeFile(TOKEN_FILE, JSON.stringify(tokens, null, 2), { mode: 0o600 });
}

export async function clearTikTokTokens(): Promise<void> {
  await fs.rm(TOKEN_FILE, { force: true });
}

export async function saveOAuthState(state: string, verifier: string): Promise<void> {
  await fs.writeFile(
    STATE_FILE,
    JSON.stringify({ state, verifier, createdAt: Date.now() }),
    { mode: 0o600 },
  );
}

export async function readOAuthState(): Promise<{ state: string; verifier: string } | null> {
  try {
    const raw = await fs.readFile(STATE_FILE, "utf8");
    const data = JSON.parse(raw) as { state?: string; verifier?: string; createdAt?: number };
    if (!data.state || !data.verifier) return null;
    if (Date.now() - Number(data.createdAt ?? 0) > 10 * 60 * 1000) return null;
    return { state: data.state, verifier: data.verifier };
  } catch {
    return null;
  }
}

export async function clearOAuthState(): Promise<void> {
  await fs.rm(STATE_FILE, { force: true });
}

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_expires_in?: number;
  open_id?: string;
  scope?: string;
  error?: string;
  error_description?: string;
  data?: TokenResponse;
};

async function tokenRequest(body: URLSearchParams): Promise<TokenResponse> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    cache: "no-store",
  });
  const raw = (await res.json()) as TokenResponse;
  const data = raw.data ?? raw;
  if (!res.ok || data.error || !data.access_token) {
    throw new Error(data.error_description || data.error || `TikTok token ${res.status}`);
  }
  return data;
}

async function profile(accessToken: string): Promise<{ display_name?: string }> {
  const url = new URL(`${API}/user/info/`);
  url.searchParams.set("fields", "open_id,display_name,avatar_url");
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  if (!res.ok) return {};
  const data = (await res.json()) as {
    data?: { user?: { display_name?: string } };
  };
  return data.data?.user ?? {};
}

export async function exchangeTikTokCode(
  code: string,
  redirect: string,
  codeVerifier: string,
): Promise<TikTokTokens> {
  const { key, secret } = credentials();
  const data = await tokenRequest(
    new URLSearchParams({
      client_key: key,
      client_secret: secret,
      code,
      grant_type: "authorization_code",
      redirect_uri: redirect,
      code_verifier: codeVerifier,
    }),
  );
  if (!data.access_token || !data.open_id) {
    throw new Error("TikTok non ha restituito il permesso.");
  }
  const me = await profile(data.access_token);
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token ?? "",
    expires_at: Date.now() + (Number(data.expires_in) || 86400) * 1000,
    refresh_expires_at:
      Date.now() + (Number(data.refresh_expires_in) || 31536000) * 1000,
    open_id: data.open_id,
    display_name: me.display_name,
    scope: data.scope,
  };
}

export async function tiktokStatus() {
  const tokens = await readTikTokTokens();
  const fixed = process.env.TIKTOK_REDIRECT_URI?.trim();
  return {
    configured: tiktokConfigured(),
    connected: Boolean(tokens?.access_token),
    name: tokens?.display_name ?? null,
    redirect: fixed || undefined,
  };
}

export async function tiktokAccessToken(): Promise<string> {
  const tokens = await readTikTokTokens();
  if (!tokens) throw new Error("TikTok non è collegato.");

  if (tokens.expires_at > Date.now() + 60_000) return tokens.access_token;

  const { key, secret } = credentials();
  const data = await tokenRequest(
    new URLSearchParams({
      client_key: key,
      client_secret: secret,
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
    }),
  );
  const next: TikTokTokens = {
    ...tokens,
    access_token: data.access_token!,
    refresh_token: data.refresh_token ?? tokens.refresh_token,
    expires_at: Date.now() + (Number(data.expires_in) || 86400) * 1000,
    refresh_expires_at:
      Date.now() + (Number(data.refresh_expires_in) || 31536000) * 1000,
    scope: data.scope ?? tokens.scope,
  };
  await saveTikTokTokens(next);
  return next.access_token;
}

type TikTokVideo = {
  id?: string;
  title?: string;
  video_description?: string;
  duration?: number;
  cover_image_url?: string;
  share_url?: string;
  create_time?: number;
  view_count?: number;
  like_count?: number;
  comment_count?: number;
};

export async function fetchTikTokVideos(): Promise<SocialVideo[]> {
  const token = await tiktokAccessToken();
  const url = new URL(`${API}/video/list/`);
  url.searchParams.set(
    "fields",
    "id,title,video_description,duration,cover_image_url,share_url,create_time,view_count,like_count,comment_count,share_count",
  );

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ max_count: 20 }),
    cache: "no-store",
  });
  const data = (await res.json()) as {
    data?: { videos?: TikTokVideo[] };
    error?: { code?: string; message?: string };
  };
  if (!res.ok || (data.error?.code && data.error.code !== "ok")) {
    throw new Error(data.error?.message || "TikTok ha rifiutato la richiesta.");
  }

  const tokens = await readTikTokTokens();
  return (data.data?.videos ?? [])
    .filter((video) => video.id && video.share_url)
    .map((video) => {
      const caption = video.video_description ?? "";
      const title = (video.title || caption.split("\n")[0] || "Video TikTok").slice(0, 120);
      return {
        id: `tt-${video.id}`,
        platform: "tiktok" as const,
        title,
        description: caption.slice(0, 1200),
        url: video.share_url!,
        thumbnail: video.cover_image_url ?? null,
        publishedAt: video.create_time
          ? new Date(video.create_time * 1000).toISOString()
          : new Date().toISOString(),
        views: Number(video.view_count ?? 0),
        likes: Number(video.like_count ?? 0),
        comments: Number(video.comment_count ?? 0),
        durationSec: Number(video.duration ?? 0),
        tags: hashtags(caption),
        author: tokens?.display_name,
      };
    });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type TikTokError = { code?: string; message?: string };

export async function publishTikTokVideo(
  file: File,
  caption: string,
): Promise<{ publishId: string; status: string; privacy: string; failReason?: string }> {
  if (file.size <= 0) throw new Error("Il file video è vuoto.");
  const token = await tiktokAccessToken();
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json; charset=UTF-8",
  };

  // TikTok chiede le opzioni privacy disponibili per questo account.
  const creatorRes = await fetch(`${API}/post/publish/creator_info/query/`, {
    method: "POST",
    headers,
    body: "{}",
    cache: "no-store",
  });
  const creator = (await creatorRes.json()) as {
    data?: { privacy_level_options?: string[] };
    error?: TikTokError;
  };
  if (!creatorRes.ok || (creator.error?.code && creator.error.code !== "ok")) {
    throw new Error(creator.error?.message || "TikTok non ha dato le opzioni di pubblicazione.");
  }

  const options = creator.data?.privacy_level_options ?? [];
  // Privacy per TikTok: usa TIKTOK_PRIVACY_LEVEL se permessa dall'account, altrimenti
  // pubblico se l'app e' approvata da TikTok, altrimenti privato (unica scelta senza approvazione).
  const wanted = process.env.TIKTOK_PRIVACY_LEVEL?.trim().toUpperCase();
  const privacy = wanted && options.includes(wanted)
    ? wanted
    : options.includes("PUBLIC_TO_EVERYONE")
      ? "PUBLIC_TO_EVERYONE"
      : options.includes("SELF_ONLY")
        ? "SELF_ONLY"
        : options[0] ?? "SELF_ONLY";

  const chunkSize = file.size <= 64_000_000 ? file.size : 10_000_000;
  const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));

  // Un'app non ancora approvata da TikTok puo' pubblicare solo in privato (SELF_ONLY).
  // Se TikTok rifiuta la privacy scelta, si riprova in privato.
  const tryPrivacies =
    privacy !== "SELF_ONLY" && options.includes("SELF_ONLY")
      ? [privacy, "SELF_ONLY"]
      : [privacy];
  let chosenPrivacy = privacy;
  let init: { data?: { publish_id?: string; upload_url?: string }; error?: TikTokError } = {};
  for (const candidate of tryPrivacies) {
    const initRes = await fetch(`${API}/post/publish/video/init/`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        post_info: {
          title: caption.slice(0, 2200),
          privacy_level: candidate,
          disable_duet: false,
          disable_comment: false,
          disable_stitch: false,
        },
        source_info: {
          source: "FILE_UPLOAD",
          video_size: file.size,
          chunk_size: chunkSize,
          total_chunk_count: totalChunks,
        },
      }),
      cache: "no-store",
    });
    init = (await initRes.json()) as typeof init;
    chosenPrivacy = candidate;
    if (initRes.ok && (!init.error?.code || init.error.code === "ok")) break;
    if (candidate === tryPrivacies[tryPrivacies.length - 1]) {
      if (init.error?.code === "unaudited_client_can_only_post_to_private_accounts") {
        throw new Error(
          "TikTok accetta invii solo da account privati finché l'app non è approvata. Metti il profilo TikTok su Privato e riprova.",
        );
      }
      throw new Error(init.error?.message || "TikTok non ha avviato il caricamento.");
    }
  }
  if (!init.data?.publish_id || !init.data.upload_url) {
    throw new Error("TikTok non ha restituito l’indirizzo di caricamento.");
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  for (let index = 0; index < totalChunks; index += 1) {
    const start = index * chunkSize;
    const end = Math.min(file.size, start + chunkSize) - 1;
    const chunk = buffer.subarray(start, end + 1);
    const put = await fetch(init.data.upload_url, {
      method: "PUT",
      headers: {
        "Content-Type": "video/mp4",
        "Content-Length": String(chunk.length),
        "Content-Range": `bytes ${start}-${end}/${file.size}`,
      },
      body: chunk,
      cache: "no-store",
    });
    if (!put.ok) {
      throw new Error(`TikTok: caricamento non riuscito (${put.status}).`);
    }
  }

  let status = "PROCESSING_UPLOAD";
  let failReason: string | undefined;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await sleep(3000);
    const res = await fetch(`${API}/post/publish/status/fetch/`, {
      method: "POST",
      headers,
      body: JSON.stringify({ publish_id: init.data.publish_id }),
      cache: "no-store",
    });
    const data = (await res.json()) as {
      data?: { status?: string; fail_reason?: string };
      error?: TikTokError;
    };
    if (!res.ok || (data.error?.code && data.error.code !== "ok")) {
      throw new Error(data.error?.message || "TikTok non ha dato lo stato del video.");
    }
    status = data.data?.status ?? status;
    failReason = data.data?.fail_reason;
    if (status === "PUBLISH_COMPLETE" || status === "FAILED") break;
  }

  return { publishId: init.data.publish_id, status, privacy: chosenPrivacy, failReason };
}
