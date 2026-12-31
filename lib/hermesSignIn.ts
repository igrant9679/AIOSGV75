import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { cleanEnv } from "./runners";
import { forgetBots, hermesBots, readSignIns } from "./hermesBots";
import { SIGNIN_MINUTES, ULTRA_PROVIDER, googleAnswer, pageFrom, parseUltraStatus, signInOutcome, signInTarget, signInText, usesUltra, type BotSignIn, type GooglePage } from "./hermesSignInRules";
import { replaceFileSync } from "./safeWrite";

/**
 * How long each Google AI Ultra Bot's sign-in has left on THIS machine (rule 72). Google's plan sign-in lasts 7 days
 * and isn't renewed by itself; Daedalus asks Hermes's own CLI (rule 33), `hermes -p <bot> auth status google-ai-ultra`,
 * and keeps only the state and the hours left in data/hermes-signin.json: the report also names the Google account,
 * which is never kept, logged or shared. The machine's summary carries the result with its Bots (hermesBots), so
 * the Board, the Inbox and Work on every machine see it; Health on this machine says it too.
 *
 * Scheduler instance only (`hermesSignInTick`): every 3 hours, every hour once under 2 days are left.
 *
 * Rule 222: the owner can start the sign-in from Daedalus. `runSignIn` (setup action "hermes-signin") runs Hermes's own
 * `auth add google-ai-ultra --force-consent` here: Google's page opens on this machine's screen, or, for "/here", in the
 * browser that asked (lib/hermesSignInHere.ts), whose answer `giveAnswer` hands to Hermes on this machine's own address.
 * The approval is the owner's, at Google; Hermes checks the answer and keeps the sign-in. Daedalus never sees a token,
 * and neither the page's address nor Google's answer is stored or logged.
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

/** Ask Hermes about every Ultra Bot here now (or `only` one, keeping the others' records). Returns the new records. */
export async function checkSignIns(only?: string): Promise<Record<string, BotSignIn>> {
  const bots = hermesBots().filter((b) => !b.isDefault && usesUltra(b));
  const old = readSignIns();
  const now = Date.now();
  const next: Record<string, BotSignIn> = {};
  for (const b of bots) {
    if (only && b.name !== only) {
      if (old[b.name]) next[b.name] = old[b.name];
      continue;
    }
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
  replaceFileSync(FILE, JSON.stringify({ at: now, bots: next }, null, 2));
  forgetBots();
  return next;
}

// ─── signing in, when the owner asks for it (rule 222) ───

interface Run {
  page?: GooglePage;
  here: boolean;
  /** why it was ended from here, not by Hermes */
  stopped?: "again" | "time";
  answered?: boolean;
  stop: (why: "again" | "time") => void;
  done: Promise<{ ok: boolean; say: string }>;
}
// one per Bot, shared by the server's two copies of this file (the pages' and the background's)
const runs: Map<string, Run> = ((globalThis as { __mcHermesSignIns?: Map<string, Run> }).__mcHermesSignIns ??= new Map());

/** Hermes's own sign-in command, up to its end. Exported for the test with a stand-in for Hermes. */
export function startHermes(bot: string, here: boolean, onPage: (p: GooglePage) => void, bin = process.env.HERMES_BIN || "hermes", pre: string[] = []): { stop: () => void; end: Promise<{ code: number | null; out: string }> } {
  let out = "";
  let told = false;
  // Python holds back what it prints to a program until it ends, and the address must be read while it waits
  const env = { ...cleanEnv(), PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8" };
  const child = spawn(bin, [...pre, "-p", bot, "auth", "add", ULTRA_PROVIDER, "--force-consent", ...(here ? ["--no-browser"] : [])], { shell: false, cwd: os.homedir(), env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const read = (d: Buffer) => {
    if (out.length < 60_000) out += String(d);
    const p = told ? null : pageFrom(out);
    if (p) {
      told = true;
      onPage(p);
    }
  };
  child.stdout?.on("data", read);
  child.stderr?.on("data", read);
  const end = new Promise<{ code: number | null; out: string }>((resolve) => {
    child.on("error", (e) => resolve({ code: null, out: out || e.message }));
    child.on("close", (code) => resolve({ code, out }));
  });
  // hermes.exe starts Python as a second process: end both
  const stop = () => void import("./sessionActions").then((m) => m.killTree(child.pid)).catch(() => child.kill());
  return { stop, end };
}

/** Setup action "hermes-signin", on the machine that has the Bot. Returns what happened, in words, or throws them. */
export async function runSignIn(target: string, label: string, tell: (text: string) => void = () => {}): Promise<string> {
  const t = signInTarget(target);
  const b = t && hermesBots().find((x) => x.name === t.bot && !x.isDefault);
  if (!t || !b) throw new Error(`${label} has no such Hermes Bot.`);
  if (!usesUltra(b)) throw new Error(`Hermes · ${t.bot} on ${label} doesn't use Google AI Ultra, so it has no Google sign-in to renew.`);
  const before = runs.get(t.bot);
  before?.stop("again");
  await before?.done.catch(() => {});
  let stopped: Run["stopped"];
  const run: Run = { here: t.here, stop: () => {}, done: Promise.resolve({ ok: false, say: "" }) };
  tell("Asking Hermes for Google's page…");
  const h = startHermes(t.bot, t.here, (p) => {
    run.page = p;
    tell(t.here ? "Waiting for you to approve at Google, in the browser you pressed it in." : `Google's page is open on ${label}'s screen. Approve it there within ${SIGNIN_MINUTES} minutes.`);
  });
  run.stop = (why) => {
    stopped ??= why;
    h.stop();
  };
  const timer = setTimeout(() => run.stop("time"), (SIGNIN_MINUTES + 1) * 60_000);
  run.done = h.end.then(async (r) => {
    clearTimeout(timer);
    if (runs.get(t.bot) === run) run.page = undefined; // its port is closed
    const signedIn = !stopped && r.code === 0 && /signed in to/i.test(r.out);
    if (signedIn) tell("Google said yes. Checking with Hermes how long it lasts…");
    const after = signedIn ? (await checkSignIns(t.bot).catch(() => ({}) as Record<string, BotSignIn>))[t.bot] : undefined;
    if (signedIn) await import("./sessionShare").then((m) => m.shareNow()).catch(() => {});
    return signInOutcome({ bot: t.bot, machine: label, code: r.code, out: r.out, stopped, after, now: Date.now() });
  });
  runs.set(t.bot, run);
  const r = await run.done;
  if (runs.get(t.bot) === run) runs.delete(t.bot);
  if (!r.ok) throw new Error(r.say);
  return r.say;
}

/** The Google page a "/here" sign-in is waiting on, for the machine whose browser will open it. */
export function waitingPage(bot: string): GooglePage | null {
  const r = runs.get(bot);
  return r?.here && r.page && !r.answered ? r.page : null;
}

/** Google's answer, brought from the browser that opened the page: handed to Hermes, which checks it. Says how it ended. */
export async function giveAnswer(bot: string, q: Record<string, unknown>): Promise<{ ok: boolean; say: string }> {
  const r = runs.get(bot);
  if (!r?.here || !r.page || r.answered) throw new Error('That sign-in isn\'t waiting any more. Press "Sign in again".');
  const a = googleAnswer(q, r.page.state);
  if (!a) throw new Error("That isn't the answer to this sign-in.");
  r.answered = true;
  const { port, path: p } = r.page;
  await fetch(`http://127.0.0.1:${port}${p}?${new URLSearchParams(a)}`, { signal: AbortSignal.timeout(15_000) });
  const slow = new Promise<{ ok: boolean; say: string }>((res) => setTimeout(() => res({ ok: true, say: "Google's answer is with Hermes, which is still finishing. Daedalus shows how it ended." }), 75_000).unref?.());
  return Promise.race([r.done, slow]);
}

/** End a "/here" sign-in nobody can answer (the browser's machine couldn't listen for it). */
export function dropSignIn(bot: string): void {
  const r = runs.get(bot);
  if (r?.here) r.stop("again");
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
