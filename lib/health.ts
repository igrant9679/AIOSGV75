import { unloadText } from "./modelMemoryRules";
import { claudeLoad } from "./claudeLoadRules";
import { cpuVerdict, quietLine } from "./cpuRules";
import { linkVerdict, sharedWith } from "./netLinkRules";
import { spawn } from "child_process";
import fs from "fs";
import { exeExists } from "./exeExists";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { cleanEnv } from "./runners";
import { waitingText } from "./scheduleRules";
import { listSchedules } from "./schedules";
import { daemonStatus } from "./daemons";
import { clusterStatus, groupMasterElsewhere, isMasterNow, readConfig } from "./cluster";
import { vaultAvailable, vaultInfo } from "./vault";
import { sendTelegram } from "./telegram";
import { effectiveNetSettings, productName } from "./netSettings";
import { readRemoteSessions, readShareState } from "./sessionShare";
import { API_KEY_VARS, subscriptionOnly } from "./runners";
import { hermesHome } from "./hermesSessions";
import { hermesCommand, noProviderPicked, providerName } from "./hermesModelRules";
import { isLocalEndpoint, readRegistry } from "./registry";
import { MEM_FULL, MEM_WARN, linkProblem, memPressure, readLoad, topLine } from "./machineLoad";
import { readPause } from "./fleetPause";
import { REPORT_FRESH_MS, snapshotPlan } from "./healthRules";
import { hasCard, healthAlerts } from "./healthAlertRules";
import { TOOL_TRIES } from "./hermesGatewayRules";
import { readStored, readStoredSync, replaceFile } from "./safeWrite";
import { serverTaskSay } from "./restartRules";
import { bigOnes, testsSay, upFor } from "./testServerRules";

/**
 * Health checks — the things that, when broken, make Mission Control quietly
 * stop working. (2026-11: the Claude CLI login expired and every scheduled
 * job failed for a week with nothing but "mission failed" to show for it.)
 *
 * Each machine checks ITSELF every 10 minutes (not master-gated: a signed-out
 * CLI on a backup node matters the moment it becomes master). Results live in
 * data/health.json, re-read on every call (AGENTS.md rule 1). Telegram alerts
 * are opt-in: one message when a check starts failing, one when it recovers.
 *
 * Read-only toward credentials: `claude auth status` and `codex login status`
 * report sign-in state without spending quota; no login file is opened. Codex's says "logged in" for any file, so its
 * sign-in is also tried, twice a day, with a question to OpenAI that uses nothing of the plan (rule 267).
 */

/** "info" = an optional install worth knowing about (not a problem; never alerts). */
export type HealthLevel = "ok" | "info" | "warn" | "fail" | "skip";

export interface HealthCheck {
  id: string;
  label: string;
  level: HealthLevel;
  detail: string;
  /** what to do about it (shown for warn/fail/info) */
  fix?: string;
  /** what stops working while this is broken */
  impact?: string;
  /** docs / downloads */
  links?: { label: string; url: string }[];
  /** a button for THIS machine's own report: POST /api/health with this body (e.g. the administrator fixes) */
  action?: { label: string; body: Record<string, unknown> };
  /** rule 200, "claude-login" only: the sign-in can't be used ("out": signed out; "failing": says signed in, runs fail); "soon": it ends in days (rule 256) */
  signIn?: "out" | "failing" | "soon";
  /** rule 332: what is wrong stands in the Inbox as a card of its own */
  carded?: boolean;
  /** rule 267, "codex-login" only: how that sign-in stands and when it was really tried (lib/codexSignInRules.ts) */
  codex?: import("./codexSignInRules").CodexLogin;
  /** rule 256: the last day the sign-in can last, and the first it may end, when Claude Code says so */
  endsAt?: number;
  endsFrom?: number;
  /** rule 261: Claude Code gives no end; endsAt is the latest it can be */
  latest?: boolean;
  /** rule 261: the machine that writes Daedalus's own texts while this one is signed out */
  standIn?: string;
  /** rule 256: this machine's Claude Code version ("claude-login" only) */
  cli?: string;
  /** rule 200: since when (this machine's own record, so a card keeps its time across checks) */
  since?: number;
  /** rule 200: the account it was signed in with, by name (never an address) */
  account?: string;
  /** rule 200: the sign-in error its tasks got ("failing" only) */
  signInError?: string;
  /** rule 235: another duty has told the owner about this failure, so Health sends only that it is healthy again */
  told?: boolean;
}

export interface HealthReport {
  host: string;
  checkedAt: number;
  ms: number;
  worst: HealthLevel;
  checks: HealthCheck[];
  /** checks that took over 5 seconds, slowest first (a run that took 16 minutes on Idris-2 said nothing about why) */
  slowest?: { id: string; ms: number }[];
  /** Node's file-reading threads in this server (rule 107: 16 when started by the watchdog or an update, else 4) */
  threads?: number;
}

interface HealthFile {
  report?: HealthReport;
  settings: { telegram: boolean };
  /** check id → level we last told you about on Telegram */
  notified: Record<string, HealthLevel>;
  /** check id → since when a failure you were told about has been a warning only (rule 237) */
  eased?: Record<string, number>;
  lastAlertAt?: number;
}

const FILE = path.join(process.cwd(), "data", "health.json");
const RANK: Record<HealthLevel, number> = { skip: 0, info: 0, ok: 1, warn: 2, fail: 3 };

export async function readHealthFile(): Promise<HealthFile> {
  try {
    const f = await readStored(FILE) as Partial<HealthFile>;
    return { settings: { telegram: false, ...(f.settings ?? {}) }, notified: f.notified ?? {}, eased: f.eased ?? {}, report: f.report, lastAlertAt: f.lastAlertAt };
  } catch {
    return { settings: { telegram: false }, notified: {} };
  }
}

async function writeHealthFile(mutate: (f: HealthFile) => void): Promise<HealthFile> {
  const f = await readHealthFile();
  mutate(f);
  await fsp.mkdir(path.dirname(FILE), { recursive: true });
  await replaceFile(FILE, JSON.stringify(f, null, 2));
  return f;
}

export async function setHealthSettings(patch: Partial<HealthFile["settings"]>): Promise<HealthFile["settings"]> {
  const f = await writeHealthFile((h) => {
    h.settings = { ...h.settings, ...patch };
  });
  return f.settings;
}

// ─── helpers ───

function run(cmd: string, args: string[], timeoutMs = 20_000, shell = true): Promise<{ code: number | null; out: string; missing: boolean }> {
  return new Promise((resolve) => {
    let out = "";
    let done = false;
    const finish = (code: number | null, missing = false) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code, out, missing });
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(cmd, args, { shell, cwd: os.homedir(), env: cleanEnv(), windowsHide: true });
    } catch {
      resolve({ code: null, out: "", missing: true });
      return;
    }
    const timer = setTimeout(() => {
      child.kill();
      finish(null);
    }, timeoutMs);
    child.stdout?.on("data", (c: Buffer) => (out += c.toString("utf8")));
    child.stderr?.on("data", (c: Buffer) => (out += c.toString("utf8")));
    child.on("error", () => finish(null, true));
    child.on("close", (code) => {
      // shell: "'x' is not recognized" / "command not found" → not installed
      finish(code, /is not recognized as an internal or external command|command not found|ENOENT/i.test(out));
    });
  });
}

const fmtAgo = (ts: number) => {
  const m = Math.round((Date.now() - ts) / 60_000);
  if (m < 60) return `${m}m ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 1440)}d ago`;
};

// ─── checks ───

/**
 * Rule 200: the Claude sign-in problem in a form other machines and networks can act on: `signIn`, `since` (kept in
 * data/claude-signin.json while the problem lasts) and the account's name, so the Board can say "Sign in to Claude
 * again on WIN-AI1, with the account it had". The account is read from ~/.claude.json's account block (no
 * credentials); its name is the owner's (Connections) or Claude's display name, never an address.
 */
const SIGNIN_FILE = path.join(process.cwd(), "data", "claude-signin.json");
async function signInMark(c: HealthCheck, problem: "out" | "failing" | null): Promise<HealthCheck> {
  const { nextMemory, accountShown } = await import("./signInRules");
  let prev = null;
  try {
    prev = await readStored(SIGNIN_FILE);
  } catch {
    /* first time */
  }
  const mem = nextMemory(prev, problem, Date.now());
  // rule 256: written again at every check while it lasts. Whoever sends work here compares this file's time with Claude
  // Code's own sign-in file, which also changes for other reasons (a connector's sign-in is kept in it)
  if (problem || JSON.stringify(mem) !== JSON.stringify(prev)) await replaceFile(SIGNIN_FILE, JSON.stringify(mem)).catch(() => {});
  // "ends soon" is not a problem yet: nothing fails, so data/claude-signin.json (which keeps Claude work away) stays empty
  if (!problem && c.signIn !== "soon") return c;
  let account: string | undefined;
  try {
    const { claudeAccountLabel } = await import("./sessions");
    const a = await claudeAccountLabel();
    const named = a.account ? (await import("./connections")).readAccountNames()[`claude:${a.account}`] : undefined;
    account = accountShown(named) ?? accountShown(a.label);
  } catch {
    /* no account block */
  }
  // rule 261: the machine that writes for this one meanwhile, so the card can say so
  const standIn = problem ? await import("./standIn").then((m) => m.standInNow()).catch(() => undefined) : undefined;
  return { ...c, signIn: problem ?? "soon", ...(mem.since ? { since: mem.since } : {}), ...(account ? { account } : {}), ...(standIn ? { standIn } : {}) };
}

async function checkClaude(): Promise<HealthCheck> {
  const c = await checkClaudeLogin();
  if (c.id !== "claude-login") return c;
  if (c.level === "fail" && /^Signed out\b/.test(c.detail)) return signInMark(c, "out");
  if (c.level === "ok" || c.signIn === "soon" || (c.level === "warn" && c.cli)) {
    // signed in on paper: the newest Claude task this machine ran says whether the sign-in still works
    const [{ listJobs }, { jobsVerdict }] = await Promise.all([import("./sessionActions"), import("./signInRules")]);
    // the sign-in file changes when Claude signs in or renews: a failure from before it no longer counts
    const signedInAt = (await fsp.stat(path.join(os.homedir(), ".claude", ".credentials.json")).catch(() => null))?.mtimeMs ?? 0;
    // rule 261: Daedalus's own writing counts like a task: when it fails to sign in, so will the next task
    const own = (await import("./standIn")).ownCall();
    const mine = own ? [{ tool: "claude", host: os.hostname(), status: own.ok ? "done" : "error", error: own.error, finishedAt: own.at }] : [];
    const v = jobsVerdict([...(await listJobs().catch(() => [])), ...mine], os.hostname(), Date.now(), signedInAt);
    if (v.failing)
      return signInMark(
        {
          ...c,
          level: "fail",
          detail: `Says it is signed in, but Claude's tasks on this machine fail to sign in (last ${fmtAgo(v.at ?? Date.now())}): ${v.error}. The sign-in ran out and wasn't renewed.`,
          signIn: undefined,
          fix: "In Daedalus: Settings → Models & settings → Claude & Codex, Sign in again (from any browser). Or open a new PowerShell window (not a terminal inside the Claude app), run `claude auth login` and sign in with the same account. If PowerShell doesn't know claude: `& \"$env:USERPROFILE\\.local\\bin\\claude.exe\" auth login`. Then press Re-check.",
          ...(v.error ? { signInError: v.error } : {}),
        },
        "failing",
      );
  }
  return signInMark(c, null);
}

/** This machine's Claude Code version, asked of the CLI at most once a minute (two checks want it at the same time). */
let versionAsked: { at: number; v: Promise<string | undefined> } | null = null;
function claudeVersion(): Promise<string | undefined> {
  if (!versionAsked || Date.now() - versionAsked.at > 60_000) versionAsked = { at: Date.now(), v: run("claude", ["--version"], 15_000).then((r) => (r.missing ? undefined : r.out.match(/\d+\.\d+\.\d+/)?.[0])) };
  return versionAsked.v;
}

