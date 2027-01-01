import { spawn, spawnSync } from "child_process";
import { findOnPath } from "./onPath";
import { productName } from "./netSettings";
import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { replaceFile } from "./safeWrite";
import { brokenForGood } from "./jobListRules";
import { cleanEnv } from "./runners";
import { liveClaudeProcesses, sessionsSnapshot, type SessionSummary, type SessionTool } from "./sessions";
import { folderToContinueIn } from "./projectNames";
import { againBody } from "./cardRules";
import { mergeRemoteSessions, readShareSettings, type RemoteReplies } from "./sessionShare";
import { readConfig } from "./cluster";
import { vaultAvailable, vaultInfo } from "./vault";
import { readThread, type Thread } from "./sessionThread";
import { entryOf } from "./threadPartsRules";
import { PeerUnavailable, peerFetch } from "./peer";
import { jobAnswerFinal } from "./reachRules";
import { describeJob, logRemote } from "./remoteLog";
import { exportSession, importSession, type HandoffPackage } from "./handoff";
import { setHidden } from "./sessionNaming";
import { SESSION_KEY_RE, SESSION_TOOLS, asSessionTool, hermesToolsets, onlyFollowed, resumeCommand as resumeTool, toolLabel, toolOfKey } from "./sessionTools";
import { isModelId } from "./nousModels";
import { findCheck } from "./projectChecks";
import { buildInfo, isSchedulerInstance, launchUpdate, readUpdateStatus, scriptAlive, updateBlockers } from "./selfUpdate";
import { updateAtWork } from "./versionRules";
import { isPaused } from "./fleetPause";
import { applySetupAction, claudeTakesEffort, publishSetup, CONTROL_ACTIONS, SETUP_ACTIONS, setupTargetOk, SLOW_SETUP_ACTIONS, type SetupAction } from "./machineSetup";
import { CLAUDE_SIGNIN_CONTROLS, CODEX_SIGNIN_CONTROLS, controlTitle, SIGNIN_CONTROLS } from "./controlRules";
import { readAiSettings } from "./aiModels";
import { isCopyPathOf } from "./worktreeRules";
import { createProject, isProjectFolder, purgeProject, removeProject, restoreProject, samePath, GITHUB_REPO_RE, PROJECT_NAME_RE } from "./projectFolders";

/** What a project's removal, return or deletion is called in a job's title. */
const PROJECT_VERB: Record<string, string> = { "project-remove": "Remove", "project-restore": "Put back", "project-purge": "Delete for good" };
import { readLimits } from "./sessionLimits";
import { attachmentNote, isPicture, packUploads, receiveFiles, uploadPaths } from "./attachments";
import { installSkill, type SkillPackage } from "./skillCopy";
import { findAcpAgent } from "./acpAgents";
import { findHermesBot, hermesBots } from "./hermesBots";
import { DOOR_RESUME_RE } from "./frontDoorRules";
import { ULTRA_PROVIDER, usesUltra } from "./hermesSignInRules";
import { runAcpTurn } from "./acpClient";
import { readAcpSession, writeAcpSession, forgetAcpListing, type AcpSessionRecord } from "./acpStore";
import { splitAcpId } from "./sessionTools";
import { ANSWERED, answeredAlready, TOO_LATE } from "./liveReplyRules";
import { STEP_LATER, STEP_SENT, stepRead } from "./midTurnRules";
import { stepWords } from "./stepWords";
import { goesBefore, mayStart, sessionHolds, windowWait, type Look } from "./waitLineRules";
import { redactSecrets } from "./sessionDigest";
import { goingOf } from "./keepGoingRules";
import { handoffPrompt, isLimitError, nextSteps, type CarryEntry } from "./fallbackPlan";
import { readFallback, stepLabels, stepReady } from "./fallback";
import { localChoice, localModelFits, servedLocalModel, servedQwen } from "./localModel";
import { runAgentText } from "./runners";
import { QUEUE } from "./sessionShare";

/**
 * Acting on sessions - from the Projects page, the live view and the
 * run-somewhere box:
 *
 *  - reply   continue an existing session (claude -p --resume / codex exec
 *            resume / hermes chat -q --resume) in its own folder. A Claude
 *            session that is open right now is forked (--fork-session) instead.
 *  - new     start a new session in a project's folder (or the home folder).
 *  - thread  fetch the full thread of a session on another machine.
 *  - stop    stop a running session or Mission Control run.
 *  - import  hand a session from this machine to another one (push).
 *  - export  bring another machine's session to this one (pull).
 *  - open    terminal / folder / VS Code, on this machine only.
 *  - update  pull, build and restart Mission Control on a machine, once nothing runs there
 *            (lib/selfUpdate.ts).
 *  - setup   turn an MCP server or a plugin off / on in Claude Code there (lib/machineSetup.ts);
 *            from another machine only with "Answers + file edits".
 *
 * Another machine is reached over the LAN when it can be (lib/peer.ts,
 * instant), else through the vault (1-2 minutes, OneDrive):
 *
 *   Agentic OS/Cluster/requests/<target-host>/<job-id>.json           request
 *   Agentic OS/Cluster/requests/<target-host>/results/<job-id>.json   result
 *   Agentic OS/Cluster/handoff/<job-id>.jsonl                         a session being moved
 *
 * Either way the target only acts when ITS "Replies from my other machines"
 * setting allows it (on by default at "answers only"), only on sessions / folders it really
 * has, and never with more access than that setting grants.
 *
 * data/session-jobs.json is the source of truth (re-read on every call).
 */

export type JobMode = "reply" | "new" | "thread" | "stop" | "import" | "export" | "check" | "update" | "setup" | "local";
export type JobAccess = "answer" | "edit";
export type JobStatus = "queued" | "sent" | "running" | "done" | "error" | "expired";

export interface SessionJob {
  id: string;
  /** update requests from other machines that joined this one (one update at a time): they are answered by this job (rule 132) */
  joined?: string[];
  mode: JobMode;
  tool: SessionTool;
  /** session replied to / stopped / moved / whose thread was asked for */
  key?: string;
  sessionId?: string;
  /** stop: a Mission Control run to stop */
  stopJobId?: string;
  /** stop: cancel it only if it hasn't started (rule 115: the Hub taking a request back); a running one is left alone */
  onlyQueued?: boolean;
  /** machine that runs it */
  host: string;
  hostLabel: string;
  cwd: string;
  project?: string;
  title?: string;
  prompt: string;
  access: JobAccess;
  fork: boolean;
  /** the owner unticked "as a new branch" for a session that is open: continue the session itself */
  same?: boolean;
  /** the owner ticked "as a new branch" themselves (fork can also be forced for a session mid-reply) */
  forkAsked?: boolean;
  /** handed to the open session's own window (lib/sessionInbox.ts) instead of being run here */
  live?: boolean;
  /** no window took it within a minute: run it here like any reply, and don't offer it to a window again */
  noWindow?: boolean;
  status: JobStatus;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  reply?: string;
  error?: string;
  /** the session the result landed in (differs from `key` when forked / new / moved) */
  resultKey?: string;
  /**
   * The session a Claude run is writing to, known as soon as it starts (resultKey only comes at
   * the end). A project run that stops a worker for time uses it to continue in that session.
   */
  liveKey?: string;
  costUsd?: number;
  /** how a cross-machine job travels */
  via?: "lan" | "vault";
  /** process of a running local job (for Stop) */
  pid?: number;
  /** the Mission Control server process that started it: a job left "running" by an earlier one is an orphan */
  serverPid?: number;
  /** import / export: where the session goes on the receiving machine, and what then */
  handoff?: { fromHost: string; fromLabel: string; oldCwd: string; targetCwd: string; openTerminal: boolean; hideSource: boolean };
  /** run-somewhere: why this machine was picked */
  dispatch?: string;
  /** where it was asked (Flow, lib/flowRules.ts): "you" (the UI), "talos" (Hub / Telegram), "run", "team", "schedule" */
  origin?: string;
  /** the model to run on, when the caller chose one (cost tiers); unset = the tool's own default */
  model?: string;
  /** Hermes: false = no web toolset for this run. Unset = web on. */
  web?: boolean;
  /** Claude tools this job is not given (a fleet agent's limits) */
  denyTools?: string[];
  /** copy its answer and the files it wrote to the owner's outputs folder when it finishes (rule 60) */
  collect?: boolean;
  /** rule 115: the Hub's Auto picked the machine, so the machine that sent it may move it on if it isn't started (machines tried so far) */
  autoMove?: { tried: string[]; account?: string };
  /** rule 115: taken back and sent to another machine as this job / sent here in place of that job */
  movedTo?: string;
  movedToLabel?: string;
  movedFrom?: string;
  /** rule 249: it didn't finish and was sent again as this job, which stands for it now */
  againAs?: string;
  /** files it wrote (Claude: from its tool calls), for that copy */
  written?: string[];
  /** where its outputs were copied (or why not) */
  outputs?: string;
  /** the outputs folder's client or project folder for it, when not its project (a Work task: the repository's client) */
  outputsGroup?: string;
  /** the name its outputs folder gets (the task's own title), when not the first line of the prompt */
  outputsTitle?: string;
  /** Hermes: the most tool-calling rounds this run may take. Unset = Hermes's own limit. */
  maxTurns?: number;
  /** a project run's worker: Hermes gets no memory or session search (hermesToolsets), Claude no MCP servers */
  isolated?: boolean;
  /** mode "check": the NAME of one of this machine's allowed check commands (lib/projectChecks.ts) */
  check?: string;
  /** mode "check": how the command ended (-1 = timed out or could not start) */
  exitCode?: number;
  /** mode "check": the session whose turn it ran after, by itself (rule 83); a failure is reported against it */
  follows?: string;
  /** mode "setup": the change, and the MCP server or plugin it applies to (checked on the target) */
  setupAction?: SetupAction;
  setupTarget?: string;
  /** setup "skill-install": a different skill of that name there may be swapped out (the old one is kept) */
  replace?: boolean;
  /** setup "skill-install", IN TRANSIT ONLY: the packed skill (lib/skillCopy.ts). Never kept in the job store. */
  skillPackage?: SkillPackage;
  /** set on the TARGET machine for a job another machine asked for */
  requestedBy?: string;
  requestedByLabel?: string;
  /** while it runs: what Claude has written so far and the tools it used (streamed) */
  progress?: JobProgress;
  /** tool "acp": which of the machine's ACP agents (data/acp-agents.json there), and its name */
  agent?: string;
  agentLabel?: string;
  /** tool "hermes": the Bot (Hermes profile) that runs it, checked against the target's own list (lib/hermesBots.ts) */
  bot?: string;
  /**
   * rule 165, tool "hermes": the Hub's message to the front door. The run also gets Daedalus's own tools (the local
   * door Hermes has connected), so it can read the fleet and do routine work as the owner. Only the owner may ask for
   * it, and from another machine only where this one lets that machine change things.
   */
  door?: boolean;
  /** with `door`: how hard Hermes was told to think about it (rule 209); unset = as the Bot is set */
  effort?: string;
  /** with `door`: the model that answered, when the Hub has one of its own (rule 210) */
  answeredWith?: string;
  /** with `door`: the Hermes session to carry on (the Hub's conversation), as Hermes named it */
  resume?: string;
  /** one request sent to several machines (rule 73): the request's id, how many machines, its short title */
  group?: string;
  groupSize?: number;
  groupTitle?: string;
  /**
   * A reply that waits until the session is free: not open in a terminal or app, no other message
   * to it running or waiting ahead of it, and its login not at its limit. Then it continues the
   * session itself instead of a new branch. Gives up after WAIT_MAX_MS.
   */
  whenFree?: boolean;
  /**
   * reply: said to a session that is at work, for its next step (rule 293); one that can't take that gets it as `whenFree` says.
   * false: it couldn't.
   */
  nextStep?: boolean;
  /** …and read by it then */
  readAt?: number;
  /**
   * reply: a one-tap answer (or a word or two) to the question the session asked at this moment (its event's time, on
   * its own machine's clock). Not delivered when the session has gone on since (rule 242, `sessionMovedOn`).
   */
  answers?: number;
  /** while it waits: what for, in words */
  waitReason?: string;
  /** don't move to another tool when the plan hits its limit (lib/fallback.ts) */
  noFallback?: boolean;
  /** it hit its plan's limit and another tool took over (lib/fallback.ts) */
  fellBack?: FellBack;
  /**
   * Beyond answer / edit (rule 81). "plan": read, think and propose a plan, change nothing (Claude's plan mode;
   * always answer access). "auto": with edit access, also run commands by itself, each one judged by the tool's
   * own safety check (Claude's auto mode), where this machine allows it (lib/sessionLimits.ts `commands`).
   */
  permit?: "plan" | "auto";
  /** files attached to the message, as paths on the machine that runs it (lib/attachments.ts) */
  attachments?: string[];
  /** the person who asked, when it wasn't the owner (rule 84): a name, for the record */
  by?: string;
  /** the undo point saved before this turn (lib/codeOps.ts): "what this turn changed" compares with it */
  checkpoint?: string;
  /** setup "project-new": the GitHub repository ("owner/name") to copy; unset = an empty project (rule 79) */
  setupRepo?: string;
  /** setup "project-new": the folder that was made, on the machine that made it */
  madeFolder?: string;
}

export interface FellBack {
  from: string;
  fromLabel: string;
  to: string;
  toLabel: string;
  reason: string;
  /** the local model answered: no session holds it */
  local?: boolean;
  /** tools that couldn't take over, and why */
  skipped?: string[];
}

export interface JobProgress {
  text: string;
  steps: string[];
  updatedAt: number;
}

const JOBS_FILE = path.join(process.cwd(), "data", "session-jobs.json");
const THREADS_DIR = path.join(process.cwd(), "data", "threads");
const MAX_KEPT = 200;
// how many run at once and for how long is this machine's own setting (lib/sessionLimits.ts, rule 81)
const maxRunning = () => readLimits().maxRunning;
const runTimeoutMs = () => readLimits().timeoutMin * 60_000;
const stoppedMsg = () => `Stopped after ${readLimits().timeoutMin} minutes (this machine's limit: Fleet → Sharing → Coding sessions).`;
const REMOTE_EXPIRE_MS = 30 * 60_000;
const MAX_PROMPT = 100_000;
/** a "local" job's prompt: project runs keep theirs under 6,000 characters (LOCAL_PROMPT_MAX in lib/runs.ts) */
const LOCAL_JOB_MAX = 8_000;
/** a "send when free" message gives up after this long */
const WAIT_MAX_MS = 24 * 60 * 60_000;
/** what a fallback may hand on to a session tool / to the local model (rule 23: keep it short) */
const CARRY_MAX = 60_000;
const CARRY_LOCAL_MAX = 6_000;
/** rule 179: Qwen 4 on llama.cpp serves 64k tokens, so it may carry much more of the conversation than a small local model */
const CARRY_QWEN_MAX = 60_000;

const me = () => os.hostname();
const ACTIVE: JobStatus[] = ["queued", "sent", "running"];
const isActive = (j: SessionJob) => ACTIVE.includes(j.status);

// ─── job store ───

export async function listJobs(): Promise<SessionJob[]> {
  try {
    const j = JSON.parse(await fsp.readFile(JOBS_FILE, "utf8")) as SessionJob[];
    return Array.isArray(j) ? j : [];
  } catch {
    return [];
  }
}

/**
 * Serialized read-modify-write. The queue lives on globalThis so the route handlers' and the scheduler's module
 * instances (rule 1: one process, two copies of this module) take turns instead of renaming over each other;
 * replaceFile retries while Windows has the file open elsewhere (a scan, the backup), which once failed a reply
 * with "EPERM: operation not permitted, rename" (2026-12-03).
 */
const G = globalThis as unknown as { __mcJobsChain?: Promise<unknown>; __mcJobsSwept?: boolean };
/** Temporary copies left by saves that failed before the retry existed (142 on Raider18): removed once per process. */
async function sweepJobTemps(): Promise<void> {
  if (G.__mcJobsSwept) return;
  G.__mcJobsSwept = true;
  const dir = path.dirname(JOBS_FILE);
  const base = path.basename(JOBS_FILE);
  const names = await fsp.readdir(dir).catch(() => [] as string[]);
  for (const n of names) {
    if (!n.startsWith(`${base}.`) || !n.endsWith(".tmp")) continue;
    const f = path.join(dir, n);
    const st = await fsp.stat(f).catch(() => null);
    if (st && Date.now() - st.mtimeMs > 10 * 60_000) await fsp.unlink(f).catch(() => {});
  }
}
/**
 * The job list for a WRITE (rule 132): a read that fails (Windows refuses a file another program has open for a
 * moment; a half-written file) is tried again, and if it still fails nothing is written. listJobs answers [] on a
 * failed read, and mutate used it, so one bad read would have written the list back holding only the one change.
 */
async function listJobsSure(): Promise<SessionJob[]> {
  const stamps: number[] = [];
  let allBroken = true;
  let last = "";
  for (let i = 0; ; i++) {
    try {
      const j = JSON.parse(await fsp.readFile(JOBS_FILE, "utf8")) as SessionJob[];
      return Array.isArray(j) ? j : [];
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return [];
      if (!(e instanceof SyntaxError)) allBroken = false;
      last = code ?? (e instanceof SyntaxError ? "not readable as a list" : (e as Error).message.slice(0, 60));
      stamps.push((await fsp.stat(JOBS_FILE).catch(() => null))?.mtimeMs ?? -1);
      if (i >= 4) {
        // A file that is still not a list after five tries, unchanged all along and not written in the last minute,
        // is damaged, not half-written (a stop without shutting down: Idris-2, 2026-12-19, refused every request
        // for two days). Set it aside, kept, and start a new list rather than refusing every job for good.
        if (allBroken && brokenForGood(stamps, Date.now())) {
          const aside = JOBS_FILE.replace(/\.json$/, `.broken-${Date.now()}.json`);
          await fsp.rename(JOBS_FILE, aside).catch(() => {});
          console.warn(`[mission-control] the job list was damaged; kept as ${path.basename(aside)} and started again`);
          return [];
        }
        throw Object.assign(new Error(`couldn't read this machine's job list just now (${last}); ask again`), { status: 503 });
      }
      await new Promise((r) => setTimeout(r, 250 * (i + 1)));
    }
  }
}
const isJob = (j: SessionJob, id: string) => j.id === id || (j.joined?.includes(id) ?? false);

function mutate<T>(fn: (jobs: SessionJob[]) => T): Promise<T> {
  void sweepJobTemps();
  const run = (G.__mcJobsChain ?? Promise.resolve()).then(async () => {
    const jobs = await listJobsSure();
    const out = fn(jobs);
    await fsp.mkdir(path.dirname(JOBS_FILE), { recursive: true });
    await replaceFile(JOBS_FILE, JSON.stringify(jobs.slice(0, MAX_KEPT), null, 2));
    return out;
  });
  G.__mcJobsChain = run.catch(() => {});
  return run;
}

async function patchJob(id: string, patch: Partial<SessionJob>): Promise<SessionJob | undefined> {
  const job = await mutate((jobs) => {
    const j = jobs.find((x) => x.id === id);
    if (j) Object.assign(j, patch);
    return j ? { ...j } : undefined;
  });
  if ((job?.requestedBy && job.via === "vault") || job?.joined?.length) await writeVaultResult(job).catch(() => {});
  return job;
}

/**
 * A job this machine sent to another one, given up on here (a project run took the task back
 * because that machine never started it). Marked as ended so it stops counting as work in flight
 * there; the stop request the run also sends tells the other machine, if it ever gets that far.
 */
