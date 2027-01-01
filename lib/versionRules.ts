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
    if (took > 30 * 60_000) return { text, slow: `building for ${mins(took)} min: longer than usual. A smaller machine stops its own build at 45 minutes and asks a bigger one for it; Stop update ends it now` };
    if (took > 8 * 60_000) return { text, slow: `building for ${mins(took)} min: a busy machine builds slowly` };
  }
  if (/^Waiting for /.test(text) && j.startedAt && now - j.startedAt > 10 * 60_000) return { text, slow: `waiting ${mins(now - j.startedAt)} min so far (it gives up after 6 hours)` };
  return { text };
}

/**
 * Rule 127: a build left damaged by an update that didn't finish. A build removes its stamp first and writes it last
 * (rule 90), so a server that serves a stamped build while no stamp is on disk and no update is at work is running
 * over a half-replaced build folder: every request that needs code it hadn't loaded fails. Sabine-1 sat like that for
 * eight hours (2026-12-09): its update died in the build, every request answered "in the middle of updating", and the
 * fix was already on GitHub. Pure: scripts/test-versions.mjs.
 */
/**
 * May an update at this step be stopped (Fleet → Versions → Stop update)? Only while it builds or waits for a build from
 * another machine: that is where the hours go (Idris-2, 2026-12-10: two hours of Turbopack in the page file, nothing
 * able to end it). Never while it gets the code (a git stopped mid-way can leave a lock), installs packages (a half
 * install isn't redone when the commit is the same), goes back a version, or restarts the server.
 */
export function stoppableStep(step: string | undefined): boolean {
  return step === "build" || step === "take";
}

/** An update that hasn't reported for this long is dead (the same limit the requester uses, UPDATE_STALL_MS). */
export const UPDATE_DEAD_MS = 45 * 60_000;
/** How long the damage must last before the machine repairs itself (a build by hand takes a few minutes). */
export const DAMAGE_REPAIR_AFTER_MS = 10 * 60_000;
/** Repair tries per GitHub commit, and the wait between them: a build that fails on a commit fails again. */
export const REPAIR_TRIES_PER_COMMIT = 2;
export const REPAIR_RETRY_MS = 6 * 60 * 60_000;

/** The longest an update may run with its script alive: past it, a reused process id must not keep it "at work". */
export const UPDATE_MAX_MS = 6 * 60 * 60_000;

/**
 * Is an update script at work here? `alive`: whether the process id in its report still runs (undefined when the
 * report has none: scripts before 9 Dec 2026). A build on a 6 GB machine runs past 45 minutes printing nothing, so
 * the report's age alone called Sabine-1's live build dead (2026-12-09), and rule 127 would have started a second
 * update on top of it. Alive = at work (up to UPDATE_MAX_MS); gone = dead at once; unknown = the report's age.
 */
export function updateAtWork(status: { state?: string; at?: number; startedAt?: number } | null | undefined, now: number, alive?: boolean): boolean {
  if (status?.state !== "running" || typeof status.at !== "number") return false;
  if (alive === false) return false;
  if (alive === true) return now - (status.startedAt ?? status.at) < UPDATE_MAX_MS;
  return now - status.at < UPDATE_DEAD_MS;
}

/** The longest scheduled work waits for an update on its machine: a script that hangs must not hold the day's schedules. */
export const UPDATE_HOLD_MS = 45 * 60_000;

/**
 * Should scheduled work wait for this machine's update (rule 166)? An update builds in place under the running
 * server, so code a run hasn't loaded yet may be gone from disk: on 14 Dec 2026 Legion7's update began at 07:59 and
 * the 08:00 briefing died with "Failed to load chunk". Its slot had been taken first, so it was lost for the day.
 * While the script is at work the schedule is left due and runs when the new server is up, a few minutes late.
 */
export function holdForUpdate(status: { state?: string; at?: number; startedAt?: number } | null | undefined, now: number, alive?: boolean): boolean {
  if (!updateAtWork(status, now, alive)) return false;
  return now - (status!.startedAt ?? status!.at!) < UPDATE_HOLD_MS;
}

/** Is the build this server runs over damaged? */
export function buildDamaged(s: { serving?: string; disk?: string | null; status?: { state?: string; at?: number; startedAt?: number } | null; now: number; alive?: boolean }): boolean {
  if (!s.serving || s.disk) return false;
  return !updateAtWork(s.status, s.now, s.alive);
}

