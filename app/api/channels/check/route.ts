import { NextResponse } from "next/server";
import { checkChannels } from "@/lib/channels";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST() {
  try {
    const results = await checkChannels();
    return NextResponse.json({ results });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Controllo non riuscito." },
      { status: 500 },
    );
  }
}