async function checkClaudeLogin(): Promise<HealthCheck> {
  const base = {
    id: "claude-login",
    label: "Claude Code CLI login",
    impact: "Agents, missions, scheduled jobs, Board and Group with AI can't run Claude on this machine.",
  };
  const r = await run("claude", ["auth", "status", "--json"]);
  if (r.missing) return { ...base, level: "fail", detail: "The claude command isn't installed or isn't on PATH.", fix: `Install Claude Code, then restart ${productName()}.` };
  try {
    const j = JSON.parse(r.out.slice(r.out.indexOf("{"), r.out.lastIndexOf("}") + 1)) as {
      loggedIn?: boolean;
      authMethod?: string;
      apiProvider?: string;
      subscriptionType?: string;
      loginExpiresAt?: unknown;
    };
    // Signed in, but not with the subscription: every run is billed per token.
    const viaApi = /api[ _-]?key|console/i.test(j.authMethod ?? "") || (!!j.apiProvider && j.apiProvider !== "firstParty");
    if (j.loggedIn && viaApi) {
      return {
        ...base,
        level: "warn",
        detail: `Signed in with ${j.authMethod || j.apiProvider}, not a Claude subscription - every run here is billed per token.`,
        fix: "Open a terminal, run `claude`, type /login and choose your Claude subscription. Then press Re-check.",
        impact: "Claude runs on this machine are charged to an API account.",
      };
    }
    if (j.loggedIn) {
      const { KEEPS_SIGNIN, PROOF_MAX_MS, dayWords, endWords, endsAtFrom, endsFromText, endsSoon, latestEnd, olderThan } = await import("./signInRules");
      const cli = await claudeVersion();
      const now = Date.now();
      const told = endsAtFrom(j.loginExpiresAt, now);
      // rule 261: a sign-in made with an older Claude Code has no end date; the day it first worked gives the latest it can be
      const latest = told === undefined ? latestEnd(readHeadless(), now) : undefined;
      const endsAt = told ?? latest;
      // the first day it may end is only in the text form: asked when the end is near enough to matter
      const near = told !== undefined && told - now < 10 * 24 * 3600e3 ? endsFromText((await run("claude", ["auth", "status", "--text"])).out) : {};
      const ends = { ...(endsAt !== undefined ? { endsAt } : {}), ...(near.from !== undefined ? { endsFrom: near.from } : {}), ...(latest !== undefined ? { latest: true } : {}) };
      const inUse = latest !== undefined ? ` at the latest: it was already in use on ${dayWords(latest - PROOF_MAX_MS)}, and Claude Code doesn't say when this one ends` : "";
      const known = { ...ends, ...(cli ? { cli } : {}) };
      const plan = j.subscriptionType ? `${j.subscriptionType} subscription` : j.authMethod && j.authMethod !== "none" ? j.authMethod : "";
      if (endsSoon({ ...ends, nearly: near.nearly }, now))
        return {
          ...base,
          ...known,
          signIn: "soon",
          level: "warn",
          detail: `Signed in${plan ? ` (${plan})` : ""}, but the sign-in ends ${near.nearly ? "any day now" : endWords(ends, now)}${inUse}. A Claude sign-in lasts 30 days at most and isn't renewed by using it.`,
          fix: "Settings → Models & settings → Claude & Codex, Sign in again: approve on Claude's page in your own browser. Do it before it ends and nothing stops.",
        };
      if (olderThan(cli, KEEPS_SIGNIN))
        return {
          ...base,
          ...known,
          level: "warn",
          detail: `Signed in${plan ? ` (${plan})` : ""}, but Claude Code here is ${cli}: versions before ${KEEPS_SIGNIN} could lose their sign-in when the computer woke from sleep.`,
          fix: "Update Claude Code on this machine: Settings → Models & settings → Claude & Codex, Update.",
        };
      return { ...base, ...known, level: "ok", detail: `Signed in${plan ? ` (${plan})` : ""}.${endsAt !== undefined ? ` The sign-in ends ${endWords(ends, now)}${inUse}.` : ""}` };
    }
    return {
      ...base,
      ...(await claudeVersion().then((cli) => (cli ? { cli } : {}))),
      level: "fail",
      detail: "Signed out — the login expired or was never set up. The desktop app has its own login, so it can look fine while this is broken.",
      fix: "In Daedalus: Settings → Models & settings → Claude & Codex, Sign in again (from any browser). Or open a new PowerShell window (not a terminal inside the Claude app), run `claude auth login` and sign in with the account this machine had. If PowerShell doesn't know claude, Daedalus finds it in %USERPROFILE%\\.local\\bin or %APPDATA%\\npm: `& \"$env:USERPROFILE\\.local\\bin\\claude.exe\" auth login`. Then press Re-check.",
    };
  } catch {
    return { ...base, level: "warn", detail: `Couldn't read login status${r.code === null ? " (timed out)" : ""}.`, fix: "Run `claude auth status` in a terminal to see why." };
  }
}

/**
 * Does an UNATTENDED Claude still use the sign-in (rule 78)? Everything Daedalus runs by itself is `claude -p`.
 * Claude Code's documentation says its bare mode, in which "OAuth and keychain are never read", will become the
 * default for `-p` in a later release. The day a CLI update does that, `claude auth status` still says signed in
 * while every reply, agent and schedule fails. So once per Claude Code VERSION on each machine, one tiny real
 * call (Haiku, no tools, no MCP, an empty folder) proves it; the answer is kept in data/claude-headless.json and
 * a failure is tried again after 6 hours. A plan limit or a signed-out CLI proves nothing and is not recorded.
 * A proof is also about ONE sign-in: when that stops working the proof is marked lost, and the next sign-in is tried
 * with a call of its own (`proofStands`, lib/signInRules.ts).
 * The call runs in the background: Health never waits for it.
 */
const HEADLESS_FILE = path.join(process.cwd(), "data", "claude-headless.json");
const HEADLESS_RETRY_MS = 6 * 3600_000;
type HeadlessProof = import("./signInRules").RunProof;
let headlessProbe: Promise<void> | null = null;

function readHeadless(): HeadlessProof | null {
  try {
    const j = readStoredSync(HEADLESS_FILE) as HeadlessProof;
    return typeof j?.version === "string" && typeof j.at === "number" ? j : null;
  } catch {
    return null;
  }
}

/** One small unattended call with this version, now: rule 236 asks before any other machine gets it. */
export async function proveHeadless(version: string): Promise<{ proof: "yes" | "no" | "unknown"; why?: string }> {
  const kept = readHeadless();
  const { proofStands } = await import("./signInRules");
  if (kept?.ok && proofStands(kept, version, Date.now())) return { proof: "yes" };
  return probeHeadless(version);
}

/** Rule 261: a new Claude sign-in was made here: what was proved before is about the last one. */
export async function newSignIn(): Promise<void> {
  const proof = readHeadless();
  if (proof && !proof.lost) await replaceFile(HEADLESS_FILE, JSON.stringify({ ...proof, lost: true } satisfies HeadlessProof));
}

async function probeHeadless(version: string): Promise<{ proof: "yes" | "no" | "unknown"; why?: string }> {
  // this machine's own Claude, never another's standing in for it (rule 261)
  const [{ claudeHere }, { isLimitError }, { nextProof }] = await Promise.all([import("./githubReport"), import("./fallbackPlan"), import("./signInRules")]);
  const r = await claudeHere("Reply with the single word: ok", "haiku");
  if (!r.error && r.text.trim()) {
    await replaceFile(HEADLESS_FILE, JSON.stringify(nextProof(readHeadless(), { version, at: Date.now(), ok: true })));
    return { proof: "yes" };
  }
  const error = (r.error || "no reply came back").slice(0, 300);
  if (isLimitError(error)) return { proof: "unknown", why: "that sign-in is at its limit" };
  // a failure only counts while the CLI itself says it is signed in: otherwise the login check already says why
  const st = await run("claude", ["auth", "status", "--json"]);
  if (!/"loggedIn"\s*:\s*true/.test(st.out)) return { proof: "unknown", why: "Claude Code is signed out there" };
  await replaceFile(HEADLESS_FILE, JSON.stringify(nextProof(readHeadless(), { version, at: Date.now(), ok: false, error })));
  return { proof: "no", why: error };
}

async function checkClaudeHeadless(login: HealthCheck | null): Promise<HealthCheck | null> {
  const base = {
    id: "claude-headless",
    label: "Claude Code, unattended",
    impact: "Replies, agents, Work tasks, schedules and session notes all run Claude unattended on this machine; they fail while the app itself looks signed in.",
  };
  const version = await claudeVersion();
  if (!version) return null;
  const proof = readHeadless();
  // rule 200: an unattended call proved once per version says nothing while the sign-in itself can't be used
  // (WIN-AI2 showed "runs unattended… proved 17d ago" while signed out, 2026-12-22), nor about the next sign-in
  if (login?.signIn && login.signIn !== "soon") {
    if (proof && !proof.lost) await replaceFile(HEADLESS_FILE, JSON.stringify({ ...proof, lost: true } satisfies HeadlessProof)).catch(() => {});
    return { ...base, level: "skip", detail: "Waits for the Claude Code sign-in above." };
  }
  const { proofStands } = await import("./signInRules");
  const current = proof && proofStands(proof, version, Date.now()) ? proof : null;
  if (current?.ok) return { ...base, level: "ok", detail: `Claude Code ${version} runs unattended with your sign-in (proved ${fmtAgo(current.at)}; proved again when Claude Code updates or you sign in again).` };
  if ((!current || Date.now() - current.at > HEADLESS_RETRY_MS) && !headlessProbe) {
    headlessProbe = probeHeadless(version)
      .then(() => {}, () => {})
      .finally(() => (headlessProbe = null));
  }
  if (current) {
    const signIn = /not logged in|\/login|authentication|invalid api key|401|oauth/i.test(current.error ?? "");
    return {
      ...base,
      level: "fail",
      detail: `Claude Code ${version} is signed in, but an unattended call failed ${fmtAgo(current.at)}: ${current.error}${signIn ? " This is what happens when a Claude Code update stops reading your sign-in for unattended runs (its bare mode)." : ""}`,
      fix: signIn
        ? `Don't update Claude Code on the other machines yet (Fleet → Setup shows each machine's version). On this one go back a version: \`claude install <the version another machine runs>\`, then press Re-check. Then update ${productName()} (Fleet → Versions): a newer build may already handle it.`
        : "Run `claude -p \"say ok\"` in a terminal on this machine to see the full error, then press Re-check (it is tried again every 6 hours).",
    };
  }
  return { ...base, level: "info", detail: `Checking that Claude Code ${version} still runs unattended with your sign-in (one small call, once per version and per sign-in). The answer shows at the next health check.` };
}

/** rule 72: the Google AI Ultra sign-in of each Hermes Bot here (7 days, never renewed by itself). */
async function checkHermesSignIn(): Promise<HealthCheck | null> {
  const { signInHealth } = await import("./hermesSignIn");
  const label = (await readConfig().catch(() => null))?.label || os.hostname();
  const h = signInHealth(label);
  if (!h) return null;
  return { id: "hermes-signin", label: "Hermes Bots: Google AI Ultra sign-in", impact: "Jobs for a Bot on the Ultra plan, including Work's coding jobs, fail on this machine once its sign-in runs out.", ...h };
}

