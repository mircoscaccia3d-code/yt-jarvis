import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import {
  saveOAuthState,
  tiktokAuthUrl,
  tiktokConfigured,
  tiktokRedirect,
} from "@/lib/tiktok";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!tiktokConfigured()) {
    return NextResponse.redirect(new URL("/?tab=collegamenti&social=tiktok&result=setup", request.url));
  }

  const state = randomBytes(24).toString("hex");
  await saveOAuthState(state);
  return NextResponse.redirect(tiktokAuthUrl(tiktokRedirect(request), state));
}
