import { spawn } from "child_process";
import net from "net";
import fs from "fs";
import os from "os";
import { exeExists } from "./exeExists";
import { findOnPath } from "./onPath";
import path from "path";
import { endIfStuck, launchLine, looksOldLaunch, quietEnough, STARTER, type Listener, type LoadedModel } from "./daemonRules";
import { routerDaemonArgs } from "./llamaCpp";
import { LLAMA_PORT } from "./llamaCppRules";
import { webappMode, webappPort } from "./hermesWebapp";
import { replaceFileSync } from "./safeWrite";

/**
 * Local service supervisor. Some app features depend on companion daemons that
 * aren't Mission Control itself — chiefly the Hermes dashboard (Control Room)
 * and Ollama (local models + embeddings). This module checks whether each is
 * listening and can start it, and `ensureDaemons()` (called from
 * instrumentation.ts at server boot) brings up any that are down.
 *
 * Because the Mission Control server already auto-starts at Windows login
 * (Startup → server.cmd), wiring dependency startup here means a single boot of
 * the app also brings up everything it needs — including after a system restart.
 * Everything is best-effort: a missing binary is skipped silently, and spawned
 * daemons are detached + unref'd so they outlive the app process.
 */
export interface Daemon {
  id: string;
  label: string;
  detail: string;
  port: number;
  bin: string;
  args: string[];
  /** How the operator would start it by hand (shown in the UI). */
  manual: string;
  /**
   * Slower, self-healing args used only when `args` fails to open the port —
   * e.g. build the web UI first instead of assuming a prebuilt one exists.
   */
  fallbackArgs?: string[];
  fallbackNote?: string;
  /**
   * It runs console programs of its own (Ollama's llama-server helpers). One that an older version started
   * with no console is restarted once, when quiet, so those helpers stop opening windows (rule 89).
   */
  helpers?: boolean;
}

function daemonList(): Daemon[] {
  const list: Daemon[] = [];
  const hermesBin = process.env.HERMES_BIN;
  if (hermesBin && !/^(off|none|disabled|no)$/i.test(hermesBin.trim()) && webappMode()) {
    // rule 182: the gateway serves the Webapp where the dashboard was. Same id, so Health, Hermes Lab and the
    // update keep working; `gateway ensure` starts the gateway only when none runs (it never installs a service).
    list.push({
      id: "hermes-dashboard",
      label: "Hermes Webapp",
      detail: "Hermes's gateway, serving its Webapp (Control Room)",
      port: webappPort(),
      bin: hermesBin,
      args: ["-p", "default", "gateway", "ensure", "--timeout", "90"],
      manual: "hermes gateway ensure",
    });
  } else if (hermesBin && !/^(off|none|disabled|no)$/i.test(hermesBin.trim())) { // rule 177: switched off here
    list.push({
      id: "hermes-dashboard",
      label: "Hermes Dashboard",
      detail: "Powers the Control Room",
      port: 9119,
      bin: hermesBin,
      // --skip-build serves the pre-built UI immediately (~4s). It's the fast
      // path, but it assumes the UI has been built at least once — on a fresh
      // install (or after something clears the build) there's nothing to serve
      // and 9119 never opens, so we fall back to a real build below.
      args: ["dashboard", "--skip-build", "--no-open"],
      manual: "hermes dashboard --skip-build --no-open",
      fallbackArgs: ["dashboard", "--no-open"],
      fallbackNote: "building its web UI (first run after install) — this takes a few minutes",
    });
  }
  list.push({
    id: "ollama",
    label: "Ollama",
    detail: "Local models + semantic embeddings",
    port: 11434,
    bin: process.env.OLLAMA_BIN ?? "ollama",
    args: ["serve"],
    manual: "ollama serve",
    helpers: true,
  });
  // rule 179: llama.cpp's router, only where a model was added and it is switched on (Fleet -> Setup -> Local AI)
  const llama = routerDaemonArgs();
  if (llama)
    list.push({
      id: "llama-router",
      label: "llama.cpp",
      detail: "Qwen 4 for Hermes, Pi and Daedalus: loads when asked, unloads when idle",
      port: LLAMA_PORT,
      bin: llama.bin,
      args: llama.args,
      manual: `llama-server ${llama.args.join(" ")}`,
    });
  return list;
}