export async function abandonRemoteJob(id: string, why: string): Promise<void> {
  await mutate((jobs) => {
    const j = jobs.find((x) => x.id === id);
    if (j && j.host !== me() && !j.requestedBy && isActive(j)) Object.assign(j, { status: "error", error: why, finishedAt: Date.now() });
  });
}

/**
 * Rule 249: a request that didn't finish, sent again exactly as it was asked (the Board's and the Inbox's "Try again").
 * Claimed on the old one first, so two taps send it once; given back when it can't be sent.
 */
export async function sendAgain(id: string): Promise<SessionJob> {
  const next = newId();
  const old = await mutate((jobs) => {
    const j = jobs.find((x) => x.id === id);
    const was = j ? { ...j } : undefined;
    if (j && againBody(j)) j.againAs = next;
    return was;
  });
  if (!old) throw Object.assign(new Error("That request isn't in the list any more."), { status: 404 });
  if (old.againAs) throw Object.assign(new Error("It was already sent again."), { status: 409 });
  const body = againBody(old);
  if (!body) throw Object.assign(new Error("This one can't be sent again from here: open it where it was asked."), { status: 409 });
  try {
    return await startJob({ ...(body as unknown as StartInput), id: next, origin: old.origin ?? "you", ...(old.by ? { by: old.by } : {}) });
  } catch (e) {
    await patchJob(id, { againAs: undefined }).catch(() => {});
    throw e;
  }
}

export async function dismissJob(id: string): Promise<void> {
  await mutate((jobs) => {
    const i = jobs.findIndex((j) => j.id === id && !isActive(j));
    if (i >= 0) jobs.splice(i, 1);
  });
  await fsp.rm(path.join(THREADS_DIR, `${id}.json`), { force: true }).catch(() => {});
}

let seq = 0;
const newId = () => `sj-${Date.now().toString(36)}-${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const ID_RE = /^sj-[\w-]+$/;

// ─── the vault channel ───

const clusterDir = () => path.join(vaultInfo().base, "Cluster");
export const requestsDir = (host: string) => path.join(clusterDir(), "requests", host.replace(/[^A-Za-z0-9_-]+/g, "_"));
const handoffFile = (id: string) => path.join(clusterDir(), "handoff", `${id}.jsonl`);

async function groupOn(): Promise<boolean> {
  const cfg = await readConfig().catch(() => null);
  return Boolean(cfg?.enabled) && (await vaultAvailable());
}

async function writeJson(file: string, data: unknown): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await replaceFile(file, JSON.stringify(data));
}

/** For lib/onedrivePing.ts: the same atomic write the request channel uses. */
export const writeVaultJson = writeJson;

async function readThreadFile(id: string): Promise<Thread | undefined> {
  try {
    return JSON.parse(await fsp.readFile(path.join(THREADS_DIR, `${id}.json`), "utf8")) as Thread;
  } catch {
    return undefined;
  }
}

const resultOf = (job: SessionJob) => ({
  id: job.id,
  status: job.status,
  startedAt: job.startedAt,
  finishedAt: job.finishedAt,
  reply: job.reply,
  error: job.error,
  resultKey: job.resultKey,
  liveKey: job.liveKey,
  costUsd: job.costUsd,
  progress: job.progress,
  fellBack: job.fellBack,
  waitReason: job.waitReason,
  madeFolder: job.madeFolder,
  checkpoint: job.checkpoint,
  effort: job.effort,
  answeredWith: job.answeredWith,
  nextStep: job.nextStep,
});

async function writeVaultResult(job: SessionJob): Promise<void> {
  const ids = [...(job.requestedBy ? [job.id] : []), ...(job.joined ?? [])];
  if (!ids.length) return;
  const res: ReturnType<typeof resultOf> & { thread?: Thread } = resultOf(job);
  if (job.mode === "thread" && job.status === "done") res.thread = await readThreadFile(job.id);
  for (const id of ids) await writeJson(path.join(requestsDir(me()), "results", `${id}.json`), res);
}

/** /peer/job - a job's progress for the machine that asked for it over the LAN. */
export async function jobForPeer(id: string): Promise<ReturnType<typeof resultOf> & { thread?: Thread }> {
  if (!ID_RE.test(id)) throw new Error("bad id");
  const j = (await listJobsSure()).find((x) => isJob(x, id));
  if (!j) throw Object.assign(new Error("unknown job"), { status: 404 });
  return { ...resultOf(j), thread: j.mode === "thread" && j.status === "done" ? await readThreadFile(j.id) : undefined };
}

/** /peer/thread - full thread of a session on this machine. */
export async function localThread(key: string, limit = 1500): Promise<Thread | null> {
  const snap = await sessionsSnapshot();
  const s = snap.sessions.find((x) => x.key === key);
  return s ? readThread(s, limit) : null;
}

/** One tool call of a session on this machine, whole (rule 318): among its newest entries, else in the whole file. `at`: its place. */
export async function localEntry(key: string, id: string, at?: number): Promise<{ input: string; output?: string } | null> {
  const t = await localThread(key, 2000);
  if (!t) return null;
  const older = t.truncated && at !== undefined && at < t.total - t.entries.length; // the same id may stand among the newest too
  const found = older ? null : entryOf(t, id, at);
  if (found || !t.truncated) return found;
  const all = await localThread(key, 0);
  return all && entryOf(all, id, at);
}

// ─── starting jobs ───

export interface StartInput {
  mode: JobMode;
  /** reply / thread / stop / import / export: the session */
  key?: string;
  /** new / import / export: the folder on the machine that runs it ("~" = home folder) */
  folder?: string;
  /** new / import: the machine to run on / move to */
  host?: string;
  tool?: SessionTool;
  project?: string;
  prompt?: string;
  access?: JobAccess;
  fork?: boolean;
  /** reply: continue the session itself even though it is open (not while it is mid-reply) */
  same?: boolean;
  /** stop: a Mission Control run */
  jobId?: string;
  /** stop: only if it hasn't started (rule 115) */
  onlyQueued?: boolean;
  openTerminal?: boolean;
  hideSource?: boolean;
  dispatch?: string;
  /** where it was asked (SessionJob.origin) */
  origin?: string;
  model?: string;
  web?: boolean;
  /** Claude tools this job is not given (a fleet agent's limits) */
  denyTools?: string[];
  /** copy its answer and the files it wrote to the owner's outputs folder when it finishes (rule 60) */
  collect?: boolean;
  /** new: rule 115, the machine may be changed if it doesn't start it */
  autoMove?: { tried?: string[]; account?: string };
  movedFrom?: string;
  outputsGroup?: string;
  /** the name its outputs folder gets (the task's own title), when not the first line of the prompt */
  outputsTitle?: string;
  /** files it wrote (Claude: from its tool calls), for that copy */
  written?: string[];
  maxTurns?: number;
  isolated?: boolean;
  /** check: the name of the check to run in `folder` */
  check?: string;
  /** check: the session whose turn this follows (set by checksAfterTurn only) */
  follows?: string;
  /** setup: what to change, and the MCP server / plugin name */
  setupAction?: SetupAction;
  setupTarget?: string;
  /** setup "skill-install": the packed skill, and whether a different one of that name may be replaced */
  skillPackage?: SkillPackage;
  replace?: boolean;
  /** setup "project-new": "owner/name" on GitHub to copy (unset = an empty project) */
  setupRepo?: string;
  /** "plan" = propose a plan and change nothing; "auto" = with edit access, run commands by itself (SessionJob.permit) */
  permit?: "plan" | "auto";
  /** ids of files uploaded to THIS machine for the message (POST /api/hub/attach) */
  attachments?: string[];
  /** the person who asked (SessionJob.by) */
  by?: string;
  /** tool "acp": the agent's id on the machine that runs it */
  agent?: string;
  /** tool "hermes": a Bot (profile) name on the machine that runs it */
  bot?: string;
  /** rule 165: the Hub's message to the front door (SessionJob.door), and the Hermes session it carries on */
  door?: boolean;
  resume?: string;
  /** one request to several machines (SessionJob.group) */
  group?: string;
  groupSize?: number;
  groupTitle?: string;
  /** reply: wait until the session is free (see SessionJob.whenFree) */
  whenFree?: boolean;
  /** reply: at its next step, while it works (see SessionJob.nextStep) */
  nextStep?: boolean;
  /** reply: when the question it answers was asked (see SessionJob.answers) */
  answers?: number;
  noFallback?: boolean;
  /**
   * A job id chosen by the caller. A project run writes the id into its own
   * state BEFORE starting the job, so a crash between the two is recovered by
   * looking the job up instead of starting it twice.
   */
  id?: string;
}

/** A multi-machine request's fields, cleaned (they also arrive from other machines). */
const cleanGroup = (r: { group?: unknown; groupSize?: unknown; groupTitle?: unknown }) =>
  typeof r.group === "string" && /^[\w-]{4,40}$/.test(r.group)
    ? {
        group: r.group,
        groupSize: typeof r.groupSize === "number" && Number.isInteger(r.groupSize) && r.groupSize >= 1 && r.groupSize <= 64 ? r.groupSize : undefined,
        groupTitle: typeof r.groupTitle === "string" ? r.groupTitle.slice(0, 120) : undefined,
      }
    : {};

const askedAt = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 1.7e12 && v < Date.now() + 3600_000 ? Math.round(v) : undefined);

/** Is this an answer to a question its session (here) has left behind? (rule 242) */
async function answersOldQuestion(j: Pick<SessionJob, "mode" | "tool" | "sessionId" | "answers">): Promise<boolean> {
  return j.mode === "reply" && j.tool === "claude" && !!j.sessionId && !!j.answers && (await (await import("./sessionInbox")).sessionMovedOn(j.sessionId, j.answers));
}

/** An answer left for a window that had gone on by the time it asked for its messages: settled as not sent. */
export async function answerCameLate(jobId: string): Promise<void> {
  await patchJob(jobId, { status: "error", error: TOO_LATE, live: undefined, reply: undefined, finishedAt: Date.now() });
}

const turnCap = (v: unknown): number | undefined => (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 90 ? v : undefined);

/** Ids for jobs a caller wants to name up front (see StartInput.id). */
export const newJobId = () => newId();

export async function startJob(input: StartInput): Promise<SessionJob> {
  const snap = await sessionsSnapshot();
  const { sessions, remote } = await mergeRemoteSessions(snap.sessions);
  const cfg = await readConfig().catch(() => null);
  const myLabel = cfg?.label || me();
  const labelOf = (host: string) => (host === me() ? myLabel : (remote.find((r) => r.host === host)?.label ?? host));
  // a machine may be named by its label as well as its computer name (lib/machineTargets.ts `machineHost`)
  if (input.host) {
    const { machineHost } = await import("./machineTargets");
    input = { ...input, host: machineHost(input.host, [{ host: me(), label: myLabel }, ...remote.map((r) => ({ host: r.host, label: r.label }))]) };
  }
  const prompt = (input.prompt ?? "").trim();
  // a plan changes nothing, whatever access was picked with it; running commands needs edit access
  const permit = input.permit === "plan" ? "plan" : input.permit === "auto" && input.access === "edit" ? "auto" : undefined;
  const access: JobAccess = input.access === "edit" && permit !== "plan" ? "edit" : "answer";
  const attachIds = (input.mode === "reply" || input.mode === "new") && Array.isArray(input.attachments) && input.attachments.length ? input.attachments : undefined;
  if ((input.mode === "reply" || input.mode === "new") && !prompt) throw new Error("Write a message first.");
  if (prompt.length > MAX_PROMPT) throw new Error(`That message is too long (max ${MAX_PROMPT.toLocaleString()} characters).`);
  const id = input.id && ID_RE.test(input.id) ? input.id : newId();
  const already = (await listJobs()).find((j) => j.id === id);
  if (already) return already; // the caller retried after a crash: same id, same job
  const base = {
    id,
    prompt,
    access,
    fork: false,
    status: "queued" as JobStatus,
    createdAt: Date.now(),
    dispatch: input.dispatch,
    ...(input.origin ? { origin: String(input.origin).slice(0, 40) } : {}),
    model: isModelId(input.model) ? input.model : undefined,
    web: typeof input.web === "boolean" ? input.web : undefined,
    denyTools: cleanDenyTools(input.denyTools),
    collect: input.collect === true ? true : undefined,
    ...(input.mode === "new" && input.autoMove ? { autoMove: { tried: (input.autoMove.tried ?? []).filter((h) => typeof h === "string").slice(0, 5), ...(typeof input.autoMove.account === "string" ? { account: input.autoMove.account.slice(0, 40) } : {}) } } : {}),
    ...(typeof input.movedFrom === "string" && ID_RE.test(input.movedFrom) ? { movedFrom: input.movedFrom } : {}),
    outputsGroup: typeof input.outputsGroup === "string" ? input.outputsGroup.slice(0, 80) : undefined,
    outputsTitle: typeof input.outputsTitle === "string" ? input.outputsTitle.slice(0, 160) : undefined,
    maxTurns: turnCap(input.maxTurns),
    isolated: input.isolated === true ? true : undefined,
    noFallback: input.noFallback === true ? true : undefined,
    ...(permit ? { permit } : {}),
    ...(typeof input.by === "string" && input.by.trim() ? { by: input.by.replace(/[\r\n<>]/g, " ").trim().slice(0, 60) } : {}),
    ...cleanGroup(input),
  } satisfies Partial<SessionJob>;

  let job: SessionJob;
  let content: HandoffPackage | undefined;
  let s = input.key ? sessions.find((x) => x.key === input.key) : undefined;
  // A project run replies to the session its worker just finished in. On another machine that
  // session reaches this list only with that machine's next summary (up to five minutes through
  // the vault), and a brand-new local Codex session can lag the index too. The run knows the
  // machine and the folder, so build the reply from those - in a folder that machine's sessions
  // already use, as for a new session. The target re-checks the key against its own sessions.
  if (!s && input.mode === "reply" && input.key && SESSION_KEY_RE.test(input.key) && input.host && input.folder) {
    const host = input.host;
    const folder = input.folder;
    if (folder === "~" || sessions.some((x) => x.host === host && (x.folder === folder || x.cwd === folder))) {
      const tool = toolOfKey(input.key) ?? "claude";
      const id = input.key.slice(tool.length + 1);
      s = { key: input.key, id, tool, host, cwd: folder, folder, title: "project run worker", startedAt: Date.now(), updatedAt: Date.now(), status: "ended" } as SessionSummary;
    }
  }

  switch (input.mode) {
    case "reply":
    case "thread": {
      if (!s) throw new Error("That session isn't in the list any more.");
      const local = s.host === me();
      if (input.mode === "reply" && onlyFollowed(s.tool)) throw Object.assign(new Error(onlyFollowed(s.tool, labelOf(s.host))!), { status: 409 });
      if (input.mode === "thread" && local) throw new Error("This session is on this machine - read it directly.");
      job = {
        ...base,
        mode: input.mode,
        tool: s.tool,
        key: s.key,
        sessionId: s.id,
        host: s.host,
        hostLabel: labelOf(s.host),
        cwd: s.cwd,
        project: s.project,
        title: s.title,
        // only Claude can fork: it does when asked, and always when the session is in the middle of a reply
        // (two writers would collide). A session that is open but idle continues itself when the owner
        // asked for that (`same`, the default in the page since 2026-11-28); a reply held until it's free
        // continues the session itself, later.
        fork: SESSION_TOOLS[s.tool].canFork && input.mode === "reply" && (Boolean(input.fork) || (!input.whenFree && local && (s.status === "running" || (!input.same && s.status !== "ended")))),
        same: input.mode === "reply" && input.same === true ? true : undefined,
        forkAsked: input.mode === "reply" && input.fork === true ? true : undefined,
        whenFree: input.mode === "reply" && input.whenFree === true ? true : undefined,
        // files are only told to a session of Daedalus's own, at the start of its turn
        ...(input.mode === "reply" && input.nextStep === true && input.whenFree === true && !input.fork && s.tool === "claude" && !input.attachments?.length ? { nextStep: true } : {}),
        ...(input.mode === "reply" && askedAt(input.answers) ? { answers: askedAt(input.answers) } : {}),
        ...(s.tool === "acp" ? { agent: splitAcpId(s.id)?.agent, agentLabel: s.model } : {}),
        ...(s.tool === "hermes" && s.bot ? { bot: s.bot } : {}),
      };
      break;
    }
    case "new": {
      const host = input.host || me();
      const tool: SessionTool = asSessionTool(input.tool);
      const folder = input.folder ?? "";
      // only folders that sessions on that machine actually used (or its home folder) - never an arbitrary path
      // ...or a project made from Daedalus on that machine (lib/projectFolders.ts, rule 79)
      // ...or a task copy (rule 134): one made here, one in that machine's summary, or one just made beside a project
      // it has (its summary may not carry it yet; that machine checks again with its own list when the request arrives)
      const rp = remote.find((r) => r.host === host)?.projects;
      const made =
        host === me()
          ? isProjectFolder(folder) || (await import("./worktrees")).isCopyFolder(folder)
          : Boolean(rp?.folders.includes(folder) || rp?.copies?.includes(folder) || [...(rp?.folders ?? []), ...sessions.filter((x) => x.host === host).map((x) => x.cwd)].some((m) => m && isCopyPathOf(folder, m)));
      const known = folder === "~" || made || sessions.some((x) => x.host === host && (x.folder === folder || x.cwd === folder));
      if (!folder || !known) throw new Error("Pick a project that has a folder first.");
      job = { ...base, mode: "new", tool, host, hostLabel: labelOf(host), cwd: folder, project: input.project };
      if (tool === "acp") {
        const id = input.agent ?? "";
        const info = host === me() ? await findAcpAgent(id) : remote.find((r) => r.host === host)?.acpAgents?.find((a) => a.id === id);
        if (!info) throw new Error(`${labelOf(host)} has no ACP agent "${id}" switched on (Fleet → Agents & fallback there).`);
        job.agent = info.id;
        job.agentLabel = info.label;
      }
      if (tool === "glm") {
        // GLM runs with the target's OWN Coding Plan key (lib/glm.ts); an older version would not know the tool and
        // must not be sent it (it would read "glm" as Claude): only a machine whose summary has a GLM meter qualifies
        if (host === me()) {
          if (!(await (await import("./glm")).glmKey())) throw new Error(`${myLabel} has no GLM Coding Plan key. Add the "GLM Coding Plan (subscription)" model with its key in Settings there.`);
        } else {
          const g = remote.find((r) => r.host === host)?.subscriptions?.find((m) => m.tool === "glm");
          if (!g) throw new Error(`${labelOf(host)} runs an older version that doesn't know GLM. Update it first (Fleet → Versions).`);
          if (g.status === "not_set_up") throw new Error(`${labelOf(host)} has no GLM Coding Plan key. Add it in Settings on that machine.`);
        }
      }
      if (tool === "pi") {
        // Pi runs on the TARGET's own Qwen 4 (rule 180); an older version would not know the tool: only a machine whose
        // summary has a "pi" meter qualifies, and "not set up" there means no Pi or no Qwen 4
        if (host === me()) {
          if (!(await import("./piAgent")).piCli()) throw new Error(`Pi isn't installed on ${myLabel} (Fleet → Setup → + Install Pi).`);
          if (!(await servedQwen())) throw new Error(`llama.cpp doesn't serve Qwen 4 on ${myLabel} (Fleet → Setup → llama.cpp).`);
        } else {
          const p = remote.find((r) => r.host === host)?.subscriptions?.find((m) => m.tool === "pi");
          if (!p) throw new Error(`${labelOf(host)} runs an older version that doesn't know Pi. Update it first (Fleet → Versions).`);
          if (p.status === "not_set_up") throw new Error(`${labelOf(host)}: ${p.note ?? "Pi isn't set up there."}`);
        }
      }
      if (input.bot && input.bot !== "default") {
        if (tool !== "hermes") throw new Error("A Bot is a Hermes profile: pick Hermes as the tool.");
        if (host === me()) {
          if (!findHermesBot(input.bot)) throw new Error(`${myLabel} has no Hermes Bot "${input.bot}".`);
        } else {
          const bots = remote.find((r) => r.host === host)?.hermesBots;
          if (!bots) throw new Error(`${labelOf(host)} runs an older version that doesn't list its Hermes Bots. Update it first (Fleet → Versions).`);
          if (!bots.some((b) => b.name === input.bot)) throw new Error(`${labelOf(host)} has no Hermes Bot "${input.bot}".`);
        }
        job.bot = input.bot;
      }
      if (input.door) {
        // rule 165: only a Bot whose Hermes has the door connected; a machine that doesn't say so runs a version
        // that would drop the field and answer without Daedalus's tools (rule 25)
        if (tool !== "hermes") throw new Error("The front door is Hermes: pick Hermes as the tool.");
        const name = input.bot && input.bot !== "default" ? input.bot : "default";
        const bots = host === me() ? hermesBots() : remote.find((r) => r.host === host)?.hermesBots;
        if (!bots?.some((b) => b.name === name && b.door)) throw new Error(`Hermes${name === "default" ? "" : ` (${name})`} on ${labelOf(host)} isn't connected to Daedalus, or that machine runs an older version.`);
        job.door = true;
        if (input.resume && DOOR_RESUME_RE.test(input.resume)) job.resume = input.resume;
      }
      break;
    }
    case "check": {
      // Runs one of THIS machine's allowed check commands in a project folder. Local only on
      // purpose: the list of commands never travels (lib/projectChecks.ts), and a request from
      // another machine to run one is refused in acceptRequest ("unknown request").
      const folder = input.folder ?? "";
      const name = input.check ?? "";
      if (!folder || folder === "~" || !(sessions.some((x) => x.host === me() && (x.folder === folder || x.cwd === folder)) || isProjectFolder(folder))) {
        throw new Error("Checks run in a project folder that this machine's sessions use.");
      }
      if (!(await findCheck(folder, name))) throw new Error(`No check named "${name}" is allowed for that folder on this machine.`);
      job = { ...base, mode: "check", tool: "claude", host: me(), hostLabel: myLabel, cwd: folder, project: input.project ?? path.basename(folder), title: `check: ${name}`, check: name, ...(input.follows && SESSION_KEY_RE.test(input.follows) ? { follows: input.follows } : {}) };
      break;
    }
    case "stop": {
      if (input.jobId) {
        const j = (await listJobs()).find((x) => x.id === input.jobId);
        if (!j) throw new Error("That run isn't in the list.");
        job = { ...base, mode: "stop", tool: j.tool, stopJobId: j.id, key: j.key, host: j.host, hostLabel: j.hostLabel, cwd: j.cwd, title: j.title, ...(input.onlyQueued ? { onlyQueued: true } : {}) };
        if (j.host !== me()) job.stopJobId = j.id; // the target knows the run by the same id
      } else {
        if (!s) throw new Error("That session isn't in the list any more.");
        job = { ...base, mode: "stop", tool: s.tool, key: s.key, sessionId: s.id, host: s.host, hostLabel: labelOf(s.host), cwd: s.cwd, title: s.title };
      }
      break;
    }
    case "import": {
      // push one of THIS machine's sessions to another machine
      if (!s || s.host !== me()) throw new Error("Pick a session on this machine to move.");
      const host = input.host ?? "";
      if (!host || host === me()) throw new Error("Pick the machine to move it to.");
      content = await exportSession(s.key);
      job = {
        ...base,
        mode: "import",
        tool: s.tool,
        key: s.key,
        sessionId: s.id,
        host,
        hostLabel: labelOf(host),
        cwd: input.folder || "~",
        project: s.project,
        title: s.title,
        handoff: { fromHost: me(), fromLabel: myLabel, oldCwd: s.cwd, targetCwd: input.folder || "~", openTerminal: Boolean(input.openTerminal), hideSource: input.hideSource !== false },
      };
      break;
    }
    case "export": {
      // pull another machine's session to THIS machine
      if (!s || s.host === me()) throw new Error("Pick a session on another machine to bring here.");
      if (s.tool !== "claude") throw new Error("Only Claude Code sessions can be moved between machines.");
      job = {
        ...base,
        mode: "export",
        tool: s.tool,
        key: s.key,
        sessionId: s.id,
        host: s.host,
        hostLabel: labelOf(s.host),
        cwd: s.cwd,
        project: s.project,
        title: s.title,
        handoff: { fromHost: s.host, fromLabel: labelOf(s.host), oldCwd: s.cwd, targetCwd: input.folder || "~", openTerminal: Boolean(input.openTerminal), hideSource: input.hideSource !== false },
      };
      break;
    }
    case "setup": {
      // An MCP server or plugin off / on in Claude Code on that machine (lib/machineSetup.ts). A
      // change to a machine's configuration: from elsewhere it needs "Answers + file edits".
      const host = input.host || me();
      if (!input.setupAction || !SETUP_ACTIONS.includes(input.setupAction) || !setupTargetOk(input.setupAction, input.setupTarget)) throw new Error("Pick what to change.");
      if (CONTROL_ACTIONS.includes(input.setupAction) && host !== me() && !remote.find((r) => r.host === host)?.controls) throw Object.assign(new Error(`${labelOf(host)} runs an older version that can't change this. Update it first (Fleet → Versions).`), { status: 400 });
      if (input.setupAction === "hermes-signin" && host !== me() && !((remote.find((r) => r.host === host)?.controls ?? 0) >= SIGNIN_CONTROLS)) throw Object.assign(new Error(`${labelOf(host)} runs an older version that can't start the sign-in. Update it first (Fleet → Versions).`), { status: 400 });
      if (input.setupAction === "claude-signin" && host !== me() && !((remote.find((r) => r.host === host)?.controls ?? 0) >= CLAUDE_SIGNIN_CONTROLS)) throw Object.assign(new Error(`${labelOf(host)} runs an older version that can't sign Claude in from here. Update it first (Fleet → Versions).`), { status: 400 });
      if (input.setupAction === "codex-signin" && host !== me() && !((remote.find((r) => r.host === host)?.controls ?? 0) >= CODEX_SIGNIN_CONTROLS)) throw Object.assign(new Error(`${labelOf(host)} runs an older version that can't sign Codex in from here. Update it first (Fleet → Versions).`), { status: 400 });
      if (input.setupAction === "skill-install" && input.skillPackage?.name !== input.setupTarget) throw new Error("Pick a skill to copy.");
      job = { ...base, access: "edit", mode: "setup", tool: "claude", host, hostLabel: labelOf(host), cwd: "", title: controlTitle(input.setupAction, input.setupTarget) ?? `${input.setupAction} ${input.setupTarget}`, setupAction: input.setupAction, setupTarget: input.setupTarget, replace: input.replace === true ? true : undefined };
      if (input.setupAction === "project-new") {
        // a NAME and, for a copy, "owner/repository": the folder is the target's own projects folder (rule 79)
        if (!PROJECT_NAME_RE.test(input.setupTarget)) throw new Error("A project name is letters, digits, dots, dashes and underscores, starting with a letter or digit.");
        if (input.setupRepo && !GITHUB_REPO_RE.test(input.setupRepo)) throw new Error("A repository is named owner/repository, as on github.com.");
        if (host !== me() && !remote.find((r) => r.host === host)?.projects) throw new Error(`${labelOf(host)} runs an older version that can't make projects. Update it first (Fleet → Versions).`);
        Object.assign(job, { title: `New project ${input.setupTarget}`, setupRepo: input.setupRepo || undefined, project: input.setupTarget });
      }
      if (PROJECT_VERB[input.setupAction]) {
        // a NAME only: the folder is the one the target itself recorded when it made the project (rule 79)
        if (!PROJECT_NAME_RE.test(input.setupTarget)) throw new Error("bad project name");
        if (host !== me() && !remote.find((r) => r.host === host)?.projects?.remove) throw new Error(`${labelOf(host)} runs an older version that can't remove a project. Update it first (Fleet → Versions).`);
        Object.assign(job, { title: `${PROJECT_VERB[input.setupAction]} project ${input.setupTarget}`, project: input.setupTarget });
      }
      break;
    }
    case "local": {
      // A project run's routine text task for another machine's local model (lib/runs.ts): text in,
      // text out, answer only. The target uses ITS OWN choice of local model; nothing here names one.
      const host = input.host || me();
      if (host !== me() && !remote.find((r) => r.host === host)?.localModel) throw new Error(`${labelOf(host)} doesn't share a local model.`);
      if (prompt.length > LOCAL_JOB_MAX) throw new Error("Too long for a local model.");
      job = { ...base, access: "answer", mode: "local", tool: "claude", host, hostLabel: labelOf(host), cwd: "", project: input.project, title: "local model task" };
      break;
    }
    case "update": {
      // Pull, build and restart Mission Control there once nothing runs (lib/selfUpdate.ts).
      const host = input.host || me();
      if (host !== me()) {
        const m = remote.find((r) => r.host === host);
        if (!m?.selfUpdate) throw new Error(`${labelOf(host)} runs an older ${productName()} that can't be updated from here. Run update.cmd there once; after that it can.`);
        if (m.updatesAllowed === false) throw new Error(`${labelOf(host)} doesn't take updates from other machines (its Fleet → Versions setting).`);
      }
      const pending = (await listJobs()).find((j) => j.host === host && j.mode === "update" && isActive(j) && !j.requestedBy);
      // A "sent" update whose answer never came back (Idris-2, 2026-12-05: it finished, but this machine still
      // showed "sent" 11 hours later and every new Update returned that old job, so nothing went out). Once the
      // target has rebuilt since it was sent, or 45 minutes have passed, it is over: close it and send a new one.
      const m = host !== me() ? remote.find((r) => r.host === host) : undefined;
      const stale =
        !!pending && pending.status === "sent" && !!m && ((m.build?.builtAt ?? 0) > pending.createdAt || Date.now() - pending.createdAt > 45 * 60_000);
      if (stale) {
        await mutate((jobs) => {
          const j = jobs.find((x) => x.id === pending!.id);
          if (j) Object.assign(j, { status: "expired" as JobStatus, finishedAt: Date.now(), error: "No answer came back; a new update was sent." });
        });
      } else if (pending) return pending;
      job = { ...base, mode: "update", tool: "claude", host, hostLabel: labelOf(host), cwd: "", title: `Update ${productName()}` };
      break;
    }
    default:
      throw new Error("unknown action");
  }

  // ── on this machine ──
  if (job.host === me()) {
    if (attachIds) job.attachments = uploadPaths(attachIds);
    if (await answersOldQuestion(job)) throw new Error(TOO_LATE); // said at the tap, where the owner is looking
    await mutate((jobs) => {
      if (answeredAlready(jobs, job)) throw new Error(ANSWERED); // in here, so that two taps at once can't both pass
      jobs.unshift(job);
    });
    if (job.mode === "stop") return finishInline(job, () => stopLocal(job));
    if (job.mode === "setup") return finishSetup(job, input.skillPackage);
    void pump();
    return job;
  }

  // ── on another machine ──
  const m = remote.find((r) => r.host === job.host);
  if (!m) throw new Error(`There is no machine called ${job.host} in this network (or it has never shared its sessions here).`);
  const level: RemoteReplies = m.acceptsReplies ?? "off";
  if (level === "off") throw new Error(`${job.hostLabel} doesn't accept requests from other machines. Turn it on there: Fleet → Sharing → Replies from my other machines.`);
  if (job.access === "edit" && level !== "edit") throw new Error(`${job.hostLabel} only allows answers (no file edits) from other machines.`);
  // an older version would drop the field and run the message at once, as a new branch (rule 25)
  if (job.whenFree && !((m?.queue ?? 0) >= QUEUE)) throw new Error(`${job.hostLabel} runs an older ${productName()} that can't hold a message until the session is free. Update it (Fleet → Versions), or send it now.`);
  // a copied skill rides along with the request only; it is never kept in this machine's job store
  // attached files ride along the same way, and only over the LAN link (megabytes don't belong in the vault)
  if (attachIds && m?.via !== "lan") throw new Error(`Pictures and files can only go to a machine that is reachable on your home network right now, and ${job.hostLabel} isn't. Send the message without them, or try again when it is.`);
  if (job.permit && !m?.projects) throw new Error(`${job.hostLabel} runs an older version that doesn't know "${job.permit === "plan" ? "plan first" : "run commands"}". Update it first (Fleet → Versions).`);
  const attachmentFiles = attachIds ? await packUploads(attachIds) : undefined;
  const request = { ...job, requestedBy: me(), requestedByLabel: myLabel, ...(input.skillPackage && job.mode === "setup" ? { skillPackage: input.skillPackage } : {}), ...(attachmentFiles?.length ? { attachmentFiles } : {}) };
  // the remote-action log (lib/remoteLog.ts): reads of a conversation aren't actions, everything else is
  const logOut = (outcome: "sent" | "refused" | "accepted", via: "lan" | "vault", reason?: string) =>
    job.mode === "thread"
      ? Promise.resolve()
      : logRemote({ id: job.id, dir: "out", host: job.host, hostLabel: job.hostLabel, from: me(), fromLabel: myLabel, kind: job.mode, via, what: describeJob(job), access: job.access, outcome, reason });

  // 1) the LAN
  try {
    if (job.mode === "thread") {
      const t = await peerFetch<Thread>(job.host, `/peer/thread?key=${encodeURIComponent(job.key!)}`, { timeoutMs: 20_000 });
      await writeJson(path.join(THREADS_DIR, `${job.id}.json`), t);
      Object.assign(job, { via: "lan", status: "done", startedAt: Date.now(), finishedAt: Date.now() });
      await mutate((jobs) => void jobs.unshift(job));
      return job;
    }
    if (job.mode === "export") {
      const pkg = await peerFetch<HandoffPackage>(job.host, `/peer/export?key=${encodeURIComponent(job.key!)}&job=${encodeURIComponent(job.id)}`, { timeoutMs: 60_000 });
      job.via = "lan";
      await logOut("accepted", "lan");
      await mutate((jobs) => void jobs.unshift(job));
      return finishInline(job, () => receiveHandoff(job, pkg));
    }
    // force: the owner asked for this now; a background ping that failed a moment ago must not send it the slow way
    // by the vault without even trying (Idris-2's updates went by the vault all evening on 2026-12-06 while its LAN answered)
    const r = await peerFetch<{ job: SessionJob }>(job.host, "/peer/request", { body: { job: request, content }, timeoutMs: job.mode === "import" ? 60_000 : 10_000, force: true });
    // keep OUR id: a request that joined one already waiting there comes back under the target's id, and taking it
    // made this machine's "out" record disagree with the target's "in" (rule 138; the target answers ours via joined)
    Object.assign(job, resultOf({ ...job, ...r.job }), { id: job.id, via: "lan", status: r.job.status === "queued" ? "sent" : r.job.status });
    await logOut("sent", "lan");
    if (job.mode === "import" && job.status === "done" && job.handoff?.hideSource) await setHidden([job.key!], true).catch(() => {});
    await mutate((jobs) => void jobs.unshift(job));
    return job;
  } catch (e) {
    if (!(e instanceof PeerUnavailable)) {
      await logOut("refused", "lan", (e as Error).message);
      throw e; // it answered with a refusal
    }
  }

  // 2) the vault
  if (attachmentFiles?.length) throw new Error(`${job.hostLabel} can't be reached on your home network right now, so the attached files can't go with the message. Send it without them, or try again later.`);
  if (!(await groupOn())) throw new Error(`${job.hostLabel} can't be reached over the LAN, and the machine group is off here, so the vault can't carry it either.`);
  if (content) await fsp.mkdir(path.dirname(handoffFile(job.id)), { recursive: true }).then(() => replaceFile(handoffFile(job.id), JSON.stringify(content)));
  job.via = "vault";
  job.status = "sent";
  await writeJson(path.join(requestsDir(job.host), `${job.id}.json`), { v: 1, job: { ...request, via: "vault" }, sentAt: Date.now() });
  await logOut("sent", "vault");
  await mutate((jobs) => void jobs.unshift(job));
  // an update can't be lost to the 30-minute expiry: the machine is noted as owed one, and updates itself (rule 102)
  if (job.mode === "update")
    await import("./updateWaits").then(async (m) => m.noteOwedUpdate(job.host, job.hostLabel, job.id, (await readConfig().catch(() => null))?.label || me())).catch(() => {});
  return job;
}

