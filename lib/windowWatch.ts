import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { cleanEnv } from "./runners";
import { cleanLook, cleanReport, cleanSeconds, lookSay, storedWatch, verdict, watchPhase, type Verdict, type WatchLook, type WatchState } from "./windowWatchRules";
import { replaceFileSync } from "./safeWrite";

/**
 * Fleet -> "Windows popping up?" (rule 89). Runs scripts/window-watch.ps1 on THIS machine for a few minutes and
 * keeps what it found in data/window-watch.json: every window that appeared, and for terminal windows and
 * message boxes the programs that started at that moment. It reads; it changes nothing on the machine.
 * `lookNow` says at once which boxes are on screen (rule 252).
 *
 * The state is a file because the route that starts a recording and the route that reads it may be different
 * module instances (rule 1). The script is a direct child of the server, so a restart ends it: a recording whose
 * time has passed without a result reads as "didn't finish" (`watchPhase`), never as still running.
 * The report holds program names and the first 110 characters of command lines: it stays in data/ on the
 * machine, is never put in the vault, and is shown to the owner only (the route checks).
 */

const dataDir = () => path.join(process.cwd(), "data");
const STATE = () => path.join(dataDir(), "window-watch.json");
const RESULT = () => path.join(dataDir(), "window-watch-result.json");

export function readWatch(): WatchState {
  try {
    return storedWatch(JSON.parse(fs.readFileSync(STATE(), "utf8")));
  } catch {
    return {};
  }
}

function writeWatch(s: WatchState): void {
  try {
    fs.mkdirSync(dataDir(), { recursive: true });
    replaceFileSync(STATE(), JSON.stringify(s, null, 2));
  } catch {
    /* the next read says "idle": nothing is lost but this result */
  }
}

export interface WatchView extends WatchState {
  host: string;
  /** the recorder is a Windows script */
  supported: boolean;
  phase: ReturnType<typeof watchPhase>;
  verdict?: Verdict;
}

/** This machine's recording: none yet, running, or what the last one found. */
export function watchView(): WatchView {
  const s = readWatch();
  const phase = watchPhase(s, Date.now());
  return { ...s, host: os.hostname(), supported: process.platform === "win32", phase, verdict: phase === "done" && s.report ? verdict(s.report) : undefined };
}

const script = () => path.join(process.cwd(), "scripts", "window-watch.ps1");
const powershell = () => path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const psArgs = (...more: string[]) => ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script(), ...more];

/** What is on this machine's screen now, and the same in words (rule 252). */
export interface ScreenLook {
  host: string;
  look: WatchLook;
  say: ReturnType<typeof lookSay>;
}

/** The look under way, so that several people asking at once start one script. Never the answer: it is read fresh. */
let looking: Promise<ScreenLook> | null = null;

/**
 * Which boxes are on this machine's screen at this moment, and whose they are (rule 252): the same script with
 * -Look, a second or two. It reads names, sizes and places, never what is in a window, and nothing of it is kept:
 * the file it writes is deleted as soon as it is read.
 */
export function lookNow(): Promise<ScreenLook> {
  return (looking ??= runLook().finally(() => (looking = null)));
}

async function runLook(): Promise<ScreenLook> {
  if (process.platform !== "win32") throw new Error("Looking at the screen's windows is a Windows script; this machine isn't Windows.");
  if (!fs.existsSync(script()) || !fs.existsSync(powershell())) throw new Error("The recorder script isn't on this machine (it needs the newer Daedalus).");
  const out = path.join(dataDir(), `window-look-${process.pid}.json`);
  fs.mkdirSync(dataDir(), { recursive: true });
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      const child = spawn(powershell(), psArgs("-Look", "-Json", out), { cwd: process.cwd(), stdio: "ignore", windowsHide: true, env: cleanEnv() });
      const late = setTimeout(() => child.kill(), 40_000);
      child.on("error", (e) => (clearTimeout(late), reject(new Error(`The look couldn't start: ${e.message}`))));
      child.on("exit", (c) => (clearTimeout(late), resolve(c)));
    });
    if (!fs.existsSync(out)) throw new Error(code === null ? "The machine was too busy to answer within 40 seconds. Try again." : `The look ended without an answer (exit code ${code}). Windows may have blocked the script.`);
    const look = cleanLook(JSON.parse(fs.readFileSync(out, "utf8").replace(/^\uFEFF/, "")));
    if (!look) throw new Error("The look ended without a readable answer.");
    return { host: os.hostname(), look, say: lookSay(look) };
  } finally {
    fs.rmSync(out, { force: true });
  }
}

/**
 * Start a recording here. One at a time. `by` is who asked ("here", or another machine's name), kept with the
 * result. Returns at once; the result arrives in the state file when the script ends.
 */
export function startWatch(secondsAsked: unknown, by: string): { ok: boolean; error?: string; view: WatchView } {
  if (process.platform !== "win32") return { ok: false, error: "The window recorder is a Windows script; this machine isn't Windows.", view: watchView() };
  if (watchPhase(readWatch(), Date.now()) === "running") return { ok: false, error: "A recording is already running on this machine. Its result shows when it ends.", view: watchView() };
  if (!fs.existsSync(script()) || !fs.existsSync(powershell())) return { ok: false, error: "The recorder script isn't on this machine (it needs the newer Daedalus).", view: watchView() };
  const seconds = cleanSeconds(secondsAsked);
  const state: WatchState = { startedAt: Date.now(), seconds, by: by.replace(/[^\w .()-]/g, "").slice(0, 60) || "here" };
  try {
    fs.rmSync(RESULT(), { force: true });
  } catch {
    /* an old result is overwritten by the script anyway */
  }
  writeWatch(state);
  // Not detached: the script shares the server's console, which has no window, so the recorder itself opens none.
  const child = spawn(powershell(), psArgs("-Seconds", String(seconds), "-Json", RESULT()), { cwd: process.cwd(), stdio: "ignore", windowsHide: true, env: cleanEnv() });
  const fail = (error: string) => writeWatch({ ...state, finishedAt: Date.now(), error });
  const late = setTimeout(() => child.kill(), (seconds + 90) * 1000);
  child.on("error", (e) => {
    clearTimeout(late);
    fail(`The recorder couldn't start: ${e.message}`);
  });
  child.on("exit", (code) => {
    clearTimeout(late);
    try {
      const report = cleanReport(JSON.parse(fs.readFileSync(RESULT(), "utf8").replace(/^\uFEFF/, "")));
      if (!report) return fail("The recorder ended without a readable result.");
      writeWatch({ ...state, finishedAt: Date.now(), report });
    } catch {
      fail(code === 0 ? "The recorder ended without a result." : `The recorder stopped early (exit code ${code ?? "none"}). Windows may have blocked the script.`);
    }
  });
  return { ok: true, view: watchView() };
}