async function checkCodex(): Promise<HealthCheck> {
  const base = { id: "codex-login", label: "Codex CLI login", impact: "Codex workers and the ChatGPT usage meter stop updating." };
  const r = await run("codex", ["login", "status"]);
  if (r.missing) return { ...base, level: "skip", detail: "Codex isn't installed on this machine.", codex: { state: "none" } };
  const [{ proveCodex, codexAccountName }, { limitWords }] = await Promise.all([import("./codexSignIn"), import("./codexSignInRules")]);
  const again = "In Daedalus: Settings → Models & settings → Claude & Codex, Sign in again under Codex (from any browser). Or open a new PowerShell window (not a terminal inside the Claude app), run `codex login` and sign in with ChatGPT. If PowerShell doesn't know codex: `& \"$env:APPDATA\\npm\\codex.cmd\" login`.";
  if (r.code === 0 && /logged in/i.test(r.out)) {
    const how = r.out.match(/logged in using ([^\r\n]+)/i)?.[1]?.trim();
    if (how && /api/i.test(how)) {
      return {
        ...base,
        level: "warn",
        detail: `Signed in using ${how}, not your ChatGPT subscription - every run here is billed per token.`,
        fix: "Open a terminal, run `codex logout`, then `codex login` and sign in with ChatGPT.",
        impact: "Codex runs on this machine are charged to an OpenAI API account.",
        codex: { state: "api" },
      };
    }
    const m = await proveCodex({ signedIn: true, fresh: freshRun }).catch(() => null);
    const name = await codexAccountName(m?.account).catch(() => undefined);
    const known = { ...(name ? { account: name } : {}), ...(limitWords(m?.limits) ? { plan: limitWords(m?.limits) } : {}) };
    if (m?.state === "failing") return { ...base, level: "warn", detail: `Says it is signed in, but the sign-in doesn't work: ${m.error ?? "OpenAI doesn't accept it any more"} (first seen ${fmtAgo(m.since ?? m.at)}).`, fix: again, codex: { state: "failing", tried: m.at, since: m.since, error: m.error, ...known } };
    const works = m?.state === "ok";
    return { ...base, level: "ok", detail: `Signed in${how ? ` using ${how}` : ""}${works ? `${known.plan ? ` (${known.plan})` : ""}. OpenAI answered for it ${fmtAgo(m.at)}` : ". It couldn't be tried yet: OpenAI didn't answer"}.`, codex: { state: "ok", ...(works ? { tried: m.at } : {}), ...known } };
  }
  if (!/not logged in/i.test(r.out)) return { ...base, level: "warn", detail: `Couldn't read its login status${r.code === null ? " (timed out)" : ""}.`, fix: "Run `codex login status` in a terminal to see why.", codex: { state: "unknown" } };
  const out = await proveCodex({ signedIn: false }).catch(() => null);
  if (out?.state === "never") return { ...base, level: "info", detail: "Installed, and never signed in here. Nothing is wrong: Daedalus uses its other tools.", fix: again.replace("Sign in again under Codex", "Sign in under Codex"), codex: { state: "never" } };
  return { ...base, level: "warn", detail: `Signed out${out?.since ? ` (first seen ${fmtAgo(out.since)})` : ""}.`, fix: again, codex: { state: "out", since: out?.since } };
}

/**
 * Subscriptions, not API tokens: are provider keys being kept away from the
 * agent CLIs, and which agents here are billed per token regardless?
 */
async function checkBilling(): Promise<HealthCheck> {
  const base = { id: "billing", label: "Subscriptions, not API tokens" };
  const present = API_KEY_VARS.filter((k) => !!process.env[k]);
  const reg = await readRegistry().catch(() => null);
  const metered = (reg?.llms ?? []).filter((l) => !isLocalEndpoint(l.baseUrl)).map((l) => l.name || l.id);
  const meteredNote = metered.length
    ? ` Added by API key, so billed by their provider (per token unless it is a flat-rate plan): ${metered.join(", ")}.`
    : "";
  if (!subscriptionOnly() && present.length) {
    return {
      ...base,
      level: "warn",
      detail: `MC_ALLOW_API_KEYS=1 is set and ${present.join(", ")} ${present.length === 1 ? "is" : "are"} in the environment, so agent CLIs can run on an API key instead of their subscription.${meteredNote}`,
      fix: "Remove MC_ALLOW_API_KEYS from .env.local and restart, unless this machine is meant to run a CLI on an API key.",
      impact: "CLI runs on this machine may be charged per token.",
    };
  }
  const own = present.includes("ANTHROPIC_API_KEY") ? " If it is set for all of Windows, a Claude you open yourself in a terminal uses ANTHROPIC_API_KEY and is charged by use." : ""; // rule 378
  const kept = present.length
    ? ` ${present.join(", ")} ${present.length === 1 ? "is" : "are"} set here but kept away from the agent CLIs.${own}`
    : "";
  return {
    ...base,
    level: metered.length ? "info" : "ok",
    detail: `Claude Code, Codex and the other agent CLIs run on their own sign-in; provider API keys are never passed to them.${kept}${meteredNote}`,
  };
}

async function checkSchedules(): Promise<HealthCheck[]> {
  const out: HealthCheck[] = [];
  const schedules = (await listSchedules().catch(() => [])).filter((s) => s.enabled);
  if (schedules.length === 0) return [{ id: "schedules", label: "Scheduled jobs", level: "skip", detail: "No schedules are enabled." }];

  const failing = schedules.filter((s) => s.lastStatus && /error|fail/i.test(s.lastStatus));
  const isMaster = await isMasterNow().catch(() => true);
  if (!isMaster) {
    // schedules.json is per machine and only the master fires it — results here are history
    const c = await clusterStatus().catch(() => null);
    const master = c?.master ?? "another machine";
    const last = Math.max(0, ...failing.map((s) => s.lastRun ?? 0));
    // Older than a day: history, and not worth a word - this machine can't run them again to
    // clear it while it isn't master (Raider18 told of a sign-in that failed 56 days ago).
    if (!failing.length || Date.now() - last > 24 * 60 * 60 * 1000) return [{ id: "schedules", label: "Scheduled jobs", level: "ok", detail: `Not run here right now — ${master} is master and runs them.` }];
    return [
      {
        id: "schedules",
        label: "Scheduled jobs",
        level: "warn",
        detail: `${master} runs schedules now. When this machine last ran them (${fmtAgo(last)}), ${failing.length} of ${schedules.length} failed: ${failing[0].lastStatus}`,
        fix: `Fix this machine's login checks before it takes over as master again, and check Health on ${master}.`,
      },
    ];
  }
  if (failing.length) {
    const since = Math.min(...failing.map((s) => s.lastRun ?? Date.now()));
    out.push({
      id: "schedules",
      label: "Scheduled jobs",
      level: "fail",
      detail: `${failing.length} of ${schedules.length} failed on their last run (${failing.map((s) => s.title.replace(/^[^\p{L}\p{N}]+/u, "")).join(", ")}) — oldest failure ${fmtAgo(since)}. ${failing[0].lastStatus}`,
      fix: failing.every((s) => /Telegram delivery failed/.test(s.lastStatus ?? ""))
        ? "The job ran; only the Telegram message failed (its result is in the vault). Sends are retried, so a one-off network hiccup clears itself on the next run; if it repeats, check the Telegram settings, then Schedule → Run now."
        : "Usually a signed-out CLI — fix any login check above, then run one from Schedule → Run now.",
      impact: "Briefs, reports and upkeep jobs aren't being produced.",
    });
  } else {
    // rule 323: it isn't lost, and nothing has to be run again by hand
    const wait = waitingText(schedules);
    if (wait) out.push({ id: "schedules", label: "Scheduled jobs", level: "warn", detail: wait, fix: "Nothing to run by hand: it goes on by itself. If it waits for a sign-in, that is all it needs from you." });
    else out.push({ id: "schedules", label: "Scheduled jobs", level: "ok", detail: `${schedules.length} enabled, all last runs succeeded.` });
  }

  {
    const overdue = schedules.filter((s) => s.nextRun && s.nextRun < Date.now() - 15 * 60_000);
    if (overdue.length) {
      out.push({
        id: "scheduler",
        label: "Scheduler",
        level: "warn",
        detail: `${overdue.length} schedule(s) are more than 15 minutes overdue (${overdue.map((s) => s.title).join(", ")}).`,
        fix: `The schedule tick may be stuck — restart ${productName()} (stop.cmd, then the startup launcher).`,
      });
    }
  }
  return out;
}

async function checkVault(): Promise<HealthCheck> {
  const base = { id: "vault", label: "Obsidian vault (shared brain)", impact: "Memory, chat logs, journal and cross-machine sync stop." };
  if (await vaultAvailable()) return { ...base, level: "ok", detail: "Reachable." };
  return { ...base, level: "fail", detail: `Can't reach ${vaultInfo().root}.`, fix: "Make sure OneDrive is running and the vault folder is synced to this machine." };
}

/** Rule 194: the files Daedalus needs to start, restart and update itself; put back from git when they go missing. */
async function checkStartupFiles(): Promise<HealthCheck> {
  const [{ startupFilesState }, { startupVerdict }] = await Promise.all([import("./startupFiles"), import("./startupFilesRules")]);
  const v = startupVerdict(startupFilesState(), Date.now(), process.cwd());
  return { id: "startup-files", label: "Startup files", impact: "Without them Daedalus doesn't start after a restart or power cut, and can't update itself.", ...v };
}

/** OneDrive itself: the vault folder can be there and still not be syncing (lib/vaultSync.ts). */
async function checkVaultSync(): Promise<HealthCheck | null> {
  const c = await clusterStatus().catch(() => null);
  const base = { id: "vault-sync", label: "OneDrive sync (the shared brain)", impact: "Memory, approvals, runs and the other machines' status stop travelling: a machine looks offline to the rest while it is on." };
  const dup = (await import("./cluster")).duplicateHost();
  if (c && c.config.enabled && dup) {
    return { ...base, level: "fail", detail: `Another PC uses this PC's computer name (${c.self}): it calls itself "${dup.label}"${dup.installDir ? ` (installed in ${dup.installDir})` : ""}. Machines are told apart by computer name, so the two overwrite each other's status, both try to be master, and OneDrive fills Fleet with copies.`, fix: "Rename one of the two PCs: Settings → System → About → Rename this PC (e.g. to its label), then restart it. Then remove the leftover entries in Fleet." };
  }
  const od = (await import("./machineUpkeep")).oneDriveState();
  // a restart made at this very check isn't "stopped again": the next check (5 min) says whether it stayed up
  if (od && od.running === false && od.checkedAt && Date.now() - od.checkedAt < 15 * 60_000 && !(od.restartedAt && od.restartedAt >= od.checkedAt - 60_000)) {
    return { ...base, level: "fail", detail: `OneDrive for ${od.name} (the library that holds the vault) isn't running on this machine.${od.restartedAt ? ` Daedalus started it at ${new Date(od.restartedAt).toLocaleTimeString()} (${od.restarts} time${od.restarts === 1 ? "" : "s"} so far); it stopped again.` : ""}`, fix: "Start OneDrive from the Start menu and sign in to that account if it asks. If it keeps stopping, look at its error near the clock." };
  }
  if (od?.restartedAt && Date.now() - od.restartedAt < 6 * 3600_000) {
    return { ...base, level: "warn", detail: `OneDrive for ${od.name} had stopped on this machine; Daedalus started it again at ${new Date(od.restartedAt).toLocaleTimeString()}. Shared files catch up over the next minutes.`, fix: "Nothing, unless it stops again." };
  }
  if (!c || !c.config.enabled || c.nodes.length < 2) return null;
  // rule 235: on the master, say what Daedalus is doing about its own OneDrive; it fails only once that didn't help
  if (c.masterIsSelf) {
    const own = (await import("./selfHeal")).ownSyncView(!!c.selfSyncStalled);
    if (own) {
      const since = own.since ? ` (noticed at ${new Date(own.since).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })})` : "";
      const what = c.selfSyncStalled ? `OneDrive on this machine isn't syncing${since}: your other machines answer over the network, but their shared files here are old.` : `OneDrive on this machine isn't uploading${since}: your other machines get nothing new from it.`;
      return { ...base, level: own.level, detail: `${what} ${own.say}`, fix: own.fix, ...(own.told ? { told: true } : {}) };
    }
  }
  if (c.selfSyncStalled) {
    return { ...base, level: "fail", detail: "OneDrive on this machine isn't syncing: your other machines answer over the network, but their shared files here are old.", fix: "Start or resume OneDrive on this machine (the cloud icon near the clock; sign in if it asks)." };
  }
  const stalled = c.nodes.filter((n) => n.syncStalled);
  if (stalled.length) {
    return { ...base, level: "warn", detail: `OneDrive isn't syncing on ${stalled.map((n) => `${n.label || n.host} (last synced ${Math.max(1, Math.round((Date.now() - (n.vaultTs || n.ts)) / 60000))} minutes ago)`).join(", ")}. ${stalled.length > 1 ? "They are" : "It is"} on and reachable over the network.`, fix: "On that machine, start or resume OneDrive (the cloud icon near the clock; sign in if it asks)." };
  }
  const skewed = c.nodes.filter((n) => n.clockOffMin);
  if (skewed.length) {
    const say = (m: number) => `${Math.abs(m)} min ${m < 0 ? "behind" : "ahead of"} this one`;
    return { ...base, level: "warn", detail: `The clock is wrong on ${skewed.map((n) => `${n.label || n.host} (about ${say(n.clockOffMin!)})`).join(", ")}. Machines judge each other by the time on their heartbeats, so a wrong clock makes a running machine look off and can leave two machines thinking they are master.`, fix: "On that machine: Settings → Time & language → Date & time → turn on Set time automatically and press Sync now." };
  }
  return { ...base, level: "ok", detail: "The other machines' shared files are current here." };
}

