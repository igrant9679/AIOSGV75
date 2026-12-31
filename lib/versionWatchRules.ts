/**
 * A page open in a browser outlives the build it was loaded from (rule 90). While a machine builds an update
 * in place, the files its running server and its open pages still need are replaced under them: a page that
 * hasn't been opened yet may not open, and after the restart an old page asks for files that are gone.
 * Each page therefore asks which build is running (a machine: GET /api/build; the web front, which serves its
 * own build of the pages: GET /_front/api/build) and this file decides what to say and when to reload.
 * Pure and client-safe: scripts/test-version-watch.mjs.
 */

export interface BuildPoint {
  /** the build this machine's server process is serving; startedAt is when that process started */
  running?: { commit?: string; builtAt?: number; startedAt?: number } | null;
  /** the build on disk: differs from running between a build and the restart that follows it */
  disk?: { commit?: string; builtAt?: number } | null;
  /** the update script's own report (data/update-status.json) */
  update?: { state?: string; step?: string; at?: number } | null;
}

export type VersionSay =
  | { kind: "none" }
  /** updating: the update script is at work; pending: built, not restarted; restarting: no answer right after either; down: no answer */
  | { kind: "updating" | "pending" | "restarting" | "down"; text: string }
  /** the web front's sign-in (seven days) ran out while the page was open: nothing on it can load or be pressed any more */
  | { kind: "signedOut"; text: string }
  /** a different build is being served than the one this page came from; key names it, so a page reloads once for it */
  | { kind: "reload"; text: string; key: string };

/** Rule 258. Said, never acted on by itself: what is on the page can still be read. */
export const SIGNED_OUT: VersionSay = { kind: "signedOut", text: "Your sign-in to the web front ran out. Sign in again and you come back to this page." };

/** an update report older than this is a script that died, not an update */
export const UPDATE_FRESH_MS = 30 * 60_000;
/** one missed answer is a blip; this many in a row is said */
export const MISSES_BEFORE_DOWN = 2;

const buildKey = (p: BuildPoint | null): string => `${p?.running?.commit ?? ""}:${p?.running?.builtAt ?? 0}`;

/** who the page asked: the machine it is open at, or the hosted web front, whose pages are its own build */
export type Where = "machine" | "front";

/**
 * The web front is redeployed on every push, and a page open there is left with the old build's files just the
 * same. It has no update script and no build on disk to wait for: one process is replaced by another, so the
 * only things to say are "a new version is running" and "no answer".
 */
function frontSay(first: BuildPoint | null, now: BuildPoint | null, misses: number): VersionSay {
  if (!now) {
    if (misses < MISSES_BEFORE_DOWN) return { kind: "none" };
    return { kind: "down", text: "The web front isn't answering. Check your connection; if the front is restarting, this page carries on by itself when it is back." };
  }
  const a = first?.running;
  const b = now.running;
  if (a?.startedAt && b?.startedAt && a.startedAt !== b.startedAt && buildKey(first) !== buildKey(now)) {
    return { kind: "reload", text: "A new version of Daedalus is running on the web front. Reload to use it.", key: buildKey(now) };
  }
  return { kind: "none" };
}

/**
 * first: what this page saw when it loaded; now: the newest answer (null = no answer); misses: answers missed in a row;
 * was: what was being said a moment ago; where: who was asked.
 */
export function versionSay(first: BuildPoint | null, now: BuildPoint | null, misses: number, nowMs: number, was: VersionSay["kind"] = "none", where: Where = "machine"): VersionSay {
  if (where === "front") return frontSay(first, now, misses);
  if (!now) {
    // In the middle of an update the first missed answer IS the restart. Without this the notice vanished at
    // that moment and the page went back to asking slowly, so it reloaded up to 20 s late (the first real test).
    if (was === "updating" || was === "pending" || was === "restarting") return { kind: "restarting", text: "Daedalus is restarting on this machine. This page reloads by itself when it is back." };
    if (misses < MISSES_BEFORE_DOWN) return { kind: "none" };
    return { kind: "down", text: "Daedalus isn't answering on this machine. If it is restarting or updating, this page reloads by itself when it is back." };
  }
  // A new process serving a different build. Never judged from a build without a start time: that is the
  // stamp on disk standing in for the running build, and it changes BEFORE the restart.
  const a = first?.running;
  const b = now.running;
  if (a?.startedAt && b?.startedAt && a.startedAt !== b.startedAt && buildKey(first) !== buildKey(now)) {
    return { kind: "reload", text: "A new version of Daedalus is running on this machine. Reload to use it.", key: buildKey(now) };
  }
  const u = now.update;
  if (u?.state === "running" && nowMs - (u.at ?? 0) < UPDATE_FRESH_MS) {
    return { kind: "updating", text: `This machine is updating Daedalus${u.step ? ` (${u.step})` : ""}. Pages you haven't opened yet may not open for a few minutes; this page reloads by itself when the new version is up.` };
  }
  if (now.disk?.builtAt && b?.builtAt && now.disk.builtAt !== b.builtAt) {
    return { kind: "pending", text: "A newer build is waiting on this machine and starts when Daedalus next restarts. Until then some pages may not open; this page reloads by itself afterwards." };
  }
  // A build removes the stamp on disk first and writes it again last: no stamp under a running server = a build
  // is at work (one started by hand has no update report), or one failed.
  if (now.disk === null && b?.builtAt) {
    return { kind: "pending", text: "Daedalus is being built on this machine. Until it restarts some pages may not open; this page reloads by itself afterwards." };
  }
  return { kind: "none" };
}

