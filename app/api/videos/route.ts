import path from "path";
import { NextResponse } from "next/server";
import type { ClipJob } from "@/lib/clip-types";
import { DATA_DIR, readJson } from "@/lib/store";

export const dynamic = "force-dynamic";

type PublishedEntry = {
  key: string;
  status: "published" | "error" | "missing";
  jobId: string;
  clipIndex: number;
  title: string;
  videoId?: string;
  url?: string;
  privacy?: string;
  error?: string;
  at: string;
};

export async function GET() {
  const published = await readJson<{ entries?: PublishedEntry[] }>(
    path.join(DATA_DIR, "published.json"),
    { entries: [] },
  );
  const agent = await readJson<{ lastRunAt?: string | null }>(path.join(DATA_DIR, "agent.json"), {
    lastRunAt: null,
  });
  const jobsFile = await readJson<{ jobs?: ClipJob[] }>(path.join(DATA_DIR, "jobs.json"), { jobs: [] });
  const jobs = jobsFile.jobs ?? [];

  const entries = [...(published.entries ?? [])].reverse().map((entry) => {
    const job = jobs.find((item) => item.id === entry.jobId);
    const clip = job?.clips.find((item) => item.index === entry.clipIndex);
    return {
      ...entry,
      anime: clip?.anime ?? job?.anime ?? null,
      episode: clip?.episode ?? job?.episode ?? null,
      caption: clip?.caption ?? "",
      hashtags: clip?.hashtags ?? [],
      durationSec: clip?.durationSec ?? null,
      sourceTitle: job?.title ?? null,
      sourceUrl: job?.sourceUrl ?? null,
    };
  });

  return NextResponse.json({ entries, lastRunAt: agent.lastRunAt ?? null });
}