async function checkDaemons(): Promise<HealthCheck[]> {
  const list = await daemonStatus().catch(() => []);
  // rule 196: what the keep-running look did for llama.cpp, said on its line
  const llamaNote = list.some((d) => d.id === "llama-router" && d.installed)
    ? await Promise.all([import("./llamaCpp"), import("./llamaCppRules")])
        .then(([l, r]) => r.keepNote(l.readKeep(), Date.now(), list.some((d) => d.id === "llama-router" && d.running)))
        .catch(() => null)
    : null;
  return list
    .filter((d) => d.installed)
    .map((d): HealthCheck =>
      d.running && d.console === "waiting"
        ? {
            // an older version started it with no console, so its helper programs open windows (rule 89)
            id: `daemon-${d.id}`,
            label: d.label,
            level: "info" as const,
            detail: `Running on port ${d.port}, but started by an older version: blank windows may flash up on this PC about once a minute. It restarts by itself as soon as nothing is using it (waiting since ${new Date(d.waitingSince ?? Date.now()).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}: ${d.waitingWhy ?? "in use"}).`,
            fix: "Nothing to do: within ten minutes of the last local-model use it restarts out of sight.",
          }
        : d.running
        ? { id: `daemon-${d.id}`, label: d.label, level: "ok" as const, detail: d.console === "own" ? `Running on port ${d.port}, out of sight (its helper programs open no windows).` : `Running on port ${d.port}.` }
        : {
            id: `daemon-${d.id}`,
            label: d.label,
            level: "warn" as const,
            detail: `Installed but not answering on port ${d.port}.`,
            fix: `Start it from Settings, or by hand: ${d.manual}`,
          },
    )
    .map((h) => (h.id === "daemon-llama-router" && llamaNote ? { ...h, detail: `${h.detail} ${llamaNote}` } : h));
}

/** a registered, enabled watchdog task whose last run worked (rule 109: only that answer is reused) */
function watchdogGood(out: string): boolean {
  try {
    const j = JSON.parse(out.trim().split(String.fromCharCode(10)).pop() ?? "") as { registered?: boolean; state?: string; lastResult?: number };
    return Boolean(j.registered) && !/disabled/i.test(j.state ?? "") && [0, 267009, 267011].includes(j.lastResult ?? 0);
  } catch {
    return false;
  }
}

async function checkWatchdog(): Promise<HealthCheck> {
  const base = { id: "watchdog", label: "Watchdog (auto-restart)", impact: "If the server stops, nothing brings it back until you log in again." };
  if (process.platform === "darwin") {
    // macOS: install.sh sets up a LaunchAgent (RunAtLoad + KeepAlive) instead of a scheduled task
    const uid = typeof process.getuid === "function" ? process.getuid() : 0;
    const r = await run("launchctl", ["print", `gui/${uid}/ai.missioncontrol.server`], 10_000, false);
    if (r.code === 0) return { ...base, label: "Start at login (LaunchAgent)", level: "ok", detail: `Loaded - starts at login and restarts ${productName()} if it stops.` };
    return { ...base, label: "Start at login (LaunchAgent)", level: "warn", detail: `Not set up - ${productName()} won't start by itself after a restart.`, fix: "Run the installer again (bash install.sh) -> Modify -> Auto-start." };
  }
  if (process.platform !== "win32") return { ...base, level: "skip", detail: "Windows and macOS only." };
  try {
    const pause = await fsp.stat(path.join(process.cwd(), "data", "watchdog.pause")).catch(() => null);
    if (pause && Date.now() - pause.mtimeMs < 2 * 3_600_000) {
      // the update script pauses the watchdog while it builds and removes the file when done (rule 109)
      const upd = JSON.parse(await fsp.readFile(path.join(process.cwd(), "data", "update-status.json"), "utf8").catch(() => "{}")) as { state?: string; step?: string; at?: number };
      if (upd.state && !/^(done|failed)$/.test(upd.state) && Date.now() - (upd.at ?? 0) < 60 * 60_000) {
        return { ...base, level: "info", detail: `Paused by the update that is running (${(upd.step ?? upd.state).slice(0, 80)}); it resumes when the update ends.` };
      }
      return { ...base, level: "warn", detail: `Paused ${fmtAgo(pause.mtimeMs)} (data\\watchdog.pause) — it resumes on its own after 2 hours.`, fix: "Delete data\\watchdog.pause to resume now." };
    }
  } catch {
    /* no pause file */
  }
  const ps =
    "$t = Get-ScheduledTask -TaskName 'Mission Control Watchdog' -ErrorAction SilentlyContinue; " +
    "if (-not $t) { '{\"registered\":false}' } else { $i = $t | Get-ScheduledTaskInfo; " +
    "@{ registered = $true; state = \"$($t.State)\"; lastResult = $i.LastTaskResult; lastRun = $i.LastRunTime.ToString('o'); " +
    // rule 309: does the server run in the task of its own, where a time limit in a coding session is far less likely to hit it?
    "server = \"$((Get-ScheduledTask -TaskName 'Mission Control Server' -ErrorAction SilentlyContinue).State)\" } | ConvertTo-Json -Compress }";
  const r = await keepGood("watchdog-task", 30 * 60_000, (x) => watchdogGood(x.out), () => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], 20_000, false));
  try {
    const j = JSON.parse(r.out.trim().split(/\r?\n/).pop() ?? "") as { registered: boolean; state?: string; lastResult?: number; lastRun?: string; server?: string };
    if (!j.registered) return { ...base, level: "warn", detail: "The 5-minute watchdog task isn't registered.", fix: `Run install-watchdog.cmd in the ${productName()} folder.` };
    if (/disabled/i.test(j.state ?? "")) return { ...base, level: "warn", detail: "The watchdog task is disabled.", fix: "Enable “Mission Control Watchdog” in Task Scheduler, or rerun install-watchdog.cmd." };
    // 0 = success, 267009 = running now, 267011 = not run yet
    if (j.lastResult && ![0, 267009, 267011].includes(j.lastResult)) {
      return { ...base, level: "warn", detail: `Last run returned code ${j.lastResult}.`, fix: "Run `.\\watchdog.ps1 -Status` in PowerShell to see the log." };
    }
    const last = j.lastRun ? Date.parse(j.lastRun) : 0;
    return { ...base, level: "ok", detail: `Registered${last > 0 ? `, last ran ${fmtAgo(last)}` : ""}.${serverTaskSay(j.server, productName())}` };
  } catch {
    return { ...base, level: "warn", detail: "Couldn't read the watchdog task.", fix: "Run `.\\watchdog.ps1 -Status` in PowerShell." };
  }
}

/**
 * Can this machine be woken from Daedalus, and does it come back by itself after a power cut (rule 94)? From its own
 * records (lib/wake.ts). Never above "info": a laptop on Wi-Fi is normal, and the BIOS and sign-in are the owner's.
 */
/** Rule 167: the day's self-test, as the vault file has it (the same answer on every machine). Never above warn: the test tells the owner itself. */
async function checkSelfTest(): Promise<HealthCheck | null> {
  const { readSelfTest } = await import("./selfTest");
  const { summaryLine } = await import("./selfTestRules");
  const f = readSelfTest();
  const s = summaryLine(f, Date.now());
  return { id: "self-test", label: "Daily self-test", level: s.level, detail: s.text, ...(s.level === "warn" ? { fix: s.fix ?? "Open Fleet → Daily self-test to see why.", impact: "One of the four things Daedalus is for (sending work to every machine, shared memory, context, reporting) did not work on at least one machine." } : {}) };
}

/** Rule 173: what self-healing fixed or couldn't fix in the last day (the same answer on every machine). Never above warn: it tells the owner itself. */
async function checkSelfHeal(): Promise<HealthCheck | null> {
  const { healView } = await import("./selfHeal");
  const v = healView();
  return { id: "self-heal", label: "Self-healing", level: v.summary.level, detail: v.summary.text, ...(v.summary.level === "warn" ? { fix: "Open Fleet → Daily self-test → Self-healing to see what it tried.", impact: "A machine's OneDrive or its version is still behind after Daedalus tried to fix it." } : {}) };
}

async function checkWake(): Promise<HealthCheck | null> {
  if (process.platform !== "win32") return null;
  const { readWakeInfo, refreshWakeInfo } = await import("./wake");
  const w = readWakeInfo() ?? (await refreshWakeInfo());
  const { wakeAdvice } = await import("./wakeRules");
  const a = wakeAdvice(w);
  return {
    id: "wake",
    label: "Wake from Daedalus, power cuts",
    impact: "After a power cut or a shutdown, this machine stays off (or at the sign-in screen) until someone is there.",
    level: a.level === "ok" ? "ok" : "info",
    detail: `${a.wake} ${a.powerCut}`,
    ...(a.fixes.length ? { fix: a.fixes.join(" ") } : {}),
  };
}

/**
 * Restarts, shutdowns, crashes and sleep in the last week, from this machine's own System log (rule 131). Warns on a
 * crash or a stop without shutting down (a power cut, a freeze); planned restarts and sleep are only reported.
 */
async function checkRestarts(): Promise<HealthCheck | null> {
  if (process.platform !== "win32") return null;
  const { readPowerInfo, refreshPowerInfo } = await import("./restarts");
  const p = readPowerInfo() ?? (await refreshPowerInfo());
  const { powerSummary } = await import("./restartRules");
  const s = powerSummary(p);
  if (!s) return null;
  // rule 184: whether Daedalus keeps it awake; a machine that should be kept awake and isn't is worth a warning
  const { keepAwakeState } = await import("./keepAwake");
  const { keepAwakeText } = await import("./keepAwakeRules");
  const kas = keepAwakeState();
  const ka = keepAwakeText(kas);
  // a sleep a power cut caused: plugged in it never sleeps, so on battery Windows' sleep timer has already run out
  const { powerCutSleep } = await import("./restartRules");
  const cut = powerCutSleep(p, { keptOnBattery: !!kas?.want });
  const level = (ka.level === "warn" || cut?.level === "warn") && s.level === "ok" ? "warn" : s.level;
  return {
    id: "restarts",
    label: "Restarts and sleep",
    impact: "While it is restarting, asleep or stopped, this machine's work waits and the others see it as off.",
    level,
    detail: `${s.text} ${ka.text}${cut ? ` Power cut: ${cut.text}` : ""}`,
    ...(s.level === "warn"
      ? { fix: "A stop without shutting down is a power cut, a freeze that needed the power button, or a crash. Several in a week: check the power supply or UPS, Windows Update's history and Reliability Monitor (perfmon /rel) on this machine." }
      : {}),
  };
}

/** Rule 298: did Daedalus's own server stop by itself while the computer ran on, when, and why? */
async function checkServerStops(): Promise<HealthCheck | null> {
  if (process.platform !== "win32") return null;
  const { readPowerInfo } = await import("./restarts");
  const { serverSummary } = await import("./restartRules");
  const s = serverSummary(readPowerInfo());
  if (!s) return null;
  return {
    id: "server-stops",
    label: `${productName()} keeps running`,
    impact: "While it is stopped, nothing starts or answers on this machine, and the others can't reach it.",
    level: s.level,
    detail: s.text,
    ...(s.fix ? { fix: s.fix } : {}),
  };
}

/**
 * This PC's clock against the internet's. Heartbeats carry the writer's time, so a clock a few minutes off makes
 * a running machine look off to the others, and the machine itself only sees the OTHERS as wrong (CommunityForce's
 * WIN-06, 2026-11-30). References: the Date header of Windows' own connectivity check and Google's.
 */
async function checkClock(): Promise<HealthCheck | null> {
  const base = { id: "clock", label: "Clock", impact: "The other machines see this one as off, or think nobody is master, and schedules may run twice or not at all." };
  // two independent references (rule 31: cross-check a new metric); they must agree, or nothing is said
  const offsetFrom = async (url: string): Promise<number | null> => {
    try {
      const t0 = Date.now();
      const r = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(8_000), cache: "no-store" });
      const t1 = Date.now();
      const d = Date.parse(r.headers.get("date") ?? "");
      return Number.isFinite(d) ? (t0 + t1) / 2 - d : null; // + = this clock is ahead
    } catch {
      return null; // offline: can't tell
    }
  };
  const [a, b] = await Promise.all([offsetFrom("http://www.msftconnecttest.com/connecttest.txt"), offsetFrom("http://www.google.com/generate_204")]);
  if (a === null && b === null) return null;
  if (a !== null && b !== null && Math.abs(a - b) > 60_000) return null; // the references disagree
  const off = a ?? b!;
  const mins = Math.round(Math.abs(off) / 60_000);
  if (Math.abs(off) < 90_000) return { ...base, level: "ok", detail: "Matches the internet's time." };
  const fixes = (await import("./machineUpkeep")).lastAdminFixes();
  const tried = fixes && Date.now() - fixes.at < 30 * 60_000 && fixes.failed.some((f) => /clock/i.test(f)) ? ` The last try said: ${fixes.failed.find((f) => /clock/i.test(f))}` : "";
  return {
    ...base,
    level: "warn",
    detail: `This PC's clock is about ${mins || 1} minute${mins === 1 ? "" : "s"} ${off > 0 ? "ahead" : "behind"}.${tried}`,
    fix: process.platform === "win32" ? "Press the button and click Yes when Windows asks: it turns on Set time automatically and syncs now. Or: Settings → Time & language → Date & time → Set time automatically, Sync now." : "Turn on automatic time (NTP) in this computer's settings.",
    ...(process.platform === "win32" ? { action: { label: "Fix with administrator approval", body: { action: "admin-fix" } } } : {}),
  };
}

