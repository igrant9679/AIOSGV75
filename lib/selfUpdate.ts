import { spawn } from "child_process";
import { endIfStuck, launchLine } from "./daemonRules";
import fs from "fs";
import os from "os";
import path from "path";
import { cleanEnv } from "./runners";
import { docsOnly, holdForUpdate } from "./versionRules";

/**
 * Updating Mission Control on any machine from Fleet → Versions.
 *
 *  - Every build is stamped with the commit it was built from (scripts/stamp-build.mjs →
 *    .next/mc-build.json). At start the server copies that stamp with its own pid to
 *    data/running-build.json, so "what this machine serves" is the build that was running
 *    when the server started, not whatever was built since.
 *  - Each machine publishes its stamp in its shared session summary (lib/sessionShare.ts).
 *    The machine you look from fetches origin and works out how far behind each one is,
 *    so the others never need to fetch just to be shown.
 *  - An update is a job like a reply (mode "update" in lib/sessionActions.ts): it travels
 *    over the LAN or the vault, the target re-checks its own settings, and waits until
 *    nothing Mission Control started is running there (updateBlockers). Then a detached
 *    script (scripts/self-update.ps1 / .sh) pulls from that machine's OWN git remote,
 *    installs packages if they changed, builds, and restarts the server. A failed build
 *    goes back to the commit it came from and rebuilds that, so the machine keeps working.
 *    A request carries no code, no command and no address: the worst another machine (or
 *    anything that writes to the vault) can do is ask a machine to install what the owner
 *    already pushed to GitHub.
 */

export interface BuildInfo {
  commit: string;
  short: string;
  subject: string;
  /** commit time */
  at: number;
  branch: string;
  dirty?: boolean;
  /** the tracked files that differed from the commit when it was built (names only, the first 8) */
  dirtyFiles?: string[];
  dirtyCount?: number;
  builtAt: number;
}

/**
 * Version of the update contract. A machine that does not publish it needs update.cmd once, by hand.
 * 2 (2026-12-11): it can be asked to stop an update that is building (`stopUpdateHere`).
 */
export const SELF_UPDATE = 2;

const REPO = process.cwd();
const DATA = path.join(REPO, "data");
const STAMP_FILE = path.join(REPO, ".next", "mc-build.json");
const RUNNING_FILE = path.join(DATA, "running-build.json");
const STATUS_FILE = path.join(DATA, "update-status.json");
const ORIGIN_FILE = path.join(DATA, "update-origin.json");
const ORIGIN_TTL_MS = 30 * 60_000;

export const COMMIT_RE = /^[0-9a-f]{7,40}$/;
const BRANCH_RE = /^[\w./-]{1,100}$/;

const readJson = <T>(file: string): T | null => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as T;
  } catch {
    return null;
  }
};

function writeJson(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, file);
}

/** Called once at server start (lib/scheduler.ts): remember which build this process serves. */
export function recordRunningBuild(): void {
  const stamp = readJson<BuildInfo>(STAMP_FILE);
  try {
    writeJson(RUNNING_FILE, { ...(stamp ?? {}), pid: process.pid, startedAt: Date.now() });
  } catch {
    /* data/ not writable: buildInfo() falls back to the stamp */
  }
}

/** The build this server process is serving (null = built before builds were stamped). */
export function buildInfo(): BuildInfo | null {
  const running = readJson<BuildInfo & { pid?: number }>(RUNNING_FILE);
  if (running?.pid === process.pid) return running.commit ? running : null;
  const stamp = readJson<BuildInfo>(STAMP_FILE);
  return stamp?.commit ? stamp : null;
}

/** Rule 173: when this server process began serving its build (null = unknown). */
export function runningSince(): number | null {
  const running = readJson<{ pid?: number; startedAt?: number }>(RUNNING_FILE);
  return running?.pid === process.pid && typeof running.startedAt === "number" ? running.startedAt : null;
}

/** The build on disk - differs from buildInfo() when something was built and the server not restarted yet. */
export function diskBuild(): BuildInfo | null {
  const stamp = readJson<BuildInfo>(STAMP_FILE);
  return stamp?.commit ? stamp : null;
}

