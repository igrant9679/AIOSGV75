import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";

/**
 * Setup steps that used to be manual on every machine (the owner, 2026-11-30: "make the Daedalus Claude desktop
 * install, firewall rule and any other manual steps part of the install/update").
 *
 *  - Without an administrator: once per build (so after every install and update), the scheduler instance makes
 *    sure the Daedalus panel is installed in the Claude app (rule 58, through Claude's own CLI), unless the owner
 *    took it off here (Fleet -> Setup -> panel off), which is remembered.
 *  - With an administrator: the firewall rule for the LAN link and the clock (scripts/admin-fixes.ps1). An
 *    update runs unattended and can't approve Windows' prompt, so Health offers one button that asks for it on
 *    the machine itself (`launchAdminFixes`); the installer's Auto-start step runs the same script.
 */
const DATA = path.join(process.cwd(), "data");
const FILE = path.join(DATA, "upkeep.json");
const ADMIN_RESULT = path.join(DATA, "admin-fixes.json");

interface UpkeepState {
  /** the build the panel check last ran for */
  commit?: string;
  at?: number;
  /** what happened with the panel that time */
  panel?: string;
  /** the owner took the panel off on this machine: don't put it back */
  panelOff?: boolean;
}

function read(): UpkeepState {
  try {
    return JSON.parse(fs.readFileSync(FILE, "utf8")) as UpkeepState;
  } catch {
    return {};
  }
}
function write(s: UpkeepState): void {
  try {
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(s, null, 2), "utf8");
  } catch {
    /* not writable: it runs again next start */
  }
}

/** Fleet -> Setup's panel on / off: remember the owner's choice, so upkeep follows it. */
export function setPanelChoice(on: boolean): void {
  write({ ...read(), panelOff: !on });
}

/** Is the panel installed in the Claude app for this Windows user? (Claude's own record of plugins) */
export function panelInstalled(): boolean {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(os.homedir(), ".claude", "plugins", "installed_plugins.json"), "utf8")) as { plugins?: Record<string, unknown> };
    return Boolean((j.plugins ?? (j as Record<string, unknown>))["daedalus@daedalus-local"]);
  } catch {
    return false;
  }
}

/** Once per build, from the scheduler instance a little after start. */
export async function upkeepTick(): Promise<void> {
  const { buildInfo } = await import("./selfUpdate");
  const commit = buildInfo()?.commit ?? "unstamped";
  const s = read();
  if (s.commit === commit) return;
  let panel: string;
  if (s.panelOff) panel = "left off (taken off on this machine)";
  else if (panelInstalled()) panel = "already installed";
  else if (!fs.existsSync(path.join(process.cwd(), "claude-mods", "daedalus"))) panel = "not in this copy of the app";
  else {
    try {
      const { applySetupAction } = await import("./machineSetup");
      await applySetupAction("panel-on", "daedalus");
      panel = "installed";
    } catch (e) {
      panel = `couldn't install: ${(e as Error).message.replace(/\s+/g, " ").slice(0, 160)}`;
    }
  }
  write({ ...read(), commit, at: Date.now(), panel });
  if (panel === "installed") console.log("[mission-control] upkeep: installed the Daedalus panel in the Claude app");
}

export function upkeepState(): UpkeepState {
  return read();
}

/** What the administrator script did last time (data/admin-fixes.json, written by the script). */
export function lastAdminFixes(): { at: number; done: string[]; failed: string[] } | null {
  try {
    const j = JSON.parse(fs.readFileSync(ADMIN_RESULT, "utf8").replace(/^\uFEFF/, ""));
    return { at: Number(j.at) || 0, done: [].concat(j.done ?? []), failed: [].concat(j.failed ?? []) };
  } catch {
    return null;
  }
}

/**
 * Ask Windows to run scripts/admin-fixes.ps1 as administrator. Windows shows its approval prompt on THIS
 * machine's screen, so it is refused through the web front (lib/webFrontRules.ts NO_ACTIONS).
 */
export function launchAdminFixes(): void {
  if (process.platform !== "win32") throw new Error("This is only needed on Windows.");
  const script = path.join(process.cwd(), "scripts", "admin-fixes.ps1");
  if (!fs.existsSync(script)) throw new Error("This copy of the app doesn't have the fix script yet: update it first (Fleet, Versions).");
  // the path travels in the environment, so a space or quote in it can't break the command line
  const child = spawn(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", "Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',('\"' + $env:MC_ADMIN_SCRIPT + '\"'))"],
    { detached: true, stdio: "ignore", windowsHide: true, env: { ...process.env, MC_ADMIN_SCRIPT: script } },
  );
  child.unref();
}
