/**
 * Rule 231: Work follows its sources. On 26 Dec 2026 the owner's list said 70 things were theirs. Nineteen had already
 * left the document they came from, five were a second copy of a step that had only been renumbered, some had come back
 * after the owner marked them done or put them away, and ideas marked "optional" counted the same as things that must be
 * done. The pure part: what a step is called, which step is an old one in new words, when one that left its document may
 * close, and what counts as the owner's. No I/O; safe in the browser. scripts/test-work-steps.mjs.
 */

export interface Step {
  /** its number in the document ("3 — Fix the link"), which changes whenever the list does */
  no?: string;
  name: string;
  /** "optional": when the owner likes, never counted as theirs to do. "decision": asks for a choice */
  tag?: "optional" | "decision";
  /** why and how: the row's other cells */
  detail?: string;
}

const NO = /^\s*(?:step\s+)?(\d{1,3})\s*(?:[.):]|[—–-])\s+/i;
const TAGS: [RegExp, Step["tag"] | "todo"][] = [
  [/^(optional|when you like|nice to have|if you like)$/i, "optional"],
  [/^(decision|decide|your choice)$/i, "decision"],
  [/^(to ?do|open|waiting|pending)$/i, "todo"],
];
const OPTIONAL_IN_NAME = /^optional\s*[:—–-]\s*|\s*\((?:optional|when you like)\)\s*$/i;

/** A document's row or bullet ("Name — status — why — how") in its parts. Anything else is all name. */
export function splitStep(title: string): Step {
  let text = String(title ?? "").replace(/\s+/g, " ").trim();
  const step: Step = { name: "" };
  const no = text.match(NO);
  if (no) {
    step.no = no[1];
    text = text.slice(no[0].length);
  }
  const cells = text.split(/\s+[—–]\s+/).map((c) => c.trim()).filter(Boolean);
  let name = cells.shift() ?? text;
  const tag = cells.length ? TAGS.find(([re]) => re.test(cells[0]))?.[1] : undefined;
  if (tag) {
    cells.shift();
    if (tag !== "todo") step.tag = tag;
  }
  if (OPTIONAL_IN_NAME.test(name)) {
    const bare = name.replace(OPTIONAL_IN_NAME, "").trim();
    if (bare.length >= 3) {
      name = bare.charAt(0).toUpperCase() + bare.slice(1);
      step.tag ??= "optional";
    }
  }
  step.name = name;
  if (cells.length) step.detail = cells.join(" — ");
  return step;
}

