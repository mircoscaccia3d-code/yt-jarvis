import { median, words } from "./analysis";
import type { Keyword, ScanReport, ScanSource, SocialVideo, VideoStat } from "./types";

const DAYS = ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica"];

const PLATFORM_WORDS = new Set([
  "youtube", "shorts", "tiktok", "reels", "reel", "video", "viral",
  "copyright", "disclaimer", "follow", "subscribe", "comment", "share", "thanks",
  "watch", "official", "credit", "credits", "link", "channel", "full", "part",
]);

export function hashtags(text: string): string[] {
  const found = text.matchAll(/#([\p{L}\p{N}_]{2,40})/gu);
  return [...found].map((match) => match[1].toLowerCase());
}

export function toSocialVideo(video: VideoStat, author?: string): SocialVideo {
  return {
    id: video.id,
    platform: "youtube",
    title: video.title,
    description: video.description,
    url: video.url,
    thumbnail: video.thumbnail,
    publishedAt: video.publishedAt,
    views: video.views,
    likes: video.likes,
    comments: video.comments,
    durationSec: video.durationSec,
    tags: [...new Set([...video.tags, ...hashtags(video.description)])],
    author,
  };
}

function countWords(videos: SocialVideo[]): Map<string, number> {
  const counts = new Map<string, number>();
  const add = (word: string, weight: number) => {
    if (!word || PLATFORM_WORDS.has(word)) return;
    counts.set(word, (counts.get(word) ?? 0) + weight);
  };

  for (const video of videos) {
    for (const word of words(video.title)) add(word, 3);
    for (const word of words(video.description).slice(0, 80)) add(word, 1);
  }
  return counts;
}

function topKeywords(videos: SocialVideo[], limit: number): Keyword[] {
  return [...countWords(videos).entries()]
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
    .slice(0, limit);
}

function topTags(videos: SocialVideo[], limit: number): Keyword[] {
  const counts = new Map<string, number>();
  for (const video of videos) {
    for (const tag of video.tags) {
      const clean = tag.toLowerCase().trim().replace(/^#/, "");
      if (clean.length < 2) continue;
      counts.set(clean, (counts.get(clean) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
    .slice(0, limit);
}

function virality(video: SocialVideo): number {
  if (video.views > 0) return video.views;
  return video.likes * 25 + video.comments * 40;
}

function dayAndHour(videos: SocialVideo[]) {
  const byDay = new Map<string, { total: number; count: number }>();
  const byHour = new Map<number, { total: number; count: number }>();

  for (const video of videos) {
    if (video.views <= 0) continue;
    const date = new Date(video.publishedAt);
    if (Number.isNaN(date.getTime())) continue;

    const day = DAYS[(date.getDay() + 6) % 7];
    const dayEntry = byDay.get(day) ?? { total: 0, count: 0 };
    dayEntry.total += video.views;
    dayEntry.count += 1;
    byDay.set(day, dayEntry);

    const hour = date.getHours();
    const hourEntry = byHour.get(hour) ?? { total: 0, count: 0 };
    hourEntry.total += video.views;
    hourEntry.count += 1;
    byHour.set(hour, hourEntry);
  }

  return {
    bestDays: DAYS.map((day) => {
      const entry = byDay.get(day);
      return {
        day,
        avgViews: entry ? Math.round(entry.total / entry.count) : 0,
        count: entry?.count ?? 0,
      };
    }).filter((entry) => entry.count > 0),
    bestHours: [...byHour.entries()]
      .map(([hour, entry]) => ({ hour, avgViews: Math.round(entry.total / entry.count) }))
      .sort((a, b) => b.avgViews - a.avgViews)
      .slice(0, 3),
  };
}

export function buildReport(input: {
  niche: string;
  sources: ScanSource[];
  videos: SocialVideo[];
  notes: string[];
}): ScanReport {
  const videos = input.videos;
  const views = videos.map((video) => video.views).filter((value) => value > 0);
  const totalViews = views.reduce((sum, value) => sum + value, 0);
  const withViews = videos.filter((video) => video.views > 0);
  const engagementBase = withViews.reduce((sum, video) => sum + video.views, 0);
  const engagement = withViews.reduce((sum, video) => sum + video.likes + video.comments, 0);
  const durations = videos.map((video) => video.durationSec).filter((value) => value > 0);
  const dates = videos
    .map((video) => new Date(video.publishedAt))
    .filter((date) => !Number.isNaN(date.getTime()))
    .sort((a, b) => a.getTime() - b.getTime());

  const { bestDays, bestHours } = dayAndHour(videos);

  return {
    niche: input.niche,
    createdAt: new Date().toISOString(),
    sources: input.sources,
    videos: [...videos].sort((a, b) => virality(b) - virality(a)).slice(0, 12),
    totalVideos: videos.length,
    totalViews,
    medianViews: median(views),
    engagementRate: engagementBase > 0 ? engagement / engagementBase : 0,
    shortsShare: durations.length
      ? durations.filter((seconds) => seconds <= 90).length / durations.length
      : 0,
    avgDurationSec: durations.length
      ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length)
      : 0,
    keywords: topKeywords(videos, 20),
    tags: topTags(videos, 12),
    bestDays,
    bestHours,
    notes: input.notes,
    period:
      dates.length > 0
        ? {
            from: dates[0].toISOString(),
            to: dates[dates.length - 1].toISOString(),
          }
        : null,
  };
}
