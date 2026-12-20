import { NextResponse } from "next/server";
import { addChannel, listChannels, removeChannel, setAutoClip } from "@/lib/channels";

export const dynamic = "force-dynamic";

function message(error: unknown): string {
  return error instanceof Error ? error.message : "Errore sconosciuto.";
}

export async function GET() {
  return NextResponse.json({ channels: await listChannels() });
}

export async function POST(request: Request) {
  let body: { input?: string; autoClip?: boolean };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Richiesta non valida." }, { status: 400 });
  }

  try {
    const channel = await addChannel(String(body.input ?? ""), Boolean(body.autoClip));
    return NextResponse.json({ channel });
  } catch (error) {
    return NextResponse.json({ error: message(error) }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  let body: { id?: string; autoClip?: boolean };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Richiesta non valida." }, { status: 400 });
  }

  try {
    const channel = await setAutoClip(String(body.id ?? ""), Boolean(body.autoClip));
    return NextResponse.json({ channel });
  } catch (error) {
    return NextResponse.json({ error: message(error) }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!id) return NextResponse.json({ error: "Canale mancante." }, { status: 400 });
  await removeChannel(id);
  return NextResponse.json({ ok: true });
}