/** Only the scheduler's module instance starts updates (it is the one that can see project-run steps in flight). */
let schedulerInstance = false;
export function markSchedulerInstance(): void {
  schedulerInstance = true;
}
export const isSchedulerInstance = () => schedulerInstance;

// ─── git, without blocking the server ───

function run(cmd: string, args: string[], timeoutMs: number): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    let out = "";
    let done = false;
    const child = spawn(cmd, args, { cwd: REPO, windowsHide: true, env: { ...cleanEnv(), GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" } });
    const t = setTimeout(() => {
      if (!done) child.kill();
    }, timeoutMs);
    child.stdout?.on("data", (d) => (out += d));
    child.stderr?.on("data", (d) => (out += d));
    child.on("error", () => {
      done = true;
      clearTimeout(t);
      resolve({ code: -1, out });
    });
    child.on("close", (code) => {
      done = true;
      clearTimeout(t);
      resolve({ code: code ?? -1, out: out.trim() });
    });
  });
}

export interface OriginInfo {
  branch: string;
  commit: string;
  short: string;
  subject: string;
  at: number;
  fetchedAt: number;
  error?: string;
  /** rule 164: when the newest commit that changes more than documents was made */
  releaseAt?: number;
  /** rule 218: the newest commit is a release (scripts/release.mjs stamped it), or only documents came after one */
  released?: boolean;
}

/** Rule 280: who a release was made for, from the last word of its RELEASE stamp ("owner", "fix", "autopilot"). */
export async function releasedBy(commit: string): Promise<string | null> {
  if (!COMMIT_RE.test(commit)) return null;
  const r = await run("git", ["show", `${commit}:RELEASE`], 10_000).catch(() => null);
  return r?.code === 0 ? (/\s(owner|fix|autopilot)\s*$/.exec(r.out)?.[1] ?? null) : null;
}

let fetching: Promise<OriginInfo | null> | null = null;

async function readOrigin(branch: string, fetchedAt: number, error?: string): Promise<OriginInfo> {
  const log = await run("git", ["log", "-1", "--format=%H%x1f%s%x1f%ct", `origin/${branch}`], 10_000);
  const [commit = "", subject = "", at = "0"] = log.code === 0 ? log.out.split("\x1f") : [];
  // rule 164: the last release = when scripts/release.mjs last stamped RELEASE; before the first stamp,
  // the newest commit that touches something outside docs/
  const when = async (...paths: string[]) => {
    const r = await run("git", ["log", "-1", "--format=%ct", `origin/${branch}`, "--", ...paths], 10_000);
    return r.code === 0 && /^\d+$/.test(r.out) ? Number(r.out) * 1000 : undefined;
  };
  const releaseAt = commit ? ((await when("RELEASE")) ?? (await when(".", ":(exclude)docs"))) : undefined;
  const stamp = commit ? await run("git", ["log", "-1", "--format=%H", `origin/${branch}`, "--", "RELEASE"], 10_000) : null;
  let released = Boolean(stamp && stamp.code === 0 && stamp.out === commit);
  if (!released && stamp?.code === 0 && COMMIT_RE.test(stamp.out)) {
    const d = await run("git", ["diff", "--name-only", stamp.out, commit], 15_000);
    released = d.code === 0 && docsOnly(d.out.split(/\r?\n/).filter(Boolean));
  }
  return { branch, commit, short: commit.slice(0, 7), subject: subject.slice(0, 160), at: Number(at) * 1000, fetchedAt, error, releaseAt, released };
}

