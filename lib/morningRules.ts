import { isLook, waitingLine, type InboxItem } from "./inboxRules";

/**
 * Rule 238: one morning message, written from what is true now. Pure and client-safe; scripts/test-morning.mjs.
 *
 * Until 26 Dec 2026 the owner got a digest of counts, a phone note and the written brief of the "Chief of Staff"
 * schedule within a minute of each other, after an email report at seven. The written one was the worst informed: its
 * facts were the first 1,200 characters of the eight notes saved last, and the machines' session notes are saved all
 * day long, so it saw one session per machine, the newest on that machine however old. A sign-in problem of 21 Dec came
 * back four mornings running, one machine was reported as two (its label and its computer name), and "Couldn't read
 * the watchdog task" became "if it crashes nothing restarts it".
 *
 * Now the schedule's brief is written from the lists below (what waits, what the checks really found, the sessions
 * worked in with the last thing each one said) and goes out as the top of the one message.
 */

// ─── which schedule writes the brief, and whether to wait for it ───

export interface BriefSchedule {
  title: string;
  prompt: string;
  freq: string;
  /** "HH:MM" */
  time: string;
  deliver: string;
  enabled: boolean;
  lastRun?: number;
}

const minsOf = (hhmm: string): number => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? ""));
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};

/** A schedule that writes a morning brief for the owner around the time of the morning message. */
export function isMorningBrief(s: BriefSchedule, digestAt: string): boolean {
  if (!s.enabled || s.deliver !== "telegram" || (s.freq !== "daily" && s.freq !== "weekdays")) return false;
  if (!/\bmorning brief\b/i.test(`${s.title}\n${s.prompt}`)) return false;
  const d = minsOf(s.time) - minsOf(digestAt);
  return d >= -60 && d <= 30;
}

const atToday = (hhmm: string, now: Date): number => {
  const m = minsOf(hhmm);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), Math.floor(m / 60), m % 60).getTime();
};

/** When it runs today; null on a day it doesn't. */
export function slotToday(s: Pick<BriefSchedule, "freq" | "time">, now: Date): number | null {
  if (s.freq === "weekdays" && (now.getDay() === 0 || now.getDay() === 6)) return null;
  const t = atToday(s.time, now);
  return Number.isFinite(t) ? t : null;
}

/** The morning message waits this long for the brief (it usually takes under a minute), then goes without it. */
export const WRITE_WAIT_MS = 12 * 60_000;

/** Is today's brief still being written? Not once it is here, has run (or failed), or is WRITE_WAIT_MS late. */
export function waitForBrief(o: { schedules: BriefSchedule[]; digestAt: string; now: Date; today: string; writtenDay?: string }): boolean {
  if (o.writtenDay === o.today) return false;
  const now = o.now.getTime();
  return o.schedules.some((s) => {
    if (!isMorningBrief(s, o.digestAt)) return false;
    const slot = slotToday(s, o.now);
    if (slot === null || (s.lastRun ?? 0) >= slot) return false;
    return now < Math.max(slot, atToday(o.digestAt, o.now)) + WRITE_WAIT_MS;
  });
}

/** A report made at `atMinutes` (since midnight) is a line of the morning message when that follows within two hours. */
export function morningCarries(atMinutes: number, digestAt: string): boolean {
  const d = minsOf(digestAt) - atMinutes;
  return d >= 0 && d <= 120;
}

// ─── what was worked on ───

export interface WorkedRow {
  key: string;
  tool: string;
  title: string;
  project: string;
  machine: string;
  updatedAt: number;
  userTurns: number;
  /** a conversation of the Hub's front door */
  hub?: boolean;
  viaJob?: string;
  firstPrompt?: string;
  note?: { summary: string; open: string[]; forUpdatedAt: number };
}
export interface SaidEvent {
  key: string;
  kind: string;
  ts: number;
  message: string;
}
export interface Worked {
  title: string;
  project: string;
  machine: string;
  at: number;
  /** the last thing the session said, and when: newer than its note */
  said?: string;
  saidAt?: number;
  /** that was a question for the owner */
  asks?: boolean;
  summary?: string;
  open: string[];
  /** the session went on after the note was written: what it calls open may be done */
  noteOld?: boolean;
}

const unsorted = (p: string) => !p || /^unsorted$/i.test(p);

