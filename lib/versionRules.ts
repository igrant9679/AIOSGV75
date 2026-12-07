import type { BuildInfo } from "./selfUpdate";

/**
 * Fleet → Versions, the parts that only decide (pure, no I/O; scripts/test-versions.mjs):
 * what counts as "nothing to install", what is kept of another machine's build stamp, and the
 * rules of "Update when it's back on" (lib/updateWaits.ts, rule 88 in AGENTS.md).
 */

const COMMIT_RE = /^[0-9a-f]{7,40}$/;
const BRANCH_RE = /^[\w./-]{1,100}$/;
const HOST_RE = /^[\w.-]{1,80}$/;
const JOB_RE = /^sj-[\w-]+$/;
const FILE_RE = /^[\w ./@()+,[\]-]{1,120}$/;

/** Files under these change nothing a machine runs: a machine behind only by them has nothing to install. */
export const DOCS_ONLY_RE = /^docs\//;
export const docsOnly = (files: string[]) => files.length > 0 && files.every((f) => DOCS_ONLY_RE.test(f));

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\r\n<>]/g, " ").trim().slice(0, max) : "");

/** A build stamp from another machine's summary: only what fits is kept. */
export function cleanBuild(b: unknown): BuildInfo | undefined {
  const x = b as Partial<BuildInfo> | null;
  if (!x || typeof x.commit !== "string" || !COMMIT_RE.test(x.commit)) return undefined;
  const files = Array.isArray(x.dirtyFiles) ? x.dirtyFiles.filter((f): f is string => typeof f === "string" && FILE_RE.test(f) && !f.includes("..")).slice(0, 8) : [];
  return {
    commit: x.commit,
    short: x.commit.slice(0, 7),
    subject: text(x.subject, 160),
    at: typeof x.at === "number" ? x.at : 0,
    branch: typeof x.branch === "string" && BRANCH_RE.test(x.branch) ? x.branch : "",
    ...(x.dirty ? { dirty: true } : {}),
    ...(files.length ? { dirtyFiles: files, dirtyCount: typeof x.dirtyCount === "number" && x.dirtyCount >= files.length ? Math.min(x.dirtyCount, 9999) : files.length } : {}),
    builtAt: typeof x.builtAt === "number" ? x.builtAt : 0,
  };
}

// ─── "Update when it's back on" ───

export interface UpdateWait {
  v: 1;
  host: string;
  label: string;
  at: number;
  /** the machine the owner asked on */
  by: string;
  byLabel: string;
  /** the update request that was sent when the machine came back, and by which machine */
  jobId?: string;
  sentBy?: string;
  lastTry?: number;
  lastError?: string;
}

export const WAIT_MAX_AGE_MS = 30 * 24 * 60 * 60_000;
export const WAIT_RETRY_MS = 10 * 60_000;
/** a request sent by a machine that no longer looks after waits: given up on after this long */
export const WAIT_ORPHAN_MS = 45 * 60_000;

/** A wait file another machine wrote (or OneDrive half-synced): only what fits is kept. */
export function cleanWait(raw: unknown): UpdateWait | null {
  const x = raw as Partial<UpdateWait> | null;
  if (!x || typeof x.host !== "string" || !HOST_RE.test(x.host) || typeof x.at !== "number" || typeof x.by !== "string" || !HOST_RE.test(x.by)) return null;
  return {
    v: 1,
    host: x.host,
    label: text(x.label, 60) || x.host,
    at: x.at,
    by: x.by,
    byLabel: text(x.byLabel, 60) || x.by,
    ...(typeof x.jobId === "string" && JOB_RE.test(x.jobId) && typeof x.sentBy === "string" && HOST_RE.test(x.sentBy) ? { jobId: x.jobId, sentBy: x.sentBy } : {}),
    ...(typeof x.lastTry === "number" ? { lastTry: x.lastTry } : {}),
    ...(text(x.lastError, 300) ? { lastError: text(x.lastError, 300) } : {}),
  };
}

/**
 * Does this machine look after that wait right now? ONE machine sends, so a machine isn't asked twice:
 * the group's master; or the machine that was asked, when there is no master or the master is the
 * machine being waited for. A machine on its own looks after its own.
 */
export function looksAfter(w: Pick<UpdateWait, "host" | "by">, self: string, master: string | null, groupOn: boolean): boolean {
  if (w.host === self) return false;
  if (!groupOn) return true;
  if (master === self) return true;
  return w.by === self && (!master || master === w.host);
}

