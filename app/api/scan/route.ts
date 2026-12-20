import { NextResponse } from "next/server";
import { fetchTikTokVideos, readTikTokTokens } from "@/lib/tiktok";
import { buildReport, toSocialVideo } from "@/lib/report";
import { scanChannel, searchVideos } from "@/lib/youtube";
import type { ScanSource, SocialVideo } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function message(error: unknown): string {
  return error instanceof Error ? error.message : "Errore sconosciuto.";
}

export async function POST(request: Request) {
  let body: {
    niche?: string;
    references?: string[] | string;
    tiktok?: boolean;
  };

  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Richiesta non valida." }, { status: 400 });
  }

  const niche = String(body.niche ?? "").trim();
  if (!niche) {
    return NextResponse.json({ error: "Scrivi la nicchia da analizzare." }, { status: 400 });
  }

  const references = (Array.isArray(body.references) ? body.references : String(body.references ?? "").split(/[\n,]+/))
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 3);

  const videos: SocialVideo[] = [];
  const sources: ScanSource[] = [];
  const notes: string[] = [];

  const youtubeJob = (async () => {
    const label = references.length ? references.join(", ") : `Ricerca "${niche}"`;
    try {
      if (references.length > 0) {
        for (const reference of references) {
          const result = await scanChannel(reference, 60);
          const mapped = result.videos.map((video) => toSocialVideo(video, result.channel.title));
          videos.push(...mapped);
          sources.push({
            platform: "youtube",
            label: result.channel.title,
            count: mapped.length,
          });
        }
      } else {
        const found = await searchVideos(niche, 25);
        const mapped = found.map((video) => toSocialVideo(video));
        videos.push(...mapped);
        sources.push({ platform: "youtube", label, count: mapped.length });
      }
    } catch (error) {
      const text = message(error);
      notes.push(`YouTube: ${text}`);
      sources.push({ platform: "youtube", label, count: 0, note: text });
    }
  })();

  const tiktokJob = (async () => {
    if (!body.tiktok) return;
    const tokens = await readTikTokTokens();
    if (!tokens) {
      notes.push("TikTok non è collegato.");
      return;
    }
    try {
      const found = await fetchTikTokVideos();
      videos.push(...found);
      sources.push({ platform: "tiktok", label: tokens.display_name ?? "TikTok", count: found.length });
    } catch (error) {
      const text = message(error);
      notes.push(`TikTok: ${text}`);
      sources.push({
        platform: "tiktok",
        label: tokens.display_name ?? "TikTok",
        count: 0,
        note: text,
      });
    }
  })();

  await Promise.all([youtubeJob, tiktokJob]);

  return NextResponse.json({
    report: buildReport({ niche, sources, videos, notes }),
  });
}