/** A setup change on this machine: MCP server / plugin off-on, or installing a copied skill. */
async function applySetup(job: SessionJob, pkg?: SkillPackage): Promise<string> {
  if (job.setupAction === "skill-install") {
    if (!pkg) throw new Error("The skill didn't arrive with the request.");
    const reply = await installSkill(pkg, { replace: job.replace });
    void publishSetup(true).catch(() => {});
    return reply;
  }
  return applySetupAction(job.setupAction!, job.setupTarget!);
}

/**
 * A setup change: quick ones finish inline. Updating Hermes (`hermes update`) can take minutes, so that job is
 * marked running and settles by itself; the requester follows it like any running job.
 */
async function finishSetup(job: SessionJob, pkg?: SkillPackage): Promise<SessionJob> {
  if (!SLOW_SETUP_ACTIONS.includes(job.setupAction!)) return finishInline(job, async () => ({ status: "done", reply: await applySetup(job, pkg) }));
  const startedAt = Date.now();
  const running = (await patchJob(job.id, { status: "running", startedAt, serverPid: process.pid })) ?? { ...job, status: "running" as const, startedAt };
  void finishInline({ ...job, startedAt }, async () => {
    if (job.setupAction === "project-new") {
      // rule 79: an empty project, or a copy of a GitHub repository, in THIS machine's projects folder
      const made = await createProject({ name: job.setupTarget!, repo: job.setupRepo }, (await readConfig().catch(() => null))?.label || me());
      void import("./sessionShare")
        .then((m) => {
          m.summaryChanged();
          return m.shareNow();
        })
        .catch(() => {});
      return { status: "done", reply: made.reply, madeFolder: made.folder, cwd: made.folder };
    }
    if (job.setupAction === "project-purge") {
      const r = await purgeProject(job.setupTarget!, (await readConfig().catch(() => null))?.label || me());
      void import("./sessionShare")
        .then((m) => {
          m.summaryChanged();
          return m.shareNow();
        })
        .catch(() => {});
      return { status: "done", reply: r.reply };
    }
    if (job.setupAction === "project-remove" || job.setupAction === "project-restore") {
      const label = (await readConfig().catch(() => null))?.label || me();
      if (job.setupAction === "project-remove") {
        // never under work in progress: a session or check that is running or waiting in that folder
        const folder = (await import("./projectFolders")).listProjectFolders().find((f) => f.name === job.setupTarget)?.path;
        const busy = folder ? (await listJobs()).find((j) => j.id !== job.id && j.host === me() && (j.status === "running" || j.status === "queued") && j.cwd && samePath(j.cwd, folder)) : undefined;
        if (busy) throw new Error(`${label} is still working in ${job.setupTarget} (${busy.title || busy.mode}). Wait for it or stop it, then remove the project.`);
      }
      const r = job.setupAction === "project-remove" ? await removeProject(job.setupTarget!, label) : await restoreProject(job.setupTarget!, label);
      void import("./sessionShare")
        .then((m) => {
          m.summaryChanged();
          return m.shareNow();
        })
        .catch(() => {});
      return { status: "done", reply: r.reply, cwd: r.folder, ...(job.setupAction === "project-restore" ? { madeFolder: r.folder } : {}) };
    }
    if (job.setupAction === "llamacpp-model") {
      // rule 179: tens of GB; the router's own downloader reports progress, passed on like an Ollama pull
      const { quantInfo } = await import("./llamaCppRules");
      if (!quantInfo(job.setupTarget)) throw new Error("That isn't one of Unsloth's quantizations of Qwen 4 35B-A3B.");
      const { addQwen } = await import("./llamaCpp");
      const say = (text: string) => void patchJob(job.id, { reply: text, progress: { text, steps: [], updatedAt: Date.now() } }).catch(() => {});
      const ram = (await import("./machineLoad")).readLoad()?.memTotalGb;
      const reply = await addQwen(job.setupTarget!, (await readConfig().catch(() => null))?.label || me(), ram, say);
      void publishSetup(true).catch(() => {});
      return { status: "done", reply };
    }
    if (job.setupAction === "hermes-signin") {
      // rule 222: it waits for the owner at Google, so it says where it stands
      const { runSignIn } = await import("./hermesSignIn");
      const say = (text: string) => void patchJob(job.id, { reply: text, progress: { text, steps: [], updatedAt: Date.now() } }).catch(() => {});
      return { status: "done", reply: await runSignIn(job.setupTarget!, (await readConfig().catch(() => null))?.label || me(), say) };
    }
    if (job.setupAction === "claude-signin") {
      // rule 256: it waits for the owner at Claude, so it says where it stands
      const { runClaudeSignIn } = await import("./claudeSignIn");
      const say = (text: string) => void patchJob(job.id, { reply: text, progress: { text, steps: [], updatedAt: Date.now() } }).catch(() => {});
      return { status: "done", reply: await runClaudeSignIn(job.setupTarget!, (await readConfig().catch(() => null))?.label || me(), say) };
    }
    if (job.setupAction === "codex-signin") {
      // rule 267: it waits for the owner at OpenAI, so it says where it stands
      const { runCodexSignIn } = await import("./codexSignIn");
      const say = (text: string) => void patchJob(job.id, { reply: text, progress: { text, steps: [], updatedAt: Date.now() } }).catch(() => {});
      return { status: "done", reply: await runCodexSignIn(job.setupTarget!, (await readConfig().catch(() => null))?.label || me(), say) };
    }
    if (job.setupAction === "model-add") {
      // a model is gigabytes: say how far it has got, so the machine that asked can follow it (and doesn't give up)
      const { addModel } = await import("./ollamaAdmin");
      const say = (text: string) => void patchJob(job.id, { reply: text, progress: { text, steps: [], updatedAt: Date.now() } }).catch(() => {});
      return { status: "done", reply: await addModel(job.setupTarget!, (await readConfig().catch(() => null))?.label || me(), say) };
    }
    return { status: "done", reply: await applySetup(job, pkg) };
  });
  return running;
}