/** LAN link (lib/peer.ts): the listener is up, Windows Firewall lets it through, and which LAN machines answer. */
async function checkLan(): Promise<HealthCheck | null> {
  const c = await clusterStatus().catch(() => null);
  if (!c || !c.config.enabled) return null;
  const base = { id: "lan", label: "LAN link", impact: "Machines fall back to OneDrive (1-2 minutes) instead of talking directly in seconds." };
  const { peerListening, peerListenError, probePeer, readNetwork, modeOf } = await import("./peer");
  const { PEER_PORT } = await import("./netAddrs");
  if (!(await peerListening())) {
    const why = peerListenError();
    return { ...base, level: "warn", detail: `This machine's LAN listener isn't running on port ${PEER_PORT}${why ? ` (${why}); it tries again every minute` : ""}.`, fix: `Restart ${productName()} (stop.cmd, then it restarts within 5 minutes). If another program uses the port, set MC_PEER_PORT=3102 in .env.local.` };
  }
  if (process.platform === "win32") {
    const r = await keepGood("firewall-rule", 6 * 3_600_000, (x) => x.out.trim().endsWith("yes"), () => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "if (Get-NetFirewallRule -DisplayName 'Mission Control LAN link' -ErrorAction SilentlyContinue) { 'yes' } else { 'no' }"], 15_000, false));
    if (r.out.trim().endsWith("no")) {
      return {
        ...base,
        level: "warn",
        detail: `Windows Firewall has no rule for the LAN link (port ${PEER_PORT}), so other machines may not reach this one directly.`,
        fix: `Press the button and click Yes when Windows asks (on this PC). Or, in an administrator PowerShell: New-NetFirewallRule -DisplayName 'Mission Control LAN link' -Direction Inbound -Protocol TCP -LocalPort ${PEER_PORT} -Action Allow -Profile Domain,Private`,
        action: { label: "Fix with administrator approval", body: { action: "admin-fix" } },
      };
    }
  }
  const net = await readNetwork();
  const lan = c.nodes.filter((n) => !n.self && n.online && modeOf(net, n.host) !== "offlan");
  const probes = await Promise.all(lan.map(async (n) => ({ n, p: await probePeer(n.host) })));
  const down = probes.filter((x) => !x.p.ok);
  const offlan = c.nodes.filter((n) => !n.self && modeOf(net, n.host) === "offlan").map((n) => n.label);
  const tail = offlan.length ? ` Off-LAN (OneDrive only): ${offlan.join(", ")}.` : "";
  if (down.length) {
    return {
      ...base,
      level: "info",
      detail: `Not reachable over the LAN: ${down.map((x) => x.n.label).join(", ")} - using OneDrive for ${down.length > 1 ? "them" : "it"}.${tail}`,
      fix: `Update ${productName()} there (update.cmd) and allow port 3101 in its firewall; or mark it Off-LAN on Fleet → Network if it's away from this network.`,
    };
  }
  return { ...base, level: "ok", detail: `Listening on port ${PEER_PORT}.${lan.length ? ` Direct link to ${lan.map((n) => n.label).join(", ")}.` : ""}${tail}` };
}

/** The session-alert hook in Claude Code (lib/hooks.ts). */
async function checkHook(): Promise<HealthCheck | null> {
  const { readAlertSettings } = await import("./sessionEvents");
  const { hookStatus } = await import("./hooks");
  const [s, h] = await Promise.all([readAlertSettings(), hookStatus()]);
  const base = { id: "hook", label: "Session alerts hook", impact: "Sessions on this machine can't tell Command → Needs you when they wait for you or finish." };
  if (!s.hooks) return { ...base, level: "skip", detail: "Turned off (Fleet → Session alerts)." };
  if (h.claude === "no-claude") return { ...base, level: "skip", detail: "Claude Code isn't on this machine." };
  if (h.claude === "installed") return { ...base, level: "ok", detail: `Installed in Claude Code${h.codex === "installed" ? " and Codex" : ""}.` };
  if (h.claude === "unreadable") {
    return {
      ...base,
      level: "warn",
      detail: `Claude Code's settings file (.claude\\settings.json in this user's folder) can't be read or isn't valid JSON, so ${productName()} can't check or add its hook: it never changes a file it can't read.`,
      fix: "Open the file and correct it (a comment, a trailing comma or a second {...} are the usual causes), then press Re-check. Claude Code also reports the problem when it starts.",
    };
  }
  return { ...base, level: "info", detail: `Not installed yet in Claude Code - ${productName()} adds it within 10 minutes.`, fix: "Or now: Fleet → Session alerts → install now." };
}

async function checkCluster(): Promise<HealthCheck | null> {
  const c = await clusterStatus().catch(() => null);
  if (c && !c.config.enabled) {
    const master = await groupMasterElsewhere();
    if (!master) return null; // a lone machine
    return {
      id: "cluster",
      label: "Machine group",
      level: "warn",
      detail: `This machine shares the vault with a machine group (master: ${master}) but hasn't joined it, so it holds back: no scheduled jobs and no bridge status here.`,
      fix: "Settings → Machine Group & Roles → tick “Enable machine-group coordination”, role Workstation, Save. (Or run the installer → Modify → 1.)",
    };
  }
  if (!c) return null;
  const others = c.nodes.filter((n) => !n.self);
  const offline = others.filter((n) => !n.online);
  const base = { id: "cluster", label: "Machine group" };
  if (!c.master) {
    // rule 95: say since when, who had it, and whether a backup should be taking over
    const gap = await import("./masterWatch").then((m) => m.currentGap()).catch(() => null);
    if (!gap) return { ...base, level: "info", detail: "The master's lease hasn't reached this machine yet (OneDrive is behind, or the web front hears a master)." };
    const { gapText } = await import("./masterWatchRules");
    const t = gapText(gap);
    return { ...base, level: "warn", detail: `${t.title}${gap.minutes ? ` (${gap.minutes} min)` : ""}. ${t.body}`, fix: "Switch the master back on (Fleet → Wake & power cuts), or set a machine that stays on to role Backup in Settings → Machine Group & Roles." };
  }
  // rule 95: a backup says what it holds ready to take over
  let ready = "";
  if (c.config.role === "backup" && !c.masterIsSelf) {
    const m = await import("./masterWatch").then((x) => x.mirrorSummary()).catch(() => null);
    const tg = (await import("./telegram")).telegramTransport() === "bot" ? "it can send Telegram itself" : "it has no Telegram bot of its own (only OpenClaw, if set up)";
    if (!m || m.ageMin > 30)
      return { ...base, level: "warn", detail: `This machine is the backup but ${m ? `its copy of the master's schedules is ${m.ageMin} min old` : "has no copy of the master's schedules yet (it makes one within 5 minutes)"}.`, fix: "Check that the master answers on the LAN (Fleet → Machines)." };
    ready = ` This machine is the backup: ready with ${m.enabled} of ${m.count} schedules from ${m.from} (copied ${m.ageMin} min ago); ${tg}.`;
  }
  if (offline.length) {
    return {
      ...base,
      level: "warn",
      detail: `${offline.length} of ${others.length} other machine(s) offline: ${offline.map((n) => `${n.host} (last seen ${fmtAgo(n.ts)}; ${quietLine(n.load)})`).join(" ")}${ready}`,
      fix: `Wake or start ${productName()} on them — or remove a retired machine in Settings → Machines.`,
    };
  }
  const backups = c.nodes.filter((n) => n.role === "backup" && n.host !== c.master);
  const cover = backups.length ? ` Backup: ${backups.map((n) => n.label || n.host).join(", ")}.` : " No backup is set, so nothing takes over if it goes off.";
  const back = c.masterIsSelf ? await import("./masterWatch").then((x) => x.lastHandBack()).catch(() => null) : null;
  return { ...base, level: "ok", detail: `${others.length + 1} machines online; master is ${c.master}.${ready || cover}${back ? ` ${back.text}` : ""}` };
}

async function checkSharing(): Promise<HealthCheck | null> {
  const c = await clusterStatus().catch(() => null);
  if (!c?.config.enabled) return null;
  const base = { id: "sharing", label: "Session sharing", impact: "Other machines stop seeing this machine's sessions, conversations and tool memory." };
  const [last, remote] = await Promise.all([readShareState(), readRemoteSessions().catch(() => [])]);
  const from = remote.length ? ` Receiving from ${remote.map((r) => r.label || r.host).join(", ")}.` : " No other machine shares yet.";
  if (!last) return { ...base, level: "warn", detail: "This machine hasn't shared yet (it runs every 5 minutes after start-up)." + from };
  if (Date.now() - last.at > 30 * 60_000) {
    return { ...base, level: "warn", detail: `Last shared ${fmtAgo(last.at)}.${from}`, fix: "Check that the vault is reachable, or press Share now on the Fleet page." };
  }
  const part = last.partial ? ` ${last.partial.total - last.partial.done} of its ${last.partial.total} session files couldn't be read yet, so they are left out.` : "";
  return { ...base, level: "ok", detail: `Shared ${fmtAgo(last.at)}.${part}${from}` };
}

async function checkDisk(): Promise<HealthCheck> {
  const base = { id: "disk", label: "Free disk space", impact: "Session indexing, logs and builds start failing when the disk fills." };
  try {
    const st = await fsp.statfs(process.cwd());
    const freeGb = (Number(st.bavail) * Number(st.bsize)) / 1024 ** 3;
    const drive = path.parse(process.cwd()).root;
    const detail = `${freeGb.toFixed(1)} GB free on ${drive}`;
    if (freeGb < 1) return { ...base, level: "fail", detail, fix: "Free up space on this drive." };
    if (freeGb < 5) return { ...base, level: "warn", detail, fix: "Free up space soon." };
    return { ...base, level: "ok", detail };
  } catch {
    return { ...base, level: "skip", detail: "Couldn't read free space." };
  }
}

/** Rule 332: a project's test server among what holds the memory, whose it is, and that it can go. */
function serversHint(l: NonNullable<ReturnType<typeof readLoad>>): string {
  const s = bigOnes(l.servers, l.commitLimitGb ?? l.memTotalGb)[0];
  if (!s) return testsSay(l.tests, Date.now()); // rule 372: tests at work give it back by themselves
  return ` The test server of “${s.project}” (${s.tool}, ${s.gb} GB, up for ${upFor(s.born, Date.now())}${s.session ? `, started by the session “${s.session}”` : ""}) is only for trying that project out: stopping it loses nothing. ${s.told ? "Its session has been told." : "The Inbox offers to stop it once the memory has been short for 10 minutes."}`;
}

/**
 * Memory, the way Windows runs out of it: the COMMIT charge (RAM + page file). Raider18 crashed
 * at its commit limit with RAM to spare (2026-11-25). Names what holds the memory, because the
 * fix is nearly always "close or turn off that".
 */
function checkMemory(): HealthCheck {
  const base = { id: "memory", label: "Memory", impact: "When memory runs out, Windows refuses it: Mission Control, Ollama and agent runs crash (0xC0000409)." };
  const l = readLoad();
  if (!l) return { ...base, level: "skip", detail: "Not sampled yet (every minute)." };
  const p = memPressure(l) ?? 0;
  const what = typeof l.commitUsed === "number" ? `commit ${l.commitUsed}% of ${l.commitLimitGb} GB (RAM ${l.memUsed}%)` : `RAM ${l.memUsed}% of ${l.memTotalGb} GB`;
  const top = topLine(l);
  const detail = `${what}${top ? ` · biggest: ${top}` : ""}`;
  const wgp = l.top.find((x) => /^wgp\.py$/i.test(x.name));
  const hint = wgp
    ? ` ${wgp.name}${wgp.count > 1 ? ` ×${wgp.count}` : ""} (${wgp.gb.toFixed(1)} GB) is WanGP's MCP server, started by every Claude session that loads your MCP servers: turn it off in Claude's MCP settings while you're not making video.`
    : serversHint(l);
  // rule 96: what the memory guard did, and the model kept loaded here
  let mm = "";
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(process.cwd(), "data", "model-memory.json"), "utf8")) as { warm?: string | null; unloads?: { model: string; gb: number; pressure: number; at: number }[] };
    const last = (raw.unloads ?? []).filter((u) => Date.now() - u.at < 24 * 3600_000).pop();
    if (last) mm += ` · ${unloadText(last, Date.now())}`;
    if (raw.warm) mm += ` · keeps ${raw.warm} loaded`;
  } catch {
    /* never used */
  }
  if (p >= MEM_FULL) return { ...base, level: "fail", ...(bigOnes(l.servers, l.commitLimitGb ?? l.memTotalGb).length ? { carded: true } : {}), detail: detail + mm, fix: `Close something big now.${hint} Runs send no new work here until it drops.` };
  if (p >= MEM_WARN) return { ...base, level: "warn", detail: detail + mm, fix: `Close what you don't need.${hint}` };
  return { ...base, level: "ok", detail: detail + mm };
}

