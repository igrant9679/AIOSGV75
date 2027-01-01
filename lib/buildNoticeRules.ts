import { addressOf } from "./mailRules";

/**
 * Rule 338: a failed build that has passed since takes its notice away. GitHub writes when a build fails and never when
 * the next one passes, so these notices stood in the Inbox for days after they had been solved. Here is what such an
 * email is about and what GitHub's own list of runs says of it; asking GitHub is lib/buildNotices.ts. Pure
 * (scripts/test-build-notices.mjs).
 */

export interface BuildNotice {
  /** owner/name */
  repo: string;
  /** the commit, as short as the subject has it */
  sha: string;
  /** a pull request's build */
  pr: boolean;
  /** "<workflow> - <branch or title>": either may have a " - " of its own, so it is only compared with names GitHub gives */
  rest: string;
}

const FROM = /^(?:notifications|noreply)@github\.com$/;
const REPLY = /^\s*(?:re|fw|fwd|aw|wg|tr)\s*:\s*/i;
const FAILED = /^\[(\w[\w-]{0,38}\/(?!\.{1,2}\])[\w.-]{1,100})\] (PR )?run failed(?: at startup)?: (.{1,400}) \(([0-9a-f]{7,40})\)$/i;

/** GitHub's "[owner/shop] Run failed: CI - main (1a2b3c4)", or null for any other email. */
export function buildNotice(from: string, subject: string): BuildNotice | null {
  if (!FROM.test(addressOf(from))) return null;
  let s = subject.replace(/\s+/g, " ").trim();
  for (let i = 0; i < 4 && REPLY.test(s); i++) s = s.replace(REPLY, "");
  const m = FAILED.exec(s);
  return m ? { repo: m[1], pr: !!m[2], rest: m[3].trim(), sha: m[4].toLowerCase() } : null;
}

/** A subject as the lists keep it. The commit stands at its very end, behind a pull request's title of any length. */
export const keptSubject = (from: string, subject: string) => subject.slice(0, buildNotice(from, subject) ? 500 : 200);

/** What is used of GitHub's answer about a run. */
export interface Run {
  id: number;
  name?: string | null;
  workflow_id: number;
  head_branch?: string | null;
  head_sha: string;
  event: string;
  conclusion?: string | null;
  run_number: number;
  run_attempt?: number;
  created_at: string;
  updated_at: string;
  html_url: string;
}
export interface Pull {
  number: number;
  merged_at?: string | null;
  closed_at?: string | null;
  html_url: string;
  head?: { ref?: string } | null;
}

/** `over`: nothing needs doing any more, since when and why. Otherwise it still stands, and `url` is the run that failed. */
export type BuildSays = { over: true; at: number; says: string; url: string } | { over: false; url: string };

const ofPull = (r: Run) => r.event.startsWith("pull_request");

const hasFailed = (r: Run) => r.conclusion === "failure" || r.conclusion === "startup_failure" || r.conclusion === "timed_out";

/**
 * The run the email is about, among those of its commit. One commit can be built on two branches, and for a change as well as at night: the
 * subject names the branch, and the email came when the run ended (`at`). Another one's repair says nothing of this one.
 */
export function runOf(n: BuildNotice, runs: Run[], at: number): Run | null {
  const same = runs.filter((r) => r.head_sha.toLowerCase().startsWith(n.sha) && ofPull(r) === n.pr);
  const named = same.filter((r) => !!r.name && n.rest.startsWith(`${r.name} - `));
  // "CI" and "CI - nightly" both begin "CI - nightly - main": the longer name is the one meant
  const longest = Math.max(0, ...named.map((r) => r.name!.length));
  const branch = n.pr ? [] : named.filter((r) => !!r.head_branch && n.rest === `${r.name} - ${r.head_branch}`);
  const list = branch.length ? branch : named.length ? named.filter((r) => r.name!.length === longest) : same.length === 1 ? same : [];
  // no branch of theirs is the one named, and there are several: which of them it was can't be said
  if (!n.pr && !branch.length && new Set(list.map((r) => r.head_branch)).size > 1) return null;
  const off = (r: Run) => Math.abs(Date.parse(r.updated_at) - at);
  const near = list.filter(hasFailed).sort((a, b) => off(a) - off(b))[0];
  const again = list.find(passedOnRerun);
  // one that failed hours before or after the email isn't the one it was about, when another has passed on a second try since
  return near && !(again && off(near) > 30 * 60_000) ? near : again ?? null;
}

/** The same run, started again, and now it is well. */
export const passedOnRerun = (r: Run) => r.conclusion === "success" && (r.run_attempt ?? 1) > 1;

/**
 * The first later run that settles it: the same workflow, started the same way, on the same branch. A nightly run does
 * more than the one for a change, so the one doesn't answer for the other.
 */
export function passedLater(failed: Run, later: Run[]): Run | null {
  const good = later.filter((r) => r.conclusion === "success" && r.workflow_id === failed.workflow_id && r.event === failed.event && !!r.head_branch && r.head_branch === failed.head_branch && r.run_number > failed.run_number);
  return good.sort((a, b) => a.run_number - b.run_number)[0] ?? null;
}

/** The pull request this build was for, when it was merged or closed after the build had begun. */
export function pullDone(failed: Run, pulls: Pull[]): { at: number; says: string; url: string } | null {
  for (const p of pulls) {
    const at = Date.parse(p.merged_at ?? p.closed_at ?? "");
    // a commit on main names the pull request it came from: that one was merged before this build, and says nothing of it
    if (!at || at < Date.parse(failed.created_at) || !p.head?.ref || p.head.ref !== failed.head_branch) continue;
    return { at, says: `its pull request #${p.number} was ${p.merged_at ? "merged" : "closed"}`, url: p.html_url };
  }
  return null;
}

/** What GitHub's answers come to. */
export function buildSays(failed: Run, later: Run[], pulls: Pull[]): BuildSays {
  const name = (failed.name || "the build").slice(0, 60);
  if (passedOnRerun(failed)) return { over: true, at: Date.parse(failed.updated_at), says: `${name} passed when it was run again`, url: failed.html_url };
  const good = passedLater(failed, later);
  if (good) return { over: true, at: Date.parse(good.updated_at), says: `${name} passed again on ${String(good.head_branch).slice(0, 80)}`, url: good.html_url };
  const done = pullDone(failed, pulls);
  return done ? { over: true, ...done } : { over: false, url: failed.html_url };
}

const MIN = 60_000, HOUR = 60 * MIN;
/** When to ask about one again: soon while it is fresh, seldom once nobody has repaired it for days. */
export const askAgainIn = (age: number) => (age < 6 * HOUR ? 10 * MIN : age < 72 * HOUR ? HOUR : 6 * HOUR);