/** Run a quick job (stop, handoff) right away and record its outcome. */
async function finishInline(job: SessionJob, run: () => Promise<Partial<SessionJob>>): Promise<SessionJob> {
  let p: Partial<SessionJob>;
  try {
    p = await run();
  } catch (e) {
    p = { status: "error", error: (e as Error).message };
  }
  return (await patchJob(job.id, { startedAt: job.startedAt ?? Date.now(), finishedAt: Date.now(), ...p })) ?? { ...job, ...p };
}

/** A handed-off session arrived at THIS machine (pull over the LAN, or from the vault). */
async function receiveHandoff(job: SessionJob, pkg: HandoffPackage): Promise<Partial<SessionJob>> {
  const h = job.handoff!;
  const r = await importSession(pkg, h.targetCwd);
  if (h.openTerminal) openTerminal(r.cwd, `claude --resume ${pkg.id}`);
  if (h.hideSource && job.key) await setHidden([job.key], true).catch(() => {});
  return { status: "done", resultKey: r.key, reply: `Moved to this machine, in ${r.cwd}.${h.openTerminal ? " Opened it in a terminal." : ""}` };
}

// ─── accepting requests from other machines ───

/**
 * A request from another machine (LAN or vault). Everything that matters is
 * re-derived from THIS machine's own data, never taken from the request.
 */
/**
 * A request from another machine. Every one is recorded in the remote-action log (lib/remoteLog.ts)
 * with where it came from and whether it was carried out or refused — except reads of a
 * conversation (mode "thread") and a request seen before (the same id again).
 */
export async function acceptRequest(r: SessionJob, via: "lan" | "vault", content?: HandoffPackage): Promise<SessionJob> {
  if (!r?.id || !r.requestedBy || !ID_RE.test(r.id)) throw new Error("bad request");
  const existing = (await listJobs()).find((j) => isJob(j, r.id));
  if (existing) return existing;
  const cfg = await readConfig().catch(() => null);
  const entry = {
    id: r.id,
    dir: "in" as const,
    host: me(),
    hostLabel: cfg?.label || me(),
    from: String(r.requestedBy),
    fromLabel: r.requestedByLabel,
    kind: r.mode,
    via,
    what: describeJob(r),
    access: r.access,
  };
  try {
    const job = await acceptRequestInner(r, via, content);
    if (r.mode !== "thread") await logRemote({ ...entry, access: job.access, outcome: job.status === "error" ? "failed" : "accepted", reason: job.status === "error" ? job.error : undefined });
    return job;
  } catch (e) {
    if (r.mode !== "thread") await logRemote({ ...entry, outcome: "refused", reason: (e as Error).message });
    throw e;
  }
}

async function acceptRequestInner(r: SessionJob, via: "lan" | "vault", content?: HandoffPackage): Promise<SessionJob> {
  const settings = await readShareSettings();
  const cfg = await readConfig().catch(() => null);
  const myLabel = cfg?.label || me();
  if (settings.remoteReplies === "off") throw Object.assign(new Error(`Replies from other machines are turned off on ${myLabel}.`), { status: 403 });
  const snap = await sessionsSnapshot();
  const known = (key?: string) => snap.sessions.find((x) => x.key === key);

  const job: SessionJob = {
    id: r.id,
    mode: r.mode,
    tool: asSessionTool(r.tool),
    host: me(),
    hostLabel: myLabel,
    cwd: "",
    project: r.project,
    title: r.title,
    prompt: String(r.prompt ?? "").slice(0, MAX_PROMPT),
    access: r.access === "edit" && settings.remoteReplies === "edit" ? "edit" : "answer",
    fork: false,
    status: "queued",
    createdAt: Date.now(),
    via,
    requestedBy: r.requestedBy,
    requestedByLabel: r.requestedByLabel,
    dispatch: r.dispatch,
    model: isModelId(r.model) ? r.model : undefined,
    web: typeof r.web === "boolean" ? r.web : undefined,
    denyTools: cleanDenyTools(r.denyTools),
    collect: r.collect === true ? true : undefined,
    outputsGroup: typeof r.outputsGroup === "string" ? r.outputsGroup.slice(0, 80) : undefined,
    outputsTitle: typeof r.outputsTitle === "string" ? r.outputsTitle.slice(0, 160) : undefined,
    maxTurns: turnCap(r.maxTurns),
    isolated: r.isolated === true ? true : undefined,
    noFallback: r.noFallback === true ? true : undefined,
    whenFree: r.mode === "reply" && r.whenFree === true ? true : undefined,
    ...(r.mode === "reply" && r.whenFree === true && r.nextStep === true ? { nextStep: true } : {}),
    ...(typeof r.by === "string" && r.by.trim() ? { by: r.by.replace(/[\r\n<>]/g, " ").trim().slice(0, 60) } : {}),
    ...cleanGroup(r),
  };
  if (r.access === "edit" && job.access !== "edit") throw Object.assign(new Error(`${myLabel} only allows answers (no file edits) from other machines.`), { status: 403 });
  // "plan" only ever narrows; "auto" (run commands by itself) needs edit access here AND this machine's own switch
  if (r.permit === "plan") Object.assign(job, { permit: "plan", access: "answer" });
  else if (r.permit === "auto" && job.access === "edit" && !readLimits().commands && goingOf(job.prompt)) {
    // rule 250: "keep going" asks for commands where they are allowed; here they aren't, so it goes on with file edits
  } else if (r.permit === "auto") {
    if (job.access !== "edit" || !readLimits().commands) throw Object.assign(new Error(`${myLabel} doesn't let jobs run commands by themselves (Fleet → Sharing → Coding sessions there). Send it with "Can edit files" instead.`), { status: 403 });
    job.permit = "auto";
  }
  const sentFiles = (r as { attachmentFiles?: unknown }).attachmentFiles;
  if ((r.mode === "reply" || r.mode === "new") && Array.isArray(sentFiles) && sentFiles.length) {
    if (via !== "lan") throw new Error("Attached files only travel over the home network.");
    job.attachments = await receiveFiles(job.id, sentFiles);
  }

  switch (r.mode) {
    case "reply":
    case "thread":
    case "export": {
      const s = known(r.key);
      if (!s) throw new Error("That session isn't on this machine.");
      Object.assign(job, { key: s.key, sessionId: s.id, tool: s.tool, cwd: s.cwd, title: s.title });
      if (s.tool === "acp") Object.assign(job, { agent: splitAcpId(s.id)?.agent, agentLabel: s.model });
      if (s.tool === "hermes" && s.bot) job.bot = s.bot; // its own record says which Bot, not the request
      if (r.mode === "reply" && r.forkAsked === true) job.forkAsked = true;
      job.fork = SESSION_TOOLS[s.tool].canFork && r.mode === "reply" && (Boolean(r.fork) || (!job.whenFree && (s.status === "running" || (r.same !== true && s.status !== "ended"))));
      if (r.mode === "reply" && !job.prompt.trim()) throw new Error("Empty message.");
      if (r.mode === "reply" && askedAt(r.answers)) {
        job.answers = askedAt(r.answers);
        if (await answersOldQuestion(job)) throw Object.assign(new Error(TOO_LATE), { status: 409 });
      }
      break;
    }
    case "new": {
      const ok = r.cwd === "~" || isProjectFolder(String(r.cwd ?? "")) || snap.sessions.some((x) => x.folder === r.cwd || x.cwd === r.cwd);
      if (!ok) throw new Error("That folder isn't one this machine's sessions use.");
      if (!job.prompt.trim()) throw new Error("Empty message.");
      job.cwd = r.cwd;
      if (job.tool === "acp") {
        // by id only: the command is this machine's own (data/acp-agents.json), never the request's
        const a = await findAcpAgent(r.agent);
        if (!a) throw new Error(`No ACP agent "${String(r.agent ?? "")}" is switched on on ${myLabel}.`);
        Object.assign(job, { agent: a.id, agentLabel: a.label });
      }
      if (job.tool === "glm" && !(await (await import("./glm")).glmKey())) throw new Error(`${myLabel} has no GLM Coding Plan key (Settings there).`);
      if (job.tool === "pi" && !(await import("./piAgent")).piCli()) throw new Error(`Pi isn't installed on ${myLabel}.`);
      if (r.bot && r.bot !== "default") {
        // by name only: the Bot's model, persona and sign-ins are this machine's own profile
        if (job.tool !== "hermes") throw new Error("A Bot is a Hermes profile: the request must be for Hermes.");
        const b = findHermesBot(r.bot);
        if (!b) throw new Error(`${myLabel} has no Hermes Bot "${String(r.bot)}".`);
        job.bot = b.name;
      }
      if (r.door === true) {
        // rule 165: with the door Hermes can start and stop work as the owner, so a machine that may only ask this
        // one for answers can't send it; and the Bot's door is judged from this machine's own Hermes
        if (job.tool !== "hermes") throw new Error("The front door is Hermes: the request must be for Hermes.");
        if (settings.remoteReplies !== "edit") throw Object.assign(new Error(`${myLabel} only allows answers from other machines, so it can't be the front door for them (Fleet → Sharing there).`), { status: 403 });
        if (!hermesBots().some((b) => b.name === (job.bot ?? "default") && b.door)) throw new Error(`Hermes on ${myLabel} isn't connected to Daedalus (Settings → Models & settings → Connect).`);
        job.door = true;
        if (typeof r.resume === "string" && DOOR_RESUME_RE.test(r.resume)) job.resume = r.resume;
      }
      break;
    }
    case "stop": {
      if (r.stopJobId) {
        const target = (await listJobs()).find((j) => j.id === r.stopJobId);
        if (!target) throw new Error("That run isn't on this machine.");
        if (target.mode === "update" && settings.remoteUpdates === false) throw Object.assign(new Error(`${myLabel} doesn't take updates from other machines (Fleet → Versions there).`), { status: 403 });
        Object.assign(job, { stopJobId: target.id, key: target.key, cwd: target.cwd, ...(r.onlyQueued === true ? { onlyQueued: true } : {}) });
      } else {
        const s = known(r.key);
        if (!s) throw new Error("That session isn't on this machine.");
        Object.assign(job, { key: s.key, sessionId: s.id, tool: s.tool, cwd: s.cwd, title: s.title });
      }
      break;
    }
    case "setup": {
      // job.access is "edit" only when THIS machine allows edits (checked above, with a refusal)
      if (job.access !== "edit") throw Object.assign(new Error(`${myLabel} only allows answers from other machines; changing its setup needs "Answers + file edits".`), { status: 403 });
      if (!r.setupAction || !SETUP_ACTIONS.includes(r.setupAction) || !setupTargetOk(r.setupAction, r.setupTarget)) throw new Error("bad setup change");
      if (r.setupAction === "skill-install" && (!r.skillPackage || r.skillPackage.name !== r.setupTarget)) throw new Error("bad skill copy");
      Object.assign(job, { setupAction: r.setupAction, setupTarget: r.setupTarget, title: controlTitle(r.setupAction, r.setupTarget) ?? `${r.setupAction} ${r.setupTarget}`, replace: r.replace === true ? true : undefined });
      if (r.setupAction === "project-new") {
        if (!PROJECT_NAME_RE.test(r.setupTarget) || (r.setupRepo !== undefined && (typeof r.setupRepo !== "string" || !GITHUB_REPO_RE.test(r.setupRepo)))) throw new Error("bad project request");
        Object.assign(job, { title: `New project ${r.setupTarget}`, setupRepo: r.setupRepo, project: r.setupTarget });
      }
      if (PROJECT_VERB[r.setupAction]) {
        if (!PROJECT_NAME_RE.test(r.setupTarget)) throw new Error("bad project request");
        Object.assign(job, { title: `${PROJECT_VERB[r.setupAction]} project ${r.setupTarget}`, project: r.setupTarget });
      }
      break;
    }
    case "local": {
      // answer only, whatever was asked; this machine's own local model choice (rule 23: no tools, no memory)
      if (!job.prompt.trim()) throw new Error("Empty message.");
      if (job.prompt.length > LOCAL_JOB_MAX) throw new Error("Too long for a local model.");
      const pref = await localChoice();
      if (pref === false) throw new Error(`${myLabel} doesn't lend its local model ("local": false).`);
      const lm = await servedLocalModel(typeof pref === "string" ? pref : undefined);
      if (!lm) throw new Error(`No local model is running on ${myLabel}.`);
      const fit = await localModelFits(lm);
      if (!fit.ok) throw new Error(`${myLabel} can't take it: ${fit.why}.`);
      Object.assign(job, { access: "answer", title: "local model task" });
      break;
    }
    case "update": {
      if (settings.remoteUpdates === false) throw Object.assign(new Error(`${myLabel} doesn't take updates from other machines (Fleet → Versions there).`), { status: 403 });
      // one at a time: a second request joins the one already waiting
      const pending = (await listJobs()).find((j) => j.host === me() && j.mode === "update" && isActive(j));
      if (pending) {
        // Rule 132: the asking machine knows the request by ITS id. Legion7 had started the update itself (an owed
        // note, rule 102) when the same request arrived on the LAN; it joined it under the local job's id, the asker
        // was told "unknown job", and the rollout was held although the update worked (2026-12-09).
        return (
          (await mutate((jobs) => {
            const p = jobs.find((x) => x.id === pending.id);
            if (!p) return undefined;
            if (!isJob(p, r.id)) p.joined = [...(p.joined ?? []), r.id].slice(-10);
            return { ...p };
          })) ?? pending
        );
      }
      job.title = `Update ${productName()}`;
      break;
    }
    case "import": {
      if (!r.handoff) throw new Error("bad handoff");
      job.key = r.key;
      job.sessionId = r.sessionId;
      job.handoff = { ...r.handoff, hideSource: false };
      job.cwd = r.handoff.targetCwd;
      break;
    }
    default:
      throw new Error("unknown request");
  }

  await mutate((jobs) => {
    if (jobs.some((j) => j.id === job.id)) return;
    if (answeredAlready(jobs, job)) throw Object.assign(new Error(ANSWERED), { status: 409 });
    jobs.unshift(job);
  });

  // quick ones run right away; AI runs wait for a slot
  if (job.mode === "stop") return finishInline(job, () => stopLocal(job));
  if (job.mode === "setup") return finishSetup(job, r.skillPackage);
  if (job.mode === "thread") {
    return finishInline(job, async () => {
      const t = await readThread({ key: job.key!, tool: job.tool }, 1500);
      if (!t) throw new Error("The session file isn't on this machine any more.");
      await writeJson(path.join(THREADS_DIR, `${job.id}.json`), t);
      return { status: "done" };
    });
  }
  if (job.mode === "export") {
    return finishInline(job, async () => {
      const pkg = await exportSession(job.key!);
      await fsp.mkdir(path.dirname(handoffFile(job.id)), { recursive: true });
      await replaceFile(handoffFile(job.id), JSON.stringify(pkg));
      return { status: "done", reply: `Sent through the vault.` };
    });
  }
  if (job.mode === "import") {
    return finishInline(job, async () => {
      let pkg = content;
      if (!pkg) {
        pkg = JSON.parse(await fsp.readFile(handoffFile(job.id), "utf8")) as HandoffPackage;
        await fsp.rm(handoffFile(job.id), { force: true }).catch(() => {});
      }
      const res = await importSession({ ...pkg, cwd: job.handoff!.oldCwd || pkg.cwd }, job.handoff!.targetCwd);
      if (job.handoff!.openTerminal) openTerminal(res.cwd, `claude --resume ${pkg.id}`);
      return { status: "done", resultKey: res.key, reply: `Moved to ${myLabel}, in ${res.cwd}.${job.handoff!.openTerminal ? " Opened it in a terminal there." : ""}` };
    });
  }
  if (via === "vault") await writeVaultResult(job).catch(() => {});
  void pump();
  return job;
}

// ─── running jobs on this machine ───

export function killTree(pid?: number): void {
  if (!pid) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
  else {
    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        /* already gone */
      }
    }
  }
}

/** shell:true joins args with spaces - quote the ones that need it. */
const q = (a: string) => (/[\s"&|<>^()]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);

function runCli(
  cmd: string,
  args: string[],
  cwd: string,
  stdin: string,
  onSpawn: (pid?: number) => void,
  onOut?: (chunk: string) => void,
  extraEnv?: Record<string, string>,
  /** false = start the program directly. Needed when an ARGUMENT can span lines (a prompt): cmd.exe ends the command at the first newline. */
  shell = true,
  timeoutMs = runTimeoutMs(),
): Promise<{ out: string; err: string; errHead: string; code: number | null; timedOut: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, shell ? args.map(q) : args, { cwd, shell, env: { ...cleanEnv(), ...extraEnv }, detached: process.platform !== "win32", windowsHide: true });
    onSpawn(child.pid);
    let out = "";
    let err = "";
    // the start of stderr, kept apart from the rolling tail: Codex prints its session id in a header there
    let errHead = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, timeoutMs);
    child.stdout.on("data", (c: Buffer) => {
      const s = c.toString("utf8");
      out += s;
      onOut?.(s);
    });
    child.stderr.on("data", (c: Buffer) => {
      const t = c.toString("utf8");
      if (errHead.length < 4000) errHead += t.slice(0, 4000 - errHead.length);
      err = (err + t).slice(-3000);
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ out, err: e.message, errHead, code: -1, timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ out, err, errHead, code, timedOut });
    });
    child.stdin.write(stdin);
    child.stdin.end();
  });
}

