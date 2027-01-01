import type { KeyFingerprints } from "./keyHome";
import crypto from "crypto";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { clusterStatus, isRetired, readConfig, readRetired } from "./cluster";
import { vaultAvailable, vaultInfo } from "./vault";
import { measureOlder, sessionsSnapshot, type SessionSummary, type SubscriptionMeter } from "./sessions";
import { readNames } from "./sessionNaming";
import { looksLikeJunkTitle } from "./projectNames";
import { publishDigests } from "./sessionDigest";
import { mirrorToolMemory } from "./toolMemory";
import { peerFetch } from "./peer";
import type { LiveSession } from "./sessionLive";
import type { SessionEvent } from "./sessionEvents";
import { buildInfo, SELF_UPDATE, type BuildInfo } from "./selfUpdate";
import { cleanBuild, cleanDamage } from "./versionRules";
import { damageForSummary } from "./buildRepair";
import { acpAgentInfos } from "./acpAgents";
import { cleanBots, hermesBots, type HermesBot } from "./hermesBots";
import type { AcpAgentInfo } from "./acpPresets";
import { ACP_AGENT_RE } from "./sessionTools";
import { localChoice, localModelFits, servedLocalModel } from "./localModel";
import { CONTROLS } from "./controlRules";
import { readSwitch, replaceFile } from "./safeWrite";

/**
 * Session sharing across the machine group — the same channel as cluster
 * heartbeats and health: files in the OneDrive-synced vault, no open ports.
 *
 *   Agentic OS/Cluster/sessions/<host>.json   (one per machine, written by it)
 *
 * Each machine publishes SUMMARIES of its own Claude Code / Codex sessions
 * (title, project, folder, times, tokens, status, launch point, first prompt
 * trimmed to 160 chars) plus its subscription meters — never transcripts.
 * Every machine reads the others' files and merges them into the hub, so
 * Timeline / Projects / Fleet show the whole group.
 *
 * Eventually consistent: a file is at most ~5 minutes old plus OneDrive's
 * sync delay. A machine that goes offline (cluster heartbeat) or stops
 * publishing is shown as stale, and its "running" sessions are not trusted.
 */

export interface SharedSessionsFile {
  v: 1;
  host: string;
  label: string;
  publishedAt: number;
  sessions: SessionSummary[];
  subscriptions: SubscriptionMeter[];
  /** what this machine lets the others do with its sessions (Projects → reply / new session) */
  acceptsReplies?: RemoteReplies;
  /** "lan" when fetched directly from the machine (fresh), else read from the vault */
  via?: "lan" | "vault";
  /** LAN summaries only: what its open sessions are doing, and recent session events */
  live?: LiveSession[];
  events?: SessionEvent[];
  /**
   * Which project-run work it can take (RUN_WORKER). Missing = an older version, which may ignore
   * a run's model choice and turn cap (a Hermes task there could run on a paid model, unleashed),
   * so runs never place tasks on it.
   */
  runWorker?: number;
  /** the build it serves (lib/selfUpdate.ts); missing = built before builds were stamped */
  build?: BuildInfo;
  /** rule 127: its build on disk was left incomplete by an update that didn't finish */
  buildDamaged?: { since: number; note?: string };
  /** it can be updated from another machine (SELF_UPDATE); missing = it needs update.cmd once */
  selfUpdate?: number;
  /** its "Updates from my other machines" setting */
  updatesAllowed?: boolean;
  /** it can hold a reply until the session is free (QUEUE); missing = an older version, which would send it at once */
  queue?: number;
  /** its switched-on ACP agents, by id and name only (lib/acpAgents.ts) */
  acpAgents?: AcpAgentInfo[];
  /** its Hermes Bots (profiles): name, title, description, model name only (lib/hermesBots.ts). Missing = an older version */
  hermesBots?: HermesBot[];
  /**
   * The local model it runs for the others' "local" jobs (project-run routine tasks), when one is
   * running and not switched off ("local": false in its data/worker-models.json). Name only. Missing =
   * none, or a version that doesn't take "local" jobs, so runs never send it one.
   */
  localModel?: SharedLocalModel;
  /** fingerprints of its shared keys (lib/keyHome.ts, rule 75); missing = an older version, left alone by the primary */
  keys?: KeyFingerprints;
  /** it keeps the complete session record and notes (SESSION_INDEX) */
  sessionIndex?: number;
  /** rule 362: how Daedalus's line stands in Codex, Gemini CLI and ZCode there, one word a program */
  startMemory?: Record<string, string>;
  /** passages in its meaning-search index (lib/semanticIndex.ts): machines without one ask it (rule 67) */
  semantic?: number;
  /** rule 130: this machine is in light mode (its optional background work is off) */
  light?: boolean;
  /** rule 135: it turns speech into text (faster-whisper with a downloaded model); machines that can't send it recordings */
  voice?: 1;
  /** its projects folder and the projects made in it from Daedalus (rule 79); missing = an older version that can't make one.
   *  `remove` = it can remove and put back a project; `removed` = the names it keeps in its holding folder */
  projects?: { root: string; folders: string[]; remove?: 1; removed?: string[]; copies?: string[] };
  /** its Bypass permissions level (rule 111); missing = an older version without the setting */
  permBypass?: "off" | "reads" | "runs" | "all";
  /** rule 204: it takes the setup changes of Settings → Models & settings */
  controls?: number;
  /** rule 206: its Hermes has a phone paired, so it can send an alert to the Hermes app for the others */
  hermesPush?: 1;
}