export interface BuildRepair {
  /** first seen damaged */
  since: number;
  /** the GitHub commit the last repair tried, how many times, and when */
  commit?: string;
  tries?: number;
  lastAt?: number;
}

/** Start a repair update now, or why not. */
export function repairStep(
  r: BuildRepair | null,
  s: { now: number; origin?: string; allowed: boolean; updating: boolean },
): { do: "leave" | "start"; why: string } {
  if (!r) return { do: "leave", why: "" };
  if (s.updating) return { do: "leave", why: "An update is under way." };
  if (!s.allowed) return { do: "leave", why: "Updates from other machines are off here, so it doesn't repair itself: press Update." };
  if (!s.origin) return { do: "leave", why: "GitHub's newest version isn't known here yet." };
  if (s.now - r.since < DAMAGE_REPAIR_AFTER_MS) return { do: "leave", why: "It repairs itself if this lasts 10 minutes." };
  if (r.commit === s.origin) {
    if ((r.tries ?? 0) >= REPAIR_TRIES_PER_COMMIT) return { do: "leave", why: `Repairing on ${s.origin.slice(0, 7)} failed ${r.tries} times: it tries again when GitHub has a newer version.` };
    if (r.lastAt && s.now - r.lastAt < REPAIR_RETRY_MS) return { do: "leave", why: `The repair on ${s.origin.slice(0, 7)} didn't work: it tries once more ${Math.round((REPAIR_RETRY_MS - (s.now - r.lastAt)) / 3_600_000) || 1} h from the last try, or sooner if GitHub has a newer version.` };
  }
  return { do: "start", why: "" };
}

/** The damage another machine reports in its summary: only what fits is kept. */
export function cleanDamage(d: unknown): { since: number; note?: string } | undefined {
  const x = d as { since?: unknown; note?: unknown } | null;
  if (!x || typeof x.since !== "number" || !Number.isFinite(x.since)) return undefined;
  const note = text(x.note, 200);
  return { since: x.since, ...(note ? { note } : {}) };
}

/**
 * Rule 164: at most one release a day. A release is the newest commit on GitHub that changes
 * something a machine runs (not only documents). Says when it was and whether the next one waits.
 * Days are this machine's own calendar days.
 */
export function releaseNote(releaseAt: number | undefined, now: number): { text: string; held: boolean } | null {
  if (!releaseAt || !Number.isFinite(releaseAt) || releaseAt <= 0 || releaseAt > now + 60 * 60_000) return null;
  const day = (t: number) => {
    const d = new Date(t);
    return d.getFullYear() * 10_000 + (d.getMonth() + 1) * 100 + d.getDate();
  };
  const at = new Date(releaseAt);
  const time = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");
  if (day(releaseAt) === day(now)) return { text: `Last release: today at ${time}. One a day, unless you or a session on Autopilot puts another one live.`, held: true };
  const days = Math.max(1, Math.round((new Date(now).setHours(12, 0, 0, 0) - new Date(releaseAt).setHours(12, 0, 0, 0)) / 86_400_000));
  const when = days === 1 ? "yesterday" : `${days} days ago`;
  return { text: `Last release: ${when} at ${time}. Today's hasn't gone out.`, held: false };
}

/**
 * An update request that failed or went unanswered, for a machine that has since built a newer version by itself and
 * has nothing left to install (rule 102's owed update, a hand update): Versions says that instead of the old error, and
 * the rollout line no longer names it as not updated. The Board does the same (`supersededFailures`). 2026-12-18:
 * Idris-2's Update all request expired ("No answer … in 30 minutes"), it updated itself 25 minutes later, and every
 * other machine kept showing the red line under "up to date".
 */
export function updatedAnyway(
  job: { status?: string; createdAt?: number } | null | undefined,
  build: { short?: string; commit?: string; builtAt?: number } | null | undefined,
  behind: number | null | undefined,
): string | null {
  if (!job || (job.status !== "error" && job.status !== "expired") || typeof job.createdAt !== "number") return null;
  if (!build?.builtAt || build.builtAt <= job.createdAt || behind !== 0) return null;
  return `Updated to ${build.short ?? (build.commit ?? "").slice(0, 7)} by itself after this request got no answer.`;
}
