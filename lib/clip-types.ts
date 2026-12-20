export type ClipStatus =
  | "queued"
  | "downloading"
  | "transcribing"
  | "choosing"
  | "cutting"
  | "done"
  | "error";

export type Clip = {
  /** Posizione nella classifica: 1 è l'edit più importante. */
  index: number;
  title: string;
  hook: string;
  caption: string;
  hashtags: string[];
  start: number;
  end: number;
  importance: number;
  reason: string;
  anime: string | null;
  episode: number | null;
  file: string;
  url: string;
  durationSec: number;
};

export type ClipJob = {
  id: string;
  sourceType: "youtube" | "file";
  sourceUrl: string;
  fileName: string | null;
  videoId: string | null;
  title: string;
  channel: string | null;
  thumbnail: string | null;
  durationSec: number;
  anime: string | null;
  episode: number | null;
  includeSubtitles: boolean;
  requestedClips: number;
  status: ClipStatus;
  step: string;
  progress: number;
  error: string | null;
  clips: Clip[];
  transcriptSource: "youtube" | "whisper" | null;
  createdAt: string;
  updatedAt: string;
  channelId: string | null;
};

export type WatchedChannel = {
  id: string;
  uploads: string;
  input: string;
  title: string;
  handle: string | null;
  thumbnail: string | null;
  subscribers: number;
  autoClip: boolean;
  lastVideoId: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
};

export type ChannelVideo = {
  id: string;
  title: string;
  thumbnail: string | null;
  publishedAt: string;
  durationSec: number;
  views: number;
  url: string;
  isNew?: boolean;
};

export type ChannelCheck = {
  channelId: string;
  title: string;
  newVideos: ChannelVideo[];
  startedJobs: number;
  error?: string;
};

export type ClipsStatus = {
  ready: boolean;
  ollama: boolean;
  model: string;
  missing: string[];
};
