import { MissingKey } from "./errors";
import type { ChannelInfo, VideoStat } from "./types";

const API = "https://www.googleapis.com/youtube/v3";

export class YouTubeApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "YouTubeApiError";
    this.status = status;
  }
}

type ChannelItem = {
  id: string;
  snippet?: {
    title?: string;
    description?: string;
    customUrl?: string;
    thumbnails?: Record<string, { url?: string } | undefined>;
  };
  statistics?: {
    subscriberCount?: string;
    viewCount?: string;
    videoCount?: string;
    hiddenSubscriberCount?: boolean;
  };
  contentDetails?: { relatedPlaylists?: { uploads?: string } };
};

type VideoItem = {
  id: string;
  snippet?: {
    title?: string;
    description?: string;
    publishedAt?: string;
    tags?: string[];
    thumbnails?: Record<string, { url?: string } | undefined>;
  };
  statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
  contentDetails?: { duration?: string };
};

function apiKey(): string {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) throw new MissingKey("YOUTUBE_API_KEY");
  return key;
}

async function api<T>(path: string, params: Record<string, string>): Promise<T> {
  const url = new URL(`${API}/${path}`);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  url.searchParams.set("key", apiKey());

  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    let detail = "";
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      detail = body?.error?.message ?? "";
    } catch {
      detail = "";
    }
    throw new YouTubeApiError(res.status, `YouTube API ${res.status}${detail ? `: ${detail}` : ""}`);
  }
  return (await res.json()) as T;
}

export function parseDurationSec(iso: string): number {
  const match = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || "");
  if (!match) return 0;
  const [, d, h, m, s] = match;
  return Number(d ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0);
}

export type ParsedInput =
  | { kind: "id"; value: string }
  | { kind: "handle"; value: string }
  | { kind: "username"; value: string }
  | { kind: "search"; value: string };

export function parseChannelInput(raw: string): ParsedInput {
  const input = (raw || "").trim();
  if (!input) throw new Error("Inserisci il link o il nome del tuo canale.");

  const channelId = input.match(/channel\/(UC[\w-]{22})/i);
  if (channelId) return { kind: "id", value: channelId[1] };

  const handle = input.match(/@([A-Za-z0-9._-]{2,30})/);
  if (handle) return { kind: "handle", value: `@${handle[1]}` };

  const user = input.match(/user\/([A-Za-z0-9._-]+)/);
  if (user) return { kind: "username", value: user[1] };

  if (/^UC[\w-]{22}$/.test(input)) return { kind: "id", value: input };

  return { kind: "search", value: input };
}

function bestThumb(thumbs?: Record<string, { url?: string } | undefined>): string | null {
  if (!thumbs) return null;
  return (
    thumbs.maxres?.url ??
    thumbs.standard?.url ??
    thumbs.high?.url ??
    thumbs.medium?.url ??
    thumbs.default?.url ??
    null
  );
}

function toChannel(item: ChannelItem): ChannelInfo {
  return {
    id: item.id,
    title: item.snippet?.title ?? "Canale",
    handle: item.snippet?.customUrl ?? null,
    description: item.snippet?.description ?? "",
    thumbnail: bestThumb(item.snippet?.thumbnails),
    subscribers: Number(item.statistics?.subscriberCount ?? 0),
    views: Number(item.statistics?.viewCount ?? 0),
    videoCount: Number(item.statistics?.videoCount ?? 0),
  };
}

async function channelById(id: string): Promise<ChannelInfo | null> {
  const data = await api<{ items?: ChannelItem[] }>("channels", {
    part: "snippet,statistics,contentDetails",
    id,
  });
  return data.items?.[0] ? toChannel(data.items[0]) : null;
}

