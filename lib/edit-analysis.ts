import type { TranscriptSegment } from "./transcript";

export type EnergyPoint = { t: number; e: number };

export type EditCandidate = {
  start: number;
  end: number;
  avgEnergy: number;
  maxEnergy: number;
  cuts: number;
  baseScore: number;
  dialogue: string;
};

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function percentile(sorted: number[], ratio: number): number {
  if (sorted.length === 0) return 0;
  const index = clamp(Math.round((sorted.length - 1) * ratio), 0, sorted.length - 1);
  return sorted[index];
}

/** Legge l'output di ffmpeg (astats + ametadata) e restituisce il volume in dB ogni 0,5 secondi. */
export function parseRmsLog(stdout: string): { t: number; db: number }[] {
  const points: { t: number; db: number }[] = [];
  let time: number | null = null;

  for (const line of stdout.split(/\r?\n/)) {
    const frame = /pts_time:([0-9.]+)/.exec(line);
    if (frame) {
      time = Number(frame[1]);
      continue;
    }
    const rms = /RMS_level=(-?[0-9.]+|-inf)/i.exec(line);
    if (rms && time !== null) {
      const value = rms[1].toLowerCase() === "-inf" ? -120 : Number(rms[1]);
      if (Number.isFinite(time) && Number.isFinite(value)) points.push({ t: time, db: value });
      time = null;
    }
  }
  return points;
}

/** Porta il volume in una scala 0..1, robusta ai valori anomali. */
export function normalizeEnergy(points: { t: number; db: number }[]): EnergyPoint[] {
  const values = points.map((point) => point.db).filter((value) => Number.isFinite(value));
  if (values.length === 0) return [];
  values.sort((a, b) => a - b);
  const low = Math.max(-60, percentile(values, 0.1));
  let high = percentile(values, 0.95);
  if (high - low < 6) high = low + 6;
  return points.map((point) => ({
    t: point.t,
    e: clamp((point.db - low) / (high - low), 0, 1),
  }));
}

/** Legge i cambi scena dall'output di showinfo. */
export function parseSceneCuts(stderr: string, durationSec: number): number[] {
  const times = new Set<number>();
  const re = /Parsed_showinfo[^\n]*?pts_time:([0-9.]+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(stderr))) {
    const time = Number(match[1]);
    if (Number.isFinite(time) && time > 0.2 && time < durationSec - 0.2) times.add(round1(time));
  }
  return [...times].sort((a, b) => a - b);
}

