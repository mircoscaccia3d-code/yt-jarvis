import { NextRequest, NextResponse } from "next/server";
import {
  exchangeCode,
  fetchChannelInfo,
  isConfigured,
  redirectUri,
  requestOrigin,
  writeTokens,
} from "@/lib/youtube-auth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const origin = requestOrigin(request);

  const fail = (reason: string) => {
    const response = NextResponse.redirect(
      new URL(`/?tab=collegamenti&social=youtube&result=${reason}`, origin),
    );
    response.cookies.delete("yt_oauth_state");
    return response;
  };

  if (!isConfigured()) return fail("setup");
  if (url.searchParams.get("error")) return fail("denied");

  const state = url.searchParams.get("state");
  const cookieState = request.cookies.get("yt_oauth_state")?.value;
  if (!state || !cookieState || state !== cookieState) return fail("state");

  const code = url.searchParams.get("code");
  if (!code) return fail("missing");

  try {
    const tokens = await exchangeCode(code, redirectUri(request));
    const info = await fetchChannelInfo(tokens.access_token);
    await writeTokens({
      ...tokens,
      channelId: info?.id,
      channelTitle: info?.title,
    });

    const response = NextResponse.redirect(
      new URL("/?tab=collegamenti&social=youtube&result=connected", origin),
    );
    response.cookies.delete("yt_oauth_state");
    return response;
  } catch {
    return fail("error");
  }
}