/** The owner's own work: not a Hub question, a look, one of Daedalus's own jobs, or a one-line question to a Bot. */
export function isWork(r: WorkedRow): boolean {
  if (r.hub || /^daedalus jobs$/i.test(r.project)) return false;
  if (/answered by hermes \(front door\)/i.test(`${r.title} ${r.viaJob ?? ""}`)) return false;
  if (isLook({ kind: "job", title: r.title, asked: r.firstPrompt })) return false;
  if (r.viaJob) return true;
  return r.userTurns >= (unsorted(r.project) ? 3 : 2);
}

/** Sessions that went on since `since`, newest first, each once, with what it last said and its note. */
export function workedOn(rows: WorkedRow[], events: SaidEvent[], since: number): Worked[] {
  const said = new Map<string, SaidEvent>();
  for (const e of events) {
    if ((e.kind !== "finished" && e.kind !== "waiting") || !e.message.trim()) continue;
    if ((said.get(e.key)?.ts ?? 0) < e.ts) said.set(e.key, e);
  }
  const byKey = new Map<string, { r: WorkedRow; at: number }>();
  for (const r of rows) {
    const at = Math.max(r.updatedAt, said.get(r.key)?.ts ?? 0);
    if (at < since || !isWork(r)) continue;
    // one session on two machines (copied between them) is one line: the copy that went on
    if ((byKey.get(r.key)?.at ?? 0) < at) byKey.set(r.key, { r, at });
  }
  return [...byKey.values()]
    .sort((a, b) => b.at - a.at)
    .map(({ r, at }) => {
      const e = said.get(r.key);
      const mine = e && e.ts >= since ? e : undefined;
      return {
        title: r.title,
        project: unsorted(r.project) ? "" : r.project,
        machine: r.machine,
        at,
        ...(mine ? { said: mine.message.replace(/\s+/g, " ").trim(), saidAt: mine.ts, asks: mine.kind === "waiting" } : {}),
        ...(r.note ? { summary: r.note.summary, noteOld: at > r.note.forUpdatedAt + 10 * 60_000 } : {}),
        open: r.note?.open ?? [],
      };
    });
}

// ─── the machines ───

export interface MorningMachine {
  host: string;
  label: string;
  online: boolean;
  lastSeenMinutesAgo?: number | null;
  whyOffline?: string;
  health: { level: string; label: string; detail: string }[];
}

/** "Couldn't read the watchdog task" says nothing about the watchdog: not a problem to tell anyone about. */
export const isUnknown = (detail: string): boolean => /^\s*(?:couldn.?t|could not|can.?t) (?:be )?(?:read|check|tell|look|ask)\b/i.test(detail);

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Computer names in a sentence said as the owner's names for those machines: one machine read as two (rule 238). */
export function byLabel(text: string, machines: { host: string; label: string }[]): string {
  let out = text;
  for (const m of machines) if (m.host && m.label && m.host !== m.label) out = out.replace(new RegExp(`(?<![\\w-])${escapeRe(m.host)}(?![\\w-])`, "gi"), m.label);
  return out;
}

/** A machine short of memory only because it is building an update is itself again minutes later. */
const isBuilding = (h: { label: string; detail: string }): boolean => /^memory$/i.test(h.label) && /biggest: Daedalus build\b/i.test(h.detail);

/** What the checks found on machines that are on, in the owner's names. Who is off is said on its own line. */
export function problemsOf(machines: MorningMachine[]): string[] {
  return machines
    .filter((m) => m.online)
    .flatMap((m) => m.health.filter((h) => !isUnknown(h.detail) && !isBuilding(h) && !/^machine group$/i.test(h.label)).map((h) => byLabel(`${m.label}: ${h.label}: ${h.detail.replace(/\s+/g, " ").trim()}`, machines)));
}

/** Notes this app saves by itself all day (or the app's own manual): their newest save says nothing about the week. */
const SAVED_BY_APP = /^Agentic OS\/(?:Sessions|Session Notes|Session Index|Self-test|Bridge|Daily Summaries|Cluster|Archive|Tool Memory|Builds|Weekly)\/|^Agentic OS\/(?:Guide|Home)\.md$/i;
/** A note a person or an agent wrote, by its path from the vault's root. A schedule's own past output isn't one. */
export const isWrittenNote = (rel: string, text = ""): boolean => !SAVED_BY_APP.test(rel) && !/^(?:---[\s\S]*?\n---\s*)?\s*# Mission: ⏰/.test(text);

