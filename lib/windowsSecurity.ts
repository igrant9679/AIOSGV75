import { spawn } from "child_process";
import fs from "fs";
import path from "path";

/**
 * Windows Security for Claude, Daedalus and their tools (rule 76), run by scripts/windows-security-allow.ps1:
 *   - report: no administrator, changes nothing; every 6 hours from the scheduler, and after every change.
 *     Fleet → Setup shows each machine's Smart App Control / Controlled folder access state and blocked files.
 *   - allow: Controlled folder access allow-list, Defender skips the Daedalus folder, downloaded marks removed.
 *   - sac-off: switches Smart App Control off. Windows only lets it back on by resetting the PC, so the owner
 *     asks for it per machine after a warning that says so (Fleet → Setup), never in bulk.
 * Both changes need an administrator: Windows shows its approval prompt on THAT machine's screen and someone there
 * presses Yes. Nothing here can approve it, and the web front refuses /api/hub/setup changes (NO_CHANGES).
 * The result file holds states, counts and blocked file paths only.
 */
export interface WinSecState {
  at: number;
  mode: "report" | "allow" | "sac-off";
  /** Smart App Control: 0 off, 1 on, 2 evaluation; null = not reported (older Windows) */
  sac: 0 | 1 | 2 | null;
  /** Controlled folder access: 0 off, 1 on, 2 audit, 3/4 disk modes */
  cfa: number | null;
  done: string[];
  failed: string[];
  blocks: number;
  /** a log held more than the 200 events read, so every count is "at least" */
  capped?: boolean;
  blocked: { file: string; count: number; lastAt?: number }[];
  hints: string[];
}

const FILE = path.join(process.cwd(), "data", "windows-security.json");
const SCRIPT = path.join(process.cwd(), "scripts", "windows-security-allow.ps1");
const APPROVAL_WAIT_MS = 5 * 60_000;

export function readWinSec(): WinSecState | null {
  try {
    const s = JSON.parse(fs.readFileSync(FILE, "utf8").replace(/^﻿/, "")) as WinSecState;
    return typeof s?.at === "number" ? { ...s, done: s.done ?? [], failed: s.failed ?? [], blocked: s.blocked ?? [], hints: s.hints ?? [] } : null;
  } catch {
    return null;
  }
}

function ps(args: string[], timeoutMs: number, env?: NodeJS.ProcessEnv): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", ...args], { windowsHide: true, env: env ?? process.env });
    const t = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("error", (e) => {
      clearTimeout(t);
      resolve({ code: -1, out: e.message });
    });
    child.on("close", (code) => {
      clearTimeout(t);
      resolve({ code, out });
    });
  });
}

let reporting: Promise<WinSecState | null> | null = null;
/** Read the states and the last 7 days of blocks (no administrator, changes nothing). */
export function refreshWinSec(): Promise<WinSecState | null> {
  if (process.platform !== "win32" || !fs.existsSync(SCRIPT)) return Promise.resolve(null);
  reporting ??= ps(["-File", SCRIPT, "-ReportOnly", "-Quiet"], 90_000)
    .then(() => readWinSec())
    .finally(() => (reporting = null));
  return reporting;
}

const SAC = (v: WinSecState["sac"]) => (v === 0 ? "off" : v === 1 ? "on" : v === 2 ? "in evaluation" : "not reported");

/**
 * Run "allow" or "sac-off" as administrator on THIS machine: Windows asks on this screen. Waits up to 5 minutes for
 * someone to press Yes, then for the script's result. Returns a sentence for the job's reply.
 */
export async function runWinSecChange(kind: "allow" | "sac-off", label: string): Promise<string> {
  if (process.platform !== "win32") throw new Error("This is only for Windows machines.");
  if (!fs.existsSync(SCRIPT)) throw new Error("This copy of the app doesn't have the Windows Security script yet: update it first (Fleet, Versions).");
  const before = readWinSec()?.at ?? 0;
  // the path travels in the environment, so a space or quote in it can't break the command line
  const flags = kind === "sac-off" ? "'-Quiet','-SacOff'" : "'-Quiet'";
  const launch = await ps(
    ["-Command", `$ErrorActionPreference='Stop'; try { Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"' + $env:MC_WINSEC_SCRIPT + '"'),${flags}) } catch { Write-Output $_.Exception.Message; exit 1 }`],
    APPROVAL_WAIT_MS,
    { ...process.env, MC_WINSEC_SCRIPT: SCRIPT },
  );
  if (launch.code !== 0) {
    if (/cancel/i.test(launch.out)) throw new Error(`Windows' administrator prompt on ${label} was answered No, so nothing changed.`);
    if (launch.code === null) throw new Error(`Nobody answered Windows' administrator prompt on ${label} within 5 minutes, so nothing changed.`);
    throw new Error(`Couldn't ask Windows for administrator approval on ${label}: ${launch.out.trim().slice(0, 200)}`);
  }
  const until = Date.now() + 3 * 60_000;
  let s = readWinSec();
  while ((!s || s.at <= before || s.mode !== kind) && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 2000));
    s = readWinSec();
  }
  if (!s || s.at <= before || s.mode !== kind) throw new Error(`Approved on ${label}, but the script hasn't reported back within 3 minutes.`);
  const failed = s.failed.length ? ` Didn't work: ${s.failed.join("; ")}.` : "";
  if (kind === "sac-off") return `${s.done.join(". ") || "Nothing to do"} on ${label}. Smart App Control is now ${SAC(s.sac)}.${failed}`;
  return `On ${label}: ${s.done.join("; ")}.${failed} Smart App Control is ${SAC(s.sac)}${s.sac === 1 ? " (it still blocks unsigned files, which no allow-list can change)" : ""}.`;
}
