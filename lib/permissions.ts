import { createHash, randomUUID } from "crypto";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { readAlertSettings } from "./sessionEvents";
import { clusterStatus, readConfig } from "./cluster";
import { PeerUnavailable, peerFetch } from "./peer";
import { sendTelegram } from "./telegram";
import { productName } from "./netSettings";
import { mustRead, readStored, renameOver } from "./safeWrite";
import { askText, askTold, askWhole, grantOpen, grantStands, pathSaid, reviveWords, trimmed } from "./missedRules";
import { onThisClock } from "./promptCardRules";

/**
 * Permission prompts answered from the app.
 *
 * Claude Code's PermissionRequest hook (scripts/mc-hook.mjs permission) asks the app
 * on its own machine before Claude shows a permission prompt. If the network's setting
 * wants it (Fleet → Session alerts → Permission prompts), the request is recorded here
 * and the hook waits while you Allow / Deny it from any machine on the LAN (or a phone
 * using Phone access). No answer in time: the hook steps aside - a terminal session
 * shows its normal prompt, a headless run (the app's own replies) is denied.
 */
export type PermissionStatus = "pending" | "allowed" | "denied" | "expired";

export interface PermissionRequest {
  id: string;
  host: string;
  hostLabel: string;
  sessionId: string;
  /** "claude:<sessionId>" - the session's key in the app */
  key: string;
  cwd: string;
  toolName: string;
  /** one line, e.g. "$ npm test", "Edit page.tsx" */
  summary: string;
  /** the tool's input, as JSON (clipped) */
  input: string;
  /** what was asked as a fingerprint of ALL of it: the same ask is what an approval allows (rule 310) */
  ask?: string;
  /** the step in full, when `summary` leaves something out: for whoever says yes */
  full?: string;
  /** Claude Code's "always allow" rule suggestions (passed back as updatedPermissions) */
  suggestions?: unknown[];
  /** set when one of the app's own runs asked (the job id) */
  jobId?: string;
  headless: boolean;
  createdAt: number;
  expiresAt: number;
  /** as it is handed out: how long it still waits, by the clock of whoever hands it out (rule 312) */
  leftMs?: number;
  status: PermissionStatus;
  /** what the session is called on its machine (rule 312) */
  session?: string;
  decidedAt?: number;
  decidedBy?: string;
  always?: boolean;
  message?: string;
  /** a missed request the owner approved afterwards (rule 86): the same ask from that session is allowed once until then */
  grantUntil?: number;
  revivedAt?: number;
  revivedBy?: string;
  /** a missed request the owner doesn't want to see again */
  forgotAt?: number;
  /** it only looks at something: the "reads" level of Bypass permissions would have answered it (rule 311) */
  looks?: boolean;
}

const FILE = path.join(process.cwd(), "data", "permissions.json");
const KEEP = 200;
/** the app's own (headless) runs wait this long - they have nobody at a terminal */
const HEADLESS_WAIT_MS = 10 * 60_000;

const me = () => os.hostname();

async function readAll(): Promise<PermissionRequest[]> {
  try {
    const j = await readStored(FILE);
    return Array.isArray(j) ? (j as PermissionRequest[]) : [];
  } catch {
    return [];
  }
}