/** One note for a digest: its start, or its end for a log that grows at the bottom, with the cut said to be ours (rule 18). */
export function noteExcerpt(rel: string, text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  if (/(?:^|\/)Memory\.md$|\/Journal\//i.test(rel)) return `(its newest part; the rest is left out here by Daedalus)\n${t.slice(-max).replace(/^[^\n]*\n/, "")}`;
  return `${t.slice(0, max).trimEnd()}…\n(the rest is left out here by Daedalus)`;
}

/** The week's sessions by project, a line or two each, for the schedules that look back over a week. */
export function weekOfWork(worked: Worked[], since: number, budget = 9_000): string {
  const out = [`SESSIONS WORKED IN SINCE ${when(since).toUpperCase()} (${worked.length}), by project, newest first. "Open" is what a session's note called open when it was written: it may be done since.`];
  if (!worked.length) return `${out[0]}\n- none`;
  const groups = new Map<string, Worked[]>();
  for (const w of worked) groups.set(w.project || "No project", [...(groups.get(w.project || "No project") ?? []), w]);
  // a project with forty sessions must not push the others out: each gets its share, and what is left goes round again
  const sorted = [...groups.entries()];
  const taken = new Map<string, string[]>(sorted.map(([p]) => [p, []]));
  let used = out[0].length;
  let left = 0;
  for (let i = 0; sorted.some(([, ws]) => i < ws.length); i++)
    for (const [p, ws] of sorted) {
      const w = ws[i];
      if (!w) continue;
      const text = w.summary ?? w.said ?? "";
      const line = `- ${w.title} (${w.machine}, ${when(w.at)})${text ? `: ${clip(text, 260)}` : ""}${w.open.length ? ` Open: ${w.open.slice(0, 2).map((x) => clip(x, 120)).join("; ")}` : ""}`;
      if (used + line.length > budget) {
        left++;
        continue;
      }
      used += line.length + 1;
      taken.get(p)!.push(line);
    }
  for (const [p, lines] of taken) if (lines.length) out.push("", `${p}:`, ...lines);
  if (left) out.push("", `(${left} more session${left === 1 ? "" : "s"} left out here by Daedalus to keep this short.)`);
  return out.join("\n");
}

const agoText = (min: number) => (min < 90 ? `${min} minutes` : min < 48 * 60 ? `${Math.round(min / 60)} hours` : `${Math.round(min / 1440)} days`);
const offText = (m: MorningMachine) => `${m.label} is off${typeof m.lastSeenMinutesAgo === "number" ? ` (last heard ${agoText(m.lastSeenMinutesAgo)} ago)` : ""}`;

/** Only real problems: "saved to vault", "delivered to Telegram" and "in the morning message" are how a good run ends. */
export const badStatus = (s: string | undefined): boolean => Boolean(s) && /fail|error|timed? ?out|refused|cancel|stopped|no agent|not (found|available)/i.test(s!);

// ─── everything the message and its writer are told ───

export interface MorningNow {
  now: number;
  since: number;
  /** the Board's waiting items, as the Inbox shows them */
  waiting: InboxItem[];
  /** rule 275: what the owner put off until later; it is still open */
  snoozed?: InboxItem[];
  worked: Worked[];
  /** rule 276: sessions on Autopilot, one line each */
  pilots?: string[];
  /** rule 280: what Daedalus itself can do since then, a title each */
  news?: string[];
  machines: MorningMachine[];
  /** jobs that didn't finish in the last day */
  failed: { machine: string; what: string; error?: string }[];
  /** schedules whose last run went wrong */
  schedules: { title: string; status: string }[];
  /** "claude on Legion7" */
  limited: string[];
  paused: boolean;
}

const when = (t: number) => new Date(t).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const list = (xs: string[], none: string) => (xs.length ? xs.map((x) => `- ${x}`) : [`- ${none}`]);

/**
 * Kinds of waiting item whose words stay out of the writer's facts, because its prompt is kept as a mission note in the
 * vault: Work and LevelUp tasks quote private repositories (rule 44), the agents' items the owner's mail and money.
 * The message itself lists them all.
 */
const PRIVATE = new Set(["work", "levelup", "agent"]);

/** What waits on the owner that a brief may speak of: the rest is listed for them under it. */
export const ownWaiting = (o: Pick<MorningNow, "waiting">): MorningNow["waiting"] => o.waiting.filter((i) => !PRIVATE.has(i.kind));

/** What a brief is told in place of the weekly operations summary: how things stand this minute. */
export function standing(o: MorningNow): string {
  const own = ownWaiting(o);
  const rest = o.waiting.length - own.length;
  const put = ownWaiting({ waiting: o.snoozed ?? [] });
  const off = o.machines.filter((m) => !m.online).map((m) => offText(m) + (m.whyOffline ? `. ${byLabel(m.whyOffline, o.machines)}` : ""));
  const wrong = problemsOf(o.machines);
  return [
    `Read by Daedalus at ${when(o.now)}, all of it as of that minute. What isn't listed here is not a problem: a setting that couldn't be read, an unused feature or an old warning is no news. The owner also gets a list of what waits on them, today's meetings, bills, sites and email under your text, so don't write about calendars, bills or email, and don't say there are none.`,
    "",
    `WAITING ON THE OWNER (${o.waiting.length})`,
    ...list(own.slice(0, 12).map((i) => `${waitingLine(i, 400)}${i.at ? ` [since ${when(i.at)}]` : ""}`), rest ? "nothing in a session" : "nothing"),
    ...(rest ? [`- and ${rest} in Work, LevelUp or from the agents (listed for the owner under your text)`] : []),
    ...(put.length ? ["", `SNOOZED BY THE OWNER (${put.length}): still open, and put off on purpose until the time given. Leave them out of what to do now.`, ...put.slice(0, 12).map((i) => `- ${waitingLine(i, 160)}${i.snooze ? ` [until ${when(i.snooze.until)}]` : ""}`)] : []),
    ...(o.pilots?.length ? ["", `ON AUTOPILOT (${o.pilots.length}): the owner lets these go on by themselves until they stop them. They need nothing done; say in a line how far they are.`, ...o.pilots.slice(0, 12).map((x) => `- ${x}`)] : []),
    ...(o.news?.length ? ["", `NEW IN DAEDALUS SINCE THEN (${o.news.length}), installed on the machines that are on. Good to know, nothing to do: one line at most.`, ...o.news.slice(0, 8).map((x) => `- ${x}`)] : []),
    "",
    `MACHINES (${o.machines.filter((m) => m.online).length} of ${o.machines.length} on)${o.paused ? " · the owner PAUSED the fleet" : ""}`,
    ...list([...off, ...wrong], "every check on every machine passes"),
    "",
    "DIDN'T FINISH IN THE LAST DAY",
    ...list([...o.failed.map((f) => `${f.what} on ${f.machine}${f.error ? `: ${byLabel(f.error, o.machines)}` : ""}`), ...o.schedules.map((s) => `the schedule "${s.title}": ${s.status}`), ...o.limited.map((l) => `at its plan's limit: ${l}`)], "nothing"),
  ].join("\n");
}

/** What a brief is told in place of "the notes saved last": the sessions, each with its newest word. `budget` in characters. */
export function workNotes(worked: Worked[], since: number, last?: { day: string; text: string } | null, budget = 14_000): string {
  const out = [
    `SESSIONS THE OWNER WORKED IN SINCE ${when(since).toUpperCase()}, newest first. "Last said" is the newest word on a session. A session's note can be older than that: where they differ, "Last said" is right and what the note calls open may be done.`,
  ];
  if (!worked.length) out.push("- none");
  let used = out[0].length;
  let left = 0;
  for (const w of worked) {
    const part = [
      "",
      `- ${w.title}${w.project ? ` [project ${w.project}]` : ""}, on ${w.machine}, last active ${when(w.at)}`,
      ...(w.said ? [`  Last said (${when(w.saidAt ?? w.at)})${w.asks ? ", a question for the owner" : ""}: ${w.said}`] : []),
      ...(w.summary ? [`  Its note${w.noteOld ? " (written earlier than that)" : ""}: ${clip(w.summary, 700)}`] : []),
      ...(w.open.length ? [`  The note calls open: ${w.open.slice(0, 5).map((x) => clip(x, 220)).join("; ")}`] : []),
    ].join("\n");
    if (used + part.length > budget) {
      left++;
      continue;
    }
    used += part.length;
    out.push(part);
  }
  if (left) out.push("", `(${left} more session${left === 1 ? "" : "s"} left out here by Daedalus to keep this short.)`);
  if (last?.text) out.push("", `YOUR LAST BRIEF, ${last.day}. The owner has read it: say a point again only if the lists above still show it, and then say what changed.`, clip(last.text, 1_800));
  return out.join("\n");
}

// ─── the message ───

/** Markdown as plain words: Telegram shows the marks as they are typed. */
export function plainWords(md: string): string {
  return md
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?\|([^\]]*)\]\]/g, "$2")
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?\]\]/g, (_m, t: string) => t.split("/").pop() ?? t)
    .replace(/\[([^\]\n]+)\]\((?:https?|obsidian|mailto):[^)\s]*\)/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The points under the brief's first heading ("Today"), in plain words, for a phone's one or two lines. */
