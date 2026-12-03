/**
 * Find Work tasks by what the owner calls them (pure; tested by scripts/test-work-find.mjs).
 *
 * "Where can I see the last task's output? The one titled Daedalus Enhancements?" (2026-12-03): the Hub couldn't
 * answer, because the fleet snapshot lists only OPEN tasks and the vault holds no Work tasks. This matches any task,
 * done, dismissed and archived ones included, by the words of its title (and its repository, area and notes), and
 * says in plain words where its result is.
 */

export interface FindableTask {
  id: string;
  title: string;
  status: string;
  repo?: string;
  area?: string | null;
  notes?: string;
  approval?: string;
  source?: { kind?: string; label?: string };
  assignee?: { kind?: string; hostLabel?: string; tool?: string; folder?: string; name?: string };
  updatedAt?: number;
  firstSeen?: number;
  history?: { at: number; what: string }[];
  job?: { id: string; via?: string; startedAt?: number };
  result?: { text: string; at: number; key?: string; error?: string };
  archived?: boolean;
}

const STOP = new Set(["the", "a", "an", "of", "to", "and", "or", "for", "in", "on", "at", "is", "was", "that", "this", "one", "task", "tasks", "titled", "called", "named", "output", "result", "results", "where", "can", "see", "last", "my", "it", "its", "with", "from"]);

export const findWords = (q: string): string[] =>
  [...new Set(String(q).toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)))].slice(0, 12);

/** How well a task matches: a title holding every word (or the whole phrase) beats words scattered elsewhere. */
export function scoreTask(t: FindableTask, q: string): number {
  const words = findWords(q);
  if (!words.length) return 0;
  const title = t.title.toLowerCase();
  const rest = `${t.repo ?? ""} ${t.area ?? ""} ${t.notes ?? ""} ${t.source?.label ?? ""}`.toLowerCase();
  let s = 0;
  let inTitle = 0;
  for (const w of words) {
    if (title.includes(w)) {
      s += 3;
      inTitle++;
    } else if (rest.includes(w)) s += 1;
  }
  if (inTitle === words.length) s += 5;
  if (title.includes(words.join(" "))) s += 5;
  return s;
}

const who = (t: FindableTask) =>
  t.assignee?.kind === "machine" ? `${t.assignee.hostLabel ?? "a machine"}${t.assignee.tool ? ` · ${t.assignee.tool}` : ""}` : t.assignee?.kind === "owner" || t.assignee?.kind === "you" ? "you" : t.assignee?.kind === "teammate" ? (t.assignee.name ?? "a teammate") : "nobody";

/** Where the owner finds what the task produced, in plain words. */
export function whereItIs(t: FindableTask): string {
  const parts: string[] = [];
  if (t.result?.text) parts.push(`Its result is on the Work page (open the task${t.archived ? " under Archived" : ""}).`);
  if (t.result?.key) parts.push(`The session that did it opens from Sessions or Projects (/sessions?session=${t.result.key}).`);
  if (t.result?.error) parts.push(`It failed: ${t.result.error.slice(0, 200)}`);
  if (!t.job && !t.result) {
    const marked = (t.history ?? []).find((h) => /→ done|done in LevelUp/.test(h.what));
    if (t.status === "done" && marked) parts.push(`It never ran: no machine started it, and it was marked done ${marked.what.includes("LevelUp") ? "in LevelUp" : "by hand"}, so there is no output.`);
    else if (t.approval === "waiting") parts.push("It hasn't run yet: it waits for your approval (Work, or LevelUp's Fleet panel).");
    else if (t.status === "todo" || t.status === "inbox") parts.push("It hasn't been started yet.");
    else if (t.status === "dismissed") parts.push("It was dismissed without running.");
  }
  if (t.source?.kind === "levelup") parts.push("It came from LevelUp, so its updates also show in LevelUp's Fleet panel.");
  return parts.join(" ");
}

export interface FoundTask {
  id: string;
  title: string;
  status: string;
  approval?: string;
  from: string;
  area?: string | null;
  repo?: string;
  assignedTo: string;
  updatedAt?: number;
  history: { at: number; what: string }[];
  notes?: string;
  ran: boolean;
  result?: string;
  sessionKey?: string;
  error?: string;
  where: string;
  archived?: boolean;
}

export function findTasks(tasks: FindableTask[], q: string, limit = 8): FoundTask[] {
  return tasks
    .map((t) => ({ t, s: scoreTask(t, q) }))
    .filter((x) => x.s >= 3)
    .sort((a, b) => b.s - a.s || (b.t.updatedAt ?? 0) - (a.t.updatedAt ?? 0))
    .slice(0, limit)
    .map(({ t }) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      approval: t.approval,
      from: t.source?.label ?? t.source?.kind ?? "",
      area: t.area,
      repo: t.repo,
      assignedTo: who(t),
      updatedAt: t.updatedAt,
      history: (t.history ?? []).slice(-8),
      notes: t.notes?.slice(0, 600),
      ran: !!(t.job || t.result),
      result: t.result?.text?.slice(0, 4000),
      sessionKey: t.result?.key,
      error: t.result?.error,
      where: whereItIs(t),
      archived: t.archived,
    }));
}