const homeOr = (cwd: string) => (cwd === "~" ? os.homedir() : cwd);

type ClaudeResult = { result?: string; is_error?: boolean; session_id?: string; total_cost_usd?: number };

/**
 * Reads `claude -p --output-format stream-json` as it arrives: keeps the text written so
 * far and the tools used, saves them on the job about once a second (the UI and other
 * machines poll it), and picks out the final `result` event.
 */
function streamParser(jobId: string, tool: "claude" | "glm" = "claude") {
  let buf = "";
  let text = "";
  let liveKey = "";
  const steps: string[] = [];
  let result: ClaudeResult | null = null;
  const written: string[] = [];
  let dirty = false;
  let saving: Promise<unknown> = Promise.resolve();
  const save = () => {
    if (!dirty) return saving;
    dirty = false;
    const progress: JobProgress = { text: text.slice(-6000), steps: steps.slice(-40), updatedAt: Date.now() };
    saving = saving.then(() => patchJob(jobId, { progress })).catch(() => {});
    return saving;
  };
  const timer = setInterval(save, 1000);
  const onEvent = (e: { type?: string; message?: { content?: unknown }; [k: string]: unknown }) => {
    // the first event ("system" init) names the session: record it at once, while the run is still going
    if (!liveKey && typeof e.session_id === "string" && /^[\w.-]+$/.test(e.session_id)) {
      liveKey = `${tool}:${e.session_id}`;
      saving = saving.then(() => patchJob(jobId, { liveKey })).catch(() => {});
    }
    if (e.type === "assistant" && Array.isArray(e.message?.content)) {
      for (const b of e.message.content as { type?: string; text?: string; name?: string; input?: Record<string, unknown> }[]) {
        if (b.type === "text" && b.text?.trim()) text += (text ? "\n\n" : "") + b.text.trim();
        else if (b.type === "tool_use" && b.name) {
          steps.push(redactSecrets(stepWords(b.name, b.input))); // plain words (rule 288)
          const fp = b.input?.file_path ?? b.input?.notebook_path;
          if (/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(b.name) && typeof fp === "string" && written.length < 400 && !written.includes(fp)) written.push(fp);
        }
        dirty = true;
      }
    } else if (e.type === "result") {
      result = e as ClaudeResult;
    } else if (e.type === "rate_limit_event" && tool === "claude") {
      void import("./planUse").then((m) => m.noteRate(e)).catch(() => {}); // rule 277: how much of the plan is used
    }
  };
  return {
    push: (chunk: string) => {
      buf += chunk;
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line.startsWith("{")) continue;
        try {
          onEvent(JSON.parse(line));
        } catch {
          /* partial or non-JSON line */
        }
      }
    },
    end: () => {
      clearInterval(timer);
      if (buf.trim().startsWith("{")) {
        try {
          onEvent(JSON.parse(buf.trim()));
        } catch {
          /* ignore */
        }
      }
      buf = "";
    },
    flush: () => save(),
    text: () => text,
    result: () => result,
    written: () => written,
  };
}

/**
 * Run a job, and when its plan has hit its limit, carry the conversation on with the next tool in
 * this machine's fallback order (lib/fallback.ts). Not for a project run's workers (isolated): a
 * run places its tasks itself and already steers clear of a login at its limit.
 */
async function execute(job: SessionJob): Promise<Partial<SessionJob>> {
  const first = await runTool(job);
  if (first.status !== "error" || job.isolated || job.noFallback || (job.mode !== "reply" && job.mode !== "new") || !isLimitError(first.error)) return first;
  return fallBack(job, first).catch((e: Error) => ({ ...first, error: `${first.error} (Couldn't hand it to another tool: ${e.message})` }));
}

const stepOf = (job: Pick<SessionJob, "tool" | "agent">) => (job.tool === "acp" ? `acp:${job.agent}` : job.tool);

/** The conversation so far, for the tool that takes over: the session's thread on this machine. */
async function carryEntries(job: SessionJob): Promise<CarryEntry[]> {
  if (job.mode !== "reply" || !job.key) return [];
  const t = await readThread({ key: job.key, tool: job.tool }, 400).catch(() => null);
  return (t?.entries ?? []).map((e) => (e.kind === "tool" ? { kind: "tool" as const, summary: e.summary } : { kind: e.kind, text: e.text }));
}

async function fallBack(job: SessionJob, first: Partial<SessionJob>): Promise<Partial<SessionJob>> {
  const settings = await readFallback();
  if (!settings.enabled) return first;
  const labels = await stepLabels();
  const from = stepOf(job);
  const fromLabel = job.tool === "acp" ? job.agentLabel || labels[from] || "the agent" : labels[from] || toolLabel(job.tool);
  const reason = (first.error ?? "").replace(/\s+/g, " ").slice(0, 200) || "its plan's limit";
  const meters = (await sessionsSnapshot()).subscriptions;
  const entries = await carryEntries(job);
  const skipped: string[] = [];
  const cwd = homeOr(job.cwd);
  for (const step of nextSteps(settings.order, from, job.access)) {
    const toLabel = labels[step] ?? step;
    const ready = await stepReady(step, meters);
    if (!ready.ok) {
      skipped.push(`${toLabel} (${ready.why})`);
      continue;
    }
    const cur = (await listJobs()).find((x) => x.id === job.id);
    if (cur && !isActive(cur)) return {}; // stopped meanwhile
    await patchJob(job.id, { progress: { text: `${fromLabel} hit its limit. Continuing with ${toLabel}…`, steps: [], updatedAt: Date.now() } }).catch(() => {});
    const fellBack: FellBack = { from, fromLabel, to: step, toLabel, reason, skipped: skipped.length ? [...skipped] : undefined };
    if (step === "local" || step === "qwen") {
      // text in, text out: no folder, no tools, no shared memory written (rule 23); "qwen" is this machine's Qwen 4 on llama.cpp
      const pref = step === "local" ? await localChoice() : undefined;
      const lm = step === "qwen" ? await servedQwen() : await servedLocalModel(typeof pref === "string" ? pref : undefined);
      if (!lm) {
        skipped.push(`${toLabel} (stopped running)`);
        continue;
      }
      const fit = await localModelFits(lm);
      if (!fit.ok) {
        skipped.push(`${toLabel} (${fit.why})`);
        continue;
      }
      const prompt = handoffPrompt({ fromLabel, reason, entries, message: job.prompt, max: step === "qwen" ? CARRY_QWEN_MAX : CARRY_LOCAL_MAX });
      const out = await runAgentText(lm.id, prompt, { injectMemory: false });
      if (out.error || !out.text.trim()) {
        skipped.push(`${toLabel} (${(out.error || "no reply").slice(0, 80)})`);
        continue;
      }
      return { status: "done", finishedAt: Date.now(), pid: undefined, error: undefined, reply: out.text.trim(), resultKey: undefined, fellBack: { ...fellBack, toLabel: `${toLabel} (${lm.model})`, local: true } };
    }
    const tool = step.startsWith("acp:") ? "acp" : asSessionTool(step);
    const agent = tool === "acp" ? await findAcpAgent(step.slice(4)) : undefined;
    const prompt = handoffPrompt({ fromLabel, reason, entries, message: job.prompt, folder: cwd, max: CARRY_MAX });
    const sub: SessionJob = { ...job, mode: "new", tool, agent: agent?.id, agentLabel: agent?.label, key: undefined, sessionId: undefined, fork: false, model: undefined, web: undefined, maxTurns: undefined, prompt };
    const r = await runTool(sub, MAX_CARRY_PROMPT);
    if (!Object.keys(r).length) return {}; // stopped meanwhile
    if (r.status === "error" && isLimitError(r.error)) {
      skipped.push(`${toLabel} (also at its limit)`);
      continue;
    }
    return { ...r, fellBack };
  }
  return { ...first, error: `${first.error}${skipped.length ? ` No other tool could take over: ${skipped.join(", ")}.` : " No other tool is set to take over (Fleet → Agents & fallback)."}` };
}

/** a fallback's first message carries the conversation, so it may be longer than one typed by hand */
const MAX_CARRY_PROMPT = CARRY_MAX + 4_000;

/** Tool names a job may be denied: Claude Code's own, nothing else gets through to its command line. */
const DENIABLE = new Set(["Read", "Glob", "Grep", "Edit", "Write", "MultiEdit", "NotebookEdit", "Bash", "PowerShell", "BashOutput", "KillShell", "WebSearch", "WebFetch", "Task", "Agent"]);
function cleanDenyTools(v: unknown): string[] | undefined {
  const out = Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && DENIABLE.has(x)))] : [];
  return out.length ? out : undefined;
}

/** Rule 248: a reply whose folder is gone goes on where the session lives now, or in the project it worked on. */
async function inItsFolder(job: SessionJob): Promise<SessionJob> {
  const there = (p: string) => fs.statSync(homeOr(p), { throwIfNoEntry: false })?.isDirectory() ?? false;
  if (job.mode !== "reply" || !job.cwd || there(job.cwd)) return job;
  const s = (await sessionsSnapshot()).sessions.find((x) => x.key === job.key);
  const cwd = folderToContinueIn(job.cwd, s, there);
  if (!cwd) return job;
  await patchJob(job.id, { cwd }).catch(() => {});
  return { ...job, cwd };
}

/**
 * Before a turn that may edit files: remember the folder as it is (an undo point, lib/codeOps.ts rule 82), and add
 * the attached files to the message. Then the turn itself. A folder without git, or the home folder, has no
 * checkpoint: that never stops the turn.
 */
async function runTool(asked: SessionJob, maxPrompt = MAX_PROMPT): Promise<Partial<SessionJob>> {
  const job = await inItsFolder(asked);
  if (job.access === "edit" && !job.isolated && (job.mode === "reply" || job.mode === "new") && job.cwd && job.cwd !== "~") {
    const cp = await import("./codeOps")
      .then((m) => m.codeCheckpoint(job.cwd, `before: ${job.prompt.split("\n")[0].slice(0, 100)}`))
      .catch(() => null);
    if (cp) await patchJob(job.id, { checkpoint: cp.id }).catch(() => {});
  }
  const files = (job.attachments ?? []).filter((p) => fs.existsSync(p));
  return runToolInner(files.length ? { ...job, prompt: job.prompt + attachmentNote(files), attachments: files } : { ...job, attachments: undefined }, maxPrompt);
}

/**
 * Rule 205: what this network's shared notes hold about a front-door question, put in front of it (withKnowledge).
 * Words and meaning, else words alone when the meaning search is still starting (its model loads in a second or two);
 * three seconds at most, because Hermes can search for itself. Never fails the message.
 */
async function knowledgeFor(prompt: string): Promise<string> {
  const { doorQuestion, withKnowledge } = await import("./frontDoorRules");
  const q = doorQuestion(prompt);
  if (!q) return prompt;
  const look = (words: boolean) =>
    import("./talos").then((m) => m.recallPassages(q, { folders: m.DOOR_FOLDERS, most: 8, chars: 6_000, words })).catch(() => "");
  const wait = (ms: number) => new Promise<null>((r) => setTimeout(() => r(null), ms));
  const words = look(true);
  const passages = (await Promise.race([look(false), wait(2_500)])) ?? (await Promise.race([words, wait(500)])) ?? "";
  return withKnowledge(prompt, passages);
}

