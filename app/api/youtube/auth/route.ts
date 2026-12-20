import { NextResponse } from "next/server";
import {
  buildAuthUrl,
  createState,
  isConfigured,
  redirectUri,
  requestOrigin,
} from "@/lib/youtube-auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const origin = requestOrigin(request);

  if (!isConfigured()) {
    return NextResponse.redirect(new URL("/?tab=collegamenti&social=youtube&result=setup", origin));
  }

  const state = createState();
  const response = NextResponse.redirect(buildAuthUrl(redirectUri(request), state));
  response.cookies.set("yt_oauth_state", state, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 600,
  });
  return response;
}