/** A machine's local model as others see it: name, size, and whether it can be loaded there now. */
export interface SharedLocalModel {
  model: string;
  /** size in GB (Ollama's figure), when known */
  gb?: number;
  /** false = that machine hasn't the free memory to load it right now (lib/localModel.ts localModelFits) */
  fits?: boolean;
}

/** It keeps the complete session record and notes in the vault (lib/sessionIndex.ts, rule 66); missing = an older version, named as needing an update. */
export const SESSION_INDEX = 1;

/** Version of "send when free": a reply with whenFree waits on the target instead of running as a new branch. */
export const QUEUE = 1;

/** Version of the run-worker contract this build honours: model, web, turn cap and isolation on a job, and the pickup rules in lib/runs.ts. */
export const RUN_WORKER = 1;

export interface RemoteMachine {
  via: "lan" | "vault";
  host: string;
  label: string;
  publishedAt: number;
  stale: boolean;
  sessions: number;
  subscriptions: SubscriptionMeter[];
  acceptsReplies: RemoteReplies;
  runWorker?: number;
  build?: BuildInfo;
  buildDamaged?: { since: number; note?: string };
  selfUpdate?: number;
  updatesAllowed?: boolean;
  queue?: number;
  acpAgents?: AcpAgentInfo[];
  hermesBots?: HermesBot[];
  localModel?: SharedLocalModel;
  keys?: KeyFingerprints;
  projects?: { root: string; folders: string[]; remove?: 1; removed?: string[]; copies?: string[] };
  controls?: number;
  hermesPush?: 1;
}

/** What this machine can do for the others beyond its version: hold messages, and its ACP agents (names only). */
const capabilityFields = async () => ({ queue: QUEUE, controls: CONTROLS, hermesPush: await import("./hermesPush").then((m) => (m.readHermesPush()?.ready ? (1 as const) : undefined)).catch(() => undefined), sessionIndex: SESSION_INDEX, startMemory: await import("./startMemory").then((m) => m.startMemoryHere()).catch(() => undefined), semantic: await import("./lightMode").then((l) => (l.lightMode() ? 0 : import("./semanticIndex").then((m) => m.semanticStatus().passages))).catch(() => 0), light: await import("./lightMode").then((l) => l.lightMode() || undefined).catch(() => undefined), voice: await import("./voice").then((v) => v.voiceCapability()).then((c) => (c.ok ? (1 as const) : undefined)).catch(() => undefined), acpAgents: await acpAgentInfos().catch(() => [] as AcpAgentInfo[]), hermesBots: (() => { try { return hermesBots(); } catch { return [] as HermesBot[]; } })(), localModel: await sharedLocalModel().catch(() => undefined), keys: await import("./keyHome").then((m) => m.keyFingerprints()).catch(() => undefined), projects: await import("./projectFolders").then((m) => m.sharedProjects()).catch(() => undefined), permBypass: await import("./permissionBypass").then((m) => m.readBypass()).then((b) => b.level).catch(() => undefined) });

