import { NextResponse } from "next/server";
import { aiStatus } from "@/lib/ai-providers";
import { clipsStatus } from "@/lib/clips";
import { tiktokStatus } from "@/lib/tiktok";
import { isConfigured, readTokens } from "@/lib/youtube-auth";
import type { SocialStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  const [tiktok, tokens, clips] = await Promise.all([tiktokStatus(), readTokens(), clipsStatus()]);

  const status: SocialStatus = {
    youtube: {
      configured: isConfigured(),
      connected: Boolean(tokens),
      name: tokens?.channelTitle ?? null,
    },
    tiktok,
    ai: aiStatus(),
    clips,
  };

  return NextResponse.json(status);
}