let chain: Promise<unknown> = Promise.resolve();
/** Serialised read-modify-write of the store. */
function mutate<T>(fn: (all: PermissionRequest[]) => T): Promise<T> {
  const run = chain.then(async () => {
    const all = await readAll();
    mustRead(FILE);
    const now = Date.now();
    for (const r of all) if (r.status === "pending" && r.expiresAt <= now) r.status = "expired";
    const out = fn(all);
    await fsp.mkdir(path.dirname(FILE), { recursive: true });
    const tmp = `${FILE}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(trimmed(all, KEEP, (r, i) => stillWanted(all, r, i, now)), null, 1), "utf8");
    await renameOver(tmp, FILE);
    return out;
  });
  chain = run.catch(() => {});
  return run;
}

function describe(tool: string, input: Record<string, unknown>, cwd?: string): string {
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  const clip = (t: string, n = 140) => (t.length > n ? t.slice(0, n - 1) + "…" : t);
  if (tool === "Bash" || tool === "PowerShell") return clip(`$ ${s(input.command).replace(/\s+/g, " ")}`);
  if (["Read", "Edit", "Write", "MultiEdit", "NotebookEdit"].includes(tool)) return `${tool} ${pathSaid(s(input.file_path) || s(input.notebook_path), cwd)}`;
  if (tool === "WebFetch") return clip(`Fetch ${s(input.url)}`);
  if (tool === "WebSearch") return clip(`Search: ${s(input.query)}`);
  if (tool === "Grep" || tool === "Glob") return clip(`${tool} ${clip(s(input.pattern), 60)}${input.path ? ` in ${pathSaid(s(input.path), cwd, 70)}` : ""}`);
  return tool.replace(/^mcp__([^_]+)__/, "$1: ");
}

export interface HookAsk {
  payload: { session_id?: string; cwd?: string; tool_name?: string; tool_input?: Record<string, unknown>; permission_suggestions?: unknown[] };
  jobId?: string;
  headless?: boolean;
}

/** From the hook: should it wait for an answer from the app, and for how long? */
export async function askPermission(a: HookAsk): Promise<{ id: string; waitMs: number } | { skip: string }> {
  const settings = await readAlertSettings();
  const mode = settings.permissions.mode;
  const headless = Boolean(a.jobId || a.headless);
  if (mode === "off") return { skip: "off" };
  if (!headless && mode !== "all") return { skip: "terminal sessions answer in the terminal" };
  const p = a.payload ?? {};
  if (!p.session_id || !p.tool_name) return { skip: "not a permission request" };
  const waitMs = headless ? HEADLESS_WAIT_MS : settings.permissions.waitSeconds * 1000;
  const cfg = await readConfig().catch(() => null);
  const input = p.tool_input ?? {};
  const req: PermissionRequest = {
    id: randomUUID(),
    host: me(),
    hostLabel: cfg?.label || me(),
    sessionId: p.session_id,
    key: `claude:${p.session_id}`,
    cwd: p.cwd ?? "",
    toolName: p.tool_name,
    summary: describe(p.tool_name, input, p.cwd),
    input: JSON.stringify(input, null, 1).slice(0, 4000),
    ask: askPrint(p.tool_name, input),
    full: askWhole(p.tool_name, input, describe(p.tool_name, input, p.cwd)),
    suggestions: Array.isArray(p.permission_suggestions) && p.permission_suggestions.length ? p.permission_suggestions.slice(0, 5) : undefined,
    jobId: a.jobId,
    headless,
    createdAt: Date.now(),
    expiresAt: Date.now() + waitMs,
    status: "pending",
  };
  // rule 111: this machine's Bypass permissions setting answers it, except the few commands that always ask. Settled
  // before the request is written down (rule 211): one recorded as pending first was seen in between by every open
  // page, as a card that came and went.
  const { readBypass } = await import("./permissionBypass");
  const { bypassAnswer, neverBypass } = await import("./permissionBypassRules");
  const { level } = await readBypass();
  // whose question it is: looked up on the machine that has the session, and never a reason to keep it waiting. The hook gives up
  // after three seconds, so this goes on beside the look at the disk, not after it.
  const named = level === "off" || level === "reads" || !headless || neverBypass(req.toolName, input) ? titleOf(req.key) : undefined;
  // rule 311: on "reads" only what looks at something and changes nothing is answered; judged by its words and by what stands there
  const looks = level === "reads" && headless && (await (await import("./onlyReads")).looksOnly(req.toolName, input, req.cwd || process.cwd()).catch(() => false));
  const bypass = bypassAnswer(level, headless, req.toolName, input, looks);
  if (bypass?.held) req.summary = `${req.summary} (asked even with Bypass permissions on: it ${bypass.held})`.slice(0, 600);
  if (!bypass?.allow) req.session = await named;
  // approved after it timed out (rule 86): the session was told to carry on, and this is it asking again
  const turn = a.jobId ? (await (await import("./sessionActions")).listJobs().catch(() => [])).find((j) => j.id === a.jobId) : undefined;
  const settled = await mutate((all) => {
    const g = headless ? all.find((x) => grantStands(x, turn, Date.now()) && sameAsk(x, req)) : undefined;
    if (g) {
      g.grantUntil = undefined; // once
      req.status = "allowed";
      req.decidedAt = Date.now();
      req.decidedBy = g.revivedBy ? `${g.revivedBy}, approved after it timed out` : "approved after it timed out";
    } else if (bypass?.allow) {
      req.status = "allowed";
      req.decidedAt = Date.now();
      req.decidedBy = looks ? "it only reads (this machine's setting)" : "Bypass permissions (this machine's setting)";
    }
    all.push(req);
    return req.status !== "pending";
  });
  if (settled) return { id: req.id, waitMs };
  // rule 311: would the mildest level have answered it? Said on the card when nobody answers; the hook doesn't wait for this
  if (level === "off" && headless) {
    void (async () => {
      if (await (await import("./onlyReads")).looksOnly(req.toolName, input, req.cwd || process.cwd()))
        await mutate((all) => {
          const x = all.find((y) => y.id === req.id);
          if (x) x.looks = true;
        });
    })().catch(() => {});
  }
  if (settings.telegram.permissions) {
    const where = path.basename(req.cwd) || req.cwd;
    // rule 197: the prompt is on the Board, so the Inbox's own notification tells the phone (pushed)
    void sendTelegram(`🔐 Permission needed on ${req.hostLabel} (${where}):\n${req.summary}\n\nAnswer in ${productName()} (Fleet or any page) within ${Math.round(waitMs / 1000)}s.`, { pushed: true }).catch(() => false);
  }
  return { id: req.id, waitMs };
}

/** What a session is called here, when that is known within a second. */
async function titleOf(key: string): Promise<string | undefined> {
  const { sessionsSnapshot } = await import("./sessions");
  const found = sessionsSnapshot().then((s) => s.sessions.find((x) => x.key === key)?.title, () => undefined);
  const title = await Promise.race([found, new Promise<undefined>((r) => setTimeout(() => r(undefined), 1_000))]);
  return title?.replace(/\s+/g, " ").trim().slice(0, 120) || undefined;
}

const askPrint = (tool: string, input: Record<string, unknown>) => createHash("sha256").update(askText(tool, input)).digest("hex").slice(0, 32);
/** What was asked for, as a fingerprint of all of it. One recorded by an older version, whose stored input was clipped, is like no other. */
function askOf(r: PermissionRequest): string {
  if (r.ask) return r.ask;
  try {
    return askPrint(r.toolName, JSON.parse(r.input) as Record<string, unknown>);
  } catch {
    return `unknown:${r.id}`;
  }
}
/** The same tool asked for the same thing, by the same session or in the same folder. */
function sameAsk(a: PermissionRequest, b: PermissionRequest): boolean {
  return a.toolName === b.toolName && askOf(a) === askOf(b) && (a.sessionId === b.sessionId || (Boolean(a.cwd) && a.cwd.toLowerCase() === b.cwd.toLowerCase()));
}

const MISSED_KEEP_MS = 48 * 3600e3;
const GRANT_MS = 60 * 60_000;
/** Waits for the owner still, or was approved and not used yet: not to be pushed out of the list by steps that were answered by a setting. */
function stillWanted(all: PermissionRequest[], r: PermissionRequest, i: number, now: number): boolean {
  if (r.status === "pending" || grantOpen(r, now)) return true;
  return r.status === "expired" && Boolean(r.headless) && !r.revivedAt && !r.forgotAt && now - r.createdAt <= MISSED_KEEP_MS && !all.slice(i + 1).some((x) => sameAsk(x, r));
}
/**
 * Requests one of the app's own runs made that nobody answered in time (rule 86). The run was refused that
 * step and went on or stopped; the owner can still say yes, and the session is told to carry on.
 * The newest per session and ask; not once the session got the same ask answered later.
 */
export async function missedLocal(): Promise<PermissionRequest[]> {
  const now = Date.now();
  const all = await readAll();
  const out: PermissionRequest[] = [];
  for (let i = all.length - 1; i >= 0; i--) {
    const r = all[i];
    const expired = r.status === "expired" || (r.status === "pending" && r.expiresAt <= now);
    if (!expired || !r.headless || r.revivedAt || r.forgotAt || now - r.createdAt > MISSED_KEEP_MS) continue;
    if (all.slice(i + 1).some((x) => sameAsk(x, r))) continue; // asked again since: that one counts
    out.push({ ...r, status: "expired", full: r.full ?? fullOf(r) });
  }
  return out.reverse();
}

/** Say yes to a missed request: the same ask from that session is allowed once in the next hour. */
export async function reviveLocal(id: string, by?: string): Promise<PermissionRequest> {
  const r = await mutate((all) => {
    const x = all.find((y) => y.id === id);
    if (!x) return { err: "That request isn't on this machine." };
    if (x.status !== "expired" || !x.headless) return { err: x.status === "pending" ? "It is still waiting: answer it with Allow or Deny." : "That request was already answered." };
    if (x.revivedAt) return { err: "Already approved; the session was told to carry on." };
    x.revivedAt = Date.now();
    x.revivedBy = by;
    x.grantUntil = Date.now() + GRANT_MS;
    return { ok: { ...x } };
  });
  if ("err" in r) throw Object.assign(new Error(r.err), { status: 409 });
  return r.ok;
}

/** Take a missed request off the list. Nothing else changes. */
export async function forgetLocal(id: string): Promise<PermissionRequest> {
  const r = await mutate((all) => {
    const x = all.find((y) => y.id === id);
    if (!x) return { err: "That request isn't on this machine." };
    x.forgotAt = Date.now();
    x.grantUntil = undefined;
    return { ok: { ...x } };
  });
  if ("err" in r) throw Object.assign(new Error(r.err), { status: 409 });
  return r.ok;
}

/** What the session is told when the owner approves steps it was refused earlier: one message for all of them (rule 310). */
export function revivePrompt(...list: PermissionRequest[]): string {
  return reviveWords(list.map((r) => ({ tool: r.toolName, ask: fullAsk(r), at: r.createdAt })), Date.now());
}

/** The step in full for a card, of a request an older version recorded. */
function fullOf(r: PermissionRequest): string | undefined {
  try {
    return askWhole(r.toolName, JSON.parse(r.input) as Record<string, unknown>, r.summary);
  } catch {
    return `${r.input}\n… (the end of it wasn't kept)`;
  }
}

/** The step in full: only the very same ask is allowed, and the summary leaves off the end of a long command. */
function fullAsk(r: PermissionRequest): string {
  try {
    return askTold(r.toolName, JSON.parse(r.input) as Record<string, unknown>) || r.summary;
  } catch {
    return `${r.summary} (exactly as you asked it then)`;
  }
}

/** Claude Code's PermissionRequest hook output for a decided request. */
export function hookOutput(r: PermissionRequest): unknown {
  if (r.status === "allowed") {
    return {
      hookSpecificOutput: {
        hookEventName: "PermissionRequest",
        decision: { behavior: "allow", ...(r.always && r.suggestions ? { updatedPermissions: r.suggestions } : {}) },
      },
    };
  }
  if (r.status === "denied") {
    return {
      hookSpecificOutput: {
        hookEventName: "PermissionRequest",
        decision: { behavior: "deny", message: r.message || `Denied from ${productName()}${r.decidedBy ? ` (${r.decidedBy})` : ""}.` },
      },
    };
  }
  return null;
}

/** The hook long-polls this: returns as soon as it's decided, or after `maxMs`. */
export async function waitForDecision(id: string, maxMs = 25_000): Promise<{ status: PermissionStatus; output: unknown } | null> {
  const until = Date.now() + maxMs;
  for (;;) {
    const r = (await readAll()).find((x) => x.id === id);
    if (!r) return null;
    const expired = r.status === "pending" && r.expiresAt <= Date.now();
    if (expired) await mutate(() => undefined); // marks it expired
    const status: PermissionStatus = expired ? "expired" : r.status;
    if (status !== "pending" || Date.now() >= until) return { status, output: status === "pending" ? null : hookOutput({ ...r, status }) };
    await new Promise((res) => setTimeout(res, 400));
  }
}

/** Requests on this machine still waiting for an answer. */
export async function pendingLocal(): Promise<PermissionRequest[]> {
  const now = Date.now();
  return (await readAll()).filter((r) => r.status === "pending" && r.expiresAt > now).map((r) => ({ ...r, leftMs: r.expiresAt - now }));
}

/** Answer a request on this machine. */
export async function decideLocal(id: string, behavior: "allow" | "deny", opts: { always?: boolean; message?: string; by?: string } = {}): Promise<PermissionRequest> {
  const r = await mutate((all) => {
    const x = all.find((y) => y.id === id);
    if (!x) return { err: "That request isn't on this machine." };
    if (x.status !== "pending") return { err: x.status === "expired" ? "Too late - it already went back to the terminal (or was denied)." : `Already ${x.status}.` };
    x.status = behavior === "allow" ? "allowed" : "denied";
    x.decidedAt = Date.now();
    x.decidedBy = opts.by;
    x.always = behavior === "allow" && Boolean(opts.always);
    x.message = opts.message?.slice(0, 300);
    return { ok: { ...x } };
  });
  if ("err" in r) throw Object.assign(new Error(r.err), { status: 409 });
  return r.ok;
}

/** A request on that machine is being answered (called before and after): neither the short memory nor its last answer (rule 265) may show it again. */
async function changedOn(host: string): Promise<void> {
  fleetCache = null;
  if (host) (await import("./fleetAsk")).forgetAnswers(host);
}

let fleetCache: { at: number; items: PermissionRequest[]; unreachable: string[]; missed: PermissionRequest[] } | null = null;
/** Waiting requests on every machine reachable over the LAN (this one included). */
export async function pendingFleet(): Promise<{ items: PermissionRequest[]; unreachable: string[]; missed: PermissionRequest[] }> {
  if (fleetCache && Date.now() - fleetCache.at < 1_500) return fleetCache;
  const st = await clusterStatus().catch(() => null);
  const others = (st?.nodes ?? []).filter((n) => !n.self && n.online);
  const unreachable: string[] = [];
  // rule 265: a machine that is slow to answer is shown with its last answer (it runs out by itself, see expiresAt)
  const { askMachines } = await import("./fleetAsk");
  const got = await askMachines<{ items: PermissionRequest[]; missed?: PermissionRequest[] }>("/peer/permissions", others, { waitMs: 900, timeoutMs: 1_500, keepMs: 90_000 });
  const remote = got.map((a) => {
    if (a.error instanceof PeerUnavailable) unreachable.push(a.label);
    return { items: onThisClock(a.value?.items ?? [], Date.now() - (a.old ?? 0)).filter((r) => !a.old || r.expiresAt > Date.now()), missed: a.value?.missed ?? [] };
  });
  const items = [...(await pendingLocal()), ...remote.flatMap((r) => r.items)].sort((a, b) => a.createdAt - b.createdAt);
  const missed = [...(await missedLocal()), ...remote.flatMap((r) => r.missed)].sort((a, b) => b.createdAt - a.createdAt).slice(0, 40);
  fleetCache = { at: Date.now(), items, unreachable, missed };
  return fleetCache;
}

/** Approve a missed request on any machine, or take it off the list ("forget"). The caller then tells the session to carry on. */
export async function reviveFleet(host: string, id: string, what: "revive" | "forget" = "revive", byName?: string): Promise<PermissionRequest> {
  await changedOn(host);
  const cfg = await readConfig().catch(() => null);
  const by = byName || cfg?.label || me();
  if (!host || host === me()) return what === "forget" ? forgetLocal(id) : reviveLocal(id, by);
  const { logRemote } = await import("./remoteLog");
  const entry = { id: `perm-${id.slice(0, 60)}`, dir: "out" as const, host, from: me(), fromLabel: by, kind: "permission" as const, via: "lan" as const };
  try {
    const r = await peerFetch<{ request: PermissionRequest }>(host, "/peer/permission", { body: { id, behavior: what, by }, timeoutMs: 5_000 }).finally(() => changedOn(host));
    const q = r.request;
    await logRemote({ ...entry, hostLabel: q.hostLabel, what: `${what === "forget" ? "dismissed a missed request" : "approved after it timed out"} ${q.toolName}: ${q.summary.slice(0, 80)}`, outcome: "accepted" });
    return q;
  } catch (e) {
    await logRemote({ ...entry, what: `${what} a missed permission request`, outcome: "refused", reason: (e as Error).message });
    throw e;
  }
}

/** Answer a request on any machine (over the LAN for other machines). */
export async function decideFleet(host: string, id: string, behavior: "allow" | "deny", opts: { always?: boolean; message?: string } = {}): Promise<PermissionRequest> {
  await changedOn(host);
  const cfg = await readConfig().catch(() => null);
  const by = cfg?.label || me();
  if (!host || host === me()) return decideLocal(id, behavior, { ...opts, by });
  const { logRemote } = await import("./remoteLog");
  const entry = { id: `perm-${id.slice(0, 60)}`, dir: "out" as const, host, from: me(), fromLabel: by, kind: "permission" as const, via: "lan" as const };
  try {
    const r = await peerFetch<{ request: PermissionRequest }>(host, "/peer/permission", { body: { id, behavior, ...opts, by }, timeoutMs: 5_000 }).finally(() => changedOn(host));
    const q = r.request;
    await logRemote({ ...entry, hostLabel: q.hostLabel, what: `${behavior}${opts.always ? " (always)" : ""} ${q.toolName}: ${q.summary.slice(0, 80)}`, outcome: "accepted" });
    return q;
  } catch (e) {
    await logRemote({ ...entry, what: `${behavior} a permission request`, outcome: "refused", reason: (e as Error).message });
    throw e;
  }
}