export function findDaemon(id: string): Daemon | undefined {
  return daemonList().find((d) => d.id === id);
}

/** True if something is listening on 127.0.0.1:port. */
export function checkPort(port: number, timeoutMs = 1200): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = new net.Socket();
    let settled = false;
    const finish = (v: boolean) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      resolve(v);
    };
    sock.setTimeout(timeoutMs);
    sock.once("connect", () => finish(true));
    sock.once("timeout", () => finish(false));
    sock.once("error", () => finish(false));
    sock.connect(port, "127.0.0.1");
  });
}

const found = new Map<string, { at: string | null; expires: number }>();

/**
 * The daemon's program as a file that exists, or null when it isn't installed. On Windows a bare name is looked
 * up here (PATH, then Ollama's own install folder) and never left for Windows to find: `start` answers a miss
 * with a "Windows cannot find 'ollama'" box on the owner's screen, where the old launch failed silently
 * (2026-12-06, on a machine without Ollama, minutes after the launch changed). A yes is kept; a no for a minute.
 */
function resolveBin(bin: string): string | null {
  if (bin.includes("\\") || bin.includes("/")) return exeExists(bin) ? bin : null;
  if (process.platform !== "win32") return bin; // bare command: assume it's on PATH; a miss is a silent ENOENT
  const hit = found.get(bin);
  if (hit && hit.expires > Date.now()) return hit.at;
  let at: string | null = null;
  if (/^[\w.-]+$/.test(bin)) {
    at = findOnPath(bin).find((l) => /\.exe$/i.test(l) && fs.existsSync(l)) ?? null;
    if (!at && /^ollama(\.exe)?$/i.test(bin)) {
      const own = path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Ollama", "ollama.exe");
      if (process.env.LOCALAPPDATA && fs.existsSync(own)) at = own;
    }
  }
  found.set(bin, { at, expires: at ? Infinity : Date.now() + 60_000 });
  return at;
}

/** A daemon whose program isn't on this machine is not installed: never started, not listed by Health. */
function isInstalled(d: Daemon): boolean {
  return resolveBin(d.bin) !== null;
}

/**
 * Spawn a daemon detached so it outlives this process. Output goes to
 * data/<id>.log rather than /dev/null: when a daemon fails to open its port
 * the log is the only evidence of why (these failures are otherwise silent).
 */
function launch(d: Daemon, args = d.args): void {
  const log = path.join(process.cwd(), "data", `${d.id}.log`);
  let fd: number | undefined;
  try {
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fd = fs.openSync(log, "a");
  } catch {
    /* logging is a nicety — go on without */
  }
  try {
    launchWith(d, args, fd, log);
  } finally {
    if (fd !== undefined) fs.closeSync(fd); // whoever was started has its own
  }
}

function launchWith(d: Daemon, args: string[], fd: number | undefined, log: string): void {
  // Windows: the daemon gets a console of its own that has NO WINDOW, and everything it starts shares it.
  // `detached` gave it no console at all, and Windows then opens a new, visible one for every console program
  // such a process runs: Ollama's llama-server helpers put Windows Terminal windows on screen about once a
  // minute on every machine (2026-12-06, rule 89). The starter is born with the windowless console (windowsHide, and NO
  // file in its stdio: rule 315), cmd's `start /b` runs the daemon inside it with the log, and both exit. The daemon still
  // outlives this server: libuv's kill-on-close job lets a child's own children go (the same thing rule 29 guards against).
  const bin = resolveBin(d.bin);
  if (!bin) return; // not installed here: nothing to start, and nothing for Windows to complain about
  const line = process.platform === "win32" ? launchLine(bin, args) : null;
  if (line) {
    const child = spawn(process.execPath, ["-e", STARTER, fd === undefined ? os.devNull : log, line], { stdio: "ignore", windowsHide: true });
    child.on("error", () => {});
    child.unref();
    endIfStuck(child);
    void markConsole(d);
    return;
  }
  const child = spawn(bin, args, { detached: true, stdio: fd === undefined ? "ignore" : ["ignore", fd, fd], windowsHide: true });
  child.on("error", () => {}); // swallow ENOENT etc. — best-effort
  child.unref();
}

// ─── a console of its own (Windows) ───

