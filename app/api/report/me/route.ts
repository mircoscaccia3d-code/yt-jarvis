import { NextResponse } from "next/server";
import { buildReport, toSocialVideo } from "@/lib/report";
import { fetchUploadIds, fetchVideos } from "@/lib/youtube";
import { getAccessToken, readTokens } from "@/lib/youtube-auth";
import type { ScanReport } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type ChannelItem = {
  id?: string;
  snippet?: {
    title?: string;
    thumbnails?: { default?: { url?: string }; medium?: { url?: string } };
  };
  statistics?: { subscriberCount?: string; viewCount?: string; videoCount?: string };
  contentDetails?: { relatedPlaylists?: { uploads?: string } };
};

export async function GET() {
  try {
    const tokens = await readTokens();
    if (!tokens) {
      return NextResponse.json(
        { error: "YouTube non è collegato. Collegalo in Collegamenti." },
        { status: 400 },
      );
    }

    const access = await getAccessToken();
    const res = await fetch(
      "https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics,contentDetails&mine=true",
      { headers: { Authorization: `Bearer ${access}` }, cache: "no-store" },
    );
    if (res.status === 401 || res.status === 403) {
      return NextResponse.json(
        { error: "YouTube non ha accettato il permesso. Ricollega il canale in Collegamenti." },
        { status: 400 },
      );
    }
    if (!res.ok) throw new Error(`YouTube ha risposto ${res.status}.`);
    const data = (await res.json()) as { items?: ChannelItem[] };
    const item = data.items?.[0];
    if (!item?.id) throw new Error("Canale YouTube non trovato.");

    const title = item.snippet?.title ?? "Il tuo canale";
    const uploads = item.contentDetails?.relatedPlaylists?.uploads;
    const videos = uploads ? await fetchVideos(await fetchUploadIds(uploads, 50)) : [];
    const social = videos.map((video) => toSocialVideo(video, title));

    const report: ScanReport = buildReport({
      niche: title,
      sources: [{ platform: "youtube", label: "Gli ultimi video del canale", count: social.length }],
      videos: social,
      notes: [],
    });

    return NextResponse.json({
      channel: {
        id: item.id,
        title,
        thumbnail: item.snippet?.thumbnails?.medium?.url ?? item.snippet?.thumbnails?.default?.url ?? null,
        subscribers: Number(item.statistics?.subscriberCount ?? 0),
        views: Number(item.statistics?.viewCount ?? 0),
        videoCount: Number(item.statistics?.videoCount ?? 0),
        url: `https://www.youtube.com/channel/${item.id}`,
      },
      report,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Report non riuscito." },
      { status: 502 },
    );
  }
}
