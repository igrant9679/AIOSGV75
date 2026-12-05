/**
 * The Inbox's rules (rule 86): the morning brief and what a phone notification says. Pure and client-safe:
 * no files, no network; tested by scripts/test-inbox.mjs.
 */
export interface InboxItem {
  id: string;
  kind: string;
  kindLabel: string;
  title: string;
  detail?: string;
  state: "waiting" | "pending" | "running" | "done" | "failed";
  machine?: string;
  at?: number;
}
export interface BriefLine {
  title: string;
  kindLabel: string;
  machine?: string;
}
export interface Brief {
  /** what "since" means for this brief */
  since: number;
  /** one sentence: the whole brief */
  line: string;
  waiting: number;
  running: number;
  finished: BriefLine[];
  finishedCount: number;
  /** updates, checks and setup changes that finished: counted, not listed */
  upkeep: number;
  failed: BriefLine[];
  failedCount: number;
  machinesUp: number;
  machines: number;
  machinesDown: string[];
  /** the owner's own to-dos in Work */
  yours: number;
}

const BRIEF_HOURS = 16;
/** housekeeping: it matters when it fails, not when it works */
const UPKEEP = new Set(["Update", "Check", "Setup change"]);
const tidy = (t: string) => (/^You are reviewing changes another coding session made/.test(t) ? "Second opinion on the changes" : t);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What happened while you were away (the last 16 hours unless told since when), and what waits. No model: counts and titles. */
export function briefFrom(board: { items: InboxItem[]; machines?: { label: string; online: boolean }[]; yours?: number }, now: number, sinceIn?: number): Brief {
  const since = sinceIn && sinceIn > now - 7 * 24 * 3600e3 && sinceIn < now ? sinceIn : now - BRIEF_HOURS * 3600e3;
  const line = (i: InboxItem): BriefLine => ({ title: tidy(i.title), kindLabel: i.kindLabel, machine: i.machine });
  const recent = (i: InboxItem) => typeof i.at === "number" && i.at >= since;
  // an offered next step sits with the finished work on the Board, but it isn't something that got done
  const allDone = board.items.filter((i) => i.state === "done" && recent(i) && !i.id.startsWith("next:")).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const finished = allDone.filter((i) => !UPKEEP.has(i.kindLabel));
  const upkeep = allDone.length - finished.length;
  const failed = board.items.filter((i) => i.state === "failed" && (recent(i) || i.at === undefined)).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const waiting = board.items.filter((i) => i.state === "waiting").length;
  const running = board.items.filter((i) => i.state === "running").length;
  const ms = board.machines ?? [];
  const down = ms.filter((m) => !m.online).map((m) => m.label);
  const parts = [waiting ? `${plural(waiting, "thing is", "things are")} waiting on you` : "Nothing is waiting on you", `${finished.length} finished`];
  if (failed.length) parts.push(`${failed.length} didn't finish`);
  if (running) parts.push(`${running} running now`);
  if (down.length) parts.push(`${down.length === 1 ? `${down[0]} is` : `${down.length} machines are`} off`);
  return { since, line: `${parts.join(" · ")}.`, waiting, running, finished: finished.slice(0, 12).map(line), finishedCount: finished.length, upkeep, failed: failed.slice(0, 8).map(line), failedCount: failed.length, machinesUp: ms.length - down.length, machines: ms.length, machinesDown: down, yours: board.yours ?? 0 };
}

export interface PushNote {
  title: string;
  body: string;
  /** one notification per tag: a newer one replaces it */
  tag: string;
  url: string;
}
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The notification for things that just started waiting. One item is named; several are counted, the first three named. */
export function waitingNote(fresh: InboxItem[]): PushNote | null {
  if (!fresh.length) return null;
  if (fresh.length === 1) {
    const i = fresh[0];
    return { title: `Waiting on you: ${i.kindLabel}`, body: clip(`${i.title}${i.machine ? ` (${i.machine})` : ""}`, 180), tag: `wait-${i.id}`.slice(0, 60), url: "/inbox" };
  }
  return { title: `${fresh.length} things are waiting on you`, body: clip(fresh.slice(0, 3).map((i) => i.title).join(" · ") + (fresh.length > 3 ? ` · and ${fresh.length - 3} more` : ""), 180), tag: "wait-many", url: "/inbox" };
}

export function briefNote(b: Brief): PushNote {
  return { title: "Morning brief", body: clip(b.line, 180), tag: "brief", url: "/inbox#brief" };
}

/** Which waiting items are new since the ids already told about. `seen` gains them. Items that left are forgotten after two weeks. */
export function freshWaiting(items: InboxItem[], seen: Record<string, number>, now: number): InboxItem[] {
  const out: InboxItem[] = [];
  for (const i of items) {
    if (i.state !== "waiting") continue;
    if (!seen[i.id]) out.push(i);
    seen[i.id] = now;
  }
  for (const [id, t] of Object.entries(seen)) if (now - t > 14 * 24 * 3600e3) delete seen[id];
  return out;
}

/** "HH:MM" inside a from–to window that may cross midnight. */
export function inWindow(hhmm: string, from: string, to: string): boolean {
  if (from === to) return false;
  return from < to ? hhmm >= from && hhmm < to : hhmm >= from || hhmm < to;
}