/** The local model this machine runs for other machines' "local" jobs: its preferred one, if running. */
async function sharedLocalModel(): Promise<SharedLocalModel | undefined> {
  const pref = await localChoice();
  if (pref === false) return undefined;
  const lm = await servedLocalModel(typeof pref === "string" ? pref : undefined);
  if (!lm) return undefined;
  const f = await localModelFits(lm);
  return { model: lm.model, gb: f.gb, fits: f.ok };
}

const PUBLISH_EVERY_MS = 5 * 60_000;

/** What this machine says about its own version (Fleet → Versions). */
const versionFields = (settings: ShareSettings) => {
  const b = buildInfo();
  return {
    build: b ? cleanBuild(b) : undefined,
    buildDamaged: damageForSummary(),
    selfUpdate: SELF_UPDATE,
    updatesAllowed: settings.remoteUpdates,
  };
};
const MAX_SESSIONS = 500;

function shareDir(): string {
  return path.join(vaultInfo().base, "Cluster", "sessions");
}

const fileFor = (host: string) => path.join(shareDir(), `${host.replace(/[^A-Za-z0-9_-]+/g, "_")}.json`);

async function sharingOn(): Promise<boolean> {
  const cfg = await readConfig().catch(() => null);
  return Boolean(cfg?.enabled) && (await vaultAvailable());
}

/** Summary fields only — what another machine needs to list and group a session. */
function slim(s: SessionSummary): SessionSummary {
  return {
    key: s.key,
    id: s.id,
    tool: s.tool,
    title: s.title,
    titleSource: s.titleSource,
    cwd: s.cwd,
    project: s.project,
    projectSource: s.projectSource,
    folder: s.folder,
    host: s.host,
    startedAt: s.startedAt,
    updatedAt: s.updatedAt,
    lastOpenedAt: s.lastOpenedAt,
    userTurns: s.userTurns,
    tokensIn: s.tokensIn,
    tokensOut: s.tokensOut,
    tokensCached: s.tokensCached,
    model: s.model,
    origin: s.origin,
    firstPrompt: s.firstPrompt?.slice(0, 160),
    status: s.status,
  };
}

// ─── per-machine sharing settings (data/share-settings.json) ───

export interface ShareSettings {
  /** conversation digests as vault notes (Agentic OS/Sessions/<machine>/) */
  conversations: boolean;
  /** read-only mirror of Claude/Codex memory files (Agentic OS/Tool Memory/<machine>/) */
  toolMemory: boolean;
  /**
   * Replies and new sessions requested by your OTHER machines (Projects page),
   * delivered through the vault. "off" by default: anything that can write to
   * the vault could otherwise start AI runs here.
   */
  remoteReplies: RemoteReplies;
  /**
   * Updates asked for by your other machines (Fleet → Versions). On by default: an update only
   * installs what is already on this install's own GitHub branch, and waits until nothing runs.
   */
  remoteUpdates: boolean;
}

export type RemoteReplies = "off" | "answer" | "edit";

const SETTINGS_FILE = path.join(process.cwd(), "data", "share-settings.json");
// remoteReplies is ON by default ("answer": read and answer, nothing that needs
// approval), so a machine that joins the group can be worked from the others
// straight away. A machine where the setting was ever saved keeps what it saved.
const DEFAULT_SETTINGS: ShareSettings = { conversations: true, toolMemory: true, remoteReplies: "answer", remoteUpdates: true };

export async function readShareSettings(): Promise<ShareSettings> {
  try {
    return { ...DEFAULT_SETTINGS, ...((await readSwitch(SETTINGS_FILE)) as Partial<ShareSettings> | undefined) };
  } catch {
    return { ...DEFAULT_SETTINGS, remoteReplies: "off", remoteUpdates: false }; // it is there, but was never read: nothing is let in
  }
}

export async function writeShareSettings(patch: Partial<ShareSettings>): Promise<ShareSettings> {
  const next = { ...(await readShareSettings()), ...patch };
  await fsp.mkdir(path.dirname(SETTINGS_FILE), { recursive: true });
  await replaceFile(SETTINGS_FILE, JSON.stringify(next, null, 2));
  return next;
}