/**
 * The web front link on this machine (rule 99). Area51 (on another network) was set up on the front on
 * 2026-12-06, but the front never counted it and nothing on Area51 said why.
 */
async function checkWebFront(): Promise<HealthCheck | null> {
  const wf = await import("./webFront");
  const [c, st] = await Promise.all([wf.readFront(), wf.readFrontState()]);
  const base = { id: "web-front", label: "Web front", impact: "Without it, this machine can only be reached over your home network: from another network (or the web front) it can't be asked or changed." };
  const others = [...(await import("./cluster")).frontHeard().keys()].filter((h) => h !== os.hostname());
  if (!c.url || !c.key) {
    if (c.optOut) return { ...base, level: "skip", detail: "Disconnected on purpose." };
    // a machine that isn't on the front hears nobody there: judge by the group instead (a lone machine needs no front)
    const group = (await clusterStatus().catch(() => null))?.nodes.length ?? 0;
    if (!others.length && group <= 1) return null;
    return {
      ...base,
      level: "info",
      detail: `This machine's ${productName()} isn't connected to the web front${others.length ? ` (${others.length} other machine${others.length === 1 ? " is" : "s are"})` : ""}. Signing in to the web front in a browser here doesn't connect it: the machine itself needs the address and key.`,
      fix: "Fleet → Web front on this machine: paste the web front's address and the same key your other machines use, then Connect.",
    };
  }
  if (c.mode === "off") return { ...base, level: "skip", detail: "Turned off on this machine (Fleet → Web front)." };
  // rule 241: a network key is right on that network's own machines; the group is what the vault knows (a machine heard
  // only on the front may be another network's), and the first minutes after a start hear nobody yet
  const nodes = (await clusterStatus().catch(() => null))?.nodes ?? [];
  const { networkKeyNote } = await import("./webFrontRules");
  const key = networkKeyNote({ networkKey: /^mce_/.test(c.key), others: nodes.filter((n) => n.host !== os.hostname() && (n.vaultTs ?? 0) > 0).map((n) => ({ online: Boolean(n.online), viaFront: Boolean(n.viaFront) })), settled: process.uptime() > 300 });
  const asOther = key.note;
  if (st.connected) return { ...base, level: key.warn ? "warn" : "ok", detail: `Connected to ${c.url.replace(/^https?:\/\//, "")} (${c.mode === "view" ? "view only" : "full"}).${asOther}` };
  const since = st.at ? ` (last change ${fmtAgo(st.at)})` : "";
  // a failed try writes "disconnected: <reason>" and retries within a minute: only a try still under way is "connecting"
  const failed = /^disconnected/.test(st.note ?? "");
  if (!failed && st.at && Date.now() - st.at < 2 * 60_000) return { ...base, level: "info", detail: `Connecting to ${c.url.replace(/^https?:\/\//, "")}…` };
  return {
    ...base,
    level: "warn",
    detail: `Not connected${since}${st.note ? `: "${st.note.replace(/^disconnected:?\s*/, "").slice(0, 140) || "the connection closed"}"` : ""}. It retries by itself about once a minute.${asOther}`,
    fix: /wrong key/i.test(st.note ?? "") ? "Fleet → Web front: paste the key again (the one your other machines use)." : "Check the address in Fleet → Web front, and that this machine can reach the internet. It retries by itself.",
  };
}

/** Rule 98: more Claude processes than this machine carries comfortably, naming the sessions left idle. */
async function checkClaudeLoad(): Promise<HealthCheck | null> {
  const l = readLoad();
  if (!l) return null;
  const claude = l.top.find((x) => /^claude(\.exe)?$/i.test(x.name));
  if (!claude) return null;
  const { liveClaudeProcesses } = await import("./sessions");
  const live = [...(await liveClaudeProcesses().catch(() => new Map())).values()].map((x) => ({ name: x.name, status: x.status, updatedAt: x.updatedAt, kind: x.kind }));
  const v = claudeLoad({ processes: claude.count, gb: claude.gb, memTotalGb: l.memTotalGb, cpu: l.cpu, pressure: memPressure(l), memWarn: MEM_WARN, live, now: Date.now() });
  return { id: "claude-load", label: "Claude sessions", impact: "Every open Claude session keeps a process and its MCP servers running; too many slow the whole machine down.", ...v };
}

/** Rule 122: what is using the processor, and a warning after 10 minutes at 90% or more. */
async function checkCpu(): Promise<HealthCheck | null> {
  const l = readLoad();
  // rules 272, 273: who exactly, from the last look while the processor was as busy as now, and whether that work gives way
  const [{ lookText, sessionShare }, { giveWayOn }] = await Promise.all([import("./cpuLookRules"), import("./giveWay")]);
  const look = l?.look && l.look.parts.length && (l.cpu ?? 0) >= 40 ? { text: lookText(l.look), yields: giveWayOn() && sessionShare(l.look) >= 0.5 } : undefined;
  const v = l ? cpuVerdict(l, Date.now(), look) : null;
  if (!v) return null;
  return { id: "cpu", label: "Processor", impact: "While the processor is full, updates take far longer, Health and questions to this machine time out, and it can look switched off to the others.", ...v };
}

/** Cable or Wi-Fi, and whether the Wi-Fi is steady (rule 101): a machine that drops off can't be reached or updated. */
async function checkNetLink(): Promise<HealthCheck | null> {
  const link = readLoad()?.link;
  // rule 220: drops the other machines had in the same minutes are the network's, not this PC's
  const shared = link?.kind === "wifi" && link.outages?.length ? await import("./wifiWatch").then((m) => m.sharedDropsNow()).catch(() => []) : [];
  const v = linkVerdict(link, sharedWith(shared, os.hostname(), Date.now()));
  const base = { id: "net-link", label: "Network connection", impact: "While the connection drops, the other machines can't reach this one: updates and remote requests wait, and it can look switched off." };
  if (!v) {
    const why = linkProblem();
    return why ? { ...base, level: "skip", detail: `Couldn't read how this machine is connected: ${why}.` } : null;
  }
  return { id: "net-link", label: "Network connection", impact: "While the connection drops, the other machines can't reach this one: updates and remote requests wait, and it can look switched off.", ...v };
}

/** Fleet → Pause: worth seeing on every machine while it lasts (a forgotten pause stops the schedules). */
function checkFleetPause(): HealthCheck {
  const base = { id: "fleet-pause", label: "Fleet pause", impact: "Schedules, watchers, approved missions and project runs are held on every machine until it ends." };
  const p = readPause();
  if (!p.paused) return { ...base, level: "ok", detail: "Not paused." };
  const since = p.at ? new Date(p.at).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }) : "?";
  const ends = p.until ? `ends by itself ${new Date(p.until).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}` : "until someone resumes it";
  return { ...base, level: "warn", detail: `Paused by ${p.by ?? "?"} since ${since}, ${ends}.${p.reason ? ` Reason: ${p.reason}` : ""}`, fix: "Resume from the banner at the top of any page, or Command → Fleet pause." };
}

/** Rule 114: can alerts reach the owner? The master judges for the fleet (devices + every machine's last day of sends). */
async function checkNotifyReach(): Promise<HealthCheck | null> {
  if (!(await isMasterNow().catch(() => false))) return null;
  const base = { id: "notify-reach", label: "Notifications reach you", impact: "Alerts (a machine went quiet, nothing is master, something waits on you) and the morning brief may not reach you." };
  const [{ ownerDevices }, { notifyView }, { notifyHealth }] = await Promise.all([import("./push"), import("./notifyLog"), import("./notifyLogRules")]);
  // rule 216: a network managed from the owner's own one, with nothing set up here: that one passes its alerts on
  const { homeAskedAt, onlyHomeTells } = await import("./netAlerts");
  if (await onlyHomeTells().catch(() => false)) {
    const at = (await homeAskedAt().catch(() => null)) ?? Date.now();
    const min = Math.max(0, Math.round((Date.now() - at) / 60_000));
    return { ...base, level: "ok", detail: `No phone or Telegram is set up on this network, so your own network passes its alerts on to you. It last asked for them ${min < 1 ? "just now" : `${min} min ago`}.` };
  }
  // the owner's devices only: an assistant's phone doesn't get the owner's alerts (rule 86)
  const devices = await ownerDevices().catch(() => [] as { label: string }[]);
  const day = await notifyView(24 * 3_600_000);
  const { alertsTo, chatId } = effectiveNetSettings();
  const app = alertsTo === "hermes" ? ((await import("./hermesPush").then((m) => m.hermesPushMachines()).catch(() => []))[0]?.label ?? null) : null;
  // a network whose alerts were moved off Telegram on purpose isn't missing it (rule 206)
  const v = notifyHealth(devices, day.entries, Boolean(chatId) || alertsTo === "hermes" || alertsTo === "phone", app);
  // rule 197: say where alerts go
  const { alertsToSay } = await import("./alertRouteRules");
  const phones = await import("./push").then((m) => m.ownerPhones()).catch(() => 0);
  return { ...base, level: v.level, detail: `${v.detail} ${alertsToSay(alertsTo, phones, app)}`, ...(v.fix ? { fix: v.fix } : {}) };
}

function checkAlertsTransport(enabled: boolean): HealthCheck {
  const net = effectiveNetSettings();
  const viaBot = Boolean(net.botToken);
  if (enabled && !net.chatId && net.alertsTo !== "phone" && net.alertsTo !== "hermes") {
    return { id: "alerts", label: "Health alerts", level: "warn", detail: "On, but no Telegram chat ID is set for this network.", fix: "Settings → This network → Telegram: find your chat ID and save." };
  }
  const hasOpenClaw = !viaBot && (process.env.PATH ?? "").split(path.delimiter).some((d) => {
    try {
      return fs.existsSync(path.join(d, "openclaw.cmd")) || fs.existsSync(path.join(d, "openclaw.exe")) || fs.existsSync(path.join(d, "openclaw"));
    } catch {
      return false;
    }
  });
  const base = { id: "alerts", label: "Health alerts" };
  if (!enabled) return { ...base, level: "skip", detail: "Off — turn on to get a message when a check starts failing." };
  // rule 197: alerts set to go to the phone don't need Telegram (it stands in only while no phone is signed up)
  if (net.alertsTo === "phone") return { ...base, level: "ok", detail: "On, sent to your phone (Alerts go to: phone, in the Inbox)." };
  if (net.alertsTo === "hermes") return { ...base, level: "ok", detail: "On, sent to the Hermes app on your phone (Alerts go to: Hermes app, in the Inbox)." };
  if (viaBot) return { ...base, level: "ok", detail: "On, sent through the Telegram Bot API." };
  if (hasOpenClaw) return { ...base, level: "ok", detail: "On, sent through OpenClaw." };
  return { ...base, level: "warn", detail: "On, but this machine has no way to send: no bot token and no openclaw command.", fix: "Settings → This network → Telegram: paste the bot token from @BotFather." };
}

// ─── companions: optional installs, with instructions + links ───

