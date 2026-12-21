/**
 * Rule 194: the files a machine needs to start, restart and update Daedalus are put back from git when they go
 * missing. Pure (no imports), tested by scripts/test-startup-files.mjs; lib/startupFiles.ts does the work.
 *
 * Found 2026-12-21: server.cmd and watchdog.ps1 vanished from Legion7's install between one evening's update and the
 * next morning (no session, update or Daedalus code removed them; antivirus is the likely cause). The server kept
 * running until it hung, then the reboot started nothing, because the sign-in start and the watchdog both run
 * server.cmd. Legion7 is the master and Work home, so the fleet's duties went to the backup until the owner found it.
 */

/** Every install has these from git: what starts the server, keeps it running, stops it, and updates it. */
export const STARTUP_FILES = [
  "server.cmd",
  "watchdog.ps1",
  "launch.cmd",
  "stop.cmd",
  "update.cmd",
  "update.sh",
  "install.cmd",
  "install.ps1",
  "install.sh",
  "install-watchdog.cmd",
  "scripts/self-update.ps1",
  "scripts/self-update.sh",
] as const;

/** How often the scheduler instance looks. */
export const CHECK_EVERY_MS = 5 * 60_000;
/** A file put back this many times within GIVE_UP_WINDOW_MS is left missing and said: something keeps removing it. */
export const GIVE_UP_AFTER = 3;
export const GIVE_UP_WINDOW_MS = 24 * 3600_000;
/** How long Health keeps saying a file was put back. */
export const RECENT_MS = 24 * 3600_000;
const KEEP_MS = 7 * 24 * 3600_000;
const KEEP_MAX = 50;

export interface Restore {
  file: string;
  at: number;
  ok: boolean;
  error?: string;
}

export interface StartupState {
  checkedAt?: number;
  /** still missing after this check */
  missing?: string[];
  /** left missing because they keep disappearing */
  gaveUp?: string[];
  restores: Restore[];
  /** "not-git" = this install isn't a git checkout; anything else is git's own error */
  error?: string;
  /** the last situation the owner was told about (so the same news isn't sent every 5 minutes) */
  told?: string;
}

/** From `git ls-files --deleted -- <files>`: the startup files among the lines (Windows separators read as "/"). */
export function missingFrom(gitOut: string, files: readonly string[] = STARTUP_FILES): string[] {
  const want = new Set(files.map((f) => f.toLowerCase()));
  const seen = new Set<string>();
  for (const raw of gitOut.split(/\r?\n/)) {
    const f = raw.trim().replace(/\\/g, "/").replace(/^"(.*)"$/, "$1");
    if (f && want.has(f.toLowerCase())) seen.add(files.find((x) => x.toLowerCase() === f.toLowerCase())!);
  }
  return files.filter((f) => seen.has(f));
}

/** Which missing files to put back now, and which to leave because they were put back too often lately. */
export function restorePlan(missing: string[], restores: Restore[], now: number): { restore: string[]; gaveUp: string[] } {
  const restore: string[] = [];
  const gaveUp: string[] = [];
  for (const f of missing) {
    const times = restores.filter((r) => r.file === f && r.ok && now - r.at < GIVE_UP_WINDOW_MS).length;
    (times >= GIVE_UP_AFTER ? gaveUp : restore).push(f);
  }
  return { restore, gaveUp };
}

/** The restore history kept: a week, the newest KEEP_MAX. */
export function trimRestores(restores: Restore[], now: number): Restore[] {
  return restores.filter((r) => now - r.at < KEEP_MS).slice(-KEEP_MAX);
}

const list = (files: string[]) => (files.length <= 1 ? files.join("") : `${files.slice(0, -1).join(", ")} and ${files[files.length - 1]}`);
const clock = (at: number) => new Date(at).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });

const AV_FIX =
  "Look in Windows Security → Virus & threat protection → Protection history, and in your antivirus's own history or quarantine (Norton: Security → History, filter Quarantine; Malwarebytes: Detection History), for files from this folder. Restore them there and add this folder to its exclusions, or it will keep removing them.";

