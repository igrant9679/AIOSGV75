import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { cleanEnv } from "./runners";
import { exeExists } from "./exeExists";
import { hermesSwitchedOff } from "./hermesBin";
import {
  WEBAPP_HOST,
  WEBAPP_PORT,
  configBool,
  gatewayRunning,
  hasWebapp,
  hermesVersion,
  launchLink,
  portOf,
  servingAt,
  shouldTryMove,
  tail,
  type WebappState,
} from "./hermesWebappRules";
import { replaceFileSync } from "./safeWrite";

/**
 * Rule 182: move this machine from Hermes's retired web dashboard to the gateway's Webapp, with Hermes's own
 * CLI (rule 33), the steps Hermes itself prints for Windows (`hermes gateway migrate --backends --apply
 * --dry-run`: "Automatic migration is not available on Windows"):
 *   1. build the Webapp (`webapp --build-only`, ~3 minutes);
 *   2. `config set webapp.enabled true`, `webapp.host 127.0.0.1`, `webapp.port 9119`;
 *   3. stop the old dashboard (only the one on 9119 whose command line is Hermes's `dashboard`);
 *   4. restart the gateway (`gateway restart`, NEVER -y: Hermes then refuses while sessions are live), or start
 *      it when none runs (`gateway ensure`, no service installed);
 *   5. check `webapp --status` says it serves 9119.
 * A step that fails puts webapp.enabled back to false and starts the dashboard again, so the machine is never
 * left with neither. Only the scheduler's instance runs it (rule 1), once per HERMES_BIN, and again after a
 * Hermes update. The state is data/hermes-webapp.json; nothing else is kept.
 */

const FILE = path.join(process.cwd(), "data", "hermes-webapp.json");
let busy = false;

function run(args: string[], timeoutMs: number): Promise<{ code: number; out: string }> {
  const bin = process.env.HERMES_BIN || "hermes";
  return new Promise((resolve) => {
    let out = "";
    let child: ReturnType<typeof spawn>;
    try {
      // arguments here are fixed words; never a shell unless the command has no .exe (a bare "hermes")
      child = spawn(bin, args, { windowsHide: true, env: cleanEnv(), shell: process.platform === "win32" && !/\.exe$/i.test(bin) });
    } catch {
      return resolve({ code: -1, out: "" });
    }
    const t = setTimeout(() => child.kill(), timeoutMs);
    child.stdout?.on("data", (d) => (out += d));
    child.stderr?.on("data", (d) => (out += d));
    child.on("error", () => {
      clearTimeout(t);
      resolve({ code: -1, out });
    });
    child.on("close", (code) => {
      clearTimeout(t);
      resolve({ code: code ?? -1, out: out.trim() });
    });
  });
}

export function readWebappState(): WebappState | null {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, "utf8")) as WebappState;
    return j && typeof j.state === "string" ? j : null;
  } catch {
    return null;
  }
}

function writeState(s: WebappState): void {
  try {
    replaceFileSync(FILE, JSON.stringify(s, null, 2));
  } catch {
    /* the next pass decides again */
  }
}

function hermesReady(): boolean {
  const bin = process.env.HERMES_BIN;
  return !!bin && !hermesSwitchedOff() && exeExists(bin);
}

/** True when this machine's Hermes serves the Webapp in place of the dashboard (the daemon and Control Room follow it). */
export function webappPort(): number {
  return readWebappState()?.port ?? WEBAPP_PORT;
}

export function webappMode(): boolean {
  const s = readWebappState();
  return !!s && s.state === "moved" && s.bin === (process.env.HERMES_BIN || "");
}

/** The scheduler's pass: try the move when it is due (rule 182). */
export async function hermesWebappTick(force = false): Promise<WebappState | null> {
  if (busy || !hermesReady()) return null;
  const bin = process.env.HERMES_BIN || "";
  const prev = readWebappState();
  if (!force && prev?.state === "moved" && prev.bin === bin) return prev; // nothing to ask Hermes
  const v = await run(["--version"], 60_000);
  const version = hermesVersion(v.out);
  if (!force && !shouldTryMove(prev, { bin, version, at: Date.now() })) return prev;
  busy = true;
  try {
    const next = await moveToWebapp(bin, version);
    writeState(next);
    return next;
  } finally {
    busy = false;
  }
}