/** What to do with one wait, given what is known about its machine. */
export function nextStep(
  w: UpdateWait,
  now: number,
  seen: { online: boolean; upToDate: boolean; job?: { status: string; error?: string } | null; self: string },
): { do: "leave" | "end" | "send" | "retry-later"; why?: string } {
  if (seen.upToDate) return { do: "end", why: "It is up to date." };
  if (w.jobId) {
    if (w.sentBy === seen.self) {
      const st = seen.job?.status;
      if (st === "done") return { do: "end", why: "Updated." };
      if (st === "queued" || st === "sent" || st === "running") return { do: "leave" };
      return { do: "retry-later", why: seen.job?.error || "The update request got no answer." };
    }
    // another machine sent it; if that machine has gone quiet, take over
    if (now - (w.lastTry ?? w.at) < WAIT_ORPHAN_MS) return { do: "leave" };
    return { do: "retry-later", why: "The update request got no answer." };
  }
  if (!seen.online) return { do: "leave" };
  if (w.lastTry && now - w.lastTry < WAIT_RETRY_MS) return { do: "leave" };
  return { do: "send" };
}

/** the owed machine updates itself no sooner than this after the note (the direct request gets its chance first) */
export const SELF_PULL_AFTER_MS = 2 * 60_000;
/** and tries again no sooner than this after its own try */
export const SELF_PULL_EVERY_MS = 20 * 60_000;

/**
 * The machine that is owed an update, looking at its own note (rule 102). Idris-2, 2026-12-07: too busy to answer
 * a request in 10 seconds over the LAN or the web front, while OneDrive took 18-30 minutes to carry one, so every
 * update expired. The note doesn't expire, so the machine starts the update itself once it sees it.
 */
export function selfPullStep(
  w: Pick<UpdateWait, "at"> | null,
  s: { now: number; serving?: string; origin?: string; allowed: boolean; updating: boolean; lastTry?: number },
): { do: "leave" | "start" | "done"; why?: string } {
  if (!w) return { do: "leave" };
  if (s.serving && s.origin && s.serving === s.origin) return { do: "done", why: "Already on the newest version." };
  if (!s.allowed) return { do: "leave", why: "This machine doesn't take updates from other machines." };
  if (s.updating) return { do: "leave", why: "An update is already under way here." };
  if (!s.origin) return { do: "leave", why: "GitHub's newest version isn't known here yet." };
  if (s.now - w.at < SELF_PULL_AFTER_MS) return { do: "leave" };
  if (s.lastTry && s.now - s.lastTry < SELF_PULL_EVERY_MS) return { do: "leave" };
  return { do: "start" };
}

/**
 * What Fleet → Versions says about an update that is under way (pure). "Sent" alone hid a 39-minute wait on
 * Idris-2 (2026-12-06): the request went by the vault and OneDrive took that long to carry it; and a busy 16 GB
 * machine builds for ten minutes, which looked stuck.
 */
export function liveUpdateText(j: { status: string; reply?: string; via?: string; createdAt: number; startedAt?: number; steps: string[] }, now: number): { text: string; slow?: string } {
  const mins = (ms: number) => Math.max(1, Math.round(ms / 60_000));
  if (j.status === "sent" || j.status === "queued") {
    if (j.via === "vault")
      return {
        text: `Sent through the vault ${mins(now - j.createdAt)} min ago: it starts when OneDrive delivers it, or as soon as the home network reaches that machine (tried every 2 minutes)`,
        slow: now - j.createdAt > 20 * 60_000 ? "OneDrive is slow to deliver here. If the request expires, the machine still updates itself once it sees it is owed one" : undefined,
      };
    return { text: j.status === "sent" ? "Sent: waiting for it to answer" : "Queued" };
  }
  const text = j.reply ?? "Starting";
  const last = j.steps.at(-1) ?? "";
  const m = last.match(/^(\d\d):(\d\d):(\d\d) Building/);
  if (m) {
    const at = new Date(now);
    at.setHours(Number(m[1]), Number(m[2]), Number(m[3]), 0);
    let took = now - at.getTime();
    if (took < 0) took += 86_400_000;
    if (took > 30 * 60_000) return { text, slow: `building for ${mins(took)} min: longer than usual; it gives up and keeps the old version after 45 minutes without progress` };
    if (took > 8 * 60_000) return { text, slow: `building for ${mins(took)} min: a busy machine builds slowly` };
  }
  if (/^Waiting for /.test(text) && j.startedAt && now - j.startedAt > 10 * 60_000) return { text, slow: `waiting ${mins(now - j.startedAt)} min so far (it gives up after 6 hours)` };
  return { text };
}