const HERMES_LINKS = [
  { label: "Hermes install guide", url: "https://hermes-agent.nousresearch.com/docs/getting-started/installation" },
  { label: "Hermes on GitHub", url: "https://github.com/NousResearch/hermes-agent" },
];
const OPENCLAW_LINKS = [
  { label: "OpenClaw install guide", url: "https://docs.openclaw.ai/install" },
  { label: "Getting started", url: "https://docs.openclaw.ai/start/getting-started" },
  { label: "OpenClaw on GitHub", url: "https://github.com/openclaw/openclaw" },
];

/**
 * Installed is not signed in. Hermes signs in to a provider of its own (Nous
 * Portal, or an OAuth plan chosen in `hermes model`), and a signed-out Hermes
 * looks healthy right up to the moment a run fails. Asks Hermes itself
 * (`hermes auth status <provider>`); its auth file is never opened.
 */
/**
 * Reuse a GOOD answer from a slow check for a while in background runs (rule 109). The firewall rule, the watchdog
 * task and Hermes's sign-in each start a program on every run, ~20 s each on Legion7 (2026-12-07), and change
 * rarely. A run someone pressed Re-check for (`freshRun`) always asks again; a warning or failure is never reused.
 */
const keptG = globalThis as { __mcHealthKept?: Map<string, { at: number; v: unknown }> };
const kept = (keptG.__mcHealthKept ??= new Map());
async function keepGood<T>(key: string, ttlMs: number, good: (v: T) => boolean, work: () => Promise<T>): Promise<T> {
  const k = kept.get(key);
  if (!freshRun && k && Date.now() - k.at < ttlMs) return k.v as T;
  const v = await work();
  if (good(v)) kept.set(key, { at: Date.now(), v });
  else kept.delete(key);
  return v;
}

/** Hermes providers that are a server of this machine's (or one with an address of its own): nobody signs in to those. */
const NO_SIGN_IN = /^(custom|llamacpp|llama\.cpp|ollama|lmstudio|vllm)\b/i;
async function checkHermesLogin(bin: string): Promise<HealthCheck> {
  const base = { id: "hermes-login", label: "Hermes sign-in", impact: "Hermes chats, missions that use Hermes, goal mode and Hermes sessions started from here all fail on this machine." };
  // model.provider is the first `provider:` in config.yaml (the `model:` block comes first)
  const cfgFile = path.join(hermesHome(), "config.yaml");
  const provider = (await fsp.readFile(cfgFile, "utf8").catch(() => "")).match(/^\s+provider:\s*["']?([\w.-]+)/m)?.[1];
  if (!provider) return { ...base, level: "info", detail: "Hermes has no provider chosen yet.", fix: `On this machine, in PowerShell, run \`${hermesCommand(bin, "model")}\`.` };
  if (noProviderPicked(provider)) {
    // `hermes auth status auto` answers "logged out" even while Hermes is signed in (rule 202), so ask about Nous instead
    const n = await run(bin, ["auth", "status", "nous"]);
    const inNous = /nous:\s*(logged in|signed in|authenticated)/i.test(n.out);
    return {
      ...base,
      level: "warn",
      detail: `No provider is picked (Hermes says "auto"). Hermes is left like this after signing out, and before the first sign-in.${inNous ? " It is signed in to Nous, but may not use it until Nous is picked." : ""}`,
      fix: `On this machine, in PowerShell, run \`${hermesCommand(bin, "portal")}\`: it signs in to Nous and lets you pick the model. Then press Re-check.`,
    };
  }
  // rule 274: `hermes auth status llamacpp` started Hermes on every run, 20 s of a busy WINAI5, to say nothing
  if (NO_SIGN_IN.test(provider)) return { ...base, level: "ok", detail: `Uses a model server of its own (${providerName(provider)}): no sign-in needed.` };
  const r = await keepGood(`hermes-auth:${provider}`, 30 * 60_000, (x) => /logged in|authenticated|configured|ready/i.test(x.out) && !/logged out|not logged in|expired/i.test(x.out), () => run(bin, ["auth", "status", provider]));
  const line = r.out.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/).map((l) => l.trim()).find((l) => l.toLowerCase().startsWith(provider.toLowerCase())) ?? "";
  if (/logged out|not logged in|no access token|expired/i.test(line)) {
    return {
      ...base,
      level: "warn",
      detail: `Signed out of ${provider} - ${line.replace(/^[^:]*:\s*/, "")}`,
      fix: provider === "nous" ? `On this machine, in PowerShell, run \`${hermesCommand(bin, "portal")}\` to sign in to Nous Portal. Then press Re-check.` : `On this machine, in PowerShell, run \`${hermesCommand(bin, "model")}\`, pick the provider and sign in. Then press Re-check.`,
    };
  }
  if (/logged in|authenticated|configured|ready/i.test(line)) return { ...base, level: "ok", detail: `Signed in to ${provider}.` };
  // an API-key provider has no login to report; say what we know instead of guessing
  return { ...base, level: "info", detail: line ? `Provider ${provider}: ${line.replace(/^[^:]*:\s*/, "")}` : `Couldn't read ${provider}'s sign-in status${r.code === null ? " (timed out)" : ""}.`, fix: "Run `hermes status` in a terminal to see every provider." };
}

async function checkCompanions(): Promise<HealthCheck[]> {
  const win = process.platform === "win32";
  const out: HealthCheck[] = [];

  // Hermes (Nous Research): goal mode + Control Room. Wired up via HERMES_BIN; its dashboard auto-starts.
  const hermesBin = process.env.HERMES_BIN;
  if (hermesBin && /^(off|none|disabled|no)$/i.test(hermesBin.trim())) {
    // rule 177: the owner doesn't run Hermes on this machine
    out.push({ id: "hermes", label: "Hermes (companion)", level: "info", detail: "Switched off on this machine (HERMES_BIN=off in .env.local): Daedalus doesn't start, check or offer Hermes here." });
  } else if (hermesBin && exeExists(hermesBin)) {
    // rule 182: the gateway's Webapp replaced the retired dashboard where Daedalus moved this machine
    const moved = (await import("./hermesWebapp")).readWebappState();
    const how =
      moved?.state === "moved"
        ? `its gateway serves the Webapp (port ${moved.port ?? 9119}) and starts with ${productName()}`
        : moved?.state === "failed"
          ? `its old dashboard starts with ${productName()}; moving it to the Webapp didn't work yet (${(moved.error ?? "").slice(0, 160)}), tried again in 6 hours`
          : `its dashboard starts with ${productName()}`;
    const gw = (await import("./hermesGateway")).readGatewayState();
    const restarted = gw?.restarted?.ok && gw.lastRestart && Date.now() - gw.lastRestart < 24 * 60 * 60_000 ? ` ${gw.restarted.say.replace(/\.$/, "")} at ${new Date(gw.lastRestart).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.` : "";
    out.push({ id: "hermes", label: "Hermes (companion)", level: "ok", detail: `Installed - ${how}.${restarted}` });
    out.push(await checkHermesLogin(hermesBin));
    // rule 203: a gateway still running the code from before an update can't open new sessions; Daedalus restarts it
    if (gw && (gw.outdated || (gw.brokenAt ?? 0) > (gw.lastRestart ?? 0)))
      out.push({
        id: "hermes-gateway",
        label: "Hermes's gateway",
        level: "warn",
        impact: "Messages to Hermes from the Hub, and Hermes's own app, can fail on this machine until its gateway is restarted.",
        detail: `${gw.outdated ? "It is still running the version from before Hermes was updated." : "It couldn't open a new session."} Daedalus restarts it by itself, once an hour at most and never over work in progress.${gw.restarted && !gw.restarted.ok ? ` Last try: ${gw.restarted.say}` : ""}`,
        fix: "Settings → Hermes → this machine → Restart Hermes.",
      });
    else if (gw?.tools?.old) {
      // rule 234: it works, with the tools of before the last update; Daedalus restarts it when nobody is using it
      const stuck = gw.tools.done || (gw.tools.tries ?? 0) >= TOOL_TRIES;
      out.push({
        id: "hermes-gateway",
        label: "Hermes's tools",
        level: stuck ? "warn" : "info",
        detail: stuck
          ? `Hermes still runs the Daedalus tools from before an update, and ${gw.tools.done ? "restarting it didn't change that" : "restarting it didn't work"}.${gw.restarted ? ` ${gw.restarted.say}` : ""}`
          : "Hermes still runs the Daedalus tools from before an update. Daedalus restarts it by itself once nobody has used it for ten minutes.",
        ...(stuck ? { impact: "Hermes works, but it can't use what the update brought.", fix: "Settings → Hermes → this machine → Restart Hermes." } : {}),
      });
    }
  } else {
    out.push({
      id: "hermes",
      label: "Hermes (companion)",
      level: "info",
      detail: hermesBin
        ? `HERMES_BIN points at ${hermesBin}, which doesn't exist on this machine.`
        : "Not installed (optional) - adds goal mode, Hermes Lab and the Control Room dashboard.",
      fix: win
        ? "In PowerShell run `iex (irm https://hermes-agent.nousresearch.com/install.ps1)`, then run the Mission Control installer again and choose Modify -> Companions to wire it up."
        : "In Terminal run `curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash`, then run `bash install.sh` again and choose Modify -> Companions.",
      links: HERMES_LINKS,
    });
  }

  // OpenClaw: Telegram gateway + approvals. Primary machine only - two gateways steal each other's messages.
  const cfg = await readConfig().catch(() => null);
  const isPrimary = !cfg?.enabled || cfg.role === "primary";
  // `openclaw --version` alone took 17 s of WINAI5's runs (2026-12-25): a good answer is kept, Re-check asks again
  const probe = await keepGood("openclaw-version", OPENCLAW_VERSION_TTL_MS, (r) => !r.missing && r.code === 0, () => run("openclaw", ["--version"], 15_000));
  const installed = !probe.missing && probe.code === 0;
  if (installed) {
    // Installed is not running: ask the gateway itself which chat channels it has connected. Shared with the
    // other machines like every health result, so "is Legion7's gateway talking to Telegram?" can be answered
    // from any of them (before this, nothing could tell; asked on 2026-11-27).
    // Asked at most every OPENCLAW_STATUS_TTL_MS (Re-check asks fresh): it took 44 s of every 10-minute run on
    // Legion7 and was the slowest check on every machine (2026-12-07, rule 104's timings). A slow or empty answer
    // isn't kept, so the next run asks again.
    const cache = (globalThis as { __mcOpenclawStatus?: { at: number; st: { out: string; code: number | null } } });
    const kept = cache.__mcOpenclawStatus;
    const st = !freshRun && kept && Date.now() - kept.at < OPENCLAW_STATUS_TTL_MS ? kept.st : await run("openclaw", ["channels", "status"], 45_000);
    if (st !== kept?.st) cache.__mcOpenclawStatus = st.code === 0 && st.out.trim() ? { at: Date.now(), st: { out: st.out, code: st.code } } : undefined;
    const lines = st.out
      .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/(token|secret|key)\s*[:=]\s*\S+/gi, "$1=<hidden>"))
      .filter((l) => l && !/^(checking channel status|tip:)/i.test(l));
    // A slow or empty answer is "couldn't tell", not "down": on 2026-11-28 the check flapped fail → ok every few
    // hours (Telegram alerts at 02:02 / 08:05) while the gateway was fine, because the CLI sometimes took longer.
    const saysDown = lines.some((l) => /not reachable|unreachable|not running|gateway (is )?stopped|connection refused|ECONNREFUSED/i.test(l));
    const saysUp = lines.some((l) => /gateway reachable/i.test(l));
    if (!saysDown && !saysUp) {
      out.push({ id: "openclaw", label: "OpenClaw gateway (Telegram)", level: "info", detail: `Couldn't check just now: OpenClaw ${st.code === null ? "didn't answer within 45 seconds" : "gave no gateway status"}. It will be checked again at the next health run.` });
      return out;
    }
    const reachable = saysUp && !saysDown;
    const telegram = lines.filter((l) => /telegram/i.test(l));
    const troubled = telegram.some((l) => /error|fail|disconnect|stopped|not (running|connected|linked)|offline|unauthori[sz]ed|\b40[19]\b|conflict|logged out/i.test(l));
    const said = telegram.length ? ` Telegram: ${telegram.join(" · ").slice(0, 240)}` : "";
    if (isPrimary) {
      out.push(
        !reachable
          ? { id: "openclaw", label: "OpenClaw gateway (Telegram)", level: "fail", detail: `OpenClaw is installed, but its gateway isn't running here, so Talos isn't answering Telegram (chats and approvals).${lines.length ? ` It said: ${lines.slice(0, 2).join(" · ").slice(0, 200)}` : ""}`, fix: "Start it: `openclaw gateway start` (or its \"OpenClaw Gateway\" scheduled task), then press Re-check.", links: OPENCLAW_LINKS }
          : !telegram.length
            ? { id: "openclaw", label: "OpenClaw gateway (Telegram)", level: "warn", detail: "The gateway is running here, but it has no Telegram channel connected, so Talos can't be reached from Telegram.", fix: "Connect it: `openclaw channels add` (Telegram), then press Re-check.", links: OPENCLAW_LINKS }
            : troubled
              ? { id: "openclaw", label: "OpenClaw gateway (Telegram)", level: "warn", detail: `The gateway is running, but its Telegram channel reports a problem.${said}`, fix: "See `openclaw channels logs`; a 409 conflict means another machine is polling the same bot.", links: OPENCLAW_LINKS }
              : { id: "openclaw", label: "OpenClaw gateway (Telegram)", level: "ok", detail: `Running here and connected to Telegram: Talos answers chats and approvals.${said}` },
      );
    } else {
      out.push(
        reachable && telegram.length
          ? { id: "openclaw", label: "OpenClaw gateway (Telegram)", level: "warn", detail: `A gateway with Telegram also runs on this machine, which isn't the primary. Two machines polling the same bot take each other's messages.${said}`, fix: "Keep the Telegram gateway on the primary only: `openclaw gateway stop` here, or remove its Telegram channel.", links: OPENCLAW_LINKS }
          : { id: "openclaw", label: "OpenClaw (companion)", level: "info", detail: `Installed on a machine that isn't the primary${reachable ? "; its gateway runs here without Telegram, which is fine" : ""}. Only the primary runs the Telegram gateway.` },
      );
    }
  } else if (isPrimary) {
    out.push({
      id: "openclaw",
      label: "OpenClaw (companion)",
      level: "info",
      detail: "Not installed (optional) - chat with your agents and approve missions from Telegram on your phone.",
      fix: win
        ? "In PowerShell run `iwr -useb https://openclaw.ai/install.ps1 | iex` and follow its wizard, then `openclaw onboard --install-daemon` so the gateway starts automatically. Then run the Mission Control installer again -> Modify -> Companions."
        : "In Terminal run `curl -fsSL https://openclaw.ai/install.sh | bash` and follow its wizard, then `openclaw onboard --install-daemon`. Then run `bash install.sh` again -> Modify -> Companions.",
      links: OPENCLAW_LINKS,
    });
  } else {
    out.push({ id: "openclaw", label: "OpenClaw (companion)", level: "skip", detail: "Not needed here - only the primary machine runs the Telegram gateway." });
  }
  return out;
}

