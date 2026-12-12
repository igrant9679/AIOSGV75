import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { cleanEnv } from "./runners";
import { forgetBots, hermesBots, readSignIns } from "./hermesBots";
import { ULTRA_PROVIDER, parseUltraStatus, signInText, usesUltra, type BotSignIn } from "./hermesSignInRules";

/**
 * How long each Google AI Ultra Bot's sign-in has left on THIS machine (rule 72). Google's plan sign-in lasts 7 days
 * and isn't renewed by itself; Daedalus asks Hermes's own CLI (rule 33), `hermes -p <bot> auth status google-ai-ultra`,
 * and keeps only the state and the hours left in data/hermes-signin.json: the report also names the Google account,
 * which is never kept, logged or shared. The machine's summary carries the result with its Bots (hermesBots), so
 * the Board, the Inbox and Work on every machine see it; Health on this machine says it too.
 *
 * Scheduler instance only (`hermesSignInTick`): every 3 hours, every hour once under 2 days are left. Nothing here
 * signs in: that is the owner's, at the machine.
 */

const FILE = path.join(process.cwd(), "data", "hermes-signin.json");
const EVERY_MS = 3 * 3_600_000;
const SOON_EVERY_MS = 3_600_000;
const TIMEOUT_MS = 60_000;

let busy = false;
let lastRun = 0;

function ask(bot: string): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    let out = "";
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(process.env.HERMES_BIN || "hermes", ["-p", bot, "auth", "status", ULTRA_PROVIDER], { shell: false, cwd: os.homedir(), env: cleanEnv(), windowsHide: true });
    } catch {
      resolve({ code: null, out: "" });
      return;
    }
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
    child.stdout?.on("data", (d) => (out += String(d)));
    child.stderr?.on("data", (d) => (out += String(d)));
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ code: null, out });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out: out.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "") });
    });
  });
}

/** Ask Hermes about every Ultra Bot here now. Returns the new records. */
export async function checkSignIns(): Promise<Record<string, BotSignIn>> {
  const bots = hermesBots().filter((b) => !b.isDefault && usesUltra(b));
  const old = readSignIns();
  const now = Date.now();
  const next: Record<string, BotSignIn> = {};
  for (const b of bots) {
    const r = await ask(b.name);
    const p = parseUltraStatus(r.out);
    // a Hermes that couldn't be asked (busy, timed out) keeps the last answer rather than turning into "unknown"
    if (p.state === "unknown" && old[b.name]) {
      next[b.name] = old[b.name];
      continue;
    }
    const prev = old[b.name];
    const since = prev && prev.state === p.state && prev.since ? prev.since : now;
    next[b.name] = { state: p.state, at: now, since, ...(typeof p.hoursLeft === "number" ? { hoursLeft: p.hoursLeft } : {}) };
  }
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify({ at: now, bots: next }, null, 2));
  forgetBots();
  return next;
}

/** Scheduler tick (every 10 minutes): decides whether a check is due. */
export async function hermesSignInTick(force = false): Promise<void> {
  if (busy) return;
  const bots = hermesBots().filter((b) => !b.isDefault && usesUltra(b));
  if (!bots.length) return;
  const recs = readSignIns();
  const now = Date.now();
  const soon = bots.some((b) => {
    const s = recs[b.name];
    return !s || s.state !== "ok" || (typeof s.hoursLeft === "number" && s.hoursLeft - (now - s.at) / 3_600_000 < 72);
  });
  const newest = Math.max(lastRun, ...Object.values(recs).map((s) => s.at));
  if (!force && now - newest < (soon ? SOON_EVERY_MS : EVERY_MS)) return;
  busy = true;
  lastRun = now;
  try {
    await checkSignIns();
    // carry the new state to the other machines with the next summary
    await import("./sessionShare").then((m) => m.shareNow()).catch(() => {});
  } finally {
    busy = false;
  }
}

/** Health: one line per Ultra Bot on this machine. null when there are none. */
export function signInHealth(label: string): { level: "ok" | "info" | "warn" | "fail"; detail: string; fix?: string } | null {
  const bots = hermesBots().filter((b) => !b.isDefault && usesUltra(b));
  if (!bots.length) return null;
  const now = Date.now();
  const bad: { level: "warn" | "fail"; text: string; fix: string }[] = [];
  const good: string[] = [];
  for (const b of bots) {
    const t = signInText(b.name, label, b.signIn, now);
    if (t) bad.push({ level: t.level, text: t.title, fix: t.body });
    else if (!b.signIn || b.signIn.state === "unknown") good.push(`Hermes · ${b.name}: not checked yet`);
    else good.push(`Hermes · ${b.name}: signed in${typeof b.signIn.hoursLeft === "number" ? `, ${Math.floor(Math.max(0, b.signIn.hoursLeft - (now - b.signIn.at) / 3_600_000) / 24)} days left` : ""}`);
  }
  if (bad.length) {
    const level = bad.some((x) => x.level === "fail") ? "fail" : "warn";
    return { level, detail: [...bad.map((x) => x.text), ...good].join(". ") + ".", fix: bad[0].fix };
  }
  const unchecked = bots.every((b) => !b.signIn || b.signIn.state === "unknown");
  return { level: unchecked ? "info" : "ok", detail: `${good.join(". ")}. Google's sign-in lasts 7 days; you're told 2 days before it ends.` };
}
