import { NextResponse } from "next/server";
import {
  fetchChannelInfo,
  getAccessToken,
  isConfigured,
  readTokens,
  writeTokens,
} from "@/lib/youtube-auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const configured = isConfigured();
  const tokens = await readTokens();

  if (!tokens) {
    return NextResponse.json({ configured, connected: false, channelTitle: null });
  }

  let channelTitle = tokens.channelTitle ?? null;
  let channelId = tokens.channelId ?? null;

  try {
    const accessToken = await getAccessToken();
    if (!channelTitle) {
      const info = await fetchChannelInfo(accessToken);
      if (info) {
        channelTitle = info.title;
        channelId = info.id;
        const latest = await readTokens();
        if (latest) await writeTokens({ ...latest, channelTitle, channelId });
      }
    }
    return NextResponse.json({ configured, connected: true, channelTitle, channelId });
  } catch {
    return NextResponse.json({ configured, connected: false, channelTitle: null });
  }
}
