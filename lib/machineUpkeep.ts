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

// ─── OneDrive for the vault's library ───

/**
 * The OneDrive client that syncs the vault's library can stop by itself: on Raider18 (2026-11-30, 20:58, as the
 * first machine backup uploaded 6,900 files) the LSI Media client exited while the other two accounts' clients kept
 * running, and nothing synced for eleven hours, so every machine looked stale to every other. Every 5 minutes on
 * Windows the scheduler instance finds the OneDrive account whose folder holds the vault (HKCU\Software\Microsoft\
 * OneDrive\Accounts\*\UserFolder) and, when no OneDrive.exe runs with /client=<that account>, starts it the way
 * Windows does at sign-in (`OneDrive.exe /client=<account> /background`), at most once every 30 minutes. It only
 * starts the owner's own sync client; Health's vault-sync check reports it.
 */
export interface OneDriveState { account?: string; name?: string; running?: boolean; checkedAt?: number; restartedAt?: number; restarts?: number; error?: string }
const OD_FILE = path.join(DATA, "onedrive-watch.json");

export function oneDriveState(): OneDriveState | null {
  try {
    return JSON.parse(fs.readFileSync(OD_FILE, "utf8")) as OneDriveState;
  } catch {
    return null;
  }
}

function psJson(cmd: string): Promise<unknown> {
  return new Promise((resolve) => {
    // -EncodedCommand: passed through -Command, the backslashes in the registry path were lost on the way
    const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(cmd, "utf16le").toString("base64")], { windowsHide: true });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    const t = setTimeout(() => p.kill(), 30_000);
    p.on("close", () => {
      clearTimeout(t);
      try {
        resolve(JSON.parse(out.trim() || "null"));
      } catch {
        resolve(null);
      }
    });
    p.on("error", () => resolve(null));
  });
}

let odLast = 0;
export async function oneDriveTick(): Promise<void> {
  if (process.platform !== "win32" || Date.now() - odLast < 5 * 60_000) return;
  odLast = Date.now();
  const { vaultInfo } = await import("./vault");
  const root = path.resolve(vaultInfo().root).toLowerCase();
  const j = (await psJson(
    "$a=@(Get-ChildItem HKCU:/Software/Microsoft/OneDrive/Accounts -ErrorAction SilentlyContinue | % { $p=Get-ItemProperty $_.PSPath; [pscustomobject]@{id=$_.PSChildName;name=$p.DisplayName;folder=$p.UserFolder} } | ? { $_.folder });" +
      "$c=@(Get-CimInstance Win32_Process -Filter \"Name='OneDrive.exe'\" | % { $_.CommandLine });" +
      "$x=(Get-ItemProperty 'HKLM:/SOFTWARE/Microsoft/OneDrive' -ErrorAction SilentlyContinue).OneDriveTrigger;" +
      "[pscustomobject]@{accounts=$a;cmds=$c;exe=$x} | ConvertTo-Json -Depth 4 -Compress",
  )) as { accounts?: { id: string; name?: string; folder: string }[] | { id: string; name?: string; folder: string }; cmds?: string[] | string; exe?: string } | null;
  if (!j) return;
  const accounts = ([] as { id: string; name?: string; folder: string }[]).concat(j.accounts ?? []);
  const acct = accounts
    .filter((a) => root.startsWith(path.resolve(a.folder).toLowerCase() + path.sep) || root === path.resolve(a.folder).toLowerCase())
    .sort((a, b) => b.folder.length - a.folder.length)[0];
  const prev = oneDriveState() ?? {};
  if (!acct) {
    fs.writeFileSync(OD_FILE, JSON.stringify({ checkedAt: Date.now(), error: "the vault isn't in a OneDrive folder on this machine" }));
    return;
  }
  const cmds = ([] as string[]).concat(j.cmds ?? []).map((c) => String(c).toLowerCase());
  // OneDrive's MAIN account runs with no /client= switch ("OneDrive.exe /updateInstalled /background"), so a missing
  // switch is not a stopped client: Idris-2 and Sabine-1 were "restarted" ~47 times each while syncing fine, and Health
  // and the morning briefing reported a failure (2026-12-02). The account's own sync log being written lately is the
  // proof that its sync engine is running (rule 67).
  const logDir = path.join(process.env.LOCALAPPDATA || "", "Microsoft", "OneDrive", "logs", acct.id);
  let newestLog = 0;
  try {
    for (const n of fs.readdirSync(logDir)) newestLog = Math.max(newestLog, fs.statSync(path.join(logDir, n)).mtimeMs);
  } catch {
    /* no log folder for that account */
  }
  const logFresh = newestLog > 0 && Date.now() - newestLog < 15 * 60_000;
  const running = cmds.some((c) => c.includes(`/client=${acct.id.toLowerCase()}`)) || (cmds.length > 0 && logFresh);
  const st: OneDriveState = { ...prev, account: acct.id, name: acct.name || acct.id, running, checkedAt: Date.now(), error: undefined };
  if (!running && (!prev.restartedAt || Date.now() - prev.restartedAt > 30 * 60_000)) {
    const exe = [j.exe, path.join(process.env.ProgramFiles || "C:\\Program Files", "Microsoft OneDrive", "OneDrive.exe"), path.join(process.env.LOCALAPPDATA || "", "Microsoft", "OneDrive", "OneDrive.exe")].find((p) => p && fs.existsSync(p));
    if (exe) {
      spawn(exe, [`/client=${acct.id}`, "/background"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      st.restartedAt = Date.now();
      st.restarts = (prev.restarts ?? 0) + 1;
      console.log(`[mission-control] OneDrive for ${st.name} (the vault's library) wasn't running: started it`);
    } else st.error = "OneDrive.exe not found";
  }
  fs.writeFileSync(OD_FILE, JSON.stringify(st));
}
