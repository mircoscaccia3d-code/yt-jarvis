import { randomBytes } from "crypto";
import { promises as fs } from "fs";
import path from "path";

const TOKEN_FILE = path.join(process.cwd(), ".youtube-token.json");
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

export const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
];

export type YoutubeTokens = {
  access_token: string;
  refresh_token?: string;
  expires_at: number;
  scope?: string;
  token_type?: string;
  channelId?: string;
  channelTitle?: string;
};

export function isConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
}

function credentials() {
  return {
    id: process.env.GOOGLE_CLIENT_ID!.trim(),
    secret: process.env.GOOGLE_CLIENT_SECRET!.trim(),
  };
}

export function requestOrigin(request: Request): string {
  const fixed = process.env.APP_ORIGIN?.trim();
  if (fixed) return fixed.replace(/\/$/, "");
  const host = request.headers.get("host");
  if (host) {
    const proto = request.headers.get("x-forwarded-proto") ?? "http";
    return `${proto}://${host}`;
  }
  return new URL(request.url).origin;
}

export function redirectUri(request: Request): string {
  const fixed = process.env.GOOGLE_REDIRECT_URI?.trim();
  if (fixed) return fixed;
  return `${requestOrigin(request)}/api/youtube/callback`;
}

export function createState(): string {
  return randomBytes(24).toString("hex");
}

export function buildAuthUrl(redirect: string, state: string): string {
  const { id } = credentials();
  const params = new URLSearchParams({
    client_id: id,
    redirect_uri: redirect,
    response_type: "code",
    scope: YOUTUBE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `${AUTH_URL}?${params.toString()}`;
}

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
};

async function tokenRequest(body: URLSearchParams): Promise<TokenResponse> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    cache: "no-store",
  });
  const data = (await res.json()) as TokenResponse;
  if (!res.ok || data.error) {
    throw new Error(data.error_description || data.error || `Google token ${res.status}`);
  }
  return data;
}

export async function exchangeCode(code: string, redirect: string): Promise<YoutubeTokens> {
  const { id, secret } = credentials();
  const data = await tokenRequest(
    new URLSearchParams({
      code,
      client_id: id,
      client_secret: secret,
      redirect_uri: redirect,
      grant_type: "authorization_code",
    }),
  );
  if (!data.access_token) throw new Error("Google non ha restituito il permesso.");
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + (Number(data.expires_in) || 3600) * 1000,
    scope: data.scope,
    token_type: data.token_type,
  };
}

export async function readTokens(): Promise<YoutubeTokens | null> {
  try {
    const raw = await fs.readFile(TOKEN_FILE, "utf8");
    return JSON.parse(raw) as YoutubeTokens;
  } catch {
    return null;
  }
}

export async function writeTokens(tokens: YoutubeTokens): Promise<void> {
  await fs.writeFile(TOKEN_FILE, JSON.stringify(tokens, null, 2), { mode: 0o600 });
}

export async function clearTokens(): Promise<void> {
  await fs.rm(TOKEN_FILE, { force: true });
}

async function refresh(tokens: YoutubeTokens): Promise<YoutubeTokens> {
  if (!tokens.refresh_token) throw new Error("Permesso YouTube scaduto. Ricollega il canale.");
  const { id, secret } = credentials();
  const data = await tokenRequest(
    new URLSearchParams({
      client_id: id,
      client_secret: secret,
      refresh_token: tokens.refresh_token,
      grant_type: "refresh_token",
    }),
  );
  if (!data.access_token) throw new Error("Non riesco a rinnovare il permesso YouTube.");
  const next: YoutubeTokens = {
    ...tokens,
    access_token: data.access_token,
    expires_at: Date.now() + (Number(data.expires_in) || 3600) * 1000,
    scope: data.scope ?? tokens.scope,
  };
  await writeTokens(next);
  return next;
}

export async function getAccessToken(): Promise<string> {
  const tokens = await readTokens();
  if (!tokens) throw new Error("YouTube non è collegato.");
  if (tokens.expires_at > Date.now() + 60_000) return tokens.access_token;
  const next = await refresh(tokens);
  return next.access_token;
}

export async function fetchChannelInfo(
  accessToken: string,
): Promise<{ id: string; title: string } | null> {
  const res = await fetch(
    "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    },
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    items?: { id?: string; snippet?: { title?: string } }[];
  };
  const item = data.items?.[0];
  if (!item?.id) return null;
  return { id: item.id, title: item.snippet?.title ?? "Canale YouTube" };
}