async function moveToWebapp(bin: string, version?: string): Promise<WebappState> {
  const base = { at: Date.now(), bin, version };
  const help = await run(["webapp", "--help"], 60_000);
  if (!hasWebapp(help.out, help.code)) return { ...base, state: "unsupported" };

  // already moved (by hand, or by an earlier pass whose file was lost)
  const on = configBool((await run(["-p", "default", "config", "get", "webapp.enabled"], 60_000)).out);
  const port = (await run(["-p", "default", "config", "get", "webapp.port"], 60_000)).out.trim().split(/\r?\n/).pop()?.trim();
  if (on) {
    // the owner's own Web Access (Hermes Desktop -> Settings -> Web Access) may have chosen another port or a
    // public address: a Webapp that is on is never re-set, only recorded where it serves
    const st = await run(["-p", "default", "webapp", "--status"], 60_000);
    if (servingAt(st.out)) return { ...base, state: "moved", port: portOf(port) };
    if (port !== String(WEBAPP_PORT)) return { ...base, state: "failed", port: portOf(port), error: `Hermes's Webapp is on (port ${port}) but not serving: ${tail(st.out)}` };
  }

  const build = await run(["-p", "default", "webapp", "--build-only"], 15 * 60_000);
  if (build.code !== 0) return { ...base, state: "failed", error: `building the Webapp didn't finish: ${tail(build.out)}` };

  for (const [k, val] of [["webapp.enabled", "true"], ["webapp.host", WEBAPP_HOST], ["webapp.port", String(WEBAPP_PORT)]]) {
    const r = await run(["-p", "default", "config", "set", k, val], 60_000);
    if (r.code !== 0) return { ...base, state: "failed", error: `Hermes didn't take ${k}: ${tail(r.out)}` };
  }

  const daemons = await import("./daemons");
  const stopped = await daemons.stopHermesDashboard().catch(() => false);
  const status = await run(["-p", "default", "gateway", "status"], 60_000);
  const step = gatewayRunning(status.out)
    ? await run(["-p", "default", "gateway", "restart"], 5 * 60_000) // never -y: Hermes waits for / refuses over live sessions
    : await run(["-p", "default", "gateway", "ensure", "--timeout", "90"], 3 * 60_000);

  let serving: string | null = null;
  for (let i = 0; i < 12 && !serving; i++) {
    if (i) await new Promise((r) => setTimeout(r, 5_000)); // "the gateway takes a few seconds to serve the address"
    serving = servingAt((await run(["-p", "default", "webapp", "--status"], 60_000)).out);
  }
  if (serving) return { ...base, state: "moved", port: WEBAPP_PORT };

  // put it back as it was: the dashboard again, the Webapp off
  await run(["-p", "default", "config", "set", "webapp.enabled", "false"], 60_000);
  if (stopped) await daemons.startDaemon("hermes-dashboard").catch(() => null);
  return { ...base, state: "failed", error: `the gateway didn't start serving the Webapp: ${tail(step.out)}` };
}

/**
 * A one-use link that opens this machine's Webapp (valid 60 seconds). For this machine's own screen only:
 * the route refuses the web front, Talos, the connector, peers and people (the link signs a browser in).
 */
export async function webappLink(): Promise<{ url?: string; signIn?: boolean; error?: string }> {
  if (!hermesReady()) return { error: "Hermes isn't installed on this machine." };
  if (!webappMode()) return { error: "This machine still runs Hermes's old dashboard; Daedalus moves it to the Webapp by itself." };
  const r = await run(["-p", "default", "webapp", "--no-open", "--skip-build"], 2 * 60_000);
  const url = launchLink(r.out);
  if (url) return { url };
  // Web Access on: "One-use links serve only a Webapp that needs no sign-in"; open its address and sign in there
  const at = servingAt((await run(["-p", "default", "webapp", "--status"], 60_000)).out);
  return at ? { url: at, signIn: true } : { error: `Hermes didn't give a link: ${tail(r.out)}` };
}

/** Before `hermes update`: the updater refuses while a Hermes process runs, and the gateway is one. */
export async function stopGatewayForUpdate(): Promise<boolean> {
  if (!webappMode()) return false;
  await import("./hermesGateway").then((m) => m.closeGateway()).catch(() => {}); // rule 203: our own line to it first
  const r = await run(["-p", "default", "gateway", "stop"], 3 * 60_000);
  return r.code === 0;
}