const plain = (s: string) => s.toLowerCase().replace(/[*_`"'’‘“”]/g, "").replace(/\s+/g, " ").replace(/[.:;,!?…\s]+$/, "").trim();
/** What a step is known by when its number or its explanation changes. Too short to tell apart = the whole text. */
export function stepKey(title: string): string {
  const s = splitStep(title);
  const name = plain(s.name);
  return name.length >= 10 ? name : plain([s.name, s.detail].filter(Boolean).join(" "));
}
/** The words without the number: the same step in the same words, only moved in its list. */
const sameWords = (a: string, b: string) => {
  const bare = (t: string) => plain(String(t).replace(NO, "")).slice(0, 280);
  return bare(a) === bare(b);
};

type Src = { kind: string; path?: string };
export interface StepTask {
  id: string;
  repo: string;
  title: string;
  full?: string;
  source: Src;
  status: string;
  assignee: { kind: string };
  assignedBy?: string;
  firstSeen: number;
  lastSeen: number;
  goneFromSource?: boolean;
  goneAt?: number;
  /** "source": closed because it left its document or GitHub, not because anyone said it was done */
  closedBy?: "source";
  /** the owner said it is still needed (Keep, or reopened after that): never closed by itself again */
  kept?: boolean;
}
export type StepIncoming = { id: string; repo: string; title: string; full?: string; source: Src };

const placeOf = (t: { repo: string; source: Src }) => `${t.repo.toLowerCase()}|${t.source.path ?? ""}`;
const notStarted = (t: { status: string }) => t.status === "inbox" || t.status === "todo";
const finished = (t: { status: string }) => t.status === "done" || t.status === "dismissed";

/**
 * A step this read brings under new words that is an old one: same document, same name. Returns new id → the old task.
 *   - open: always the same step (it keeps its assignee, notes and age)
 *   - put away by the owner: stays put away, whatever its number or explanation says now
 *   - marked done by the owner: stays done when only its place in the list changed; new words make it a new step,
 *     because whoever wrote them still thinks something is left
 * A finished one counts only when it was in the document until this read: a step that comes back later is a new one.
 */
export function rewordedSteps<T extends StepTask, I extends StepIncoming>(tasks: T[], incoming: I[]): Map<string, T> {
  const now = new Set(incoming.map((i) => i.id));
  const known = new Set(tasks.map((t) => t.id));
  const left = new Map<string, T[]>();
  for (const t of tasks) {
    if (t.source.kind !== "doc" || now.has(t.id)) continue;
    const k = `${placeOf(t)}|${stepKey(t.title)}`;
    left.set(k, [...(left.get(k) ?? []), t]);
  }
  const out = new Map<string, T>();
  const used = new Set<string>();
  const keys = new Map<string, number>();
  for (const i of incoming) if (i.source.kind === "doc") keys.set(`${placeOf(i)}|${stepKey(i.title)}`, (keys.get(`${placeOf(i)}|${stepKey(i.title)}`) ?? 0) + 1);
  for (const i of incoming) {
    if (i.source.kind !== "doc" || known.has(i.id)) continue;
    const k = `${placeOf(i)}|${stepKey(i.title)}`;
    if ((keys.get(k) ?? 0) > 1) continue; // two steps of one name in the document: which is which can't be told
    const old = (left.get(k) ?? [])
      .filter((t) => !used.has(t.id))
      .filter((t) => !finished(t) || (!t.goneFromSource && t.closedBy !== "source" && (t.status === "dismissed" || sameWords(t.title, i.title))))
      .sort((a, b) => Number(finished(a)) - Number(finished(b)) || b.lastSeen - a.lastSeen)[0];
    if (!old) continue;
    used.add(old.id);
    out.set(i.id, old);
  }
  return out;
}

/** An open copy that left its document while the same step stands in it: the older one's twin (lists made before rule 231). */
export function twinOf<T extends StepTask>(t: T, tasks: T[], seen: Set<string>): T | null {
  if (t.source.kind !== "doc" || seen.has(t.id)) return null;
  const k = stepKey(t.title);
  return tasks.find((x) => x !== t && seen.has(x.id) && x.source.kind === "doc" && placeOf(x) === placeOf(t) && stepKey(x.title) === k) ?? null;
}

const HOUR = 3_600_000;
/** A list that emptied all at once, or a document that isn't read any more, may only have been renamed: wait longer. */
export const CLOSE_AFTER = { left: 12 * HOUR, unsure: 72 * HOUR } as const;

/**
 * May a step that is no longer in its source close by itself? Only one nobody has started and the owner hasn't handed to
 * someone or reopened, and only once it has stayed away: a document being rewritten can miss it for an hour. It closes as
 * done with `closedBy: "source"`, comes back by itself when the source lists it again, and is never counted as work done.
 */
export function mayClose(t: StepTask, now: number, unsure = false): boolean {
  if (!t.goneFromSource || t.kept || !notStarted(t)) return false;
  if (t.assignedBy === "you" && t.assignee.kind !== "me" && t.assignee.kind !== "none") return false;
  return now - (t.goneAt ?? t.lastSeen) >= (unsure ? CLOSE_AFTER.unsure : CLOSE_AFTER.left);
}

/** Every step of a document gone in one read, where there were several: more likely a renamed heading than a finished list. */
export const listEmptied = (before: number, after: number): boolean => after === 0 && before >= 4;

// ─── what counts ───

type Counted = { title: string; status: string; assignee: { kind: string }; source: Src; goneFromSource?: boolean; kept?: boolean };
/** Open, and still asked for: a step that left its document doesn't count while it waits to close, unless the owner keeps it. */
export const isLive = (t: Counted): boolean => !finished(t) && !(t.goneFromSource && notStarted(t) && !t.kept);
export const isOptional = (t: Counted): boolean => t.source.kind === "doc" && splitStep(t.title).tag === "optional";

/** The owner's own: what is theirs to do now, and what the document itself calls optional. */
export function ownersShare<T extends Counted>(tasks: T[]): { now: T[]; later: T[] } {
  const mine = tasks.filter((t) => t.assignee.kind === "me" && isLive(t));
  return { now: mine.filter((t) => !isOptional(t)), later: mine.filter(isOptional) };
}

/** Closed because someone finished it, as reports and client updates mean it: not one that only left its document. */
export const reallyDone = (t: { status: string; closedBy?: string }): boolean => t.status === "done" && t.closedBy !== "source";

// ─── one read of the sources, applied to the list ───

type Noted = StepTask & { owner: boolean; priority: 1 | 2 | 3; updatedAt: number; notes?: string; assignReason?: string; history: { at: number; what: string }[] };
export interface SourceRead {
  now: number;
  /** archived or deleted by the owner: never brought in again */
  putAway: Set<string>;
  /** "owner/name|path" of each document read → how many steps it gave, and whether the list was cut off (then nothing in it is "gone") */
  docs: Map<string, { steps: number; cut?: boolean }>;
  /** repositories whose documents could be listed: a document missing from `docs` there isn't read any more */
  repos: Set<string>;
  /** GitHub's own signals were read too (the full report): one that isn't in it is no longer waiting */
  signals: boolean;
  /** issues and pull requests GitHub says are closed or merged: task id → how */
  settled: Map<string, string>;
}
export interface SyncCount { added: number; updated: number; reworded: number; gone: number; closed: number; back: number }

const MAX_NOTES = 30;
const say = (t: Noted, now: number, what: string) => {
  t.history = [...t.history, { at: now, what }].slice(-MAX_NOTES);
  t.updatedAt = now;
};

/** Merge what the sources say now into the list, in place. `fresh` makes a new task of an incoming step. */
export function applySources<T extends Noted, I extends StepIncoming & { owner: boolean; priority: 1 | 2 | 3 }>(tasks: T[], incoming: I[], read: SourceRead, fresh: (i: I) => T): SyncCount {
  const { now } = read;
  const c: SyncCount = { added: 0, updated: 0, reworded: 0, gone: 0, closed: 0, back: 0 };
  const seen = new Set(incoming.map((i) => i.id));
  const openIn = new Map<string, number>();
  for (const t of tasks) if (t.source.kind === "doc" && !finished(t) && !t.goneFromSource) openIn.set(`${t.repo}|${t.source.path}`, (openIn.get(`${t.repo}|${t.source.path}`) ?? 0) + 1);
  const reworded = rewordedSteps(tasks, incoming);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  for (const i of incoming) {
    let t = byId.get(i.id);
    if (!t) {
      if (read.putAway.has(i.id)) continue;
      const old = reworded.get(i.id);
      if (old) {
        byId.delete(old.id);
        old.id = i.id;
        byId.set(i.id, old);
        t = old;
        c.reworded++;
        say(t, now, `the same step, reworded or renumbered in ${i.source.path ?? "its document"}${finished(t) ? ` (stays ${t.status})` : ""}`);
      }
    }
    if (!t) {
      t = fresh(i);
      tasks.push(t);
      byId.set(t.id, t);
      c.added++;
      continue;
    }
    // the source's words and links may have changed; your status, assignee and notes stay
    Object.assign(t, { title: i.title, full: i.full, source: i.source, owner: i.owner, priority: isOptional({ ...t, title: i.title, source: i.source }) ? 3 : Math.min(t.priority, i.priority), lastSeen: now });
    if (t.goneFromSource) {
      t.goneFromSource = false;
      t.goneAt = undefined;
      if (t.status === "done" && t.closedBy === "source") {
        t.status = "todo";
        t.closedBy = undefined;
        c.back++;
        say(t, now, "back in its source: open again");
      } else say(t, now, "back in its source");
    }
    c.updated++;
  }
  for (const t of tasks) {
    if (seen.has(t.id) || finished(t)) continue;
    const how = read.settled.get(t.id);
    if (how && notStarted(t)) {
      t.status = "done";
      say(t, now, how);
      c.closed++;
      continue;
    }
    let where = "";
    let unsure = false;
    if (t.source.kind === "doc") {
      const doc = read.docs.get(`${t.repo}|${t.source.path}`);
      if (doc?.cut) continue; // only the first part of a long list was read: absent means nothing
      if (!doc && !read.repos.has(t.repo)) continue; // the repository or the document couldn't be read
      const twin = notStarted(t) ? twinOf(t, tasks, seen) : null;
      if (twin && !finished(twin)) {
        twin.firstSeen = Math.min(twin.firstSeen, t.firstSeen);
        if (t.notes && !twin.notes) twin.notes = t.notes;
        Object.assign(t, { status: "done", closedBy: "source", goneFromSource: true });
        say(t, now, "a second copy of a step that is still listed: closed");
        c.closed++;
        continue;
      }
      where = doc ? `no longer in ${t.source.path}: done or removed there?` : `${t.source.path} isn't read any more: is it still needed?`;
      unsure = !doc || listEmptied(openIn.get(`${t.repo}|${t.source.path}`) ?? 0, doc.steps);
    } else if (t.source.kind === "github" && read.signals) where = "GitHub no longer shows it as waiting";
    else continue;
    if (!t.goneFromSource) {
      t.goneFromSource = true;
      t.goneAt = now;
      say(t, now, where);
      c.gone++;
    } else if (mayClose(t, now, unsure)) {
      t.status = "done";
      t.closedBy = "source";
      say(t, now, t.source.kind === "github" ? "closed: GitHub hasn't shown it as waiting since" : `closed: ${t.source.path} hasn't listed it since`);
      c.closed++;
    }
  }
  return c;
}