/** Sceglie i momenti con più energia audio, cambi scena e durata adatta a un anime edit. */
export function buildCandidates(opts: {
  durationSec: number;
  energy: EnergyPoint[];
  cuts: number[];
  minNeeded: number;
  maxCandidates?: number;
  targetLen?: number;
}): EditCandidate[] {
  const duration = Number(opts.durationSec);
  if (!Number.isFinite(duration) || duration < 1) return [];

  const minNeeded = Math.max(1, Math.round(opts.minNeeded));
  const maxCandidates = Math.max(minNeeded, Math.round(opts.maxCandidates ?? 10));
  const targetLen = Math.min(duration, clamp(opts.targetLen ?? 16, 6, 30));
  const minLen = Math.min(10, duration);
  const maxLen = Math.min(26, duration);
  const cuts = opts.cuts
    .filter((time) => Number.isFinite(time) && time > 0 && time < duration)
    .sort((a, b) => a - b);

  const binSize = 0.5;
  const bins = Math.max(1, Math.ceil(duration / binSize));
  const energySum = new Array<number>(bins).fill(0);
  const energyCount = new Array<number>(bins).fill(0);
  for (const point of opts.energy) {
    if (!Number.isFinite(point.t) || point.t < 0 || point.t > duration + 0.5) continue;
    const bin = clamp(Math.floor(point.t / binSize), 0, bins - 1);
    energySum[bin] += clamp(point.e, 0, 1);
    energyCount[bin] += 1;
  }
  const rawEnergy = energySum.map((sum, i) => (energyCount[i] > 0 ? sum / energyCount[i] : 0));
  let last = 0;
  for (let i = 0; i < bins; i += 1) {
    if (energyCount[i] === 0) rawEnergy[i] = last;
    else last = rawEnergy[i];
  }
  const energyAt = rawEnergy.map((_, i) => {
    const a = rawEnergy[Math.max(0, i - 1)];
    const b = rawEnergy[i];
    const c = rawEnergy[Math.min(bins - 1, i + 1)];
    return (a + b * 2 + c) / 4;
  });

  const evaluate = (start: number, end: number): EditCandidate | null => {
    const s = clamp(round1(start), 0, duration);
    const e = clamp(round1(end), 0, duration);
    if (e - s < Math.min(4, duration)) return null;
    const i0 = clamp(Math.floor(s / binSize), 0, bins - 1);
    const i1 = clamp(Math.ceil(e / binSize), 1, bins);
    let sum = 0;
    let count = 0;
    let peak = 0;
    for (let i = i0; i < i1; i += 1) {
      sum += energyAt[i];
      peak = Math.max(peak, energyAt[i]);
      count += 1;
    }
    const avg = count > 0 ? sum / count : 0;
    const cutsIn = cuts.filter((time) => time >= s && time <= e).length;
    const base = clamp(0.5 * avg + 0.25 * peak + 0.25 * Math.min(1, cutsIn / 6), 0, 1) * 100;
    return {
      start: s,
      end: e,
      avgEnergy: Math.round(avg * 100) / 100,
      maxEnergy: Math.round(peak * 100) / 100,
      cuts: cutsIn,
      baseScore: Math.round(base),
      dialogue: "",
    };
  };

  const makeWindow = (anchor: number): EditCandidate | null => {
    if (duration <= targetLen + 0.5) return evaluate(0, duration);
    const rawStart = anchor - 1.6;
    let start = clamp(rawStart, 0, duration - targetLen);
    let bestCut: number | null = null;
    for (const time of cuts) {
      if (time > anchor - 0.4 || time > duration - minLen) continue;
      if (Math.abs(time - rawStart) > 2) continue;
      if (bestCut === null || Math.abs(time - rawStart) < Math.abs(bestCut - rawStart)) bestCut = time;
    }
    if (bestCut !== null) start = clamp(bestCut, 0, Math.max(0, duration - minLen));
    let end = start + targetLen;
    if (end > duration) {
      end = duration;
      start = Math.max(0, end - targetLen);
    }
    let bestEnd: number | null = null;
    for (const time of cuts) {
      if (time < start + minLen || time > Math.min(duration, start + maxLen)) continue;
      if (Math.abs(time - end) > 2.2) continue;
      if (bestEnd === null || Math.abs(time - end) < Math.abs(bestEnd - end)) bestEnd = time;
    }
    if (bestEnd !== null) end = bestEnd;
    return evaluate(start, end);
  };

  const anchors: number[] = [...cuts];
  const peaks: { t: number; e: number }[] = [];
  for (let i = 0; i < bins; i += 1) {
    const value = rawEnergy[i];
    if (value < 0.35) continue;
    let isPeak = true;
    for (let k = Math.max(0, i - 2); k <= Math.min(bins - 1, i + 2); k += 1) {
      if (k !== i && energyAt[k] > value + 0.02) {
        isPeak = false;
        break;
      }
    }
    if (isPeak) peaks.push({ t: (i + 0.5) * binSize, e: value });
  }
  peaks.sort((a, b) => b.e - a.e);
  for (const peak of peaks.slice(0, 40)) anchors.push(peak.t);
  if (anchors.length === 0) {
    const spots = Math.min(6, Math.max(minNeeded + 1, 3));
    for (let k = 0; k < spots; k += 1) anchors.push(duration * ((k + 0.5) / spots));
  }

  const pool = new Map<string, EditCandidate>();
  for (const anchor of anchors) {
    const candidate = makeWindow(anchor);
    if (!candidate) continue;
    const key = `${candidate.start.toFixed(1)}-${candidate.end.toFixed(1)}`;
    const existing = pool.get(key);
    if (!existing || candidate.baseScore > existing.baseScore) pool.set(key, candidate);
  }
  const sorted = [...pool.values()].sort((a, b) => b.baseScore - a.baseScore);

  const overlaps = (a: EditCandidate, b: EditCandidate): boolean => {
    const overlap = Math.min(a.end, b.end) - Math.max(a.start, b.start);
    const shorter = Math.min(a.end - a.start, b.end - b.start);
    return overlap > 0.2 * shorter;
  };

  const chosen: EditCandidate[] = [];
  for (const candidate of sorted) {
    if (chosen.length >= maxCandidates) break;
    if (chosen.some((other) => overlaps(other, candidate))) continue;
    chosen.push(candidate);
  }

  if (chosen.length < minNeeded) {
    const tries = Math.max(minNeeded * 3, 8);
    for (let k = 0; k < tries && chosen.length < minNeeded; k += 1) {
      const start = duration <= targetLen ? 0 : (duration - targetLen) * (k / Math.max(1, tries - 1));
      const candidate = evaluate(start, Math.min(duration, start + targetLen));
      if (!candidate) continue;
      if (chosen.some((other) => overlaps(other, candidate))) continue;
      if (chosen.some((other) => Math.abs(other.start - candidate.start) < 0.6)) continue;
      chosen.push(candidate);
    }
  }
  if (chosen.length < minNeeded) {
    for (const candidate of sorted) {
      if (chosen.length >= minNeeded) break;
      if (chosen.some((other) => Math.abs(other.start - candidate.start) < 0.5)) continue;
      chosen.push(candidate);
    }
  }
  if (chosen.length === 0) {
    const whole = evaluate(0, duration);
    if (whole) chosen.push(whole);
  }

  return chosen.sort((a, b) => b.baseScore - a.baseScore);
}