async function runToolInner(job: SessionJob, maxPrompt = MAX_PROMPT): Promise<Partial<SessionJob>> {
  const done = (p: Partial<SessionJob>) => ({ finishedAt: Date.now(), pid: undefined, ...p });
  // A reply to a session that is open with its own window listening goes INTO that window (rule 59): it
  // answers there, in the one conversation, instead of a second Claude continuing its history unseen.
  // Only an explicit "as a new branch" makes a copy; a fork forced because the session is busy is not needed,
  // because the window takes the message when its current reply ends.
  if (await answersOldQuestion(job)) return done({ status: "error", error: TOO_LATE });
  if (job.mode === "reply" && job.tool === "claude" && job.sessionId && !job.forkAsked && !job.isolated && !job.noWindow) {
    const inbox = await import("./sessionInbox");
    if (await inbox.listening(job.sessionId)) {
      await inbox.enqueue(job.sessionId, job.prompt, job.id, job.answers);
      if (job.nextStep) return done({ status: "done", live: true, fork: false, resultKey: job.key, nextStep: false, reply: STEP_LATER });
      return done({ status: "done", live: true, fork: false, resultKey: job.key, reply: "Sent into the open session, as if you had typed it there. It answers in that window, and the answer appears in this thread as it is written. What it may do is that window's own setting, not the choice made here." });
    }
  }
  // rule 361: the same for a Codex session that its app or a terminal has open, by Codex's own command for it
  if (job.mode === "reply" && job.tool === "codex" && !job.isolated && !(await codexOwnRun(job))) {
    const { codexListens, tellCodex } = await import("./codexWindow");
    const takes = await codexListens(job.sessionId);
    // Codex lets one program write a session: a second one beside the window ends with an error nobody understands
    if (takes === false) return done({ status: "error", error: `Codex has this session open on ${job.hostLabel}, and the Codex there is too old to take a message from outside. Close the session in Codex and send this again, or bring Codex up to date (Settings → Claude & Codex → Versions).` });
    if (takes) {
      try {
        await tellCodex(job.sessionId!, job.prompt, homeOr(job.cwd));
      } catch (e) {
        return done({ status: "error", error: `Codex has this session open and didn't take the message: ${(e as Error).message}` });
      }
      return done({ status: "done", live: true, fork: false, resultKey: job.key, reply: "Sent into the open session, as if you had typed it there. Codex answers in that window when the turn under way is over, and the answer appears in this thread as it is written. What it may do is that window's own setting, not the choice made here." });
    }
  }
  if (job.mode === "local") {
    // One plain completion on this machine's local model: no folder, no tools, no shared memory (rule 23)
    const pref = await localChoice();
    const lm = pref === false ? null : await servedLocalModel(typeof pref === "string" ? pref : undefined);
    if (!lm) return done({ status: "error", error: `No local model is running on ${job.hostLabel} any more.` });
    // checked again at the moment of loading: memory may have filled up since the request was accepted
    const fit = await localModelFits(lm);
    if (!fit.ok) return done({ status: "error", error: `${job.hostLabel}: ${fit.why}.` });
    const out = await runAgentText(lm.id, job.prompt, { injectMemory: false });
    const cur = (await listJobs()).find((x) => x.id === job.id);
    if (cur && !isActive(cur)) return {};
    if (out.error) return done({ status: "error", error: `${lm.model}: ${out.error.slice(0, 600)}` });
    return done({ status: "done", reply: (out.text ?? "").trim(), model: undefined, dispatch: job.dispatch ? `${job.dispatch} · ${lm.model}` : lm.model });
  }
  const cwd = homeOr(job.cwd);
  const st = await fsp.stat(cwd).catch(() => null);
  if (!st?.isDirectory()) return done({ status: "error", error: `The folder ${cwd} isn't on ${job.hostLabel} any more.${job.mode === "reply" ? " Start a new session in the project's folder instead." : ""}` });
  const setPid = (pid?: number) => void patchJob(job.id, { pid }).catch(() => {});

  if (job.mode === "check") {
    // The command is looked up by name, here, at the moment of running — never carried in the job.
    const check = job.check ? await findCheck(job.cwd, job.check) : undefined;
    if (!check) return done({ status: "error", exitCode: -1, error: `The check "${job.check}" is no longer allowed for this folder on ${job.hostLabel}.` });
    const r = await runCli(check.command, [], cwd, "", setPid, undefined, { MC_JOB_ID: job.id, CI: "1" }, true, check.timeoutSec * 1000);
    const cur = (await listJobs()).find((x) => x.id === job.id);
    if (cur && !isActive(cur)) return {};
    // the END of the output is where a failing test or compiler says what broke
    const tail = `${r.out}\n${r.err}`.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\r\n/g, "\n").trim().slice(-6000);
    const error = r.timedOut ? `"${check.command}" was still running after ${check.timeoutSec} seconds and was stopped.` : r.code === 0 ? undefined : `"${check.command}" exited with code ${r.code ?? "?"}.`;
    // a failure after a session's own turn leaves that session waiting on the owner; a pass closes an open one
    if (!error || job.follows) void import("./sessionEvents").then((m) => m.recordCheckResult({ key: job.follows, cwd, name: check.name, passed: !error, error, tail })).catch(() => {});
    if (r.timedOut) return done({ status: "error", exitCode: -1, reply: tail, error });
    if (r.code === 0) return done({ status: "done", exitCode: 0, reply: tail });
    return done({ status: "error", exitCode: r.code ?? -1, reply: tail, error });
  }

  if (job.tool === "claude" || job.tool === "glm") {
    // GLM (rule 74): Claude Code with a config folder of its own (no Claude sign-in, which Claude Code would
    // otherwise send to Z.ai), Z.ai's address and THIS machine's Coding Plan key, added after cleanEnv()
    let glmEnvVars: Record<string, string> = {};
    if (job.tool === "glm") {
      const g = await import("./glm");
      const key = await g.glmKey();
      if (!key) return done({ status: "error", error: "This machine has no GLM Coding Plan key (Settings → add the GLM Coding Plan model)." });
      glmEnvVars = g.glmEnv(key);
    }
    // stream-json: one event per line, so the run can be watched live (text + tool calls)
    const args = ["-p", "--output-format", "stream-json", "--verbose"];
    if (job.mode === "reply") {
      args.push("--resume", job.sessionId!);
      if (job.fork) args.push("--fork-session");
    }
    // what it may do: a plan changes nothing; edit lets it change files; "auto" also lets it run commands, each
    // judged by Claude's own safety check (its auto mode), where this machine allows that (rule 81)
    if (job.permit === "plan") args.push("--permission-mode", "plan");
    else if (job.access === "edit") args.push("--permission-mode", job.permit === "auto" && readLimits().commands ? "auto" : "acceptEdits");
    // attached files live outside the project: give their folders, so reading them needs no approval
    for (const d of new Set((job.attachments ?? []).map((p) => path.dirname(p)))) args.push("--add-dir", d);
    // rule 204: what this network's Claude sessions run on when the request names nothing (a run's workers name their own)
    const own = job.tool === "claude" && !job.isolated ? readAiSettings().claude : {};
    if (job.model ?? own.model) args.push("--model", (job.model ?? own.model)!);
    if (own.effort && (await claudeTakesEffort())) args.push("--effort", own.effort);
    // tools this job is not given (a fleet agent's limits): Claude itself refuses them
    if (job.denyTools?.length) args.push("--disallowedTools", job.denyTools.join(","));
    // a project run's worker starts without the owner's MCP servers (see `noMcp` in lib/runners.ts)
    if (job.isolated) args.push("--strict-mcp-config");
    const live = streamParser(job.id, job.tool === "glm" ? "glm" : "claude");
    const r = await runCli("claude", args, cwd, job.prompt, setPid, live.push, { MC_JOB_ID: job.id, ...glmEnvVars });
    live.end();
    await live.flush();
    const cur = (await listJobs()).find((x) => x.id === job.id);
    if (cur && !isActive(cur)) return {}; // stopped meanwhile - keep that outcome
    if (r.timedOut) return done({ status: "error", error: stoppedMsg() });
    const j = live.result();
    if (j) {
      return done({
        status: j.is_error ? "error" : "done",
        reply: j.result ?? live.text(),
        error: j.is_error ? j.result || (job.tool === "glm" ? "GLM reported an error" : "Claude reported an error") : undefined,
        resultKey: j.session_id ? `${job.tool}:${j.session_id}` : job.key,
        // Claude Code prices a run at Anthropic's rates; on the flat GLM plan that figure means nothing
        costUsd: job.tool === "glm" ? undefined : j.total_cost_usd,
        written: job.collect && live.written().length ? live.written() : undefined,
      });
    }
    const text = live.text() || r.out.trim();
    return done({ status: "error", error: (r.err.trim() || text || `claude exited with code ${r.code}`).slice(-800) });
  }

  if (job.tool === "acp") return runAcp(job, cwd, setPid, maxPrompt).then(done);

  if (job.tool === "hermes") {
    // `hermes chat -q … -Q`: the reply on stdout, "session_id: <id>" on stderr. (`hermes -z` is
    // cleaner but ignores --resume.) Neither mode can stop and ask, so what the run may do is
    // set by the toolsets it is given: an explicit -t list REPLACES the configured one.
    // a Bot is a profile: `-p <name>` FIRST, so nothing in the prompt can be read as a profile flag
    const botInfo = job.bot && job.bot !== "default" ? findHermesBot(job.bot) : undefined;
    const bot = botInfo?.name;
    if (job.bot && job.bot !== "default" && !bot) return done({ status: "error", error: `There is no Hermes Bot "${job.bot}" on this machine any more.` });
    const toolsets = hermesToolsets(job.access, job.web, job.isolated, job.door === true);
    // rule 205: a front-door conversation starts with what this network already knows about the question
    const asked = job.door && !job.resume ? knowledgeFor(job.prompt).catch(() => job.prompt) : job.prompt;
    if (job.door) {
      // rule 203: a front-door message goes over the open line to Hermes's running gateway (a second or two before it
      // starts answering, not half a minute). Only when nothing was sent does it run the old way below.
      const gw = await import("./hermesGateway");
      const [{ readDoorSetting }, { doorEffort, doorModel, ownerWords }] = await Promise.all([import("./frontDoor"), import("./frontDoorRules")]);
      try {
        const progress = (text: string, steps: string[]) => void patchJob(job.id, { progress: { text: text.slice(-6000), steps: steps.slice(-40), updatedAt: Date.now() } }).catch(() => {});
        const setting = readDoorSetting();
        // rule 210: a new conversation may be answered by the Hub's own model; a carried-on one keeps what it started with
        const own = setting.model && !job.resume && !job.model ? doorModel(setting, await gw.offeredModels(bot ?? "default").catch(() => [])) : undefined;
        const a = await gw.askGateway({ jobId: job.id, bot: bot ?? "default", prompt: asked, toolsets: toolsets.split(","), cwd, resume: job.resume && DOOR_RESUME_RE.test(job.resume) ? job.resume : undefined, model: own?.model ?? job.model, provider: own?.provider ?? (job.model && botInfo && /^gemini/i.test(job.model) && usesUltra(botInfo) ? ULTRA_PROVIDER : undefined), maxTurns: job.maxTurns, effort: doorEffort(setting), words: ownerWords(job.prompt), timeoutMs: runTimeoutMs(), onProgress: progress });
        if (a.effort || own) await patchJob(job.id, { effort: a.effort, answeredWith: own?.model }).catch(() => {});
        const cur = (await listJobs()).find((x) => x.id === job.id);
        if (cur && !isActive(cur)) return {}; // stopped meanwhile - keep that outcome
        if (a.timedOut) return done({ status: "error", error: stoppedMsg(), reply: a.text });
        if (!a.ok) return done({ status: "error", error: a.error ?? "Hermes finished without writing a reply.", resultKey: `hermes:${a.sid}` });
        return done({ status: "done", reply: a.text, resultKey: `hermes:${a.sid}` });
      } catch (e) {
        if (!(e instanceof gw.GatewayUnready)) throw e;
        console.log(`[mission-control] front door: ${e.message} Running Hermes for this message instead.`);
        const cur = (await listJobs()).find((x) => x.id === job.id);
        if (cur && !isActive(cur)) return {};
      }
    }
    const args = [...(bot ? ["-p", bot] : []), "chat", "-q", await asked, "-Q", "-t", toolsets];
    if (job.model) args.push("-m", job.model);
    // another of a Google AI Ultra Bot's models (a run's picker, rule 161): name the plan's provider with it, so the model isn't looked for elsewhere
    if (job.model && botInfo && /^gemini/i.test(job.model) && usesUltra(botInfo) && botInfo.provider !== ULTRA_PROVIDER) args.push("--provider", ULTRA_PROVIDER);
    // A small model does not always know when it has read enough: one research task made 66
    // web calls in nine minutes. The cap ends the run with whatever it has by then.
    if (job.maxTurns) args.push("--max-turns", String(job.maxTurns));
    // No --no-restore-cwd: Hermes 1.0.3 runs `chat` through its gateway and refuses the option outright ("Unsupported
    // gateway CLI options", exit 2), so every reply to a Hermes session failed there (2026-12-14). We already start in
    // the session's folder; the "restored workspace dir" line older versions print is taken out of the reply below.
    if (job.mode === "reply") args.push("--resume", job.sessionId!);
    // rule 165: the Hub's conversation with the front door carries on in one Hermes session
    else if (job.door && job.resume && DOOR_RESUME_RE.test(job.resume)) args.push("--resume", job.resume);
    const r = await runCli(process.env.HERMES_BIN || "hermes", args, cwd, "", setPid, undefined, { MC_JOB_ID: job.id }, false);
    const cur = (await listJobs()).find((x) => x.id === job.id);
    if (cur && !isActive(cur)) return {}; // stopped meanwhile - keep that outcome
    const plain = (t: string) => t.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
    const reply = plain(r.out)
      .replace(/\r\n/g, "\n")
      .replace(/^↪ restored workspace dir:[^\n]*\n?/m, "")
      .trim();
    if (r.timedOut) return done({ status: "error", error: stoppedMsg(), reply });
    const sid = plain(r.err).match(/session_id:\s*([\w.-]+)/)?.[1];
    // Hermes 1.0+ keeps the tools a session was STARTED with and refuses a resume that names a different set
    // ("Resume retains gateway session policy… -t/--toolsets differs from this session's launch"). We never resume
    // without -t instead: that would run with whatever the session was started with, which may be more than this
    // reply's access allows (rule 17). Say what happened in plain words.
    if (r.code !== 0 && /toolsets differs from this session's launch|Resume retains gateway session policy/i.test(plain(r.err) + plain(r.out))) {
      return done({ status: "error", error: "Hermes keeps the tools a session was started with, and this reply asked for a different set, so Hermes refused it. Start a new Hermes session for this instead, or reply in Hermes itself on that machine." });
    }
    // Hermes prints a failure (signed out, no credit, bad model) where the reply would go, and exits non-zero
    if (r.code !== 0) return done({ status: "error", error: (plain(r.err).replace(/session_id:[^\n]*/g, "").trim() || reply.replace(/\s+/g, " ") || `hermes exited with code ${r.code}`).slice(-800) });
    if (!reply) return done({ status: "error", error: "Hermes finished without writing a reply." });
    // rule 212: Hermes never names a one-off run, and its phone app shows it as "Untitled"
    if (sid && job.mode === "new" && !job.resume)
      void Promise.all([import("./hermesChatName"), import("./frontDoorRules")]).then(([m, d]) => m.nameHermesChat({ id: sid, profile: bot, words: job.title || job.dispatch || d.ownerWords(job.prompt), at: job.startedAt ?? Date.now() })).catch(() => {});
    return done({ status: "done", reply, resultKey: sid ? `hermes:${sid}` : job.key });
  }

  if (job.tool === "pi") {
    // Pi (rule 180) on this machine's Qwen 4: `pi -p`, the prompt on stdin, Daedalus's own Pi folder (models.json
    // only: no extensions, skills, prompt templates, themes, MCP or project-local files are loaded), a session id
    // chosen here so the result is known without parsing Pi's output. What it may do is the tools it is given.
    const pi = await import("./piAgent");
    const { piTools, PI_PROVIDER, PI_SESSION_RE } = await import("./piRules");
    const cli = pi.piCli();
    if (!cli) return done({ status: "error", error: `Pi isn't installed on ${job.hostLabel} (Fleet → Setup → + Install Pi).` });
    const models = await pi.writePiModels();
    const lm = await servedQwen();
    if (!models || !lm) return done({ status: "error", error: `llama.cpp doesn't serve Qwen 4 on ${job.hostLabel} (Fleet → Setup → llama.cpp).` });
    // loading Qwen 4 is a big step in memory: only where it fits (rule 42)
    const fit = await localModelFits(lm);
    if (!fit.ok) return done({ status: "error", error: `${job.hostLabel}: ${fit.why}.` });
    const sid = job.mode === "reply" ? job.sessionId : crypto.randomUUID();
    if (!sid || !PI_SESSION_RE.test(sid)) return done({ status: "error", error: "That isn't a Pi session." });
    const tools = piTools({ access: job.access, permit: job.permit, commandsAllowed: readLimits().commands, windows: process.platform === "win32" });
    const args = [cli, "-p", "--provider", PI_PROVIDER, "--model", models.modelId, "--session-id", sid, "-t", tools.join(","), "-nc", "-ne", "-ns", "-np", "--no-themes", "--no-mcp", "-na", "--offline"];
    if (job.mode === "new") args.push("--name", job.prompt.replace(/\s+/g, " ").trim().slice(0, 80));
    const r = await runCli(process.execPath, args, cwd, job.prompt, setPid, undefined, { MC_JOB_ID: job.id, PI_CODING_AGENT_DIR: pi.PI_AGENT_DIR, PI_OFFLINE: "1" }, false);
    const cur = (await listJobs()).find((x) => x.id === job.id);
    if (cur && !isActive(cur)) return {};
    const file = pi.piSessionFile(sid);
    const parsed = file ? pi.readPiSession(file) : null;
    const reply = (parsed?.lastReply ?? "").trim() || r.out.trim();
    const resultKey = file ? `pi:${sid}` : job.key;
    if (r.timedOut) return done({ status: "error", error: stoppedMsg(), reply, resultKey });
    const fail = parsed?.lastError || (r.code !== 0 ? (r.err.replace(/^Warning: No project session found[^\n]*\n?/m, "").trim() || `pi exited with code ${r.code}`) : "");
    if (fail) return done({ status: "error", error: `Pi: ${fail}`.slice(0, 800), reply: reply || undefined, resultKey });
    if (!reply) return done({ status: "error", error: "Pi finished without writing a reply.", resultKey });
    return done({ status: "done", reply, resultKey, dispatch: job.dispatch ? `${job.dispatch} · ${lm.model}` : lm.model });
  }

  if (job.tool === "abacus") {
    // `abacusai -p --output-format json`: the prompt on stdin, one JSON result line on stdout. What it may
    // do is its permission mode: "plan" reads and answers without changing anything; "auto" lets it work.
    const { abacusBin, parseAbacusResult } = await import("./abacusSessions");
    const bin = abacusBin();
    if (!bin) return done({ status: "error", error: "Abacus AI's CLI isn't installed on this machine (install Abacus AI Desktop, then run `abacusai auth login`)." });
    const args = ["-p", "--output-format", "json", "--permission-mode", job.access === "edit" ? "auto" : "plan"];
    if (job.model) args.push("--model", job.model);
    if (job.mode === "reply") args.push("--resume", job.sessionId!);
    const r = await runCli(bin, args, cwd, job.prompt, setPid, undefined, { MC_JOB_ID: job.id }, false);
    const cur = (await listJobs()).find((x) => x.id === job.id);
    if (cur && !isActive(cur)) return {};
    const out = parseAbacusResult(r.out);
    if (r.timedOut) return done({ status: "error", error: stoppedMsg(), reply: out.reply });
    if (out.error || (r.code !== 0 && !out.reply)) return done({ status: "error", error: (out.error || r.err.trim() || r.out.trim() || `abacusai exited with code ${r.code}`).slice(-800) });
    if (!out.reply) return done({ status: "error", error: "Abacus finished without writing a reply." });
    return done({ status: "done", reply: out.reply, resultKey: out.sessionId ? `abacus:${out.sessionId}` : job.key });
  }

  // Codex
  const outFile = path.join(os.tmpdir(), `mc-codex-${job.id}.txt`);
  const args = ["exec"];
  if (job.mode === "reply") args.push("resume", job.sessionId!);
  args.push("-", "--skip-git-repo-check", "-o", outFile);
  if (job.access === "edit") args.push("-c", "sandbox_mode=workspace-write");
  for (const p of job.attachments ?? []) if (isPicture(p)) args.push("-i", p);
  // rule 204: the network's own choice when the request names nothing (a run's workers name their own)
  const own = job.isolated ? {} : readAiSettings().codex;
  if (job.model ?? own.model) args.push("-m", (job.model ?? own.model)!);
  if (own.effort) args.push("-c", `model_reasoning_effort=${own.effort}`);
  const r = await runCli("codex", args, cwd, job.prompt, setPid);
  const reply = await fsp.readFile(outFile, "utf8").catch(() => "");
  await fsp.rm(outFile, { force: true }).catch(() => {});
  const cur = (await listJobs()).find((x) => x.id === job.id);
  if (cur && !isActive(cur)) return {};
  if (r.timedOut) return done({ status: "error", error: stoppedMsg(), reply });
  if (r.code !== 0 && !reply.trim()) return done({ status: "error", error: (r.err.trim() || `codex exited with code ${r.code}`).slice(-800) });
  // "session id: <uuid>" in the header on stderr - the same id the session list keys it by (codex:<id>),
  // so a project run's rework can go back to the session that did the work instead of a fresh one
  const sid = r.errHead.match(/session id:\s*([0-9a-f][0-9a-f-]{20,})/i)?.[1];
  return done({ status: "done", reply, resultKey: sid ? `codex:${sid}` : job.mode === "reply" ? job.key : undefined });
}

/**
 * One turn with an ACP agent (lib/acpClient.ts), recorded in data/acp-sessions (lib/acpStore.ts).
 * A reply reopens the agent's own session (session/load). If the agent can't, the conversation is
 * carried into a new session of it, the same way a fallback carries one.
 */
async function runAcp(job: SessionJob, cwd: string, setPid: (pid?: number) => void, maxPrompt: number): Promise<Partial<SessionJob>> {
  const agent = await findAcpAgent(job.agent);
  if (!agent) return { status: "error", error: `The ACP agent "${job.agent ?? "?"}" isn't switched on on ${job.hostLabel} any more.` };
  if (job.prompt.length > maxPrompt) return { status: "error", error: "That message is too long." };
  const old = job.mode === "reply" && job.key ? await readAcpSession(job.key) : null;
  const progress = (text: string, steps: string[]) => void patchJob(job.id, { progress: { text: text.slice(-6000), steps: steps.slice(-40), updatedAt: Date.now() } }).catch(() => {});
  let rec: AcpSessionRecord | null = null;
  const onSession = (sid: string) => {
    const key = `acp:${agent.id}.${sid}`;
    rec = old && old.key === key ? { ...old } : { v: 1, key, agent: agent.id, agentLabel: agent.label, sessionId: sid, cwd: job.cwd, title: (job.title && job.mode === "reply" ? job.title : job.prompt).replace(/\s+/g, " ").slice(0, 80), startedAt: Date.now(), updatedAt: Date.now(), turnOpen: true, userTurns: 0, entries: [] };
    if (old && old.key !== key) rec.entries = [...old.entries, { kind: "note", ts: Date.now(), text: `Continued in a new ${agent.label} session (it couldn't reopen the old one).` }];
    rec.turnOpen = true;
    rec.updatedAt = Date.now();
    void patchJob(job.id, { liveKey: key }).catch(() => {});
    void writeAcpSession(rec).then(forgetAcpListing).catch(() => {});
  };
  const sid = job.mode === "reply" && job.sessionId ? splitAcpId(job.sessionId)?.sessionId : undefined;
  let r = await runAcpTurn({ agent, cwd, prompt: job.prompt, access: job.access, sessionId: sid, timeoutMs: runTimeoutMs(), onSpawn: setPid, onProgress: progress, onSession });
  let sent = job.prompt;
  if (sid && r.loaded === false) {
    const cur = (await listJobs()).find((x) => x.id === job.id);
    if (cur && !isActive(cur)) return {};
    const entries: CarryEntry[] = (old?.entries ?? []).map((e) => (e.kind === "tool" ? { kind: "tool", summary: e.summary } : { kind: e.kind, text: e.text }));
    sent = handoffPrompt({ fromLabel: `an earlier ${agent.label} session`, reason: "the agent couldn't reopen it", entries, message: job.prompt, folder: cwd, max: CARRY_MAX });
    r = await runAcpTurn({ agent, cwd, prompt: sent, access: job.access, timeoutMs: runTimeoutMs(), onSpawn: setPid, onProgress: progress, onSession });
  }
  const cur = (await listJobs()).find((x) => x.id === job.id);
  const final = rec as AcpSessionRecord | null;
  if (final) {
    // the record shows what you typed, not the carried-over history around it
    const entries = r.entries.map((e) => (e.kind === "user" && e.text === sent && sent !== job.prompt ? { ...e, text: job.prompt } : e));
    final.entries.push(...entries);
    final.userTurns += 1;
    final.turnOpen = false;
    final.updatedAt = Date.now();
    await writeAcpSession(final).catch(() => {});
    forgetAcpListing();
  }
  if (cur && !isActive(cur)) return {}; // stopped meanwhile
  const note = r.refused.length ? `\n\n_${productName()} refused: ${r.refused.slice(0, 6).join("; ")} (not allowed with ${job.access === "edit" ? "Can edit files" : "Answer only"})._` : "";
  const resultKey = final?.key ?? job.key;
  if (r.error) return { status: "error", error: r.error, reply: r.text ? r.text + note : undefined, resultKey };
  if (!r.text) return { status: r.stopReason === "end_turn" ? "done" : "error", reply: note.trim() || "(no text reply)", error: r.stopReason === "end_turn" ? undefined : `${agent.label} stopped (${r.stopReason ?? "no reason"}) without a reply.`, resultKey };
  return { status: "done", reply: r.text + note, resultKey };
}

// ─── "send when it's free" ───

/**
 * Why a queued job can't start yet, or undefined when it can. Only "send when free" replies wait:
 *  - an earlier message to the same session is still running or waiting (they go in order; a branch stands in nobody's way)
 *  - the session is open now (a terminal, the app, or a run of another tool); a branch waits only for a reply being written
 *  - its login is at its limit on this machine (until the reset)
 */
/**
 * Is it a run without a window that has this Codex session now (Daedalus's own, a script's `codex exec`)? It ends with its turn and takes
 * no message. Where the session BEGAN says little: one of Daedalus's that the owner opened in Codex since is held while its turn is over.
 */
async function codexOwnRun(job: SessionJob): Promise<boolean> {
  if ((await listJobs()).some((x) => x.id !== job.id && x.host === me() && x.status === "running" && x.tool === "codex" && !x.live && (x.key === job.key || x.resultKey === job.key))) return true;
  const s = (await sessionsSnapshot()).sessions.find((x) => x.key === job.key);
  return /exec/i.test(s?.origin ?? "") && !(s!.status === "idle" && Date.now() - s!.updatedAt > 20_000);
}

