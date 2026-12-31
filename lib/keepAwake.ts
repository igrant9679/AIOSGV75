/**
 * Rule 184: keep this machine awake while plugged in, when it is one the fleet depends on (pure rules:
 * lib/keepAwakeRules.ts). A hidden PowerShell child of the server holds Windows' "system required" request
 * (SetThreadExecutionState ES_CONTINUOUS | ES_SYSTEM_REQUIRED; never ES_DISPLAY_REQUIRED, so the screen still turns
 * off) while on mains power and, through a power cut, on battery down to KEEP_BATTERY_FLOOR; below it lets go. Nothing in Windows' settings is changed: the request ends when
 * the helper ends, and the helper is the server's child, so it ends with the server. Scheduler instance only (rule 1).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { cleanMode, KEEP_BATTERY_FLOOR, parseHelperLine, wantKeepAwake, type KeepAwakeMode, type KeepAwakeState } from "./keepAwakeRules";
import { replaceFileSync } from "./safeWrite";

const FILE = () => path.join(process.cwd(), "data", "keep-awake.json");

// The loop runs on one thread, so the request it sets stays in force while it sleeps between checks.
const SCRIPT = [
  "$ErrorActionPreference='Stop'",
  "$k=Add-Type -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);' -Name KeepAwake -Namespace Daedalus -PassThru",
  "Add-Type -AssemblyName System.Windows.Forms",
  "$last=''",
  "while($true){",
  "  $ps=[System.Windows.Forms.SystemInformation]::PowerStatus",
  "  $ac=$ps.PowerLineStatus -ne 'Offline'",
  "  $pct=[double]$ps.BatteryLifePercent",
  "  $known=$pct -ge 0 -and $pct -le 1",
  // plugged in, or on battery above the floor (a power cut): hold; below it (or charge unknown) let Windows decide
  `  $hold=$ac -or ($known -and $pct -ge ${KEEP_BATTERY_FLOOR / 100})`,
  "  if($hold){[void]$k::SetThreadExecutionState([uint32]2147483649)}else{[void]$k::SetThreadExecutionState([uint32]2147483648)}",
  "  $s=if($ac){'AC'}elseif($known){'BATTERY '+[int][math]::Round($pct*100)}else{'BATTERY'}",
  "  if($s -ne $last){[Console]::Out.WriteLine($s);[Console]::Out.Flush();$last=$s}",
  "  Start-Sleep -Seconds 60",
  "}",
].join("\n");

const g = globalThis as { __mcKeepAwake?: { child: ChildProcess | null; ac: boolean | null; battery?: number | null; state: KeepAwakeState | null } };
const live = (g.__mcKeepAwake ??= { child: null, ac: null, state: null });
live.battery ??= null;

export function readMode(): KeepAwakeMode {
  try {
    return cleanMode((JSON.parse(fs.readFileSync(FILE(), "utf8")) as { mode?: unknown }).mode);
  } catch {
    return "auto";
  }
}

export function saveMode(mode: KeepAwakeMode): void {
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  replaceFileSync(FILE(), JSON.stringify({ mode: cleanMode(mode), at: Date.now() }, null, 2));
}

/** What this machine says about itself (heartbeat, /api/wake, Health). Last known; the tick keeps it current. */
export function keepAwakeState(): KeepAwakeState | null {
  return live.state;
}

function start(): void {
  if (live.child && live.child.exitCode === null) return;
  const c = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", SCRIPT], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  live.child = c;
  live.ac = null;
  live.battery = null;
  c.stdout?.setEncoding("utf8");
  c.stdout?.on("data", (d: string) => {
    const p = parseHelperLine(d.trim().split(/\r?\n/).pop() ?? "");
    if (p) {
      live.ac = p.ac;
      live.battery = p.battery;
    }
  });
  c.on("exit", () => {
    if (live.child === c) live.child = null;
  });
  c.on("error", () => {
    if (live.child === c) live.child = null;
  });
}

function stop(): void {
  const c = live.child;
  live.child = null;
  live.ac = null;
  if (c && c.exitCode === null) c.kill();
}

/** Scheduler instance, every minute: hold the request where it is wanted, let go where it isn't. */
export async function keepAwakeTick(): Promise<void> {
  const mode = readMode();
  const [{ readConfig }, { readWorkHome }] = await Promise.all([import("./cluster"), import("./workHome")]);
  const cfg = await readConfig().catch(() => null);
  // only a Work home that was CHOSEN: isWorkHome() is also true when none is set (each machine its own), and auto
  // would then keep every lone install awake
  const home = readWorkHome();
  const w = wantKeepAwake(mode, { groupOn: !!cfg?.enabled, role: cfg?.role, workHome: !!home && home.host === os.hostname(), pilot: await import("./autopilot").then((m) => m.pilotAtWork()).catch(() => false) });
  const want = w.want && process.platform === "win32";
  if (want) start();
  else stop();
  live.state = { mode, want: w.want, why: w.why, holding: !!live.child && live.child.exitCode === null, ac: live.ac, battery: live.ac === false ? (live.battery ?? null) : null };
}
