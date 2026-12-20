import { NextResponse } from "next/server";
import { clearTikTokTokens } from "@/lib/tiktok";

export const dynamic = "force-dynamic";

export async function POST() {
  await clearTikTokTokens();
  return NextResponse.json({ ok: true });
}
