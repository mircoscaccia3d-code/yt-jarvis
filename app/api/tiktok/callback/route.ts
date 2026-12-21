import { NextRequest, NextResponse } from "next/server";
import {
  clearOAuthState,
  exchangeTikTokCode,
  readOAuthState,
  saveTikTokTokens,
  tiktokConfigured,
  tiktokRedirect,
} from "@/lib/tiktok";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const fail = async (reason: string) => {
    await clearOAuthState();
    return NextResponse.redirect(
      new URL(`/?tab=collegamenti&social=tiktok&result=${reason}`, url.origin),
    );
  };

  if (!tiktokConfigured()) return fail("setup");
  if (url.searchParams.get("error")) return fail("denied");

  const state = url.searchParams.get("state");
  const saved = await readOAuthState();
  if (!state || !saved || state !== saved.state) return fail("state");

  const code = url.searchParams.get("code");
  if (!code) return fail("missing");

  try {
    const tokens = await exchangeTikTokCode(code, tiktokRedirect(request), saved.verifier);
    await saveTikTokTokens(tokens);
    await clearOAuthState();
    const response = NextResponse.redirect(
      new URL("/?tab=collegamenti&social=tiktok&result=connected", url.origin),
    );
    return response;
  } catch {
    return fail("error");
  }
}
