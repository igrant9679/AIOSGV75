/**
 * Why a machine went quiet (rule 131): each machine reads its own System log (no administrator needed) for restarts,
 * shutdowns, stops without shutting down, crashes and sleep, keeps the result in data/power-info.json and carries it
 * in its heartbeat (`power`). Read by the scheduler's instance at start (so a machine that restarted says why as it
 * comes back), every 10 minutes (30 in light mode, rule 130), and at once when a minute's tick arrives late (the
 * machine slept). Pure parts: lib/restartRules.ts.
 */
import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { cleanPower, downsFrom, DOWN_DAYS, type PowerInfo, type RawEvent } from "./restartRules";
import { serverStops } from "./serverStops";

const FILE = () => path.join(process.cwd(), "data", "power-info.json");

// Each source filtered by its own name (event id 1 alone is used by a dozen sources). The events' own fields go as
// strings, in Windows' order, so nothing depends on the display language.
const PS = [
  "$ErrorActionPreference='SilentlyContinue'",
  `$since=(Get-Date).AddDays(-${DOWN_DAYS})`,
  "$f=@(",
  "  @{LogName='System';StartTime=$since;ProviderName='User32';Id=1074},",
  "  @{LogName='System';StartTime=$since;ProviderName='Microsoft-Windows-Kernel-General';Id=12,13},",
  "  @{LogName='System';StartTime=$since;ProviderName='Microsoft-Windows-Kernel-Power';Id=41,42},",
  // mains power lost / back (a laptop's power cuts and unplugs; a desktop has none): which sleeps a power cut caused
  "  @{LogName='System';StartTime=$since;ProviderName='Microsoft-Windows-Kernel-Power';Id=105},",
  "  @{LogName='System';StartTime=$since;ProviderName='Microsoft-Windows-Power-Troubleshooter';Id=1},",
  "  @{LogName='System';StartTime=$since;ProviderName='Microsoft-Windows-WER-SystemErrorReporting';Id=1001})",
  "$ev=@(foreach($h in $f){ Get-WinEvent -FilterHashtable $h -MaxEvents 60 | ForEach-Object {",
  "  [pscustomobject]@{ t=([DateTimeOffset]$_.TimeCreated).ToUnixTimeMilliseconds(); id=$_.Id; p=($_.ProviderName -replace '^Microsoft-Windows-','' -replace '^WER-SystemErrorReporting$','WER');",
  "    a=@($_.Properties | Select-Object -First 8 | ForEach-Object { [string]$_.Value }) } } })",
  "$b=$null; try { $b=([DateTimeOffset](Get-CimInstance Win32_OperatingSystem).LastBootUpTime).ToUnixTimeMilliseconds() } catch {}",
  "[pscustomobject]@{ boot=$b; events=$ev } | ConvertTo-Json -Depth 4 -Compress",
].join("\n");

function run(args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve) => {
    let out = "";
    const c = spawn("powershell", args, { windowsHide: true });
    const t = setTimeout(() => c.kill(), timeoutMs);
    c.stdout?.on("data", (d) => (out += d));
    c.on("close", () => (clearTimeout(t), resolve(out)));
    c.on("error", () => (clearTimeout(t), resolve("")));
  });
}

let cached: { mtime: number; info: PowerInfo | undefined } | null = null;

/** This machine's last read (undefined before the first). Cheap: the heartbeat calls it every tick. */
export function readPowerInfo(): PowerInfo | undefined {
  try {
    const st = fs.statSync(FILE());
    if (cached && cached.mtime === st.mtimeMs) return cached.info;
    const info = cleanPower(JSON.parse(fs.readFileSync(FILE(), "utf8")));
    cached = { mtime: st.mtimeMs, info };
    return info;
  } catch {
    return undefined;
  }
}

/** Read the log again and save the result. Windows only; never throws. */
export async function refreshPowerInfo(): Promise<PowerInfo | undefined> {
  if (process.platform !== "win32") return undefined;
  try {
    const out = (await run(["-NoProfile", "-NonInteractive", "-Command", PS], 60_000)).trim();
    if (!out) return undefined;
    const j = JSON.parse(out) as { boot?: number | null; events?: RawEvent[] | RawEvent | null };
    const events = Array.isArray(j.events) ? j.events : j.events ? [j.events] : [];
    const now = Date.now();
    const info: PowerInfo = { readAt: now, ...(typeof j.boot === "number" ? { bootAt: j.boot } : {}), downs: downsFrom(events.map((e) => ({ ...e, a: Array.isArray(e.a) ? e.a : e.a != null ? [String(e.a)] : [] })), now) };
    const stops = await serverStops(info); // rule 298
    if (stops) info.stops = stops;
    fs.mkdirSync(path.dirname(FILE()), { recursive: true });
    fs.writeFileSync(FILE() + ".tmp", JSON.stringify(info, null, 2));
    fs.renameSync(FILE() + ".tmp", FILE());
    return info;
  } catch (e) {
    console.error(`[mission-control] restarts: ${(e as Error).message}`);
    return undefined;
  }
}

const G = globalThis as unknown as { __mcPowerAt?: number; __mcPowerTick?: number; __mcPowerBusy?: boolean };

/** Each minute (scheduler instance): read at start, every 10 minutes (30 in light mode), and after a late tick (sleep). */
export async function powerTick(): Promise<void> {
  const now = Date.now();
  const late = G.__mcPowerTick !== undefined && now - G.__mcPowerTick > 150_000;
  G.__mcPowerTick = now;
  if (G.__mcPowerBusy) return;
  const light = await import("./lightMode").then((m) => m.lightMode()).catch(() => false);
  const every = (light ? 30 : 10) * 60_000;
  if (!late && G.__mcPowerAt !== undefined && now - G.__mcPowerAt < every) return;
  G.__mcPowerAt = now;
  G.__mcPowerBusy = true;
  try {
    await refreshPowerInfo();
  } finally {
    G.__mcPowerBusy = false;
  }
}
