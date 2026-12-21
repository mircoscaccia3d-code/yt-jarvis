import { promises as fs } from "fs";
import path from "path";

export const DATA_DIR = path.join(process.cwd(), "data");
export const CLIPS_DIR = path.join(DATA_DIR, "clips");
export const WORK_DIR = path.join(DATA_DIR, "work");
export const UPLOADS_DIR = path.join(DATA_DIR, "uploads");

export async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

export async function writeJson(file: string, data: unknown): Promise<void> {
  await ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  const text = JSON.stringify(data, null, 2);
  await fs.writeFile(tmp, text, "utf8");
  // Su chiavetta USB il file puo' essere occupato per un attimo (sito aperto,
  // antivirus): riprovo la sostituzione invece di far cadere l'agente.
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      await fs.rename(tmp, file);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES") throw error;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  // Ultimo tentativo: scrivo direttamente il file.
  await fs.writeFile(file, text, "utf8");
  await fs.rm(tmp, { force: true });
}

type LockGlobal = { __jarvisLocks?: Map<string, Promise<void>> };
const g = globalThis as unknown as LockGlobal;

/** Esegue una modifica alla volta sullo stesso file. */
export async function withFileLock<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const locks = (g.__jarvisLocks ??= new Map());
  const previous = locks.get(file) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  locks.set(
    file,
    previous.then(() => current),
  );
  await previous;
  try {
    return await fn();
  } finally {
    release();
  }
}