export function firstPoints(md: string, n = 2): string[] {
  const heading = (l: string) => /^(?:#{1,6}\s+\S|\*\*[^*]+\*\*\s*:?\s*$)/.test(l);
  const lines = md.split(/\r?\n/).map((l) => l.trim());
  const out: string[] = [];
  let headings = 0;
  for (const l of lines) {
    if (!l) continue;
    if (heading(l)) {
      if (++headings > 1 && out.length) break;
      continue;
    }
    const t = plainWords(l.replace(/^(?:[-*•]|\d+[.)])\s+/, ""));
    if (t) out.push(t);
    if (out.length >= n) break;
  }
  return out;
}

export interface MorningMessage extends MorningNow {
  /** the written brief, in Markdown */
  written?: string;
  /** "Today from your agents", one line each */
  agents: string[];
  /** the owner's own to-dos in Work */
  yours: number;
  /** what was held through the quiet hours */
  held: string[];
  /** rule 382: the owner's other networks, a line each ("Barn: 4 waiting, 1 holds something up") */
  elsewhere?: string[];
}

const more = (n: number) => (n > 0 ? [`- and ${n} more`] : []);

/** The whole morning message, for Telegram: the brief when there is one, then lists straight from what Daedalus knows. */
export function morningMessage(o: MorningMessage): string {
  const day = new Date(o.now).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  const out: string[] = [`☀️ ${day}`];
  if (o.paused) out.push("The fleet is PAUSED.");
  if (o.written?.trim()) out.push("", plainWords(o.written));
  out.push("", o.waiting.length ? `Waiting on you (${o.waiting.length}):` : `Nothing is waiting on you${o.elsewhere?.length ? " here" : ""}.`, ...o.waiting.slice(0, 6).map((i) => `- ${waitingLine(i, 160)}`), ...more(o.waiting.length - 6));
  if (o.elsewhere?.length) out.push("", "In your other networks:", ...o.elsewhere.slice(0, 6).map((x) => `- ${x}`), ...more(o.elsewhere.length - 6));
  // the brief covers this; without one, the sessions themselves say how far they are
  if (!o.written?.trim() && o.worked.length) out.push("", `Worked on since ${o.now - o.since > 30 * 3_600_000 ? new Date(o.since).toLocaleDateString("en-US", { weekday: "long" }) : "yesterday"}:`, ...o.worked.slice(0, 6).map((w) => `- ${w.title} (${w.machine})${w.said ? `: ${clip(plainWords(w.said), 160)}` : ""}`), ...more(o.worked.length - 6));
  if (o.agents.length) out.push("", "Today:", ...o.agents);
  const on = o.machines.filter((m) => m.online).length;
  const off = o.machines.filter((m) => !m.online);
  const wrong = problemsOf(o.machines);
  const all = on === o.machines.length;
  out.push("", `Machines: ${all ? `all ${on} on` : `${on} of ${o.machines.length} on`}${wrong.length || off.length ? "." : ", every check passes."}`, ...[...off.map(offText), ...wrong].slice(0, 6).map((x) => `- ${clip(x, 240)}`), ...more(off.length + wrong.length - 6));
  const stuck = [...o.failed.map((f) => `${f.what} on ${f.machine}`), ...o.schedules.map((s) => `the schedule "${s.title}" (${clip(s.status, 120)})`)];
  if (stuck.length) out.push("", "Didn't finish:", ...stuck.slice(0, 5).map((x) => `- ${x}`), ...more(stuck.length - 5));
  if (o.limited.length) out.push("", `At their limit: ${o.limited.join(", ")}`);
  if (o.held.length) out.push("", "While it was quiet:", ...o.held.slice(-10), ...more(o.held.length - 10));
  out.push("", `${o.yours ? `Your own to-dos in Work: ${o.yours}. ` : ""}Ask me anything about it, or tell me what to do.`);
  return out.join("\n");
}