/** The newest commit on GitHub for this install's branch (git fetch at most every 30 minutes, or when asked). */
export function originInfo(force = false): Promise<OriginInfo | null> {
  const cached = readJson<OriginInfo>(ORIGIN_FILE);
  if (cached && !force && Date.now() - cached.fetchedAt < ORIGIN_TTL_MS && BRANCH_RE.test(cached.branch)) {
    // Not fetched again yet, but the clone may already know a newer commit (a pull or an update
    // fetched it): reading the local ref is instant, and the comparisons use it anyway.
    return run("git", ["rev-parse", `origin/${cached.branch}`], 10_000).then(async (r) => {
      if (r.code !== 0 || r.out === cached.commit) return cached;
      const info = await readOrigin(cached.branch, cached.fetchedAt, cached.error);
      if (info.commit) writeJson(ORIGIN_FILE, info);
      return info.commit ? info : cached;
    });
  }
  if (fetching) return fetching;
  fetching = (async () => {
    const b = buildInfo()?.branch || (await run("git", ["branch", "--show-current"], 10_000)).out || "main";
    const branch = BRANCH_RE.test(b) ? b : "main";
    const f = await run("git", ["fetch", "--quiet", "origin", branch], 90_000);
    const info = await readOrigin(branch, Date.now(), f.code !== 0 ? `git fetch failed: ${f.out.split(/\r?\n/).slice(-2).join(" ").slice(0, 200)}` : undefined);
    if (!info.commit && cached) return { ...cached, error: info.error };
    try {
      writeJson(ORIGIN_FILE, info);
    } catch {
      /* shown anyway */
    }
    return info;
  })().finally(() => {
    fetching = null;
  });
  return fetching;
}

/**
 * How far a machine's build is from GitHub, worked out in THIS machine's clone. Null when the
 * commit isn't known here (a machine with its own local commits, or this clone not fetched yet).
 * The commit comes from another machine's summary, so it is checked before it reaches git.
 */
export async function compareToOrigin(commit: string | undefined, origin: OriginInfo | null): Promise<Compared | null> {
  if (!commit || !COMMIT_RE.test(commit) || !origin?.commit) return null;
  if (commit === origin.commit) return { behind: 0, ahead: 0 };
  const key = `${commit}:${origin.commit}`;
  const known = compared.get(key);
  if (known) return known;
  const r = await run("git", ["rev-list", "--left-right", "--count", `${commit}...origin/${origin.branch}`], 15_000);
  const m = r.code === 0 ? r.out.match(/^(\d+)\s+(\d+)$/) : null;
  if (!m) return null;
  const out: Compared = { ahead: Number(m[1]), behind: Number(m[2]) };
  // Behind, but only by the owner's documents (the changes write-up is committed by itself): nothing to install.
  // 2026-12-05: a document-only commit made every machine read "1 commit behind" minutes after an update.
  if (out.behind > 0 && out.ahead === 0) {
    const d = await run("git", ["diff", "--name-only", commit, `origin/${origin.branch}`], 15_000);
    const files = d.code === 0 ? d.out.split(/\r?\n/).filter(Boolean) : [];
    if (docsOnly(files)) out.docsOnly = true;
  }
  if (compared.size > 200) compared.clear();
  compared.set(key, out);
  return out;
}
export interface Compared {
  behind: number;
  ahead: number;
  /** behind only by files that change nothing a machine runs */
  docsOnly?: boolean;
}
/** two commits never change, so neither does the answer (asked for every machine on every look at Versions) */
const compared = new Map<string, Compared>();

// ─── is anything running that a restart would kill? ───

// A CLI that Mission Control started (directly, or through cmd.exe /c). The Hermes dashboard and
// Ollama are started detached by lib/daemons.ts and outlive the server, so they don't count.
const AGENT_RE = /\b(claude|codex|hermes|openclaw|gemini|kimi|ollama)(\.exe|\.cmd|\.ps1)?\b|\bnpm(\.cmd)?\b.*\brun\b|\bnext\b.*\bbuild\b/i;
const DAEMON_RE = /\b(dashboard|serve)\b/i;