// ─── the sharing pass ───

export interface ShareResult {
  on: boolean;
  summaries: "written" | "unchanged" | "skipped";
  digests: number;
  memoryFiles: number;
  at: number;
  /** rule 108: shared before every session file had been read (they are left out until read) */
  partial?: { done: number; total: number };
}

const STATE_FILE = path.join(process.cwd(), "data", "share-state.json");

export async function readShareState(): Promise<ShareResult | null> {
  try {
    return JSON.parse(await fsp.readFile(STATE_FILE, "utf8")) as ShareResult;
  } catch {
    return null;
  }
}

let sharing: Promise<ShareResult> | null = null;
let sharingSince = 0;
/** a pass still running after this is treated as stuck: the next call starts a fresh one (rule 108) */
const PASS_STUCK_MS = 10 * 60_000;
/** how long sharing waits for a complete session index before sharing what it has (rule 108) */
const PARTIAL_AFTER_MS = 15 * 60_000;

/**
 * One sharing pass for THIS machine: session summaries (skipped when nothing
 * changed, to keep OneDrive quiet), then conversation digests and tool memory
 * if enabled. Waits until the local session index is complete.
 */
export function shareNow(): Promise<ShareResult> {
  if (sharing && Date.now() - sharingSince < PASS_STUCK_MS) return sharing;
  if (sharing) console.warn(`[sharing] a pass has run ${Math.round((Date.now() - sharingSince) / 60_000)} min: starting a fresh one`);
  sharingSince = Date.now();
  const mine: { p?: Promise<ShareResult> } = {};
  sharing = mine.p = (async (): Promise<ShareResult> => {
    const at = Date.now();
    if (!(await sharingOn())) return { on: false, summaries: "skipped", digests: 0, memoryFiles: 0, at };
    const snap = await sessionsSnapshot();
    // rule 108: a session file that can't be read is never indexed, and waiting for a complete index then stopped
    // sharing for good: Idris-2's shared copy stayed six hours old, so every machine read its version, capabilities
    // and sessions from 08:24 (2026-12-07). After start-up has had its chance, a pass that has waited long enough
    // shares what is read (the unread files are left out) and tells the session record it is not the full list.
    const partial = snap.indexing.done < snap.indexing.total;
    if (partial) {
      const last = await readShareState();
      const waited = !last || Date.now() - last.at > PARTIAL_AFTER_MS;
      if (process.uptime() * 1000 < PARTIAL_AFTER_MS || !waited) return { on: true, summaries: "skipped", digests: 0, memoryFiles: 0, at };
    }
    const [cfg, settings] = await Promise.all([readConfig(), readShareSettings()]);
    const label = cfg.label || os.hostname();
    const local = snap.sessions.filter((s) => !s.indexing);

    const file = fileFor(os.hostname());
    const body = { sessions: local.slice(0, MAX_SESSIONS).map(slim), subscriptions: snap.subscriptions, acceptsReplies: settings.remoteReplies, runWorker: RUN_WORKER, ...versionFields(settings), ...(await capabilityFields()) };
    const hash = crypto.createHash("sha1").update(JSON.stringify(body)).digest("hex");
    const prev = await fsp.readFile(file, "utf8").then((t) => JSON.parse(t) as SharedSessionsFile & { hash?: string }).catch(() => null);
    let summaries: ShareResult["summaries"] = "unchanged";
    // rewrite when changed, and at least hourly so other machines see a recent publish time
    if (prev?.hash !== hash || prev.label !== label || Date.now() - prev.publishedAt > 60 * 60_000) {
      const out: SharedSessionsFile & { hash: string } = { v: 1, host: os.hostname(), label, publishedAt: Date.now(), hash, ...body };
      await fsp.mkdir(shareDir(), { recursive: true });
      await replaceFile(file, JSON.stringify(out));
      summaries = "written";
    }

    const digests = settings.conversations ? await publishDigests(local, label).catch(() => 0) : 0;
    // the hours of sessions read before they were counted (rule 331): a little at every pass, until none is left
    if (!partial) {
      const slow = await import("./lightMode").then((m) => m.backgroundSlow()).catch(() => false);
      await measureOlder(slow ? 5_000 : 20_000).catch(() => 0);
    }
    // the complete record of every session, kept in the vault (rule 66): no cap, and kept after a session is deleted
    await import("./sessionIndex").then((m) => m.publishIndex(local, label, !partial)).catch(() => 0);
    const memoryFiles = settings.toolMemory ? await mirrorToolMemory(label).catch(() => 0) : 0;
    const result: ShareResult = { on: true, summaries, digests, memoryFiles, at: Date.now(), ...(partial ? { partial: { done: snap.indexing.done, total: snap.indexing.total } } : {}) };
    await replaceFile(STATE_FILE, JSON.stringify(result)).catch(() => {});
    return result;
  })()
    .catch((): ShareResult => ({ on: true, summaries: "skipped", digests: 0, memoryFiles: 0, at: Date.now() }))
    .finally(() => {
      // a stuck pass that ends late must not clear the fresh one that replaced it
      if (sharing === mine.p) sharing = null;
    });
  return sharing;
}

