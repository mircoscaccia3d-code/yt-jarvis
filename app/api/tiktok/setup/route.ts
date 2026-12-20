import { NextResponse } from "next/server";
import { promises as fs } from "fs";
import path from "path";

export const dynamic = "force-dynamic";

const ENV_FILE = path.join(process.cwd(), ".env.local");

function clean(value: unknown): string {
  return String(value ?? "").trim().replace(/[\s"'`]/g, "");
}

export async function POST(request: Request) {
  let body: { key?: string; secret?: string };
  try {
    body = (await request.json()) as { key?: string; secret?: string };
  } catch {
    return NextResponse.json({ error: "Richiesta non valida." }, { status: 400 });
  }

  const key = clean(body.key);
  const secret = clean(body.secret);
  if (!key || !secret) {
    return NextResponse.json(
      { error: "Incolla la Client Key e la Client Secret." },
      { status: 400 },
    );
  }

  let raw = "";
  try {
    raw = await fs.readFile(ENV_FILE, "utf8");
  } catch {
    raw = "";
  }

  const lines = raw
    .split(/\r?\n/)
    .filter((line) => !/^\s*(TIKTOK_CLIENT_KEY|TIKTOK_CLIENT_SECRET)\s*=/.test(line));
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
  lines.push(`TIKTOK_CLIENT_KEY=${key}`, `TIKTOK_CLIENT_SECRET=${secret}`, "");

  await fs.writeFile(ENV_FILE, lines.join("\n"), "utf8");
  process.env.TIKTOK_CLIENT_KEY = key;
  process.env.TIKTOK_CLIENT_SECRET = secret;

  return NextResponse.json({ ok: true });
}