const marksFile = () => path.join(process.cwd(), "data", "daemon-console.json");
/** Per daemon: the process we started the new way, or the old one we are waiting to restart (and since when). */
type Marks = Record<string, { pid: number; created: string; waiting?: { since: number; why: string } }>;
function readMarks(): Marks {
  try {
    const j = JSON.parse(fs.readFileSync(marksFile(), "utf8")) as Marks;
    return j && typeof j === "object" ? j : {};
  } catch {
    return {};
  }
}
function writeMark(id: string, mark: Marks[string] | null): void {
  try {
    const marks = readMarks();
    if (mark) marks[id] = mark;
    else delete marks[id];
    replaceFileSync(marksFile(), JSON.stringify(marks, null, 2));
  } catch {
    /* the worst case is one more restart when quiet */
  }
}
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

function powershell(script: string, timeoutMs = 20_000): Promise<string> {
  return new Promise((resolve) => {
    let out = "";
    let done = false;
    const end = (v: string) => {
      if (!done) {
        done = true;
        resolve(v);
      }
    };
    try {
      const c = spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true });
      const t = setTimeout(() => {
        c.kill();
        end("");
      }, timeoutMs);
      c.stdout.on("data", (b) => (out += b));
      c.on("error", () => {
        clearTimeout(t);
        end("");
      });
      c.on("close", () => {
        clearTimeout(t);
        end(out.trim());
      });
    } catch {
      end("");
    }
  });
}

/** The process listening on a port here: its id, name, start time and its parent's name ("" when the parent is gone). */
async function listenerOf(port: number): Promise<Listener | null> {
  const ps =
    `$c = Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; ` +
    `if ($c) { $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)"; if ($p) { ` +
    `$pp = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)"; $par = ''; ` +
    `if ($pp -and $pp.CreationDate -le $p.CreationDate) { $par = [string]$pp.Name }; ` +
    `@{ pid = [int]$p.ProcessId; name = [string]$p.Name; created = $p.CreationDate.ToString('o'); parent = $par } | ConvertTo-Json -Compress } }`;
  try {
    const j = JSON.parse(await powershell(ps)) as Listener;
    return j && typeof j.pid === "number" && j.pid > 0 && typeof j.name === "string" ? { pid: j.pid, name: j.name, created: String(j.created ?? ""), parent: String(j.parent ?? "") } : null;
  } catch {
    return null;
  }
}

/** Remember which process we started the new way, so a later start of this server leaves it alone. */
async function markConsole(d: Daemon): Promise<void> {
  try {
    if (!(await waitForPort(d, 60))) return;
    const l = await listenerOf(d.port);
    if (!l) return;
    writeMark(d.id, { pid: l.pid, created: l.created });
  } catch {
    /* the worst case is one more restart when quiet */
  }
}

async function loadedModels(d: Daemon): Promise<LoadedModel[] | null> {
  try {
    const r = await fetch(`http://127.0.0.1:${d.port}/api/ps`, { signal: AbortSignal.timeout(3_000) });
    if (!r.ok) return null;
    const j = (await r.json()) as { models?: { name?: string; expires_at?: string }[] };
    return (j.models ?? []).map((m) => ({ name: String(m.name ?? ""), expires: String(m.expires_at ?? "") }));
  } catch {
    return null;
  }
}

/**
 * A daemon an OLDER version of this app started has no console, so its helpers open windows. Restart it once
 * the new way, but only when nobody is using it: nothing but an embedding model loaded, or the same models
 * untouched for ten minutes. One started by its own app or from a terminal is left alone, and so is one we
 * already started the new way. Looks every two minutes for six hours; the next start of this server tries again.
 */