/** Background tick: share every 5 minutes. */
export async function maybeShare(): Promise<void> {
  const last = await readShareState();
  // rule 130: a machine in light mode shares every 10 minutes instead of 5
  const every = (await import("./lightMode").then((m) => m.backgroundSlow()).catch(() => false)) ? 2 * PUBLISH_EVERY_MS : PUBLISH_EVERY_MS;
  if (last && last.summaries !== "skipped" && Date.now() - last.at < every) return;
  if (last && last.summaries === "skipped" && Date.now() - last.at < 60_000) return; // index still filling: retry each minute
  await shareNow();
}

let summaryCache: { at: number; data: SharedSessionsFile } | null = null;

/**
 * What this machine shares, right now - served to LAN peers (/peer/summary),
 * so machines on the same network see each other within seconds instead of
 * waiting for the 5-minute vault file + OneDrive. Includes live session state
 * and recent session events. Cached 10 s.
 */
export async function localSummary(): Promise<SharedSessionsFile> {
  if (summaryCache && Date.now() - summaryCache.at < 10_000) return summaryCache.data;
  const [snap, cfg, settings] = await Promise.all([sessionsSnapshot(), readConfig(), readShareSettings()]);
  const { liveSnapshot } = await import("./sessionLive");
  const { ownEvents } = await import("./sessionEvents");
  const data: SharedSessionsFile = {
    v: 1,
    host: os.hostname(),
    label: cfg.label || os.hostname(),
    publishedAt: Date.now(),
    sessions: snap.sessions.filter((s) => !s.indexing).slice(0, MAX_SESSIONS).map(slim),
    subscriptions: snap.subscriptions,
    acceptsReplies: settings.remoteReplies,
    runWorker: RUN_WORKER,
    ...versionFields(settings),
    ...(await capabilityFields()),
    via: "lan",
    live: await liveSnapshot().catch(() => []),
    events: await ownEvents(80).catch(() => []),
  };
  summaryCache = { at: Date.now(), data };
  return data;
}

/** Something the summary carries just changed here (a project made, removed, put back): the next ask gets it fresh. */
export function summaryChanged(): void {
  summaryCache = null;
}

// on globalThis: each route is a bundle of its own, and each used to ask every machine for itself (rule 265)
const lanMem = ((globalThis as unknown as { __mcLanSummaries?: { cache: Map<string, { at: number; f: SharedSessionsFile }>; asking: Map<string, Promise<SharedSessionsFile | null>> } }).__mcLanSummaries ??= { cache: new Map(), asking: new Map() });
const lanCache = lanMem.cache;
/** Its last answer is shown when a new one takes longer than this; the new one is there at the next look (rule 265). */
const LAN_SLOW_MS = 1_200;

/** Ask LAN peers again on the next read instead of reusing their last answer: we just changed something on one of them. */
export function forgetLanSummaries(): void {
  lanCache.clear();
  lanMem.asking.clear();
}

