/**
 * Wan AI (create.wan.video): accesso con l'account Google salvato sul computer (non sulla chiavetta).
 * - Ogni giorno visita il sito e riscuote il bonus giornaliero, legge il saldo crediti.
 * - Nei giorni festivi (sabato, domenica e festivita' italiane) genera un video con Wan 3.0,
 *   se i crediti bastano (un video Wan 3.0 da 5 secondi costa 15 crediti).
 * La sessione (cookie) e' in %LOCALAPPDATA%/jarvis-wan-profile/session.json.
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright-core";

export const WAN_VIDEO_CREDITS = 15;

export const WAN_PROFILE_DIR = path.join(process.env.LOCALAPPDATA || os.homedir(), "jarvis-wan-profile");
const SESSION_FILE = path.join(WAN_PROFILE_DIR, "session.json");

const WAN_URL = "https://create.wan.video/";
const STATE_FILE = path.join(process.cwd(), "data", "wan.json");

export type WanState = {
  history: { at: string; credits: number | null }[];
  lastGenerationAt?: string | null;
};

export async function wanSessionExists(): Promise<boolean> {
  try {
    await fs.access(SESSION_FILE);
    return true;
  } catch {
    return false;
  }
}

/** Sabato, domenica o festivita' nazionale italiana (data locale del computer). */
export function isWeekendOrHoliday(date: Date = new Date()): boolean {
  const day = date.getDay();
  if (day === 0 || day === 6) return true;
  const mmdd = `${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  return ["01-01", "01-06", "04-25", "05-01", "06-02", "08-15", "11-01", "12-08", "12-25", "12-26"].includes(mmdd);
}

export function dayKind(date: Date = new Date()): "festivo" | "feriale" {
  return isWeekendOrHoliday(date) ? "festivo" : "feriale";
}

type WanBrowser = { ctx: BrowserContext; page: Page; close: () => Promise<void> };

async function openWan(headless = true): Promise<WanBrowser> {
  const saved = JSON.parse(await fs.readFile(SESSION_FILE, "utf8").catch(() => "{}")) as {
    cookies?: Parameters<BrowserContext["addCookies"]>[0];
  };
  const ctx = await chromium.launchPersistentContext(WAN_PROFILE_DIR, {
    channel: "chrome",
    headless,
    viewport: { width: 1440, height: 900 },
  });
  if (Array.isArray(saved.cookies) && saved.cookies.length > 0) await ctx.addCookies(saved.cookies);
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto(WAN_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(8000);
  // chiude il popup "Understood" se c'e'
  const understood = page.getByRole("button", { name: /understood/i }).first();
  if (await understood.count().catch(() => 0)) {
    await understood.click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(800);
  }
  return { ctx, page, close: () => ctx.close().catch(() => {}) };
}

async function isLoggedIn(page: Page): Promise<boolean> {
  return page
    .evaluate(() => {
      const vis = (el: Element) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
      };
      const loginBtn = Array.from(document.querySelectorAll("button")).filter(vis).some((b) => /^(log|sign) ?in$/i.test((b as HTMLElement).innerText.trim()));
      const body = document.body.innerText || "";
      return !loginBtn && /Explore|Generate/i.test(body);
    })
    .catch(() => false);
}

/** Legge il saldo crediti dal numero in alto a destra nell'header. */
async function readCredits(page: Page): Promise<number | null> {
  return page
    .evaluate(() => {
      const els = Array.from(document.querySelectorAll("div, span, button")).filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.y < 60 && r.x > 1150 && r.width < 120 && /^\d+$/.test((el as HTMLElement).innerText.trim());
      });
      const el = els[0] as HTMLElement | undefined;
      if (!el) return null;
      const n = Number(el.innerText.trim());
      return Number.isFinite(n) ? n : null;
    })
    .catch(() => null);
}

async function saveSession(ctx: BrowserContext): Promise<void> {
  try {
    const state = await ctx.storageState();
    await fs.mkdir(WAN_PROFILE_DIR, { recursive: true });
    await fs.writeFile(SESSION_FILE, JSON.stringify(state, null, 2));
  } catch {
    // la sessione resta comunque nel profilo
  }
}

async function readState(): Promise<WanState> {
  try {
    return JSON.parse(await fs.readFile(STATE_FILE, "utf8")) as WanState;
  } catch {
    return { history: [], lastGenerationAt: null };
  }
}

async function writeState(state: WanState): Promise<void> {
  await fs.mkdir(path.dirname(STATE_FILE), { recursive: true });
  await fs.writeFile(STATE_FILE, JSON.stringify(state, null, 2));
}

export type WanDailyResult = { ok: boolean; credits: number | null; error?: string };

/**
 * Accesso giornaliero a Wan: entra nel sito (questo riscuote il bonus giornaliero),
 * legge il saldo e lo salva nello storico data/wan.json.
 */
export async function wanDailyClaim(): Promise<WanDailyResult> {
  if (!(await wanSessionExists())) return { ok: false, credits: null, error: "Wan non collegato (esegui collega-wan.cmd)." };
  let wan: WanBrowser | null = null;
  try {
    wan = await openWan(true);
    if (!(await isLoggedIn(wan.page))) return { ok: false, credits: null, error: "Sessione Wan scaduta (rifai il login con collega-wan.cmd)." };
    // Il bonus giornaliero viene riscosso dal sito all'apertura; aspetto un attimo e rileggo il saldo.
    await wan.page.waitForTimeout(2000);
    const credits = await readCredits(wan.page);
    await saveSession(wan.ctx);
    const state = await readState();
    state.history = [...(state.history ?? []), { at: new Date().toISOString(), credits }].slice(-60);
    await writeState(state);
    return { ok: true, credits };
  } catch (error) {
    return { ok: false, credits: null, error: error instanceof Error ? error.message : String(error) };
  } finally {
    await wan?.close();
  }
}

export type WanVideoResult = { ok: true; file: string } | { ok: false; error: string };

/**
 * Genera un video con Wan 3.0 (5s, 720P) dal prompt dato e lo salva in outFile.
 * Usa il browser automatico con la sessione salvata. Costa 15 crediti.
 */
export async function generateWanVideo(prompt: string, outFile: string, timeoutMs = 8 * 60 * 1000): Promise<WanVideoResult> {
  if (!(await wanSessionExists())) return { ok: false, error: "Wan non collegato (esegui collega-wan.cmd)." };
  let wan: WanBrowser | null = null;
  try {
    wan = await openWan(true);
    const { page } = wan;
    if (!(await isLoggedIn(page))) return { ok: false, error: "Sessione Wan scaduta (rifai il login con collega-wan.cmd)." };

    const credits = await readCredits(page);
    if (credits !== null && credits < WAN_VIDEO_CREDITS) {
      return { ok: false, error: `Crediti Wan insufficienti: ${credits}/${WAN_VIDEO_CREDITS}.` };
    }

    // Scrivo il prompt nel riquadro della casella Wan.
    const box = page.locator("[contenteditable=true]").first();
    await box.evaluate((el) => el.focus());
    await page.keyboard.press("Control+A").catch(() => {});
    await page.keyboard.press("Backspace").catch(() => {});
    await page.keyboard.type(prompt.slice(0, 1800));
    await page.waitForTimeout(1200);

    // Raccolgo eventuali URL video dalle risposte API o dalla pagina.
    const found = new Set<string>();
    const scan = () => {
      for (const m of JSON.stringify(apiBodies).matchAll(/https?:\/\/[^"'\s\\]+\.(?:mp4|mov|webm)[^"'\s\\]*/g)) {
        found.add(m[0].replace(/\\u002F/g, "/").replace(/\\\//g, "/"));
      }
    };
    const apiBodies: unknown[] = [];
    page.on("response", async (r) => {
      try {
        if (/\/wanx\/api\//.test(r.url()) && r.request().method() !== "GET" && !/model\/v2\/list|progress\/count|noticeMessage|config\/list|square|dailySign/.test(r.url())) {
          apiBodies.push(await r.json().catch(() => r.text()));
        }
      } catch {
        // ignoro
      }
    });

    // Clic sul pulsante di invio (OkButton con il numero dei crediti).
    const pt = await page.evaluate(() => {
      const el = document.querySelector("[class*='OkButton']");
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    if (!pt) return { ok: false, error: "Pulsante di invio Wan non trovato." };
    await page.mouse.click(pt.x, pt.y);

    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      await page.waitForTimeout(5000);
      const bodyText = await page.evaluate(() => document.body.innerText || "").catch(() => "");
      if (/not sufficient|insufficient|ottieni|Top up/i.test(bodyText) && Date.now() - start < 30000) {
        return { ok: false, error: "Crediti Wan insufficienti." };
      }
      if (/fail|not passed|violat|error/i.test(bodyText.slice(0, 400)) && apiBodies.length > 0) {
        const last = JSON.stringify(apiBodies[apiBodies.length - 1]);
        if (/fail|error/i.test(last) && !/\.mp4|\.mov|\.webm/.test(last)) {
          return { ok: false, error: "Wan non ha accettato la richiesta." };
        }
      }
      scan();
      if (found.size === 0) {
        const srcs = await page.evaluate(() =>
          Array.from(document.querySelectorAll("video"))
            .map((v) => (v as HTMLVideoElement).currentSrc || (v as HTMLVideoElement).src || v.querySelector("source")?.getAttribute("src") || "")
            .filter((u) => /^https?:/.test(u)),
        );
        for (const u of srcs) found.add(u);
      }
      if (found.size > 0) break;
    }
    if (found.size === 0) return { ok: false, error: "Il video Wan non e' comparso entro il tempo massimo." };

    const url = [...found][0];
    const res = await page.request.get(url);
    if (!res.ok()) return { ok: false, error: `Download del video Wan non riuscito (HTTP ${res.status()}).` };
    const buf = Buffer.from(await res.body());
    await fs.mkdir(path.dirname(outFile), { recursive: true });
    await fs.writeFile(outFile, buf);
    await saveSession(wan.ctx);
    const state = await readState();
    state.lastGenerationAt = new Date().toISOString();
    await writeState(state);
    return { ok: true, file: outFile };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    await wan?.close();
  }
}
