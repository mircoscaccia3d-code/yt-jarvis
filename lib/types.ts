import type { ClipsStatus } from "./clip-types";

export type VideoStat = {
  id: string;
  title: string;
  description: string;
  publishedAt: string;
  thumbnail: string | null;
  views: number;
  likes: number;
  comments: number;
  durationSec: number;
  tags: string[];
  url: string;
};

export type ChannelInfo = {
  id: string;
  title: string;
  handle: string | null;
  description: string;
  thumbnail: string | null;
  subscribers: number;
  views: number;
  videoCount: number;
};

export type Keyword = { word: string; count: number };
export type DayInsight = { day: string; avgViews: number; count: number };
export type Outlier = { id: string; title: string; score: number; views: number };

export type Analysis = {
  videoCount: number;
  totalViews: number;
  medianViews: number;
  avgViews: number;
  engagementRate: number;
  shortsShare: number;
  avgDurationSec: number;
  topVideos: VideoStat[];
  outliers: Outlier[];
  keywords: Keyword[];
  tags: Keyword[];
  bestDays: DayInsight[];
  bestHours: { hour: number; avgViews: number }[];
  titlesAvgLen: number;
};

export type Platform = "youtube" | "tiktok";

export type SocialVideo = {
  id: string;
  platform: Platform;
  title: string;
  description: string;
  url: string;
  thumbnail: string | null;
  publishedAt: string;
  views: number;
  likes: number;
  comments: number;
  durationSec: number;
  tags: string[];
  author?: string;
};

export type ScanSource = {
  platform: Platform;
  label: string;
  count: number;
  note?: string;
};

export type ScanReport = {
  niche: string;
  createdAt: string;
  sources: ScanSource[];
  videos: SocialVideo[];
  totalVideos: number;
  totalViews: number;
  medianViews: number;
  engagementRate: number;
  shortsShare: number;
  avgDurationSec: number;
  keywords: Keyword[];
  tags: Keyword[];
  bestDays: DayInsight[];
  bestHours: { hour: number; avgViews: number }[];
  notes: string[];
  period: { from: string; to: string } | null;
};

export type ConnectionInfo = {
  configured: boolean;
  connected: boolean;
  name?: string | null;
  note?: string;
  redirect?: string;
};

export type SocialStatus = {
  youtube: ConnectionInfo;
  tiktok: ConnectionInfo;
  ai: {
    gemini: { configured: boolean; model: string };
  };
  clips: ClipsStatus;
};
