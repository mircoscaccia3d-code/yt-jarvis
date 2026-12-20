import path from "path";
import type { ChannelCheck, ChannelVideo, WatchedChannel } from "./clip-types";
import { createJob } from "./clips";
import { DATA_DIR, readJson, withFileLock, writeJson } from "./store";
import type { VideoStat } from "./types";
import { fetchUploadIds, fetchVideos, resolveChannel } from "./youtube";

const CHANNELS_FILE = path.join(DATA_DIR, "channels.json");

type ChannelsFile = { channels: WatchedChannel[] };

export async function listChannels(): Promise<WatchedChannel[]> {
  const data = await readJson<ChannelsFile>(CHANNELS_FILE, { channels: [] });
  return [...(data.channels ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function addChannel(input: string, autoClip = false): Promise<WatchedChannel> {
  const raw = input.trim();
  if (!raw) throw new Error("Scrivi il link o il nome di un canale YouTube.");

  const { channel, uploads } = await resolveChannel(raw);

  return withFileLock(CHANNELS_FILE, async () => {
    const data = await readJson<ChannelsFile>(CHANNELS_FILE, { channels: [] });
    const channels = data.channels ?? [];
    if (channels.some((item) => item.id === channel.id)) {
      throw new Error("Segui già questo canale.");
    }

    let lastVideoId: string | null = null;
    try {
      const ids = await fetchUploadIds(uploads, 5);
      const videos = await fetchVideos(ids);
      lastVideoId = videos[0]?.id ?? null;
    } catch {
      // Canale senza video leggibili: si parte da zero.
    }

    const now = new Date().toISOString();
    const item: WatchedChannel = {
      id: channel.id,
      uploads,
      input: raw,
      title: channel.title,
      handle: channel.handle,
      thumbnail: channel.thumbnail,
      subscribers: channel.subscribers,
      autoClip,
      lastVideoId,
      lastCheckedAt: now,
      createdAt: now,
    };
    channels.push(item);
    await writeJson(CHANNELS_FILE, { channels });
    return item;
  });
}

export async function removeChannel(id: string): Promise<void> {
  await withFileLock(CHANNELS_FILE, async () => {
    const data = await readJson<ChannelsFile>(CHANNELS_FILE, { channels: [] });
    const channels = (data.channels ?? []).filter((item) => item.id !== id);
    await writeJson(CHANNELS_FILE, { channels });
  });
}

export async function setAutoClip(id: string, autoClip: boolean): Promise<WatchedChannel> {
  return withFileLock(CHANNELS_FILE, async () => {
    const data = await readJson<ChannelsFile>(CHANNELS_FILE, { channels: [] });
    const channels = data.channels ?? [];
    const item = channels.find((channel) => channel.id === id);
    if (!item) throw new Error("Canale non trovato.");
    item.autoClip = autoClip;
    await writeJson(CHANNELS_FILE, { channels });
    return item;
  });
}

function toChannelVideo(video: VideoStat): ChannelVideo {
  return {
    id: video.id,
    title: video.title,
    thumbnail: video.thumbnail,
    publishedAt: video.publishedAt,
    durationSec: video.durationSec,
    views: video.views,
    url: video.url,
    isNew: true,
  };
}

/** Controlla tutti i canali e avvia le clip automatiche se richiesto. */
export async function checkChannels(): Promise<ChannelCheck[]> {
  const channels = await listChannels();
  const results: ChannelCheck[] = [];
  const updates = new Map<string, Partial<WatchedChannel>>();

  for (const channel of channels) {
    try {
      const ids = await fetchUploadIds(channel.uploads, 15);
      const videos = await fetchVideos(ids);
      const checkedAt = new Date().toISOString();

      let fresh: VideoStat[] = [];
      if (channel.lastVideoId) {
        const index = videos.findIndex((video) => video.id === channel.lastVideoId);
        if (index >= 0) {
          fresh = videos.slice(0, index);
        } else {
          const since = channel.lastCheckedAt ? new Date(channel.lastCheckedAt).getTime() : 0;
          fresh = videos
            .filter((video) => new Date(video.publishedAt).getTime() > since)
            .slice(0, 5);
        }
      }
      fresh = fresh.slice(0, 3);

      let startedJobs = 0;
      if (channel.autoClip) {
        for (const video of fresh) {
          try {
            await createJob({ url: video.url, clips: 3, channelId: channel.id });
            startedJobs += 1;
          } catch {
            // Una clip non parte: le altre continuano.
          }
        }
      }

      updates.set(channel.id, {
        lastVideoId: videos[0]?.id ?? channel.lastVideoId,
        lastCheckedAt: checkedAt,
      });
      results.push({
        channelId: channel.id,
        title: channel.title,
        newVideos: fresh.map(toChannelVideo),
        startedJobs,
      });
    } catch (error) {
      results.push({
        channelId: channel.id,
        title: channel.title,
        newVideos: [],
        startedJobs: 0,
        error: error instanceof Error ? error.message : "Controllo non riuscito.",
      });
    }
  }

  if (updates.size > 0) {
    await withFileLock(CHANNELS_FILE, async () => {
      const data = await readJson<ChannelsFile>(CHANNELS_FILE, { channels: [] });
      const channelsNow = (data.channels ?? []).map((item) => ({
        ...item,
        ...(updates.get(item.id) ?? {}),
      }));
      await writeJson(CHANNELS_FILE, { channels: channelsNow });
    });
  }

  return results;
}
