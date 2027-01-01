/**
 * Rule 351: what the GitHub page writes on one line of a repository or of something that waits, before it is opened. Every repository used to
 * stand there as a whole report, and every item of a status document as its whole table row: 26,000 px on a phone. Pure: scripts/test-long-lists.mjs.
 */
import type { RepoReport, Waiting } from "./githubReport";
import { counted } from "./countWords";

export type RepoState = "attention" | "active" | "quiet";

/** What the written report says of a repository; without one, what its figures say. */
export const repoState = (r: RepoReport): RepoState =>
  r.summary?.status ?? (r.waiting.some((w) => w.priority === 1) ? "attention" : r.commits.total || r.activityCount ? "active" : "quiet");

const RANK: Record<RepoState, number> = { attention: 0, active: 1, quiet: 2 };
/** What needs something first, then where the most happened, then the one pushed to last. An archived one comes last. */
export const orderRepos = (repos: RepoReport[]): RepoReport[] =>
  [...repos].sort(
    (a, b) =>
      Number(a.archived) - Number(b.archived) ||
      RANK[repoState(a)] - RANK[repoState(b)] ||
      b.commits.total - a.commits.total ||
      (Date.parse(b.pushedAt ?? "") || 0) - (Date.parse(a.pushedAt ?? "") || 0),
  );

/** "owner/name" by its name alone, unless two have the same name or it belongs to somebody else. */
export function repoNames(repos: Pick<RepoReport, "id" | "owner" | "name" | "relation">[]): Map<string, string> {
  const times = new Map<string, number>();
  for (const r of repos) times.set(r.name.toLowerCase(), (times.get(r.name.toLowerCase()) ?? 0) + 1);
  return new Map(repos.map((r) => [r.id, r.relation === "owner" && times.get(r.name.toLowerCase()) === 1 ? r.name : r.id]));
}

/** What a repository's line says under its name: what happened, what it waits for, what is broken. */
export function repoLine(r: RepoReport, days: number): string {
  const red = r.ci === "FAILURE" || r.ci === "ERROR";
  return [
    r.commits.total ? counted(r.commits.total, "commit") : r.activityCount ? `${counted(r.activityCount, "event")} of yours` : `no commits in ${days} days`,
    r.prs.merged.length ? `${r.prs.merged.length} merged` : "",
    r.prs.openCount ? counted(r.prs.openCount, "open PR") : "",
    r.waiting.length ? `${r.waiting.length} waiting on you` : "",
    red ? "checks failing" : "",
    r.alerts?.count ? counted(r.alerts.count, "security alert") : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export const STATE_WORDS: Record<RepoState | "archived", string> = { attention: "Needs attention", active: "Active", quiet: "Quiet", archived: "Archived" };
/** The heading a repository stands under. */
export const groupOf = (r: RepoReport): keyof typeof STATE_WORDS => (r.archived ? "archived" : repoState(r));

const EVENT: Record<string, [string, string]> = {
  Push: ["push", "pushes"],
  PullRequest: ["pull request opened, merged or closed", "pull requests opened, merged or closed"],
  PullRequestReview: ["review", "reviews"],
  Issues: ["issue opened or closed", "issues opened or closed"],
  IssueComment: ["comment", "comments"],
  Create: ["branch, tag or repository made", "branches, tags or repositories made"],
  Delete: ["branch or tag deleted", "branches or tags deleted"],
  Release: ["release", "releases"],
};
/** GitHub's own names for what somebody did (PullRequest 156 · Push 131), in words, the most frequent first. */
export function eventWords(types: string[]): string {
  const n = new Map<string, number>();
  for (const t of types) n.set(t in EVENT ? t : "", (n.get(t in EVENT ? t : "") ?? 0) + 1);
  return [...n.entries()]
    .sort((a, b) => Number(!a[0]) - Number(!b[0]) || b[1] - a[1])
    .map(([t, k]) => (t ? counted(k, EVENT[t][0], EVENT[t][1]) : `${k} other`))
    .join(" · ");
}

/** A table row of a status document says how it stands in a cell of its own: that is no part of the sentence. */
const STANDS = /^(to ?do|open|pending|optional|decision|in progress|waiting|next|later|blocked)$/i;
const LINE = 110;
const clean = (s: string) => s.replace(/`+/g, "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();

/**
 * Something that waits, as a line and the rest of it. A table row ("Name — to do — what it is — where") gives its name; a long sentence its
 * first one; what can't be split stands cut, and the whole of it opens. Nothing is ever left out: `rest` holds what the line doesn't say.
 */
export function splitWaiting(text: string): { line: string; rest?: string } {
  const all = clean(text);
  const [first, ...others] = all.split(" — ").map((p) => p.trim()).filter(Boolean);
  if (!first) return { line: all };
  const after = others.filter((p) => !STANDS.test(p)).join(" — ");
  if (first.length <= LINE) return after ? { line: first, rest: after } : { line: first };
  const end = [...first.matchAll(/[.!?:;](?=\s)/g)].map((m) => m.index).filter((i) => i >= 20 && i < LINE)[0];
  if (end !== undefined) {
    const more = [first.slice(end + 1).trim(), after].filter(Boolean).join(" — ");
    return { line: first.slice(0, end + (/[.:;]/.test(first[end]) ? 0 : 1)), ...(more ? { rest: more } : {}) };
  }
  const cut = first.slice(0, LINE);
  return { line: `${cut.slice(0, Math.max(40, cut.lastIndexOf(" ")))}…`, rest: [first, after].filter(Boolean).join(" — ") };
}

/** Where an item of a status document stands: the document and its heading, without the date the line says already. */
export const waitingPlace = (w: Pick<Waiting, "detail">): string => (w.detail ?? "").replace(/ · updated \d{4}-\d\d-\d\d$/, "");