async function waitReasons(jobs: SessionJob[]): Promise<Look> {
  const out = new Map<string, string>();
  const waiting = jobs.filter((j) => j.host === me() && j.status === "queued" && j.whenFree && j.mode === "reply");
  const look: Look = { seen: new Set(waiting.map((j) => j.id)), why: out };
  if (!waiting.length) return look;
  const snap = await sessionsSnapshot();
  const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  for (const j of waiting) {
    const ahead = jobs.find((x) => x.host === me() && isActive(x) && goesBefore(x, j));
    if (ahead) {
      out.set(j.id, ahead.status === "running" ? "an earlier message to this session to finish" : "an earlier message to this session to go first");
      continue;
    }
    const s = snap.sessions.find((x) => x.key === j.key);
    // an open session whose own window is listening takes the message itself: nothing to wait for (rule 59)
    // …and a branch only for the reply that is being written (rule 304)
    const takes = Boolean(s && s.status !== "ended") && !j.forkAsked && (j.tool === "claude" ? await (await import("./sessionInbox")).listening(j.sessionId) : j.tool === "codex" && !(await codexOwnRun(j)) && (await (await import("./codexWindow")).codexListens(j.sessionId)) === true);
    if (takes) continue;
    if (s && sessionHolds(s.status, j, takes)) {
      out.set(j.id, j.forkAsked ? "the reply it is writing now" : windowWait(s.status));
      continue;
    }
    const meter = snap.subscriptions.find((m) => m.tool === j.tool && m.status === "limited");
    if (meter && (!meter.resetsAt || meter.resetsAt > Date.now())) out.set(j.id, `${meter.label}'s limit to reset${meter.resetsAt ? ` (${clock(meter.resetsAt)})` : ""}`);
  }
  return look;
}

/**
 * Rule 293: a reply for a session's next step goes to it while it works: into its window, or into the run of Daedalus's own that
 * is going on. It takes no turn, so it waits for nothing and counts as no run; the turn it lands in answers it.
 */
async function handSteps(): Promise<void> {
  const inbox = await import("./sessionInbox");
  const fits = (j: SessionJob) => j.host === me() && j.status === "queued" && j.nextStep === true && j.mode === "reply" && j.tool === "claude" && !!j.sessionId && !j.forkAsked && !j.isolated && !j.noWindow && !j.answers;
  for (const j of (await listJobs()).filter(fits).reverse()) {
    if (!(await inbox.takesNow(j.sessionId))) continue;
    const mine = await mutate((jobs) => {
      const x = jobs.find((y) => y.id === j.id);
      if (!x || !fits(x)) return null;
      Object.assign(x, { status: "done" as JobStatus, live: true, fork: false, resultKey: x.key, startedAt: Date.now(), finishedAt: Date.now(), waitReason: undefined, reply: STEP_SENT });
      return { ...x };
    });
    if (!mine) continue;
    try {
      await inbox.enqueue(mine.sessionId!, mine.prompt, mine.id, undefined, true);
    } catch {
      // couldn't be left for it: back in line, for when its turn is over
      await patchJob(mine.id, { status: "queued", live: undefined, nextStep: undefined, reply: undefined, resultKey: undefined, startedAt: undefined, finishedAt: undefined });
      continue;
    }
    if (mine.requestedBy && mine.via === "vault") await writeVaultResult(mine).catch(() => {});
  }
}
/** Its panel says the session has read it. */
export async function wordsRead(jobId: string): Promise<void> {
  const at = Date.now();
  await patchJob(jobId, { readAt: at, reply: stepRead(new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })) });
}

let pumping = false;
/** asked while it was at work: what came in meanwhile may have been missed, so it goes round once more */
let again: number | undefined;
/**
 * Start queued local AI runs, at most maxRunning() at a time. The background
 * tick runs in a different module instance than the API route, so it only
 * picks up jobs older than `minAgeMs` (the route starts its own at once).
 */
async function pump(minAgeMs = 0): Promise<void> {
  if (pumping) {
    again = Math.min(again ?? minAgeMs, minAgeMs);
    return;
  }
  pumping = true;
  try {
    await handSteps().catch((e: Error) => console.error(`[mission-control] words for a session at work: ${e.message}`));
    const paused = isPaused();
    // "send when free" messages: what each is waiting for (asked before the store is locked)
    const look = await waitReasons(await listJobs()).catch((e: Error): Look => {
      console.error(`[mission-control] what waiting messages wait for: ${e.message}`);
      return { seen: new Set(), why: new Map() };
    });
    const now = Date.now();
    const expired: SessionJob[] = [];
    await mutate((jobs) => {
      for (const j of jobs) {
        if (j.host !== me() || j.status !== "queued" || !j.whenFree) continue;
        if (now - j.createdAt > WAIT_MAX_MS) {
          Object.assign(j, { status: "error", error: "The session never became free in 24 hours, so this wasn't sent. Send it again, or as a new branch.", finishedAt: now, waitReason: undefined });
          expired.push({ ...j });
        } else if (look.seen.has(j.id) && j.waitReason !== look.why.get(j.id)) {
          j.waitReason = look.why.get(j.id);
        }
      }
    });
    for (const j of expired) if (j.requestedBy && j.via === "vault") await writeVaultResult(j).catch(() => {});
    for (;;) {
      const next = await mutate((jobs) => {
        // An update is waiting for this machine to go quiet: start nothing new until it has restarted.
        if (jobs.some((j) => j.host === me() && j.mode === "update" && isActive(j))) return undefined;
        const running = jobs.filter((j) => j.host === me() && j.status === "running").length;
        if (running >= maxRunning()) return undefined;
        // Fleet → Pause holds project-run work (workers are isolated; checks are run checks). What
        // someone started by hand - a reply, a new session, Run somewhere - still runs.
        const held = (x: SessionJob) => paused && (x.isolated === true || x.mode === "check" || x.mode === "local");
        // the local model answers one request at a time (a second would wait inside Ollama with its time limit running)
        const localBusy = jobs.some((x) => x.host === me() && x.mode === "local" && x.status === "running");
        const mine = jobs.filter((x) => x.host === me());
        const j = [...jobs].reverse().find((x) => x.host === me() && x.status === "queued" && (x.mode === "reply" || x.mode === "new" || x.mode === "check" || (x.mode === "local" && !localBusy)) && !held(x) && mayStart(x, mine, look) && Date.now() - x.createdAt >= minAgeMs);
        if (!j) return undefined;
        j.status = "running";
        j.waitReason = undefined;
        j.startedAt = Date.now();
        j.serverPid = process.pid;
        return { ...j };
      });
      if (!next) break;
      if (next.requestedBy && next.via === "vault") await writeVaultResult(next).catch(() => {});
      void execute(next)
        .catch((e: Error): Partial<SessionJob> => ({ status: "error", error: e.message, finishedAt: Date.now() }))
        .then((p) => (Object.keys(p).length ? patchJob(next.id, p) : undefined))
        .then(async () => {
          // a turn that changed a project's files is followed by that project's checks (rule 83)
          if (next.access !== "edit" || next.isolated || (next.mode !== "reply" && next.mode !== "new") || !next.cwd || next.cwd === "~") return;
          const fin = (await listJobs()).find((x) => x.id === next.id);
          if (!fin || fin.status !== "done" || fin.live) return;
          await (await import("./codeChecks")).checksAfterTurn(fin.cwd, fin.checkpoint, fin.resultKey ?? fin.liveKey ?? fin.key);
        })
        .catch(() => {})
        .then(async () => {
          // the owner's outputs folder (rule 60): the machine that ran it copies its answer and files there
          if (!next.collect) return;
          const fin = (await listJobs()).find((x) => x.id === next.id);
          if (!fin || fin.status !== "done" || fin.live) return;
          const { collectOutputs } = await import("./outputs");
          const where = await collectOutputs(fin).catch((e: Error) => `not copied: ${e.message.slice(0, 200)}`);
          if (where !== "off") await patchJob(next.id, { outputs: where }).catch(() => {});
        })
        .catch(() => {})
        .then(() => pump());
    }
  } finally {
    pumping = false;
    const age = again;
    again = undefined;
    if (age !== undefined) void pump(age).catch((e: Error) => console.error(`[mission-control] waiting messages: ${e.message}`));
  }
}

/** What held a message up is out of the way: the line moves on now, not at the next look (rule 305). */
export const lineMoves = (): Promise<void> => pump();

// ─── stop ───

function processesMatching(needle: string): number[] {
  if (!/^[\w-]+$/.test(needle)) return [];
  if (process.platform === "win32") {
    const r = spawnSync(
      "powershell",
      ["-NoProfile", "-Command", `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match '${needle}' -and $_.Name -match 'codex|node' } | ForEach-Object { $_.ProcessId }`],
      { encoding: "utf8" },
    );
    return (r.stdout || "").split(/\s+/).map(Number).filter((n) => n > 0 && n !== process.pid);
  }
  const r = spawnSync("ps", ["-ax", "-o", "pid=,command="], { encoding: "utf8" });
  return (r.stdout || "")
    .split("\n")
    .filter((l) => l.includes(needle) && /codex/.test(l))
    .map((l) => Number(l.trim().split(/\s+/)[0]))
    .filter((n) => n > 0 && n !== process.pid);
}

/**
 * Rule 115: take back a request that hasn't started, so the Hub can send it elsewhere. Never one that is running.
 * A vault request still in its folder is removed, so the machine never sees it; one the machine already took is
 * cancelled there by a stop request (a machine cancels only a job that is still queued, stopLocal).
 */
export async function withdrawJob(id: string, why: string): Promise<{ withdrawn: boolean; reason?: string }> {
  const j = (await listJobs()).find((x) => x.id === id);
  if (!j) return { withdrawn: false, reason: "It isn't in the list." };
  if (j.status !== "sent" && j.status !== "queued") return { withdrawn: false, reason: j.status === "running" ? "It has started." : `It is ${j.status}.` };
  if (j.mode !== "new" && j.mode !== "reply") return { withdrawn: false, reason: "Only a reply or a new session can be moved." };
  if (j.host !== me()) {
    let removed = false;
    if (j.via !== "lan") {
      const file = path.join(requestsDir(j.host), `${j.id}.json`);
      removed = await fsp.rm(file).then(() => true, () => false);
    }
    if (!removed) {
      // it reached the machine (or the vault copy was already taken). This machine's copy can say "sent" while the
      // machine is already running it (found testing: a stop then ended a running job), so ask it first, and cancel
      // only what is still queued there. Not confirmed = left where it is.
      let there: { status?: string } | null = null;
      try {
        there = await peerFetch<{ status?: string }>(j.host, `/peer/job?id=${encodeURIComponent(j.id)}`, { timeoutMs: 6_000 });
      } catch {
        /* not answering, or it doesn't know the job yet */
      }
      if (!there?.status) return { withdrawn: false, reason: "Couldn't ask that machine whether it has started." };
      if (there.status !== "queued" && there.status !== "sent") return { withdrawn: false, reason: there.status === "running" ? "It has started." : `It is ${there.status} there.` };
      let stop: Pick<SessionJob, "id" | "status" | "error"> = await startJob({ mode: "stop", jobId: j.id, access: "answer", onlyQueued: true } as StartInput).catch((e: Error) => ({ id: "", status: "error" as JobStatus, error: e.message }));
      // the machine answers the stop a moment later: wait for it (15 s), so nothing is moved that may still run there
      for (let i = 0; i < 10 && stop.id && (stop.status === "sent" || stop.status === "queued"); i++) {
        await new Promise((r) => setTimeout(r, 1_500));
        const r = await peerFetch<{ status?: JobStatus; error?: string }>(j.host, `/peer/job?id=${encodeURIComponent(stop.id)}`, { timeoutMs: 4_000 }).catch(() => null);
        if (r?.status) stop = { ...stop, status: r.status, error: r.error };
      }
      if (stop.status !== "done") return { withdrawn: false, reason: /started/i.test(String(stop.error)) ? "It has started." : `It couldn't be cancelled there${stop.error ? `: ${stop.error}` : ""}.` };
    }
  }
  await patchJob(j.id, { status: "error", error: why.slice(0, 300), finishedAt: Date.now(), waitReason: undefined });
  return { withdrawn: true };
}

/** rule 115: it couldn't be taken back (it started, or that wasn't confirmed): never try again for it. */
export async function markNoMove(id: string): Promise<void> {
  await patchJob(id, { autoMove: undefined });
}

/** rule 115: the job that was taken back records where it went (the Hub and Flow follow it there). */
export async function noteMoved(id: string, to: SessionJob): Promise<void> {
  await patchJob(id, { movedTo: to.id, movedToLabel: to.hostLabel, error: `Moved to ${to.hostLabel}: it hadn't started here.` });
}

async function stopLocal(job: SessionJob): Promise<Partial<SessionJob>> {
  const jobs = await listJobs();
  // a Mission Control run: by id, or the run currently replying to this session
  const run = jobs.find(
    (x) => x.host === me() && x.status === "running" && x.id !== job.id && ((job.stopJobId && x.id === job.stopJobId) || (!job.stopJobId && job.key && (x.key === job.key || x.resultKey === job.key))),
  );
  if (run && job.onlyQueued) throw new Error("It has started.");
  if (run && run.mode === "update") {
    // its process is the detached script, not run.pid (rule 30): the machine stops its own update, and only mid-build
    const { stopUpdateHere } = await import("./selfUpdate");
    const said = await stopUpdateHere(run.id, job.requestedByLabel);
    await patchJob(run.id, { status: "error", error: said, finishedAt: Date.now() });
    return { status: "done", reply: said };
  }
  if (run) {
    // record the stop first: the run notices its process died and must keep this outcome
    await patchJob(run.id, { status: "error", error: `Stopped${job.requestedByLabel ? ` from ${job.requestedByLabel}` : ""}.`, finishedAt: Date.now(), pid: undefined });
    // rule 203: a front-door message has no process of its own, it is stopped over the line to Hermes's gateway
    if (run.door) (await import("./hermesGateway")).stopGatewayAsk(run.id);
    killTree(run.pid);
    return { status: "done", reply: `Stopped the ${productName()} run.` };
  }
  if (job.stopJobId) {
    const j = jobs.find((x) => x.id === job.stopJobId);
    if (j && j.status === "queued") {
      await patchJob(j.id, { status: "error", error: job.onlyQueued ? `Cancelled: taken back${job.requestedByLabel ? ` by ${job.requestedByLabel}` : ""} to send to another machine.` : "Cancelled.", finishedAt: Date.now() });
      return { status: "done", reply: "Cancelled before it started." };
    }
    throw new Error("That run isn't running any more.");
  }
  const snap = await sessionsSnapshot();
  const s = snap.sessions.find((x) => x.key === job.key);
  if (!s) throw new Error("That session isn't on this machine.");
  if (s.tool === "claude") {
    const p = (await liveClaudeProcesses()).get(s.id);
    if (!p) throw new Error("That session isn't running.");
    killTree(p.pid);
    return { status: "done", reply: `Stopped ${s.title}.` };
  }
  const pids = processesMatching(s.id);
  if (!pids.length) {
    throw new Error(s.tool === "codex" ? "This Codex session runs inside the Codex app - stop it there." : `No ${toolLabel(s.tool)} process for this session was found on this machine - stop it where it is open.`);
  }
  for (const pid of pids) killTree(pid);
  return { status: "done", reply: `Stopped ${s.title}.` };
}

/**
 * The processes still running for a job an earlier server started: the recorded process itself if
 * it is alive, and its children. On Windows the recorded process is the shell, which dies with the
 * server while the CLI it started (its child) keeps going, so children are found by the parent id
 * they still carry. To be sure nothing that merely reused a number is killed, a process counts only
 * if its command line names the job's tool and it started within a minute of the job.
 */
function orphanProcesses(pid: number, tool: string, startedAt: number): number[] {
  if (!/^[a-z]+$/.test(tool) || !Number.isInteger(pid) || pid <= 0) return [];
  const names = new RegExp(`\\b${tool}\\b`, "i");
  if (process.platform !== "win32") {
    const r = spawnSync("ps", ["-ax", "-o", "pid=,ppid=,command="], { encoding: "utf8" });
    return (r.stdout || "")
      .split("\n")
      .map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
      .filter((m): m is RegExpMatchArray => !!m && (Number(m[1]) === pid || Number(m[2]) === pid) && names.test(m[3]))
      .map((m) => Number(m[1]));
  }
  const ps = `Get-CimInstance Win32_Process -Filter "ProcessId=${pid} or ParentProcessId=${pid}" | ForEach-Object { "{0}|{1}|{2}" -f $_.ProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(), $_.CommandLine }`;
  const r = spawnSync("powershell", ["-NoProfile", "-Command", ps], { encoding: "utf8", timeout: 20_000 });
  return (r.stdout || "")
    .split(/\r?\n/)
    .map((l) => l.split("|"))
    .filter(([id, born, ...cmd]) => Number(id) > 0 && Math.abs(Number(born) - startedAt) < 60_000 && names.test(cmd.join("|")))
    .map(([id]) => Number(id));
}

// ─── updates asked of this machine (lib/selfUpdate.ts) ───

const UPDATE_WAIT_MS = 6 * 60 * 60_000;
// Sabine-1 (16 GB, busy) took 23 minutes to build on 2026-12-03
const UPDATE_RESTART_MS = 12 * 60_000;
const short = (c?: string) => (c ?? "").slice(0, 7);

/**
 * Waits until a restart would cut nothing off, starts the detached update script, mirrors its
 * steps into the job, and settles the job from data/update-status.json once the server is back
 * on the new build (the update restarts the server, so this usually finishes in the NEXT one).
 */