/** Aggiunge a ogni momento il dialogo che si sente dentro la finestra. */
export function fillDialogue(
  candidates: EditCandidate[],
  segments: TranscriptSegment[],
  maxChars = 260,
): EditCandidate[] {
  return candidates.map((candidate) => {
    const parts: string[] = [];
    for (const segment of segments) {
      if (segment.end <= candidate.start + 0.2 || segment.start >= candidate.end - 0.2) continue;
      const text = segment.text.replace(/\s+/g, " ").trim();
      if (text) parts.push(text);
    }
    let dialogue = parts.join(" ").replace(/\s+/g, " ").trim();
    if (dialogue.length > maxChars) dialogue = `${dialogue.slice(0, maxChars - 1).trimEnd()}…`;
    if (!dialogue) dialogue = "Nessun dialogo: scena visiva o musicale.";
    return { ...candidate, dialogue };
  });
}

const EPISODE_PATTERNS: RegExp[] = [
  /\bS\d{1,2}[.\-_]?E(?:P)?[.\-_]?(\d{1,4})\b/i,
  /\b(?:episode|episodio|ep\.?|puntata|folge|capitolo)\s*#?\s*(\d{1,4})\b/i,
  /第\s*(\d{1,4})\s*[話话集]/,
  /\bE(\d{1,4})\b/,
];

const ANIME_STOP_WORDS = new Set([
  "anime",
  "episodio",
  "episode",
  "video",
  "clip",
  "edit",
  "edits",
  "ita",
  "sub ita",
  "hd",
  "full hd",
  "ep",
]);

function cleanAnimeName(raw: string): string | null {
  let value = raw
    .replace(/[「」『』【】\[\](){}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // Es. "Luffy vs Gaban | ONE PIECE": dopo la barra verticale c'è il nome dell'anime.
  const pipeParts = value
    .split("|")
    .map((part) => part.replace(/^[\s\-–—:•·,]+|[\s\-–—:•·,]+$/g, "").trim())
    .filter(Boolean);
  if (pipeParts.length === 1) {
    value = pipeParts[0];
  } else if (pipeParts.length > 1) {
    const last = pipeParts[pipeParts.length - 1];
    const previous = pipeParts[pipeParts.length - 2];
    value = /^S\d{1,2}$/i.test(last) ? `${previous} ${last}` : last;
  }
  value = value
    .replace(/^[\s\-–—|:•·,]+/, "")
    .replace(/[\s\-–—|:•·,]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  value = value
    .replace(/\s*(?:\[|\()?\s*(?:sub\s*ita|ita|hd|full\s*hd|1080p|720p|4k)\s*(?:\]|\))?\s*$/i, "")
    .trim();
  value = value.replace(/[\s\-–—|:•·,]+$/, "").trim();
  value = value.replace(/^["'«»“”]+|["'«»“”]+$/g, "").trim();
  if (value.length < 2 || value.length > 70) return null;
  if (value.split(/\s+/).length > 10) return null;
  if (ANIME_STOP_WORDS.has(value.toLowerCase())) return null;
  return value;
}

/** Prova a ricavare anime ed episodio dal titolo del video (o dalla descrizione). */
export function parseAnimeEpisode(
  title: string,
  description?: string | null,
): { anime: string | null; episode: number | null } {
  const rawTitle = title.replace(/\s+/g, " ").trim();
  let anime: string | null = null;
  let episode: number | null = null;

  for (const pattern of EPISODE_PATTERNS) {
    const match = pattern.exec(rawTitle);
    if (!match) continue;
    const value = Number(match[1]);
    if (!Number.isFinite(value) || value < 1 || value > 9999) continue;
    episode = value;
    const before = rawTitle.slice(0, match.index);
    const after = rawTitle.slice(match.index + match[0].length);
    anime = cleanAnimeName(before) ?? cleanAnimeName(after);
    break;
  }

  if (episode === null && description) {
    const head = description.replace(/\s+/g, " ").trim().slice(0, 400);
    for (const pattern of EPISODE_PATTERNS) {
      const match = pattern.exec(head);
      if (!match) continue;
      const value = Number(match[1]);
      if (Number.isFinite(value) && value >= 1 && value <= 9999) {
        episode = value;
        break;
      }
    }
  }

  return { anime, episode };
}