async function agentChildren(): Promise<number> {
  let lines: string[] = [];
  if (process.platform === "win32") {
    const ps = `Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid}" | Where-Object { $_.ProcessId -ne $PID } | ForEach-Object { [string]$_.CommandLine }`;
    const r = await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", ps], 20_000);
    lines = r.out.split(/\r?\n/);
  } else {
    const r = await run("ps", ["-ax", "-o", "ppid=,command="], 10_000);
    lines = r.out
      .split("\n")
      .map((l) => l.trim().match(/^(\d+)\s+(.*)$/))
      .filter((m): m is RegExpMatchArray => !!m && Number(m[1]) === process.pid)
      .map((m) => m[2]);
  }
  return lines.filter((l) => l.trim() && !/Get-CimInstance/.test(l) && AGENT_RE.test(l) && !DAEMON_RE.test(l)).length;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * What a restart would cut off right now, in words ("2 missions", "1 project-run step").
 * Empty = safe to restart. (Rule 11 in AGENTS.md: in-flight runs die with the server.)
 */
export async function updateBlockers(exceptJobId?: string): Promise<string[]> {
  const out: string[] = [];
  const host = os.hostname();
  const { listJobs } = await import("./sessionActions");
  const jobs = (await listJobs().catch(() => [])).filter((j) => j.host === host && j.id !== exceptJobId && j.mode !== "update" && j.status === "running");
  if (jobs.length) out.push(plural(jobs.length, "session run"));
  const [{ listMissions }, { listOrchestrations }, { listGoalRuns }, { listChats }] = await Promise.all([
    import("./missions"),
    import("./orchestrator"),
    import("./goalmode"),
    import("./mastermind"),
  ]);
  const missions = (await listMissions().catch(() => [])).filter((m) => m.status === "running").length;
  if (missions) out.push(plural(missions, "mission"));
  const orch = (await listOrchestrations().catch(() => [])).filter((o) => ["planning", "running", "assembling"].includes(o.status)).length;
  if (orch) out.push(plural(orch, "orchestration"));
  const goals = (await listGoalRuns().catch(() => [])).filter((g) => g.status === "running").length;
  if (goals) out.push(plural(goals, "goal-mode run"));
  const chats = (await listChats().catch(() => [])).filter((c) => c.status === "running").length;
  if (chats) out.push(plural(chats, "Mastermind chat"));
  const { runStepsInFlight } = await import("./runs");
  const steps = runStepsInFlight();
  if (steps) out.push(plural(steps, "project-run step"));
  const { readGithubProgress } = await import("./githubReport");
  if (readGithubProgress()?.running) out.push("the GitHub report");
  const kids = await agentChildren().catch(() => 0);
  if (kids && !jobs.length && !missions && !orch && !goals && !chats && !steps) out.push(plural(kids, "agent process", "agent processes"));
  return out;
}

// ─── running the update ───

export interface UpdateStatus {
  jobId: string;
  by?: string;
  state: "running" | "done" | "failed";
  step: string;
  steps: string[];
  oldHead?: string;
  newHead?: string;
  /** the commit the running server was built from when the update began */
  fromBuild?: string;
  note?: string;
  upToDate?: boolean;
  rolledBack?: boolean;
  startedAt?: number;
  /** the update script's own process id (scripts from 9 Dec 2026 on): whether it still runs, rule 127 */
  pid?: number;
  at: number;
}

/** Does the script that wrote this report still run? undefined when the report names no process (older script). */
export function scriptAlive(s: { pid?: unknown } | null | undefined): boolean | undefined {
  const pid = s?.pid;
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return undefined;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM"; // exists, owned by someone else
  }
}

/**
 * Stop this machine's update while it builds (Fleet → Versions → Stop update; `stoppableStep`). The script and its
 * build are ended (the script's own process id, rule 127, and everything it started), the report says why, and the
 * watchdog's hold is lifted. The server that runs is untouched: it keeps serving the version it had, and if the
 * build folder was left part-written, rule 127 repairs it with a new update (a small machine then takes
 * the build when it can, rule 124). `jobId`: the update job being stopped; another job's update isn't touched.
 */
