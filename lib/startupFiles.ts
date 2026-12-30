/**
 * Rule 194: the files Daedalus needs to start, restart and update itself, put back from git when they go missing.
 *
 * Every 5 minutes the scheduler instance (rule 1) asks git which of STARTUP_FILES are deleted from this install
 * (`git ls-files --deleted`, so only files git has, and nothing is read from anywhere else) and puts them back with
 * `git checkout -- <file>`: the committed version of a file that isn't there, so nothing can be lost. It stands aside
 * while an update runs (the watchdog's pause file, git's index lock). A file put back 3 times in 24 hours is left
 * alone and said instead: something keeps removing it. data/startup-files.json keeps the history; Health's
 * "Startup files" check reads it, and the owner gets one Telegram message (when Health alerts are on) each time
 * files are put back or can't be. The decisions are pure: lib/startupFilesRules.ts, scripts/test-startup-files.mjs.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CHECK_EVERY_MS, missingFrom, newsAfter, restorePlan, STARTUP_FILES, trimRestores, type Restore, type StartupState } from "./startupFilesRules";
import { renameOver } from "./safeWrite";

const DIR = () => process.cwd();
const FILE = () => path.join(DIR(), "data", "startup-files.json");

export function startupFilesState(): StartupState | null {
  try {
    const s = JSON.parse(fs.readFileSync(FILE(), "utf8")) as StartupState;
    return { ...s, restores: Array.isArray(s.restores) ? s.restores : [] };
  } catch {
    return null;
  }
}

async function writeState(s: StartupState): Promise<void> {
  await fsp.mkdir(path.dirname(FILE()), { recursive: true });
  const tmp = `${FILE()}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(s, null, 2), "utf8");
  await renameOver(tmp, FILE());
}

function git(args: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-c", "core.quotePath=false", ...args],
      { cwd: DIR(), windowsHide: true, timeout: 60_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } },
      (e, out, err) => resolve({ code: e ? (typeof (e as { code?: unknown }).code === "number" ? ((e as { code: number }).code) : 1) : 0, out: String(out ?? ""), err: String(err ?? e?.message ?? "") }),
    );
  });
}

let last = 0;
let running = false;

/** Scheduler instance only. `force` skips the 5-minute wait (the first check after start). */
export async function startupFilesTick(force = false): Promise<void> {
  if (running || (!force && Date.now() - last < CHECK_EVERY_MS)) return;
  running = true;
  last = Date.now();
  try {
    await check();
  } finally {
    running = false;
  }
}

async function check(): Promise<void> {
  const dir = DIR();
  // an update is replacing files right now (rule 30): its own steps, not a loss
  if (fs.existsSync(path.join(dir, "data", "watchdog.pause")) || fs.existsSync(path.join(dir, ".git", "index.lock"))) return;
  const prev = startupFilesState() ?? { restores: [] };
  const now = Date.now();
  if (!fs.existsSync(path.join(dir, ".git"))) {
    await writeState({ ...prev, checkedAt: now, error: "not-git", missing: [], gaveUp: [] });
    return;
  }
  const ls = await git(["ls-files", "--deleted", "--", ...STARTUP_FILES]);
  if (ls.code !== 0) {
    await writeState({ ...prev, checkedAt: now, error: (ls.err.trim().split(/\r?\n/)[0] || `git exited ${ls.code}`).slice(0, 200) });
    return;
  }
  const missing = missingFrom(ls.out);
  const plan = restorePlan(missing, prev.restores, now);
  const records: Restore[] = [];
  if (plan.restore.length) {
    const r = await git(["checkout", "--", ...plan.restore]);
    for (const f of plan.restore) {
      const ok = fs.existsSync(path.join(dir, f));
      records.push({ file: f, at: Date.now(), ok, ...(ok ? {} : { error: (r.err.trim().split(/\r?\n/)[0] || "git couldn't write it").slice(0, 200) }) });
    }
  }
  const put = records.filter((r) => r.ok).map((r) => r.file);
  const failed = records.filter((r) => !r.ok).map((r) => r.file);
  const still = missing.filter((f) => !put.includes(f));
  const next: StartupState = { checkedAt: now, missing: still, gaveUp: plan.gaveUp, restores: trimRestores([...prev.restores, ...records], now), told: prev.told };
  const label = (await import("./cluster").then((m) => m.readConfig()).catch(() => null))?.label || os.hostname();
  const news = newsAfter(label, put, failed, plan.gaveUp, prev.told);
  if (!still.length && !put.length) next.told = undefined; // all well again: the next problem is news
  if (news) {
    next.told = news.key;
    const { serverEvent } = await import("./serverLog");
    serverEvent(`startup files: ${news.text}`);
    const health = await import("./health").then((m) => m.readHealthFile()).catch(() => null);
    if (health?.settings.telegram) await import("./telegram").then((m) => m.sendTelegram(`🩺 ${news.text}`, { url: "/command" })).catch(() => false);
  }
  await writeState(next);
}