async function reconsole(d: Daemon): Promise<void> {
  if (process.platform !== "win32" || !d.helpers) return;
  // never stop one we couldn't start again the new way
  const bin = resolveBin(d.bin);
  if (!bin || !launchLine(bin, d.args)) return;
  let seen: { sig: string; at: number } | null = null;
  for (let i = 0; i < 180; i++) {
    const l = await listenerOf(d.port);
    if (!l) return; // not running (or can't be read): the next start is the new way anyway
    const mark = readMarks()[d.id];
    if (mark && !mark.waiting && mark.pid === l.pid && mark.created === l.created) return;
    if (!looksOldLaunch(l, d.bin)) {
      if (mark) writeMark(d.id, null); // started by its own app or from a terminal since: nothing to wait for
      return;
    }
    const models = await loadedModels(d);
    const q = quietEnough(models, seen, Date.now());
    seen = q.seen;
    if (!q.ok) {
      const since = mark?.waiting && mark.pid === l.pid ? mark.waiting.since : Date.now();
      writeMark(d.id, { pid: l.pid, created: l.created, waiting: { since, why: models ? "a local model is in use" : "it didn't say which models it holds" } });
    }
    if (q.ok) {
      await new Promise<void>((resolve) => {
        const k = spawn("taskkill", ["/PID", String(l.pid), "/T", "/F"], { windowsHide: true });
        k.on("error", () => resolve());
        k.on("close", () => resolve());
      });
      for (let n = 0; n < 20 && (await checkPort(d.port)); n++) await sleep(500);
      writeMark(d.id, null);
      if (await checkPort(d.port)) return; // something else answered at once: not ours to start
      launch(d);
      try {
        (await import("./serverLog")).serverEvent(`${d.label} restarted in a console of its own, so its helper programs stop opening windows`);
      } catch {
        /* the log is a nicety */
      }
      return;
    }
    await sleep(120_000);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait up to `tries * 700ms` for a daemon's port to open. */
async function waitForPort(d: Daemon, tries: number): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    await sleep(700);
    if (await checkPort(d.port)) return true;
  }
  return false;
}

/**
 * In-process guard so we don't stack multiple slow rebuilds of the same
 * daemon. Note instrumentation.ts and route handlers are separate module
 * instances, so this only dedupes within one of them — the port re-check
 * before each spawn is what prevents real duplicates.
 */
const building = new Set<string>();

/**
 * Start a daemon on demand (from the UI). Tries the fast path, and if the port
 * doesn't open, kicks off the slow self-healing path (e.g. build the UI) in the
 * background and reports `building` — the caller shouldn't block for minutes.
 */
