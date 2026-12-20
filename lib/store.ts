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
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), "utf8");
  await fs.rename(tmp, file);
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