export type StartupLevel = "ok" | "warn" | "fail" | "skip";

/** The Health check. `folder` is the install folder, named in the fix. */
export function startupVerdict(s: StartupState | null, now: number, folder: string): { level: StartupLevel; detail: string; fix?: string } {
  if (!s?.checkedAt) return { level: "skip", detail: "Not checked yet (every 5 minutes)." };
  if (s.error === "not-git") return { level: "skip", detail: "This install isn't a git checkout, so missing files can't be put back from it." };
  if (s.error) return { level: "warn", detail: `Couldn't check the files Daedalus needs to start: ${s.error}`, fix: "Nothing, unless it keeps saying so: then open a terminal in the install folder and run git status." };
  const missing = s.missing ?? [];
  if (missing.length) {
    const gave = (s.gaveUp ?? []).filter((f) => missing.includes(f));
    const why = gave.length
      ? `${list(gave)} ${gave.length === 1 ? "keeps" : "keep"} disappearing (put back ${GIVE_UP_AFTER} times in 24 hours), so Daedalus stopped putting ${gave.length === 1 ? "it" : "them"} back.`
      : `Daedalus couldn't put ${missing.length === 1 ? "it" : "them"} back${s.restores.filter((r) => !r.ok).slice(-1)[0]?.error ? `: ${s.restores.filter((r) => !r.ok).slice(-1)[0].error}` : "."}`;
    return {
      level: "fail",
      detail: `${list(missing)} ${missing.length === 1 ? "is" : "are"} missing from ${folder}. Without ${missing.length === 1 ? "it" : "them"} Daedalus may not start after a restart or power cut, or update itself. ${why}`,
      fix: `${AV_FIX} Then put ${missing.length === 1 ? "it" : "them"} back: in a terminal in ${folder}, run git checkout -- ${missing.join(" ")}`,
    };
  }
  const recent = s.restores.filter((r) => r.ok && now - r.at < RECENT_MS);
  if (recent.length) {
    const files = [...new Set(recent.map((r) => r.file))];
    const last = Math.max(...recent.map((r) => r.at));
    return {
      level: "warn",
      detail: `${list(files)} went missing and Daedalus put ${files.length === 1 ? "it" : "them"} back from git (last at ${clock(last)}). Something removed ${files.length === 1 ? "it" : "them"}: usually antivirus quarantine.`,
      fix: AV_FIX,
    };
  }
  return { level: "ok", detail: `All ${STARTUP_FILES.length} files Daedalus needs to start, restart and update itself are in place.` };
}

/** What to tell the owner after a check, or null when nothing new happened. `key` goes into `told`. */
export function newsAfter(label: string, put: string[], failed: string[], gaveUp: string[], told: string | undefined): { key: string; text: string } | null {
  const key = [put.length ? `put:${put.join(",")}` : "", failed.length ? `failed:${failed.join(",")}` : "", gaveUp.length ? `gave:${gaveUp.join(",")}` : ""].filter(Boolean).join(";");
  if (!key) return null;
  // putting a file back is always news (it may have gone again); a lasting failure is said once
  if (!put.length && key === told) return null;
  const parts: string[] = [];
  if (put.length) parts.push(`${list(put)} had gone missing from Daedalus on ${label}; it put ${put.length === 1 ? "it" : "them"} back from git.`);
  if (failed.length) parts.push(`${list(failed)} ${failed.length === 1 ? "is" : "are"} missing on ${label} and couldn't be put back.`);
  if (gaveUp.length) parts.push(`${list(gaveUp)} ${gaveUp.length === 1 ? "keeps" : "keep"} disappearing on ${label}; Daedalus stopped putting ${gaveUp.length === 1 ? "it" : "them"} back.`);
  parts.push("Usually antivirus quarantine: check Windows Security's Protection history and your antivirus's history, restore the files and exclude the Daedalus folder.");
  return { key, text: parts.join(" ") };
}