async function updateJobsTick(): Promise<void> {
  if (!isSchedulerInstance()) return;
  const jobs = (await listJobs()).filter((j) => j.host === me() && j.mode === "update" && isActive(j)).sort((a, b) => a.createdAt - b.createdAt);
  if (!jobs.length) return;
  const [job, ...extra] = jobs;
  for (const x of extra) await patchJob(x.id, { status: "error", error: "Another update was already waiting here; this one joined it.", finishedAt: Date.now() });
  const now = Date.now();
  const st = readUpdateStatus();
  const mine = st?.jobId === job.id ? st : null;
  const progress = (text: string): JobProgress => ({ text, steps: mine?.steps.slice(-12) ?? [], updatedAt: now });

  if (mine && mine.state !== "running") {
    if (mine.state === "failed") {
      const error = mine.note || "The update failed.";
      await patchJob(job.id, { status: "error", error, progress: progress(error), finishedAt: now });
      return;
    }
    const serving = buildInfo()?.commit;
    if (mine.upToDate || (mine.newHead && serving === mine.newHead)) {
      // name the BUILD it replaced: the folder can already hold the new commit, unbuilt
      const from = mine.fromBuild || mine.oldHead;
      const reply = mine.upToDate
        ? `Already up to date (${short(serving ?? mine.newHead)}).`
        : from && from !== mine.newHead
          ? `Updated ${short(from)} → ${short(mine.newHead)} and restarted.`
          : `Rebuilt ${short(mine.newHead)} and restarted.`;
      await patchJob(job.id, { status: "done", reply, progress: progress(reply), finishedAt: now });
      return;
    }
    // built; this is still the old server, about to be replaced - or the restart never came
    if (now - mine.at > UPDATE_RESTART_MS) {
      await patchJob(job.id, { status: "error", error: `Built ${short(mine.newHead)}, but ${productName()} didn't come back on it. Restart it on that machine, or wait for the watchdog (5 minutes).`, finishedAt: now });
    }
    return;
  }
  if (mine) {
    // the script writes its first step within seconds; nothing after two minutes = it never started
    if (mine.step === "starting" && !mine.steps.length && now - mine.at > 2 * 60_000) {
      await patchJob(job.id, { status: "error", error: "The update script didn't start, so nothing was changed.", finishedAt: now });
      return;
    }
    // serving the commit it was building = it finished and restarted, whatever the status file still says
    // (its last save can be refused while this server reads it)
    const serving = buildInfo()?.commit;
    if (mine.newHead && serving === mine.newHead && mine.newHead !== (mine.fromBuild || mine.oldHead)) {
      const reply = `Updated ${short(mine.fromBuild || mine.oldHead || "")} → ${short(mine.newHead)} and restarted.`;
      await patchJob(job.id, { status: "done", reply, progress: progress(reply), finishedAt: now });
      return;
    }
    // rule 127: a live script is at work however long its build is silent (Sabine-1's ran past 45 minutes);
    // one that is gone is dead at once; with no process id (an older script), the report's age decides
    const alive = scriptAlive(mine);
    if (!updateAtWork(mine, now, alive)) {
      const why = alive === false ? `The update ended without finishing (it was at "${mine.step}").` : `The update stopped reporting at "${mine.step}".`;
      await patchJob(job.id, { status: "error", error: `${why} Its log is data/update.log on that machine.`, finishedAt: now });
      return;
    }
    const text = mine.steps.at(-1)?.replace(/^\d\d:\d\d:\d\d /, "") ?? "Starting the update";
    // rewrite only on change (or every 5 minutes as a sign of life): a vault result is a OneDrive upload
    if (job.reply !== text || now - (job.progress?.updatedAt ?? 0) > 5 * 60_000) await patchJob(job.id, { status: "running", reply: text, progress: progress(text) });
    return;
  }
  if (now - job.createdAt > UPDATE_WAIT_MS) {
    await patchJob(job.id, { status: "error", error: "Still busy after 6 hours, so nothing was changed. Ask again when it's quieter.", finishedAt: now });
    return;
  }
  // never a second script beside one still at work for an earlier job (that job may have been given up on)
  if (st && st.jobId !== job.id && updateAtWork(st, now, scriptAlive(st))) {
    const text = "An earlier update is still at work here; this one starts when it ends.";
    if (job.reply !== text || now - (job.progress?.updatedAt ?? 0) > 5 * 60_000) await patchJob(job.id, { status: "running", startedAt: job.startedAt ?? now, reply: text, progress: progress(text) });
    return;
  }
  const blockers = await updateBlockers(job.id);
  if (blockers.length) {
    const text = `Waiting for ${blockers.join(", ")} to finish. Nothing new starts here meanwhile.`;
    if (job.reply !== text || now - (job.progress?.updatedAt ?? 0) > 5 * 60_000) {
      await patchJob(job.id, { status: "running", startedAt: job.startedAt ?? now, reply: text, progress: progress(text) });
    }
    return;
  }
  try {
    // rule 327: from here on this server's own files are replaced under it
    await (await import("./holdCode")).holdCode().catch(() => null);
    launchUpdate(job.id, job.requestedByLabel || "this machine");
  } catch (e) {
    await patchJob(job.id, { status: "error", error: (e as Error).message, finishedAt: now });
    return;
  }
  await patchJob(job.id, { status: "running", startedAt: job.startedAt ?? now, reply: "Getting the new code", progress: progress("Getting the new code") });
}

// ─── the background tick (every machine) ───

/**
 * A reply that was handed to a session's open window and that no window took within a minute (rule 59): the
 * window closed in that moment, or what looked like one wasn't. The job goes back in line and continues the
 * session the ordinary way, so a message is never silently lost. Its text is already in the job.
 */
async function rerunUnclaimed(): Promise<void> {
  const inbox = await import("./sessionInbox");
  const left = await inbox.takeUnclaimed();
  if (!left.length) return;
  const requeued: SessionJob[] = [];
  await mutate((jobs) => {
    for (const m of left) {
      const j = m.jobId ? jobs.find((x) => x.id === m.jobId) : undefined;
      if (!j || j.host !== me() || !j.live || j.status !== "done") continue;
      Object.assign(j, { status: "queued" as JobStatus, live: undefined, noWindow: true, nextStep: undefined, reply: undefined, resultKey: undefined, finishedAt: undefined, progress: { text: "No open window took it: continuing the session here", steps: [], updatedAt: Date.now() } });
      requeued.push({ ...j });
    }
  });
  for (const j of requeued) if (j.requestedBy && j.via === "vault") await writeVaultResult(j).catch(() => {});
}

let ticking = false;
export async function sessionJobsTick(minAgeMs = 10_000): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    const orphans: { pid: number; tool: string; startedAt: number }[] = [];
    await mutate((jobs) => {
      for (const j of jobs) {
        // an update outlives the server on purpose (it restarts it): updateJobsTick settles it
        if (j.host !== me() || j.status !== "running" || j.mode === "update") continue;
        // Started by an earlier server process that has since died: nothing can collect its output any
        // more, but the CLI it started keeps going (once, a run's worker, allowed to edit files, ran on
        // for fifteen minutes after a crash). Stop it now instead of waiting out the 20-minute limit.
        const orphan = j.serverPid !== undefined && j.serverPid !== process.pid;
        // a model download (rule 93) takes as long as the line takes; it says how far it has got
        const limit = j.mode === "setup" && (j.setupAction === "model-add" || j.setupAction === "ollama-update" || j.setupAction === "llamacpp-model") ? 8 * 60 * 60_000 : j.mode === "setup" && (j.setupAction === "model-test" || j.setupAction === "llamacpp-test" || j.setupAction === "llamacpp-install" || j.setupAction === "llamacpp-hermes" || j.setupAction === "pi-install" || j.setupAction === "hermes-glm") ? 30 * 60_000 : runTimeoutMs() + 5 * 60_000;
        if (orphan || Date.now() - (j.startedAt ?? j.createdAt) > limit) {
          if (orphan && j.pid && j.mode !== "check") orphans.push({ pid: j.pid, tool: j.tool, startedAt: j.startedAt ?? j.createdAt });
          Object.assign(j, { status: "error", error: `Interrupted (${productName()} restarted while it ran${orphan ? "; its process was stopped" : ""}).`, finishedAt: Date.now(), pid: undefined });
        }
      }
    });
    for (const o of orphans) for (const pid of orphanProcesses(o.pid, o.tool, o.startedAt)) killTree(pid);
    if (await groupOn()) await takeVaultRequests();
    await rerunUnclaimed().catch((e: Error) => console.error(`[mission-control] session inbox: ${e.message}`));
    await collectResults();
    await updateJobsTick().catch((e: Error) => console.error(`[mission-control] update: ${e.message}`));
    // "Update when it's back on" (rule 88): one instance sends, so a machine isn't asked twice (rule 1)
    if (isSchedulerInstance()) await import("./updateWaits").then((m) => m.updateWaitsTick()).catch((e: Error) => console.error(`[mission-control] update waits: ${e.message}`));
    if (isSchedulerInstance()) await import("./buildRepair").then((m) => m.buildRepairTick()).catch((e: Error) => console.error(`[mission-control] build repair: ${e.message}`));
    if (isSchedulerInstance()) await import("./rollout").then((m) => m.rolloutTick()).catch((e: Error) => console.error(`[mission-control] rollout: ${e.message}`));
    await pump(minAgeMs);
  } finally {
    ticking = false;
  }
}

/** Requests other machines left for this one in the vault. */
async function takeVaultRequests(): Promise<void> {
  const dir = requestsDir(me());
  const names = await fsp.readdir(dir).catch(() => [] as string[]);
  for (const n of names) {
    if (!n.endsWith(".json")) continue;
    const file = path.join(dir, n);
    let req: { job?: SessionJob; sentAt?: number };
    try {
      req = JSON.parse(await fsp.readFile(file, "utf8"));
    } catch {
      continue; // mid-sync
    }
    await fsp.rm(file, { force: true }).catch(() => {});
    const r = req.job;
    if (!r?.id || !ID_RE.test(r.id)) continue;
    // A OneDrive round-trip test (lib/onedrivePing.ts): answered here, before any request handling. Nothing runs.
    if ((r.mode as string) === "ping") {
      const cfg = await readConfig().catch(() => null);
      await writeJson(path.join(dir, "results", `${r.id}.json`), { id: r.id, status: "done", reply: `pong from ${cfg?.label || me()}`, finishedAt: Date.now() }).catch(() => {});
      continue;
    }
    if (Date.now() - (req.sentAt ?? 0) > REMOTE_EXPIRE_MS) {
      await writeJson(path.join(dir, "results", `${r.id}.json`), { id: r.id, status: "error", error: "The request arrived too late (over 30 minutes in transit).", finishedAt: Date.now() }).catch(() => {});
      continue;
    }
    try {
      const job = await acceptRequest(r, "vault");
      await writeVaultResult(job).catch(() => {});
    } catch (e) {
      await writeJson(path.join(dir, "results", `${r.id}.json`), { id: r.id, status: "error", error: (e as Error).message, finishedAt: Date.now() }).catch(() => {});
    }
  }
}

let lastLanPoll = 0;
/** Fast LAN progress poll for in-flight jobs (the page calls this while it waits). */
export async function refreshLanJobs(): Promise<void> {
  if (Date.now() - lastLanPoll < 1_000) return;
  lastLanPoll = Date.now();
  const mine = (await listJobs()).filter((j) => j.host !== me() && !j.requestedBy && isActive(j) && j.via === "lan");
  await Promise.all(mine.map((j) => collectOne(j)));
}

const lanRetry = new Map<string, number>();
/** A request that went by the vault, handed over again on the LAN (every 2 minutes at most); null when the LAN still fails. */
async function redeliverOverLan(j: SessionJob): Promise<(Partial<SessionJob> & { thread?: Thread }) | null> {
  if (j.mode === "thread" || j.mode === "export" || j.mode === "import" || (lanRetry.get(j.id) ?? 0) > Date.now() - 2 * 60_000) return null;
  lanRetry.set(j.id, Date.now());
  if (fs.existsSync(handoffFile(j.id))) return null; // it carries a package: the vault keeps it
  let stored: { job?: SessionJob } | null = null;
  try {
    stored = JSON.parse(await fsp.readFile(path.join(requestsDir(j.host), `${j.id}.json`), "utf8"));
  } catch {
    return null; // already taken by the machine (it removes the file), or never written
  }
  if (!stored?.job || stored.job.id !== j.id || (stored.job as { attachmentFiles?: unknown[] }).attachmentFiles?.length) return null;
  try {
    const r = await peerFetch<{ job: SessionJob }>(j.host, "/peer/request", { body: { job: { ...stored.job, via: "lan" } }, timeoutMs: 10_000, force: true });
    lanRetry.delete(j.id);
    return r.job;
  } catch {
    return null;
  }
}

async function collectOne(j: SessionJob): Promise<void> {
  let res: (Partial<SessionJob> & { thread?: Thread }) | null = null;
  if (j.via === "lan") {
    try {
      res = await peerFetch(j.host, `/peer/job?id=${encodeURIComponent(j.id)}`, { timeoutMs: 4_000 });
    } catch (e) {
      // rule 132: "unknown job" or "ask again" is not the end of a job that may still be arriving or under way there
      const x = e as { peerStatus?: number; updating?: boolean };
      if (!(e instanceof PeerUnavailable) && jobAnswerFinal(x.peerStatus, x.updating === true, Date.now() - j.createdAt)) res = { status: "error", error: (e as Error).message };
    }
  } else {
    const file = path.join(requestsDir(j.host), "results", `${j.id}.json`);
    try {
      res = JSON.parse(await fsp.readFile(file, "utf8"));
    } catch {
      res = null;
    }
    // OneDrive can sit on a result for a long time, or stop: Idris-2's update twice read "Getting the new code"
    // here for half an hour after it had finished (2026-12-05), and the next update was then refused as "one is
    // running". The machine itself knows, so while the vault has no final answer, ask it (LAN, else the web front).
    if (!res?.status || ACTIVE.includes(res.status)) {
      try {
        const direct = await peerFetch<Partial<SessionJob> & { thread?: Thread }>(j.host, `/peer/job?id=${encodeURIComponent(j.id)}`, { timeoutMs: 4_000 });
        if (direct?.status && (!res?.status || !ACTIVE.includes(direct.status) || (direct.progress?.updatedAt ?? 0) >= (res.progress?.updatedAt ?? 0))) res = direct;
      } catch {
        /* out of reach, or the request hasn't reached it yet: the vault's answer stands */
      }
    }
    // Still waiting in the vault and the machine hasn't seen it: hand it over on the LAN once the LAN answers
    // again. OneDrive took 18 to 30 minutes to carry updates to Idris-2 (2026-12-06), three expired unseen; over
    // the LAN they start in seconds. acceptRequest ignores an id it already has, so the vault copy arriving later is harmless.
    if (!res?.status && j.status === "sent" && Date.now() - j.createdAt > 60_000) {
      const redelivered = await redeliverOverLan(j).catch(() => null);
      if (redelivered?.status) {
        await mutate((jobs) => {
          const x = jobs.find((y) => y.id === j.id);
          if (x) x.via = "lan";
        });
        res = redelivered;
      }
    }
  }
  if (res?.status) {
    const final = !ACTIVE.includes(res.status);
    if (res.thread) await writeJson(path.join(THREADS_DIR, `${j.id}.json`), res.thread);
    const patch: Partial<SessionJob> = {
      status: res.status === "queued" ? "sent" : res.status,
      startedAt: res.startedAt,
      finishedAt: res.finishedAt,
      reply: res.reply,
      error: res.error,
      resultKey: res.resultKey,
      liveKey: res.liveKey,
      costUsd: res.costUsd,
      progress: res.progress,
      fellBack: res.fellBack,
      waitReason: res.waitReason,
      madeFolder: typeof res.madeFolder === "string" ? res.madeFolder : undefined,
      checkpoint: typeof res.checkpoint === "string" && /^[a-z0-9]{6,14}$/.test(res.checkpoint) ? res.checkpoint : undefined,
      // everything `resultOf` sends has to be taken in here too: these two were sent and dropped (rule 210)
      ...(typeof res.nextStep === "boolean" ? { nextStep: res.nextStep } : {}),
      ...(typeof res.effort === "string" && /^[a-z]{1,12}$/.test(res.effort) ? { effort: res.effort } : {}),
      ...(typeof res.answeredWith === "string" && /^[\w./:-]{1,120}$/.test(res.answeredWith) ? { answeredWith: res.answeredWith } : {}),
    };
    // a pulled session waits in the vault: import it here
    if (j.mode === "export" && res.status === "done" && j.via === "vault") {
      try {
        const pkg = JSON.parse(await fsp.readFile(handoffFile(j.id), "utf8")) as HandoffPackage;
        Object.assign(patch, await receiveHandoff(j, pkg));
        await fsp.rm(handoffFile(j.id), { force: true }).catch(() => {});
      } catch (e) {
        if (Date.now() - (res.finishedAt ?? Date.now()) < 10 * 60_000) return; // the file may still be syncing
        Object.assign(patch, { status: "error", error: `The session didn't arrive through the vault: ${(e as Error).message}` });
      }
    }
    if (j.mode === "import" && res.status === "done" && j.handoff?.hideSource && j.key) await setHidden([j.key], true).catch(() => {});
    await patchJob(j.id, patch);
    if (final && j.via !== "lan") await fsp.rm(path.join(requestsDir(j.host), "results", `${j.id}.json`), { force: true }).catch(() => {});
    return;
  }
  // from its last sign of life, not from when it was sent: an update can wait hours for the
  // machine to go quiet, and is out of reach for a minute while that machine restarts
  // a "send when free" message can wait for hours there; it has a day (and the target ends it itself)
  if (Date.now() - Math.max(j.createdAt, j.progress?.updatedAt ?? 0) > (j.whenFree ? WAIT_MAX_MS + REMOTE_EXPIRE_MS : REMOTE_EXPIRE_MS)) {
    await patchJob(j.id, {
      status: "expired",
      error: `No answer from ${j.hostLabel} in 30 minutes. Is ${productName()} running there, with "Replies from my other machines" turned on?`,
      finishedAt: Date.now(),
    });
    await fsp.rm(path.join(requestsDir(j.host), `${j.id}.json`), { force: true }).catch(() => {});
    await fsp.rm(handoffFile(j.id), { force: true }).catch(() => {});
  }
}

/** Progress / results for jobs this machine sent to others. */
async function collectResults(): Promise<void> {
  const mine = (await listJobs()).filter((j) => j.host !== me() && !j.requestedBy && isActive(j));
  for (const j of mine) await collectOne(j).catch(() => {});
}

export async function readJobThread(id: string): Promise<Thread | null> {
  if (!ID_RE.test(id)) return null;
  return (await readThreadFile(id)) ?? null;
}

// ─── open things on this machine ───

export type OpenWhat = "terminal" | "folder" | "editor";

function haveCommand(cmd: string): boolean {
  return findOnPath(cmd).length > 0;
}

function launchDetached(cmd: string, args: string[], opts: { cwd?: string; verbatim?: boolean; shell?: boolean } = {}): void {
  const child = spawn(cmd, args, {
    cwd: opts.cwd,
    detached: true,
    stdio: "ignore",
    env: cleanEnv(false), // an interactive session you'll use: its alerts count
    shell: opts.shell,
    windowsVerbatimArguments: opts.verbatim,
  });
  child.on("error", () => {});
  child.unref();
}

export function openTerminal(cwd: string, command: string): void {
  if (process.platform === "win32") {
    const wt = path.join(process.env.LOCALAPPDATA ?? "", "Microsoft", "WindowsApps", "wt.exe");
    if (fs.existsSync(wt)) launchDetached(wt, ["-d", cwd, "cmd", "/k", command]);
    else launchDetached("cmd.exe", ["/c", `start "${productName()}" /D "${cwd}" cmd /k ${command}`], { verbatim: true });
  } else if (process.platform === "darwin") {
    const sh = `cd '${cwd.replace(/'/g, `'\\''`)}' && ${command}`;
    const as = sh.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    launchDetached("osascript", ["-e", `tell application "Terminal" to do script "${as}"`, "-e", 'tell application "Terminal" to activate']);
  } else {
    throw new Error("Opening a terminal is only supported on Windows and macOS.");
  }
}

/** The command that resumes a session interactively. */
export function resumeCommand(s: Pick<SessionSummary, "tool" | "id" | "bot">): string {
  return resumeTool(s.tool, s.id, s.bot);
}

export async function openLocal(what: OpenWhat, target: { key?: string; folder?: string; tool?: SessionTool }): Promise<string> {
  const snap = await sessionsSnapshot();
  let cwd: string;
  let command: string;
  if (target.key) {
    const s = snap.sessions.find((x) => x.key === target.key);
    if (!s) throw new Error("That session isn't on this machine.");
    cwd = what === "terminal" ? s.cwd : s.folder || s.cwd;
    command = resumeCommand(s);
    if (what === "terminal" && !command) throw new Error(`${toolLabel(s.tool)} sessions can't be opened in a terminal - continue it here.`);
  } else {
    const folder = target.folder ?? "";
    if (!folder || !snap.sessions.some((s) => s.folder === folder || s.cwd === folder)) throw new Error("That folder isn't one of this machine's projects.");
    cwd = folder;
    command = SESSION_TOOLS[asSessionTool(target.tool)].cli;
    if (what === "terminal" && !command) throw new Error("Start an ACP agent in a terminal yourself; from here, use New session.");
  }
  const st = await fsp.stat(cwd).catch(() => null);
  if (!st?.isDirectory()) throw new Error(`The folder ${cwd} doesn't exist any more.`);

  if (what === "terminal") {
    openTerminal(cwd, command);
    return `Opened a terminal running ${command.split(" ").slice(0, 2).join(" ")}.`;
  }
  if (what === "folder") {
    if (process.platform === "win32") launchDetached("explorer.exe", [cwd]);
    else launchDetached("open", [cwd]);
    return "Opened the folder.";
  }
  if (!haveCommand("code")) throw new Error("VS Code's `code` command isn't installed on this machine.");
  launchDetached("code", [q(cwd)], { shell: true });
  return "Opened the folder in VS Code.";
}