// ─── run + alert ───

let running: Promise<HealthReport> | null = null;
/** a run the owner asked for (Re-check): nothing kept from earlier runs is reused */
let freshRun = false;
const OPENCLAW_VERSION_TTL_MS = 6 * 3_600_000;
const OPENCLAW_STATUS_TTL_MS = 30 * 60_000;
/** how long one check may take before the report goes out without it */
const CHECK_BUDGET_MS = 90_000;

export function runHealthChecks(opts: { fresh?: boolean } = {}): Promise<HealthReport> {
  // Re-check pressed while a background run is at work (rule 228 starts one when the page opens): that one reuses
  // kept answers, so the owner's own run follows it
  if (running) return opts.fresh && !freshRun ? running.then(() => runHealthChecks(opts), () => runHealthChecks(opts)) : running;
  freshRun = Boolean(opts.fresh);
  running = (async () => {
    const started = Date.now();
    const file = await readHealthFile();
    const settings = file.settings;
    const prev = file.report?.checks ?? [];
    const times: { id: string; ms: number }[] = [];
    // Each check gets CHECK_BUDGET_MS. Idris-2 (2026-12-07, CPU 100%, memory 96%) took 16 minutes for one run, so
    // the page showed nothing new for that long while the checks added to the load. A check that runs over keeps
    // the last run's answer, marked as such (no alert flips on a timeout); one that throws says so instead of
    // sinking the whole report.
    const timed = async (id: string, label: string, run: () => Promise<HealthCheck | HealthCheck[] | null>): Promise<HealthCheck | HealthCheck[] | null> => {
      const t0 = Date.now();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const r = await Promise.race([
        run().then(
          (v) => ({ v }),
          (e: unknown) => ({ v: { id: id.split("|")[0], label, level: "warn" as HealthLevel, detail: `The check itself failed: ${(e as Error)?.message ?? e}` } }),
        ),
        new Promise<null>((res) => (timer = setTimeout(() => res(null), CHECK_BUDGET_MS))),
      ]);
      clearTimeout(timer);
      times.push({ id: id.split("|")[0], ms: Date.now() - t0 });
      if (r) return r.v;
      const late = `didn't finish within ${CHECK_BUDGET_MS / 1000} seconds this time (the machine is busy)`;
      const ids = id.split("|"); // a check that reports under several ids (companions: hermes, openclaw)
      const old = prev.filter((c) => ids.some((x) => c.id === x || c.id.startsWith(`${x}-`)));
      const fresh = (d: string) => (d.includes(" (From the last check:") ? d.slice(0, d.indexOf(" (From the last check:")) : d); // not stacked run after run
      if (old.length) return old.map((c) => ({ ...c, detail: `${fresh(c.detail)} (From the last check: this one ${late}.)` }));
      return { id: ids[0], label, level: "skip", detail: `Not known yet: the check ${late}.` };
    };
    const login = timed("claude-login", "Claude Code CLI login", checkClaude);
    const results = await Promise.all([
      login,
      // whether an unattended call works is only a question while there is a sign-in to use
      login.then((c) => timed("claude-headless", "Claude Code, unattended", () => checkClaudeHeadless(Array.isArray(c) ? (c[0] ?? null) : c))),
      timed("codex-login", "Codex CLI login", checkCodex),
      timed("hermes-signin", "Hermes Bots: Google AI Ultra sign-in", checkHermesSignIn),
      timed("billing", "Subscriptions, not API tokens", checkBilling),
      timed("schedules", "Scheduled jobs", checkSchedules),
      timed("vault", "Obsidian vault (shared brain)", checkVault),
      timed("daemon", "Background services", checkDaemons),
      timed("watchdog", "Watchdog (auto-restart)", checkWatchdog),
      timed("cluster", "Machine group", checkCluster),
      timed("sharing", "Session sharing", checkSharing),
      timed("disk", "Free disk space", checkDisk),
      timed("hermes|openclaw", "Companions", checkCompanions),
      timed("lan", "LAN link", checkLan),
      timed("clock", "Clock", checkClock),
      timed("wake", "Wake from Daedalus, power cuts", checkWake),
      timed("restarts", "Restarts and sleep", checkRestarts),
      timed("server-stops", `${productName()} keeps running`, checkServerStops),
      timed("hook", "Session alerts hook", checkHook),
      timed("vault-sync", "OneDrive sync (the shared brain)", checkVaultSync),
      timed("startup-files", "Startup files", checkStartupFiles),
      timed("claude-load", "Claude sessions", checkClaudeLoad),
      timed("web-front", "Web front", checkWebFront),
      timed("notify-reach", "Notifications reach you", checkNotifyReach),
      timed("self-test", "Daily self-test", checkSelfTest),
      timed("self-heal", "Self-healing", checkSelfHeal),
    ]);
    const checks = results.flat().filter((c): c is HealthCheck => Boolean(c));
    checks.push(checkMemory());
    const cpu = await checkCpu();
    if (cpu) checks.push(cpu);
    const link = await checkNetLink();
    if (link) checks.push(link);
    checks.push(checkFleetPause());
    checks.push(checkAlertsTransport(settings.telegram));
    const worst = checks.reduce<HealthLevel>((w, c) => (RANK[c.level] > RANK[w] ? c.level : w), "ok");
    const slowest = times.filter((t) => t.ms > 5_000).sort((a, b) => b.ms - a.ms).slice(0, 4);
    const report: HealthReport = { host: os.hostname(), checkedAt: Date.now(), ms: Date.now() - started, worst, checks, ...(slowest.length ? { slowest } : {}), threads: Number(process.env.UV_THREADPOOL_SIZE) || 4 };
    await alertTransitions(report);
    await publishToVault(report).catch(() => {});
    return report;
  })().finally(() => {
    running = null;
  });
  return running;
}

/** One Telegram message per check that starts failing, one when it recovers. */
async function alertTransitions(report: HealthReport): Promise<void> {
  const f = await readHealthFile();
  // rule 237: said once, and "healthy again" only when it is
  const { say: toSend, notified, eased } = f.settings.telegram ? healthAlerts(report.checks.map((c) => ({ ...c, card: hasCard(c) })), f, Date.now()) : { say: [], notified: f.notified, eased: f.eased };
  let sent = false;
  if (toSend.length) {
    sent = await sendTelegram(`🩺 ${productName()} on ${report.host}\n\n${toSend.join("\n\n")}`, { url: "/command" }).catch(() => false);
  }
  await writeHealthFile((h) => {
    h.report = report;
    if (sent || (h.settings.telegram && !toSend.length)) {
      h.notified = notified;
      h.eased = eased;
      if (sent) h.lastAlertAt = Date.now();
    } else if (!h.settings.telegram) {
      h.eased = {};
      h.notified = {}; // alerts off: next time they're turned on, current failures get reported once
    }
  });
}

// ─── machine group: share reports through the vault ───

function healthDir(): string {
  return path.join(vaultInfo().base, "Cluster", "health");
}

/** Other machines read this to show the whole group's health (eventually consistent via OneDrive). */
async function publishToVault(report: HealthReport): Promise<void> {
  const c = await clusterStatus().catch(() => null);
  if (!c?.config.enabled || !(await vaultAvailable())) return;
  await fsp.mkdir(healthDir(), { recursive: true });
  const file = path.join(healthDir(), `${report.host.replace(/[^A-Za-z0-9_-]+/g, "_")}.json`);
  await replaceFile(file, JSON.stringify(report));
}

export interface MachineHealth {
  host: string;
  label: string;
  self: boolean;
  online: boolean;
  isMaster: boolean;
  report?: HealthReport;
}

async function machineGroupHealth(own: HealthReport): Promise<MachineHealth[]> {
  const c = await clusterStatus().catch(() => null);
  if (!c?.config.enabled) return [];
  const out: MachineHealth[] = [];
  for (const n of c.nodes) {
    if (n.self || n.host === own.host) continue;
    let report: HealthReport | undefined;
    try {
      report = JSON.parse(await fsp.readFile(path.join(healthDir(), `${n.host.replace(/[^A-Za-z0-9_-]+/g, "_")}.json`), "utf8")) as HealthReport;
    } catch {
      /* that machine hasn't published yet (older Mission Control) */
    }
    out.push({ host: n.host, label: n.label || n.host, self: false, online: n.online, isMaster: c.master === n.host, report });
  }
  out.unshift({ host: own.host, label: c.config.label || own.host, self: true, online: true, isMaster: c.master === own.host, report: own });
  return out;
}

/**
 * Latest report. One older than 10 minutes is shown as it is while the checks run again behind it (`checking`), so the
 * page never waits for them (rule 228); only a machine with no usable report yet waits for its first run.
 */
export async function healthSnapshot(
  force = false,
): Promise<{ report: HealthReport; settings: HealthFile["settings"]; lastAlertAt?: number; machines: MachineHealth[]; checking?: boolean }> {
  const f = await readHealthFile();
  const plan = snapshotPlan({ host: os.hostname(), report: f.report, now: Date.now(), force });
  if (plan === "last") void runHealthChecks().catch(() => {}); // the next look shows it; a failed run is tried again then
  const report = plan === "wait" ? await runHealthChecks() : f.report!;
  const after = plan === "wait" ? await readHealthFile() : f;
  return { report, settings: after.settings, lastAlertAt: after.lastAlertAt, machines: await machineGroupHealth(report), ...(plan === "last" || running ? { checking: true } : {}) };
}

/** Background tick (every machine, not master-gated): re-check when stale. */
export async function maybeRunHealth(): Promise<void> {
  const f = await readHealthFile();
  if (f.report && f.report.host === os.hostname() && Date.now() - f.report.checkedAt < REPORT_FRESH_MS) return;
  await runHealthChecks();
}