export async function resolveChannel(
  raw: string,
): Promise<{ channel: ChannelInfo; uploads: string }> {
  const parsed = parseChannelInput(raw);
  let items: ChannelItem[] = [];

  if (parsed.kind === "id") {
    const data = await api<{ items?: ChannelItem[] }>("channels", {
      part: "snippet,statistics,contentDetails",
      id: parsed.value,
    });
    items = data.items ?? [];
  } else if (parsed.kind === "handle" || parsed.kind === "username") {
    const param = parsed.kind === "handle" ? "forHandle" : "forUsername";
    const data = await api<{ items?: ChannelItem[] }>("channels", {
      part: "snippet,statistics,contentDetails",
      [param]: parsed.value,
    });
    items = data.items ?? [];
  } else {
    const found = await api<{ items?: { snippet?: { channelId?: string } }[] }>("search", {
      part: "snippet",
      type: "channel",
      q: parsed.value,
      maxResults: "1",
    });
    const id = found.items?.[0]?.snippet?.channelId;
    if (id) {
      const data = await api<{ items?: ChannelItem[] }>("channels", {
        part: "snippet,statistics,contentDetails",
        id,
      });
      items = data.items ?? [];
    }
  }

  const item = items[0];
  const uploads = item?.contentDetails?.relatedPlaylists?.uploads;
  if (!item || !uploads) {
    throw new Error("Canale non trovato. Controlla il link o il nome e riprova.");
  }

  return { channel: toChannel(item), uploads };
}

export async function fetchUploadIds(playlistId: string, max = 120): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;

  while (ids.length < max) {
    let data: {
      nextPageToken?: string;
      items?: { contentDetails?: { videoId?: string } }[];
    };
    try {
      data = await api("playlistItems", {
        part: "contentDetails",
        playlistId,
        maxResults: "50",
        ...(pageToken ? { pageToken } : {}),
      });
    } catch (error) {
      // Un canale senza video non ha una playlist uploads: YouTube risponde 404.
      if (error instanceof YouTubeApiError && error.status === 404) break;
      throw error;
    }

    for (const item of data.items ?? []) {
      const id = item.contentDetails?.videoId;
      if (id) ids.push(id);
    }

    pageToken = data.nextPageToken;
    if (!pageToken) break;
  }

  return ids.slice(0, max);
}

export async function fetchVideos(ids: string[]): Promise<VideoStat[]> {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 50) chunks.push(ids.slice(i, i + 50));

  const pages = await Promise.all(
    chunks.map((chunk) =>
      api<{ items?: VideoItem[] }>("videos", {
        part: "snippet,statistics,contentDetails",
        id: chunk.join(","),
        maxResults: "50",
      }),
    ),
  );

  const videos: VideoStat[] = [];
  for (const page of pages) {
    for (const item of page.items ?? []) {
      const durationSec = parseDurationSec(item.contentDetails?.duration ?? "");
      if (durationSec <= 0) continue;
      videos.push({
        id: item.id,
        title: item.snippet?.title ?? "Video",
        description: item.snippet?.description ?? "",
        publishedAt: item.snippet?.publishedAt ?? new Date().toISOString(),
        thumbnail: bestThumb(item.snippet?.thumbnails),
        views: Number(item.statistics?.viewCount ?? 0),
        likes: Number(item.statistics?.likeCount ?? 0),
        comments: Number(item.statistics?.commentCount ?? 0),
        durationSec,
        tags: item.snippet?.tags ?? [],
        url: `https://www.youtube.com/watch?v=${item.id}`,
      });
    }
  }

  return videos.sort(
    (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime(),
  );
}

export async function scanChannel(
  raw: string,
  max = 120,
): Promise<{
  channel: ChannelInfo;
  videos: VideoStat[];
}> {
  const { channel, uploads } = await resolveChannel(raw);
  const ids = await fetchUploadIds(uploads, max);
  const videos = await fetchVideos(ids);
  return { channel, videos };
}

async function searchIds(query: string, max: number, recent: boolean): Promise<string[]> {
  const params: Record<string, string> = {
    part: "snippet",
    type: "video",
    q: query,
    order: "viewCount",
    maxResults: String(Math.min(50, max)),
    relevanceLanguage: "it",
  };
  if (recent) {
    params.publishedAfter = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString();
  }

  const data = await api<{ items?: { id?: { videoId?: string } }[] }>("search", params);
  return (data.items ?? [])
    .map((item) => item.id?.videoId)
    .filter((id): id is string => Boolean(id));
}

/** Cerca i video più visti della nicchia. Prova prima l'ultimo anno. */
export async function searchVideos(query: string, max = 25): Promise<VideoStat[]> {
  const clean = query.trim();
  if (!clean) return [];

  let ids = await searchIds(clean, max, true);
  if (ids.length < 5) ids = await searchIds(clean, max, false);
  return fetchVideos([...new Set(ids)]);
}

export { channelById };