/** A LAN peer's live summary (cached 15 s; a recent copy is reused for 2 min if it drops off). */
async function lanSummary(host: string): Promise<SharedSessionsFile | null> {
  const c = lanCache.get(host);
  if (c && Date.now() - c.at < 15_000) return c.f;
  let asking = lanMem.asking.get(host);
  if (!asking) {
    const mine: Promise<SharedSessionsFile | null> = askSummary(host, () => lanMem.asking.get(host) === mine).finally(() => {
      if (lanMem.asking.get(host) === mine) lanMem.asking.delete(host);
    });
    lanMem.asking.set(host, mine);
    asking = mine;
  }
  if (!c || Date.now() - c.at >= 2 * 60_000) return asking;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<SharedSessionsFile>((r) => (timer = setTimeout(() => r(c.f), LAN_SLOW_MS)));
  return Promise.race([asking, slow]).finally(() => clearTimeout(timer));
}

/** `current`: false once the summaries were forgotten (a change was made there): this answer is from before it. */
async function askSummary(host: string, current: () => boolean): Promise<SharedSessionsFile | null> {
  const c = lanCache.get(host);
  try {
    const f = await peerFetch<SharedSessionsFile>(host, "/peer/summary", { timeoutMs: 4_000 });
    if (!f?.host || !Array.isArray(f.sessions)) return null;
    f.via = "lan";
    if (current()) lanCache.set(host, { at: Date.now(), f });
    return f;
  } catch {
    if (c && Date.now() - c.at < 2 * 60_000) return c.f;
    // rule 108: older than that it no longer says what is running (live state and events are dropped, and it isn't
    // "lan", so it doesn't make the machine look reachable), but it may still be newer than the vault's copy:
    // readRemoteSessions keeps whichever was published later. Without it, a machine whose LAN link comes and goes
    // flipped between its real version and a six-hour-old one in Fleet → Versions (Idris-2, 2026-12-07).
    if (c && Date.now() - c.at < LAN_KEEP_MS) {
      const { live: _live, events: _events, via: _via, ...rest } = c.f;
      return rest;
    }
    return null;
  }
}
const LAN_KEEP_MS = 30 * 60_000;

/** Other machines' published files (never this machine's own) - over the LAN when possible, else from the vault. */
export async function readRemoteSessions(): Promise<SharedSessionsFile[]> {
  if (!(await sharingOn())) return [];
  const me = os.hostname().toLowerCase();
  const retired = await readRetired().catch(() => ({}));
  const st = await clusterStatus().catch(() => null);
  const lanHosts = (st?.nodes ?? []).filter((n) => !n.self && !isRetired(retired, n.host)).map((n) => n.host);
  const lanPromise = Promise.all(lanHosts.map((h) => lanSummary(h)));
  let names: string[] = [];
  try {
    names = await fsp.readdir(shareDir());
  } catch {
    names = [];
  }
  const out: SharedSessionsFile[] = [];
  for (const n of names) {
    if (!n.endsWith(".json")) continue;
    try {
      const f = JSON.parse(await fsp.readFile(path.join(shareDir(), n), "utf8")) as SharedSessionsFile;
      if (!f.host || f.host.toLowerCase() === me || !Array.isArray(f.sessions) || isRetired(retired, f.host)) continue;
      out.push(f);
    } catch {
      /* mid-sync partial file — next refresh */
    }
  }
  // a LAN answer is fresher than the vault file
  for (const f of await lanPromise) {
    if (!f || f.host.toLowerCase() === me) continue;
    const i = out.findIndex((x) => x.host.toLowerCase() === f.host.toLowerCase());
    if (i < 0) out.push(f);
    else if (f.via === "lan" || (f.publishedAt ?? 0) > (out[i].publishedAt ?? 0)) out[i] = f;
  }
  return out;
}

export interface MergedSessions {
  sessions: SessionSummary[];
  remote: RemoteMachine[];
}

/**
 * This machine's sessions plus every other machine's, de-duplicated by key
 * (a session copied between machines keeps the newer copy), with this
 * machine's renames (data/session-names.json) applied on top.
 */