export async function stopUpdateHere(jobId: string, byLabel?: string): Promise<string> {
  const { stoppableStep } = await import("./versionRules");
  const s = readUpdateStatus();
  if (!s || s.state !== "running" || s.jobId !== jobId) throw new Error("That update isn't running on this machine.");
  if (!stoppableStep(s.step)) throw new Error(`It is at "${s.steps.at(-1)?.replace(/^\d\d:\d\d:\d\d /, "") ?? s.step}", which can't be stopped half-way. Only building can.`);
  const alive = scriptAlive(s);
  if (alive && typeof s.pid === "number") {
    const { killTree } = await import("./sessionActions");
    killTree(s.pid);
  }
  const t = new Date();
  const hhmmss = [t.getHours(), t.getMinutes(), t.getSeconds()].map((x) => String(x).padStart(2, "0")).join(":");
  const note = `Stopped${byLabel ? ` from ${byLabel.replace(/[\r\n<>]/g, " ").slice(0, 60)}` : ""} while building. This machine keeps running the version it had; if the build folder was left part-written it repairs itself with a new update.`;
  writeJson(STATUS_FILE, { ...s, state: "failed", step: "finished", note, steps: [...s.steps, `${hhmmss} ${note}`], at: Date.now() } satisfies UpdateStatus);
  fs.rmSync(path.join(DATA, "watchdog.pause"), { force: true });
  return note;
}

export function readUpdateStatus(): UpdateStatus | null {
  const s = readJson<UpdateStatus>(STATUS_FILE);
  if (s && !Array.isArray(s.steps)) s.steps = s.steps ? [String(s.steps)] : [];
  return s;
}

/** rule 166: scheduled work on this machine waits while its update builds (pure rule: holdForUpdate). */
export function updateHoldsWork(): boolean {
  try {
    const s = readUpdateStatus();
    return holdForUpdate(s, Date.now(), scriptAlive(s));
  } catch {
    return false; // unreadable report: never a reason to skip the day's schedules
  }
}

/**
 * Start the detached update script for a job. It outlives this server (it is the thing that
 * restarts it) and reports through data/update-status.json, which the next server reads.
 */
export function launchUpdate(jobId: string, by: string): void {
  const safeBy = by.replace(/[^\w .-]/g, "").slice(0, 60) || "Mission Control";
  writeJson(STATUS_FILE, { jobId, by: safeBy, state: "running", step: "starting", steps: [], startedAt: Date.now(), at: Date.now() } satisfies UpdateStatus);
  const win = process.platform === "win32";
  const script = path.join(REPO, "scripts", win ? "self-update.ps1" : "self-update.sh");
  if (!fs.existsSync(script)) throw new Error(`${path.basename(script)} is missing from this install.`);
  // Windows: through cmd.exe. powershell.exe started DETACHED by itself (no console) exits at once
  // with code 0 and runs nothing - found by testing; so does conhost --headless under a detached
  // cmd. A detached cmd that starts powershell works and outlives this server, but that PowerShell
  // has to make a console of its own, and where Windows Terminal is the default terminal an empty
  // Terminal window then sat on screen for the whole update, "-WindowStyle Hidden" or not (measured
  // 2026-12-06, rule 89). So: cmd with a console that has no window, `start /b` puts PowerShell in it,
  // cmd exits; the script still outlives this server (libuv's job lets a child's children go; tested
  // by a real update of this machine). jobId matches ID_RE and safeBy is letters, digits, spaces, dots
  // and dashes; a script path cmd.exe could misread makes `launchLine` refuse, and the old way is used.
  const psArgs = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", script, "-JobId", jobId, "-By", safeBy];
  // a full path that exists: `start` must never be left to search (it answers a miss with a box on screen)
  const psExe = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const line = win && fs.existsSync(psExe) ? launchLine(psExe, psArgs) : null;
  const child = !win
    ? spawn("bash", [script, jobId, safeBy], { cwd: REPO, detached: true, stdio: "ignore", env: cleanEnv() })
    : line
      ? spawn("cmd.exe", ["/d", "/s", "/c", line], { cwd: REPO, stdio: "ignore", windowsHide: true, windowsVerbatimArguments: true, env: cleanEnv() })
      : spawn("cmd.exe", ["/d", "/c", "powershell.exe", ...psArgs], { cwd: REPO, detached: true, stdio: "ignore", windowsHide: true, env: cleanEnv() });
  child.on("error", () => {});
  child.unref();
  if (win && line) endIfStuck(child);
}