/**
 * What a request fails with while this machine builds an update in place: code that wasn't loaded yet can't be,
 * because its file was replaced ("Failed to load chunk server/chunks/…", "…client reference manifest… does not
 * exist"; in a webpack build, every machine's since rule 239, "Cannot find module './chunks/…'"). Another machine that asked gets that sentence verbatim, which says nothing to the owner. Null when the
 * message is about something else.
 */
export function midUpdateError(message: unknown, atWork = true): string | null {
  const m = typeof message === "string" ? message : "";
  if (!/Failed to load chunk|client reference manifest|Cannot find module '(?:[^']*[\\/]\.next[\\/]|(?:\.{1,2}\/)*chunks\/)/i.test(m)) return null;
  // rule 127: with no update at work, the build was left half-replaced by one that died ("a few minutes" lasted 8 hours)
  if (!atWork)
    return "That machine's Daedalus build was left incomplete by an update that didn't finish, so it can't answer this. It repairs itself with an update within minutes (or press Update in Fleet → Versions).";
  return "That machine is in the middle of updating Daedalus and can't answer this for a few minutes. Try again shortly.";
}

/** Rule 327: an answer whose reason is the loader's own sentence (a build made by hand, an older version there) says it in words. */
export function inWords<T>(answer: T): T {
  const busy = midUpdateError((answer as { error?: unknown } | null)?.error);
  return busy ? { ...answer, error: busy } : answer;
}

/** What a browser says when a page asks for a file that an update or a redeploy has replaced. */
const STALE_FILE = /ChunkLoadError|Loading (CSS )?chunk [\w-]+ failed|Failed to load chunk|dynamically imported module|Importing a module script failed|client reference manifest|Failed to find Server Action/i;
export const staleFileError = (message: unknown): boolean => typeof message === "string" && STALE_FILE.test(message);

export type CrashSay =
  /** the page broke because Daedalus changed under it, or may have: load it again, now */
  | { kind: "reload"; text: string; key: string }
  /** loading it again now would fail the same way: say why, keep asking, reload when it changes */
  | { kind: "wait"; text: string }
  /** nothing changed under the page: a fault of its own. Show it, with Try again and Reload. */
  | { kind: "stay" };

/** a second automatic reload for the same build within this long would be a loop, not a recovery */
export const CRASH_RELOAD_GAP_MS = 60_000;

/**
 * A page has crashed into its error screen (app/error.tsx, app/global-error.tsx). Without this it sat there
 * until someone pressed Reload: the owner found a window on "This page couldn't load" after a morning of
 * updates (2026-12-06), because the watcher that would have reloaded it is part of what crashed.
 * first: the build the page came from, when the watcher had learned it; now: the newest answer; last: the
 * automatic reload this tab last made after a crash.
 */
export function crashSay(o: { message: unknown; first: BuildPoint | null; now: BuildPoint | null; misses: number; nowMs: number; last: { key: string; at: number } | null; where: Where; /** this error screen was just saying "wait" */ waited?: boolean }): CrashSay {
  const what = o.where === "front" ? "The web front" : "Daedalus on this machine";
  if (!o.now) {
    // one missed answer straight after a crash is already telling: the server is restarting more often than not
    if (o.misses < 1) return { kind: "stay" };
    return { kind: "wait", text: `${what} isn't answering. If it is restarting or updating, this page reloads by itself when it is back.` };
  }
  if (o.where === "machine") {
    const u = o.now.update;
    const b = o.now.running;
    const building = (u?.state === "running" && o.nowMs - (u.at ?? 0) < UPDATE_FRESH_MS) || (!!b?.builtAt && (o.now.disk === null || (!!o.now.disk?.builtAt && o.now.disk.builtAt !== b.builtAt)));
    if (building) return { kind: "wait", text: "Daedalus is being updated on this machine, which is why this page couldn't load. It reloads by itself when the new version is up." };
  }
  const key = buildKey(o.now);
  const looping = !!o.last && o.last.key === key && o.nowMs - o.last.at < CRASH_RELOAD_GAP_MS;
  const a = o.first?.running;
  const b = o.now.running;
  // a different build, or the same one started again, since this page loaded
  const changed = !!a && !!b && (buildKey(o.first) !== key || (!!a.startedAt && !!b.startedAt && a.startedAt !== b.startedAt));
  // after a wait, whatever it was waiting for is over: that is the moment to load the page again
  if ((changed || o.waited || staleFileError(o.message)) && !looping) return { kind: "reload", text: "Daedalus was updated while this page was open. Loading the new version…", key };
  return { kind: "stay" };
}

/** Reload by itself? Not while the person is typing or a note is still being saved (rule 319), and only once for a build. */
export function mayReload(say: VersionSay, o: { lastInputAt: number; inField: boolean; unsaved?: number; reloadedFor: string | null; nowMs: number }): boolean {
  if (say.kind !== "reload" || o.unsaved) return false;
  if (o.reloadedFor === say.key) return false;
  if (o.inField && o.nowMs - o.lastInputAt < 10 * 60_000) return false;
  return true;
}