export async function mergeRemoteSessions(local: SessionSummary[]): Promise<MergedSessions> {
  const [files, names, cluster] = await Promise.all([readRemoteSessions(), readNames(), clusterStatus().catch(() => null)]);
  const online = new Map((cluster?.nodes ?? []).map((n) => [n.host.toLowerCase(), n.online]));
  const byKey = new Map(local.map((s) => [s.key, s]));
  const remote: RemoteMachine[] = [];
  const now = Date.now();
  for (const f of files) {
    // offline per the 30s cluster heartbeat, or not publishing for 2h (old version / sharing off)
    const stale = f.via === "lan" ? false : online.get(f.host.toLowerCase()) === false || now - f.publishedAt > 2 * 60 * 60_000;
    remote.push({
      via: f.via === "lan" ? "lan" : "vault",
      host: f.host,
      label: f.label || f.host,
      publishedAt: f.publishedAt,
      stale,
      sessions: f.sessions.length,
      subscriptions: f.subscriptions ?? [],
      acceptsReplies: f.acceptsReplies ?? "off",
      runWorker: typeof f.runWorker === "number" ? f.runWorker : undefined,
      build: cleanBuild(f.build),
      buildDamaged: cleanDamage(f.buildDamaged),
      selfUpdate: typeof f.selfUpdate === "number" ? f.selfUpdate : undefined,
      updatesAllowed: typeof f.updatesAllowed === "boolean" ? f.updatesAllowed : undefined,
      queue: typeof f.queue === "number" ? f.queue : undefined,
      controls: typeof f.controls === "number" ? f.controls : undefined,
      hermesPush: f.hermesPush === 1 ? 1 : undefined,
      acpAgents: Array.isArray(f.acpAgents)
        ? f.acpAgents.filter((a) => a && typeof a.id === "string" && ACP_AGENT_RE.test(a.id) && typeof a.label === "string").map((a) => ({ id: a.id, label: a.label.slice(0, 40) })).slice(0, 20)
        : undefined,
      hermesBots: cleanBots(f.hermesBots),
      projects: f.projects && typeof f.projects.root === "string" && Array.isArray(f.projects.folders) ? { root: f.projects.root.slice(0, 300), folders: f.projects.folders.filter((p): p is string => typeof p === "string" && p.length < 400).slice(0, 300), ...(f.projects.remove === 1 ? { remove: 1 as const, removed: Array.isArray(f.projects.removed) ? f.projects.removed.filter((p): p is string => typeof p === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(p)).slice(0, 100) : [] } : {}), ...(Array.isArray(f.projects.copies) ? { copies: f.projects.copies.filter((p): p is string => typeof p === "string" && p.length < 400).slice(0, 200) } : {}) } : undefined,
      localModel: f.localModel && typeof f.localModel.model === "string" && /^[\w.:/@-]{1,120}$/.test(f.localModel.model) ? { model: f.localModel.model, gb: typeof f.localModel.gb === "number" ? f.localModel.gb : undefined, fits: typeof f.localModel.fits === "boolean" ? f.localModel.fits : undefined } : undefined,
    });
    for (const raw of f.sessions) {
      const s: SessionSummary = { ...raw, host: f.host };
      // a stale machine's "running" claims can't be trusted
      if (stale && s.status !== "ended") s.status = "ended";
      const o = names.sessions[s.key];
      if (o?.hidden) s.hidden = true;
      if (o?.by === "user") {
        if (o.title) [s.title, s.titleSource] = [o.title, "user"];
        if (o.project) [s.project, s.projectSource] = [o.project, "user"];
      } else if (o?.by === "ai") {
        // AI grouping run on this machine only fills what the owner machine couldn't
        if (o.project && (s.projectSource === "unsorted" || !s.projectSource)) [s.project, s.projectSource] = [o.project, "ai"];
        if (o.title && s.titleSource !== "user" && looksLikeJunkTitle(s.title)) [s.title, s.titleSource] = [o.title, "ai"];
      }
      const have = byKey.get(s.key);
      if (!have || s.updatedAt > have.updatedAt) byKey.set(s.key, s);
    }
  }
  const sessions = [...byKey.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  return { sessions, remote };
}

/** Status for the Health panel. */
export async function sharingStatus(): Promise<{ on: boolean; publishedAt?: number; remote: { host: string; label: string; publishedAt: number }[] }> {
  if (!(await sharingOn())) return { on: false, remote: [] };
  const st = await fsp.stat(fileFor(os.hostname())).catch(() => null);
  const files = await readRemoteSessions();
  return {
    on: true,
    publishedAt: st?.mtimeMs,
    remote: files.map((f) => ({ host: f.host, label: f.label || f.host, publishedAt: f.publishedAt })),
  };
}
