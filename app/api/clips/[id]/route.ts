import { NextResponse } from "next/server";
import { getJob, removeJob } from "@/lib/clips";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const job = await getJob(id);
  if (!job) return NextResponse.json({ error: "Lavoro non trovato." }, { status: 404 });
  return NextResponse.json({ job });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await removeJob(id);
  return NextResponse.json({ ok: true });
}
