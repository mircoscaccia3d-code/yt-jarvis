import { NextResponse } from "next/server";
import { createJob, listJobs } from "@/lib/clips";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ jobs: await listJobs() });
}

export async function POST(request: Request) {
  let body: {
    url?: string;
    clips?: number;
    anime?: string;
    episode?: number;
    subtitles?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Richiesta non valida." }, { status: 400 });
  }

  try {
    const job = await createJob({
      url: String(body.url ?? ""),
      clips: Number(body.clips ?? 3),
      anime: body.anime ? String(body.anime) : null,
      episode: body.episode ? Number(body.episode) : null,
      subtitles: Boolean(body.subtitles),
    });
    return NextResponse.json({ job });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Non riesco ad avviare l'edit." },
      { status: 400 },
    );
  }
}
