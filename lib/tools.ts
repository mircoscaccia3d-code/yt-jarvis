import { spawn } from "child_process";
import { promises as fs } from "fs";
import path from "path";

export const ROOT = process.cwd();
export const BIN_DIR = path.join(ROOT, "tools", "bin");
const IS_WINDOWS = process.platform === "win32";
export const FFMPEG = path.join(BIN_DIR, IS_WINDOWS ? "ffmpeg.exe" : "ffmpeg");
export const FFPROBE = path.join(BIN_DIR, IS_WINDOWS ? "ffprobe.exe" : "ffprobe");
export const YTDLP = path.join(BIN_DIR, IS_WINDOWS ? "yt-dlp.exe" : "yt-dlp");
export const VENV_PY = path.join(
  ROOT,
  "tools",
  "venv",
  IS_WINDOWS ? "Scripts" : "bin",
  IS_WINDOWS ? "python.exe" : "python",
);
export const WHISPER_SCRIPT = path.join(ROOT, "tools", "whisper_transcribe.py");
export const WHISPER_PIECES_SCRIPT = path.join(ROOT, "tools", "whisper_pieces.py");
export const MODELS_DIR = path.join(ROOT, "tools", "models");

export async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

export type RunOptions = {
  cwd?: string;
  timeoutMs?: number;
  onLine?: (line: string) => void;
  env?: Record<string, string | undefined>;
};

function tail(text: string, max = 500): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(clean.length - max) : clean;
}

/** Esegue un programma e aspetta che finisca. */
export function run(
  bin: string,
  args: string[],
  options: RunOptions = {},
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";
    let settled = false;
    let timer: NodeJS.Timeout | undefined;

    if (options.timeoutMs) {
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill();
        reject(new Error(`Tempo scaduto per ${path.basename(bin)}.`));
      }, options.timeoutMs);
    }

    const feed = (chunk: Buffer, isError: boolean) => {
      const text = chunk.toString("utf8");
      if (isError) stderr += text;
      else stdout += text;
      if (options.onLine) {
        for (const line of text.split(/\r?\n|\r/)) {
          const clean = line.trim();
          if (clean) options.onLine(clean);
        }
      }
    };

    child.stdout.on("data", (chunk: Buffer) => feed(chunk, false));
    child.stderr.on("data", (chunk: Buffer) => feed(chunk, true));

    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      reject(new Error(`Non riesco a eseguire ${path.basename(bin)}: ${error.message}`));
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const detail = tail(stderr) || tail(stdout) || `codice ${code}`;
        reject(new Error(`${path.basename(bin)}: ${detail}`));
      }
    });
  });
}