export async function startDaemon(
  id: string,
): Promise<{ ok: boolean; already?: boolean; building?: boolean; error?: string }> {
  const d = findDaemon(id);
  if (!d) return { ok: false, error: "unknown service" };
  if (await checkPort(d.port)) return { ok: true, already: true };
  if (!isInstalled(d)) return { ok: false, error: `${d.label} isn't installed on this machine (${d.bin}).` };
  try {
    launch(d);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  if (await waitForPort(d, 12)) return { ok: true };

  // Fast path didn't open the port. Retry with the slower args that fix the
  // usual cause (no prebuilt UI) — it can take minutes, so don't wait on it.
  if (d.fallbackArgs && !building.has(d.id)) {
    building.add(d.id);
    try {
      launch(d, d.fallbackArgs);
    } catch {
      /* reported below */
    }
    void (async () => {
      await waitForPort(d, 430); // ~5 min
      building.delete(d.id);
    })();
    return {
      ok: false,
      building: true,
      error: `${d.label} is ${d.fallbackNote ?? "starting the slow way"}. Leave this page open and refresh in a few minutes — it only happens once.`,
    };
  }
  return {
    ok: false,
    error: building.has(d.id)
      ? `${d.label} is already building — refresh in a few minutes.`
      : `${d.label} was launched but port ${d.port} hasn't come up yet. See data/${d.id}.log.`,
  };
}

const LOG_MAX = 30 * 1024 * 1024;
const LOG_KEEP = 3 * 1024 * 1024;

/**
 * Keep the daemons' logs small. A daemon writes to data/<id>.log through the handle it was started with, for as
 * long as it runs (weeks), and newer Ollama logs its helpers in full: 25 MB in four days on Raider18
 * (2026-12-06). Past 30 MB the newest 3 MB go to <id>.log.1 and the live file is cut to nothing. The handle is
 * append-only, so the daemon simply carries on at the new end (tested: no gap, nothing lost after the cut).
 * Returns the ids it trimmed.
 */
export function trimDaemonLogs(): string[] {
  const out: string[] = [];
  for (const d of daemonList()) {
    const log = path.join(process.cwd(), "data", `${d.id}.log`);
    try {
      const size = fs.statSync(log).size;
      if (size <= LOG_MAX) continue;
      const buf = Buffer.alloc(LOG_KEEP);
      const fd = fs.openSync(log, "r");
      try {
        fs.readSync(fd, buf, 0, LOG_KEEP, size - LOG_KEEP);
      } finally {
        fs.closeSync(fd);
      }
      fs.writeFileSync(`${log}.1`, buf);
      fs.truncateSync(log, 0);
      out.push(d.id);
    } catch {
      /* no log, or it is busy: the next hour tries again */
    }
  }
  return out;
}

/** Redacted status list for the UI. */
export async function daemonStatus() {
  return Promise.all(
    daemonList().map(async (d) => ({
      id: d.id,
      label: d.label,
      detail: d.detail,
      port: d.port,
      manual: d.manual,
      installed: isInstalled(d),
      running: await checkPort(d.port),
      ...consoleState(d),
    })),
  );
}

/**
 * Windows, a daemon that runs helpers: "own" when the process we started in a console of its own still runs,
 * "waiting" (since when, and why) while one an older version started waits to be restarted. Nothing when it
 * was started some other way: its own app or a terminal gave it a console. Reads a file; starts nothing.
 */
function consoleState(d: Daemon): { console?: "own" | "waiting"; waitingSince?: number; waitingWhy?: string } {
  if (process.platform !== "win32" || !d.helpers) return {};
  const mark = readMarks()[d.id];
  if (!mark || !alive(mark.pid)) return {};
  return mark.waiting ? { console: "waiting", waitingSince: mark.waiting.since, waitingWhy: mark.waiting.why } : { console: "own" };
}

/**
 * Boot hook: start every installed daemon that isn't already up. Best-effort,
 * and self-healing — if the fast path doesn't open the port we retry with the
 * slower fallback args, so a machine whose prebuilt UI is missing (fresh
 * install, or a reboot that cleared it) repairs itself instead of showing
 * "not running" forever.
 */
export async function ensureDaemons(): Promise<void> {
  for (const d of daemonList()) {
    try {
      if (!isInstalled(d)) continue;
      if (await checkPort(d.port)) {
        void reconsole(d).catch(() => {});
        continue;
      }
      launch(d);
      if (!d.fallbackArgs) continue;
      // Don't hold up boot — verify and repair in the background.
      void (async () => {
        if (await waitForPort(d, 12)) return;
        if (await checkPort(d.port)) return;
        building.add(d.id);
        try {
          launch(d, d.fallbackArgs!);
          await waitForPort(d, 430); // ~5 min for a UI build
        } finally {
          building.delete(d.id);
        }
      })();
    } catch {
      /* best effort — never let a daemon failure break boot */
    }
  }
}

/**
 * Stop the Hermes dashboard this app started (port 9119), so `hermes update` can replace Hermes's files:
 * on Windows the updater refuses while any Hermes process runs (WINAI5, 2026-12-04: "taskkill /PID …").
 * Only a process listening on that port whose command line is Hermes's own `dashboard` is stopped; anything
 * else (the owner's gateway, a chat) is left for Hermes to report. Returns whether one was stopped.
 */
export async function stopHermesDashboard(): Promise<boolean> {
  // rule 177: with Hermes switched off there is no daemon entry, but a dashboard an earlier start left running still listens
  const d = findDaemon("hermes-dashboard") ?? { port: 9119 };
  if (process.platform !== "win32" || !(await checkPort(d.port))) return false;
  const ps = `$c = Get-NetTCPConnection -LocalPort ${d.port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)"; if ($p -and $p.CommandLine -match 'hermes' -and $p.CommandLine -match 'dashboard') { $p.ProcessId } }`;
  const pid = await new Promise<number | null>((resolve) => {
    let out = "";
    const c = spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", ps], { windowsHide: true });
    c.stdout.on("data", (b) => (out += b));
    c.on("error", () => resolve(null));
    c.on("close", () => resolve(/^\d+$/.test(out.trim()) ? Number(out.trim()) : null));
  });
  if (!pid) return false;
  await new Promise<void>((resolve) => {
    const k = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
    k.on("error", () => resolve());
    k.on("close", () => resolve());
  });
  for (let i = 0; i < 15 && (await checkPort(d.port)); i++) await sleep(500);
  return true;
}
