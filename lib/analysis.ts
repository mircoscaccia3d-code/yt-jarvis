import type { Analysis, DayInsight, Keyword, Outlier, VideoStat } from "./types";

const STOPWORDS = new Set([
  // italiano
  "a", "ad", "al", "alla", "alle", "allo", "anche", "che", "chi", "come", "con", "cosa", "da", "dal",
  "dalla", "delle", "dei", "del", "della", "di", "e", "ed", "era", "essere", "gli", "ha", "hai", "ho",
  "i", "il", "in", "io", "la", "le", "lo", "ma", "mi", "miei", "mio", "ne", "nel", "nella", "no", "non",
  "o", "per", "più", "piu", "perché", "perche", "quale", "quando", "questo", "questa", "questi",
  "sono", "su", "sul", "sulla", "tra", "tu", "tuo", "un", "una", "uno", "vi", "voi", "è", "ecco",
  "molto", "tutto", "tutti", "senza", "dopo", "prima", "solo", "già", "gia", "ancora", "mai", "sempre",
  "hanno", "fatto", "davvero", "ogni", "dove", "quanto", "quanti", "quante", "adesso", "oggi", "nuovo",
  "fare", "dire", "ecco", "sua", "suo", "suoi", "sue", "loro", "nei", "negli", "sugli", "sulla", "quella",
  // inglese
  "the", "and", "for", "with", "from", "this", "that", "you", "your", "how", "what", "why", "are",
  "was", "were", "have", "has", "had", "not", "can", "will", "but", "out", "all", "any", "about",
]);

const DAYS = ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica"];

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? Math.round((sorted[mid - 1] + sorted[mid]) / 2) : sorted[mid];
}

export function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((word) => word.length >= 4 && !STOPWORDS.has(word) && !/^\d+$/.test(word));
}

function topCounts(list: string[], limit: number): Keyword[] {
  const counts = new Map<string, number>();
  for (const word of list) counts.set(word, (counts.get(word) ?? 0) + 1);
  return [...counts.entries()]
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
    .slice(0, limit);
}

export function analyze(videos: VideoStat[]): Analysis {
  const views = videos.map((video) => video.views);
  const totalViews = views.reduce((sum, value) => sum + value, 0);
  const medianViews = median(views);
  const shorts = videos.filter((video) => video.durationSec <= 65).length;

  const likeSum = videos.reduce((sum, video) => sum + video.likes, 0);
  const commentSum = videos.reduce((sum, video) => sum + video.comments, 0);

  const topVideos = [...videos].sort((a, b) => b.views - a.views).slice(0, 12);

  const outliers: Outlier[] = medianViews
    ? videos
        .map((video) => ({
          id: video.id,
          title: video.title,
          views: video.views,
          score: Math.round((video.views / medianViews) * 10) / 10,
        }))
        .filter((item) => item.score >= 1.8)
        .sort((a, b) => b.score - a.score)
        .slice(0, 6)
    : [];

  const keywordCounts = topCounts(topVideos.flatMap((video) => words(video.title)), 14);
  const tagCounts = topCounts(
    videos.flatMap((video) => video.tags.map((tag) => tag.toLowerCase().trim())),
    14,
  );

  const byDay = new Map<string, { total: number; count: number }>();
  const byHour = new Map<number, { total: number; count: number }>();
  for (const video of videos) {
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

  const bestDays: DayInsight[] = DAYS.map((day) => {
    const entry = byDay.get(day);
    return {
      day,
      avgViews: entry ? Math.round(entry.total / entry.count) : 0,
      count: entry?.count ?? 0,
    };
  });

  const bestHours = [...byHour.entries()]
    .map(([hour, entry]) => ({ hour, avgViews: Math.round(entry.total / entry.count) }))
    .sort((a, b) => b.avgViews - a.avgViews)
    .slice(0, 3);

  return {
    videoCount: videos.length,
    totalViews,
    medianViews,
    avgViews: videos.length ? Math.round(totalViews / videos.length) : 0,
    engagementRate: totalViews ? (likeSum + commentSum) / totalViews : 0,
    shortsShare: videos.length ? shorts / videos.length : 0,
    avgDurationSec: videos.length
      ? Math.round(videos.reduce((sum, video) => sum + video.durationSec, 0) / videos.length)
      : 0,
    topVideos,
    outliers,
    keywords: keywordCounts,
    tags: tagCounts,
    bestDays,
    bestHours,
    titlesAvgLen: videos.length
      ? Math.round(
          videos.reduce((sum, video) => sum + video.title.trim().split(/\s+/).length, 0) /
            videos.length,
        )
      : 0,
  };
}
