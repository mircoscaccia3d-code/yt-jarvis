export type TranscriptSegment = { start: number; end: number; text: string };

function parseTime(value: string): number {
  const parts = value.split(":").map((part) => Number(part.replace(",", ".")));
  if (parts.some((part) => Number.isNaN(part))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] ?? 0;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<");
}

/** Legge i sottotitoli automatici di YouTube in formato json3. */
export function parseJson3(raw: string): TranscriptSegment[] {
  let data: {
    events?: { tStartMs?: number; dDurationMs?: number; segs?: { utf8?: string }[] }[];
  };
  try {
    data = JSON.parse(raw) as typeof data;
  } catch {
    return [];
  }

  const events = (data.events ?? []).filter(
    (event) => Array.isArray(event.segs) && event.segs.length > 0,
  );
  const segments: TranscriptSegment[] = [];

  for (let i = 0; i < events.length; i += 1) {
    const event = events[i];
    const text = (event.segs ?? [])
      .map((seg) => seg.utf8 ?? "")
      .join("")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) continue;

    const start = (event.tStartMs ?? 0) / 1000;
    let end = start + (event.dDurationMs ?? 0) / 1000;
    if (end <= start) {
      const next = events.slice(i + 1).find((item) => (item.tStartMs ?? 0) / 1000 > start);
      end = next ? (next.tStartMs ?? 0) / 1000 : start + 2;
    }
    segments.push({ start, end, text });
  }
  return segments;
}

/** Legge un file VTT (sottotitoli normali o automatici). */
export function parseVtt(raw: string): TranscriptSegment[] {
  const lines = raw.replace(/\r/g, "").split("\n");
  const timeRe =
    /^((?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{3})\s+-->\s+((?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{3})/;
  const cues: TranscriptSegment[] = [];

  let i = 0;
  while (i < lines.length) {
    const match = timeRe.exec(lines[i].trim());
    if (!match) {
      i += 1;
      continue;
    }
    const start = parseTime(match[1]);
    const end = parseTime(match[2]);
    i += 1;
    const textLines: string[] = [];
    while (i < lines.length && lines[i].trim() !== "") {
      const clean = decodeEntities(lines[i].replace(/<[^>]+>/g, "")).trim();
      if (clean) textLines.push(clean);
      i += 1;
    }
    const text = textLines.join(" ").replace(/\s+/g, " ").trim();
    if (text && end > start) cues.push({ start, end, text });
  }

  // I sottotitoli automatici ripetono la riga precedente: la tolgo.
  const segments: TranscriptSegment[] = [];
  let previous = "";
  for (const cue of cues) {
    let text = cue.text;
    if (text === previous) continue;
    if (previous && text.startsWith(`${previous} `)) text = text.slice(previous.length + 1).trim();
    if (!text) continue;
    segments.push({ ...cue, text });
    previous = cue.text;
  }
  return segments;
}

export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}
