/**
 * Reports over the fleet's session records and notes (rule 66): pure, so they are tested
 * (scripts/test-session-reports.mjs). lib/reports.ts wraps them as report templates in the "Sessions & Work"
 * category; each takes a period (7 / 30 / 90 days).
 */
import type { IndexRow } from "./sessionIndexRules";
import { dayBack, dayOf, isShort, promptsFrom, spotsOf } from "./workHoursRules";

// as in lib/hourWords.ts and lib/countWords.ts
const hourText = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
const counted = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

export interface MRow {
  machine: string;
  r: IndexRow;
}

export interface Kpi {
  label: string;
  value: string;
  hint?: string;
  accent?: "cyan" | "violet" | "amber" | "rose" | "lime" | "magenta";
  spark?: number[];
}
export interface Chart {
  title: string;
  unit?: string;
  kind?: "bars" | "trend" | "columns" | "share";
  bars: { label: string; value: number }[];
}
export interface Table {
  title: string;
  columns: string[];
  rows: (string | number)[][];
}
export interface Parts {
  kpis: Kpi[];
  charts: Chart[];
  tables: Table[];
  notes: string[];
}

const DAY = 86_400_000;
const fmt = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : String(Math.round(n)));
/** The day as it is on the wall (rule 331): by the world clock an evening's work stood under the next day. */
const day = (t: number) => (t > 0 ? dayOf(t) : "");
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "0%");
const proj = (r: IndexRow) => (r.project && r.project !== "Unsorted" ? r.project : "Unsorted");

/**
 * One session copied or moved between machines appears in both records under one key: count it once, the copy with the
 * later activity (a noted copy wins a tie). The first reports showed "Producer Studio, 123 prompts" on two machines.
 */
export function dedupeRows(rows: MRow[]): MRow[] {
  const by = new Map<string, MRow>();
  for (const x of rows) {
    const p = by.get(x.r.key);
    if (!p || x.r.updatedAt > p.r.updatedAt || (x.r.updatedAt === p.r.updatedAt && x.r.note && !p.r.note)) by.set(x.r.key, x);
  }
  return [...by.values()];
}

/** Sessions active in the window: last activity within `days` of `now`. */
export function inWindow(rows: MRow[], now: number, days: number): MRow[] {
  return rows.filter((x) => x.r.updatedAt >= now - days * DAY && x.r.userTurns > 0);
}

/**
 * The same without the small runs of programs (rule 336): of 1,050 "sessions" in a month 846 were an email being sorted or a note being
 * written. They aren't counted as sessions; what was asked in them and what they used is.
 */
export const ownInWindow = (rows: MRow[], now: number, days: number): MRow[] => inWindow(rows, now, days).filter((x) => !isShort(x.r));
const real = (rows: MRow[]): MRow[] => rows.filter((x) => !isShort(x.r));
/** "3 sessions and 1 short run": what a program's run left open or did is told too, without calling it a session */
const across = (rows: MRow[]): string => {
  const own = real(rows).length;
  const small = rows.length - own;
  return [own || !small ? counted(own, "session") : "", small ? counted(small, "short run") : ""].filter(Boolean).join(" and ");
};
const leftOut = (n: number): string => (n ? `${n.toLocaleString("en-US")} short ${n === 1 ? "run by a program" : "runs by programs"} (an email being sorted, a note being written) ${n === 1 ? "isn't" : "aren't"} counted as ${n === 1 ? "a session; its" : "sessions; their"} prompts and tokens are.` : "");

/** What a session was asked within the period: one that began long before it also has prompts from then (rule 331). */
const asked = (x: MRow, now: number, days: number): number => (x.r.days ? promptsFrom(x.r, dayBack(now, days - 1)) : x.r.userTurns);

function count<T>(items: T[], key: (t: T) => string, weight: (t: T) => number = () => 1): { label: string; value: number }[] {
  const m = new Map<string, number>();
  for (const t of items) m.set(key(t), (m.get(key(t)) ?? 0) + weight(t));
  return [...m.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
}

/** The periods the session reports offer, in days. */
export const PERIODS = [7, 30, 90, 180] as const;
export const cleanDays = (v: unknown): number => {
  const n = Number(v);
  return (PERIODS as readonly number[]).includes(n) ? n : 30;
};

/** Sessions at work on each day of the window (weeks over 45 days), a long one on every day it worked (rule 331). */
function atWork(rows: MRow[], now: number, days: number): { label: string; value: number }[] {
  const on = rows.map((x) => new Set(x.r.days ? spotsOf(x.r).map((s) => s.day) : [day(x.r.updatedAt)]));
  const size = days <= 45 ? 1 : 7;
  const n = Math.ceil(days / size);
  return Array.from({ length: n }, (_, i) => {
    const mine = Array.from({ length: size }, (_, k) => dayBack(now, (n - i) * size - 1 - k));
    return { label: size === 1 ? mine[0].slice(5) : `wk ${mine[0].slice(5)}`, value: on.filter((s) => mine.some((d) => s.has(d))).length };
  });
}

/**
 * Sessions per day for the window, oldest first (days with none show as 0); over 45 days, per WEEK instead (labelled
 * by the week's first day), so 90 and 180 days stay readable.
 */
export function perDay(rows: MRow[], now: number, days: number, weight: (x: MRow) => number = () => 1): { label: string; value: number }[] {
  const sum = (xs: MRow[]) => xs.reduce((n, x) => n + weight(x), 0);
  const out: { label: string; value: number }[] = [];
  if (days <= 45) {
    for (let i = days - 1; i >= 0; i--) {
      const d = dayBack(now, i);
      out.push({ label: d.slice(5), value: sum(rows.filter((x) => day(x.r.updatedAt) === d)) });
    }
    return out;
  }
  const weeks = Math.ceil(days / 7);
  for (let w = weeks - 1; w >= 0; w--) {
    const end = now - w * 7 * DAY;
    const start = end - 7 * DAY;
    out.push({ label: `wk ${day(start + DAY).slice(5)}`, value: sum(rows.filter((x) => x.r.updatedAt > start && x.r.updatedAt <= end)) });
  }
  return out;
}

const period = (days: number) => (days === 1 ? "the last day" : `the last ${days} days`);

/** Session Insights: how much happened, where, with what, and how it ended. */
export function sessionInsights(all: MRow[], now: number, days: number): Parts {
  const every = inWindow(all, now, days);
  const rows = ownInWindow(all, now, days);
  const prev = all.filter((x) => x.r.updatedAt >= now - 2 * days * DAY && x.r.updatedAt < now - days * DAY && x.r.userTurns > 0 && !isShort(x.r));
  const noted = rows.filter((x) => x.r.note);
  const prompts = every.reduce((n, x) => n + asked(x, now, days), 0);
  const own = rows.reduce((n, x) => n + asked(x, now, days), 0);
  const tokens = every.reduce((n, x) => n + (x.r.tokensIn ?? 0) + (x.r.tokensOut ?? 0), 0);
  const open = every.reduce((n, x) => n + (x.r.note?.open.length ?? 0), 0); // as many as Open Loops lists
  const change = prev.length ? Math.round(((rows.length - prev.length) / prev.length) * 100) : 0;
  const outcomes = count(noted, (x) => x.r.note!.outcome);
  const longest = [...rows].sort((a, b) => b.r.userTurns - a.r.userTurns).slice(0, 12);
  const projects = count(rows, (x) => proj(x.r));
  return {
    kpis: [
      { label: "Sessions", value: String(rows.length), hint: prev.length ? `${change >= 0 ? "+" : ""}${change}% vs prior ${days} d` : period(days), accent: "cyan", spark: atWork(rows, now, days).map((b) => b.value) },
      { label: "Prompts", value: fmt(prompts), hint: rows.length ? `${Math.round(own / rows.length)} per session` : "", accent: "violet" },
      { label: "Projects", value: String(projects.length), hint: projects[0] ? `most: ${projects[0].label}` : "", accent: "magenta" },
      { label: "Machines", value: String(new Set(rows.map((x) => x.machine)).size), accent: "lime" },
      { label: "Tokens", value: fmt(tokens), hint: "recorded by the tools", accent: "amber" },
      { label: "Open items", value: String(open), hint: `${pct(noted.length, rows.length)} noted`, accent: open ? "rose" : "lime" },
    ],
    charts: [
      { title: days <= 45 ? "Sessions at work per day" : "Sessions at work per week", kind: "trend", bars: atWork(rows, now, days) },
      { title: "Sessions by machine", bars: count(rows, (x) => x.machine).slice(0, 12) },
      { title: "Sessions by project", bars: projects.filter((b) => b.label !== "Unsorted").slice(0, 12) },
      { title: "Prompts by project", bars: count(rows, (x) => proj(x.r), (x) => asked(x, now, days)).filter((b) => b.label !== "Unsorted").slice(0, 12) },
      { title: "Sessions by tool", kind: "share", bars: count(rows, (x) => x.r.tool) },
      { title: "How noted sessions ended", kind: "share", bars: outcomes },
    ],
    tables: [
      {
        title: "Biggest sessions",
        columns: ["Session", "Machine", "Project", "Prompts", "Last active", "Outcome", "Open"],
        rows: longest.map((x) => [x.r.title.slice(0, 70), x.machine, proj(x.r), x.r.userTurns, day(x.r.updatedAt), x.r.note?.outcome ?? "not noted yet", x.r.note?.open.length ?? ""]),
      },
    ],
    notes: [
      leftOut(every.length - rows.length),
      `${counted(rows.length, "session")} with at least one prompt ${rows.length === 1 ? "was" : "were"} active in ${period(days)} across ${counted(new Set(rows.map((x) => x.machine)).size, "machine")}${prev.length ? ` (${prev.length} in the ${days} days before)` : ""}.`,
      projects.find((b) => b.label === "Unsorted") ? `${counted(projects.find((b) => b.label === "Unsorted")!.value, "session")} without a project: counted in the totals and left out of the project charts.` : "",
      noted.length < rows.length ? `${rows.length - noted.length} of them have no note yet: notes are written once a session has been quiet for a while, at most a set number a day per machine.` : "Every session in the period has a note.",
      outcomes.length ? `Outcomes of the noted ones: ${outcomes.map((o) => `${o.value} ${o.label}`).join(", ")}.` : "",
    ].filter(Boolean),
  };
}

/** What Got Done: the done items and commits from the notes, by project. */
export function workDone(all: MRow[], now: number, days: number): Parts {
  const rows = inWindow(all, now, days).filter((x) => x.r.note);
  const byProject = new Map<string, MRow[]>();
  for (const x of rows) byProject.set(proj(x.r), [...(byProject.get(proj(x.r)) ?? []), x]);
  const done = rows.reduce((n, x) => n + x.r.note!.done.length, 0);
  const commits = rows.reduce((n, x) => n + x.r.note!.commits.length, 0);
  const files = new Set(rows.flatMap((x) => x.r.note!.files)).size;
  const order = [...byProject.entries()].sort((a, b) => b[1].reduce((n, x) => n + x.r.note!.done.length, 0) - a[1].reduce((n, x) => n + x.r.note!.done.length, 0));
  return {
    kpis: [
      { label: "Things done", value: String(done), accent: "lime" },
      { label: "Commits", value: String(commits), accent: "violet" },
      { label: "Files written", value: String(files), accent: "cyan" },
      { label: "Noted sessions", value: String(real(rows).length), accent: "magenta" },
      { label: "Projects", value: String(byProject.size), accent: "amber" },
      { label: "Finished", value: pct(rows.filter((x) => x.r.note!.outcome === "done").length, rows.length), hint: "outcome done", accent: "lime" },
    ],
    charts: [
      { title: `Things done per ${days <= 45 ? "day" : "week"}`, kind: "trend", bars: perDay(rows, now, days, (x) => x.r.note!.done.length) },
      { title: "Things done by project", bars: order.map(([p, xs]) => ({ label: p, value: xs.reduce((n, x) => n + x.r.note!.done.length, 0) })).slice(0, 12) },
      { title: "Commits by project", bars: count(rows, (x) => proj(x.r), (x) => x.r.note!.commits.length).filter((b) => b.value).slice(0, 12) },
    ],
    tables: [
      {
        title: "Done, by project",
        columns: ["Project", "Date", "Machine", "Done"],
        rows: order.flatMap(([p, xs]) => xs.sort((a, b) => b.r.updatedAt - a.r.updatedAt).flatMap((x) => x.r.note!.done.map((d) => [p, day(x.r.updatedAt), x.machine, d] as (string | number)[]))).slice(0, 300),
      },
      {
        title: "Commits",
        columns: ["Project", "Date", "Machine", "Commit"],
        rows: rows.flatMap((x) => x.r.note!.commits.map((c) => [proj(x.r), day(x.r.updatedAt), x.machine, c] as (string | number)[])).slice(0, 200),
      },
    ],
    notes: order.slice(0, 8).map(([p, xs]) => `**${p}**: ${counted(xs.reduce((n, x) => n + x.r.note!.done.length, 0), "thing")} done in ${across(xs)}; latest: ${xs[0].r.note!.summary.slice(0, 220)}`),
  };
}

/** Open Loops: everything the notes say is unfinished, oldest first. */
export function openLoops(all: MRow[], now: number, days: number): Parts {
  const rows = inWindow(all, now, days).filter((x) => x.r.note?.open.length);
  const items = rows.flatMap((x) => x.r.note!.open.map((o) => ({ x, o }))).sort((a, b) => a.x.r.updatedAt - b.x.r.updatedAt);
  const oldest = items[0]?.x.r.updatedAt ?? 0;
  const stuck = rows.filter((x) => x.r.note!.outcome === "stuck").length;
  const owner = items.filter((i) => /\b(owner|you|paste|sign in|approve|merge|click|choose|decide)\b/i.test(i.o)).length;
  return {
    kpis: [
      { label: "Open items", value: String(items.length), accent: items.length ? "rose" : "lime" },
      { label: "Sessions", value: String(real(rows).length), hint: "with something open", accent: "amber" },
      { label: "Waiting on you", value: String(owner), hint: "worded as the owner's step", accent: "magenta" },
      { label: "Stuck", value: String(stuck), hint: "outcome stuck", accent: "rose" },
      { label: "Oldest", value: oldest ? `${Math.round((now - oldest) / DAY)} d` : "-", hint: oldest ? day(oldest) : "", accent: "violet" },
      { label: "Projects", value: String(new Set(rows.map((x) => proj(x.r))).size), accent: "cyan" },
    ],
    charts: [
      { title: `Open items left per ${days <= 45 ? "day" : "week"}`, kind: "trend", bars: perDay(rows, now, days, (x) => x.r.note!.open.length) },
      { title: "Open items by project", bars: count(items, (i) => proj(i.x.r)).slice(0, 12) },
      { title: "Open items by machine", bars: count(items, (i) => i.x.machine).slice(0, 12) },
    ],
    tables: [
      {
        title: "Open items, oldest first",
        columns: ["Since", "Project", "Machine", "Open item", "Session"],
        rows: items.slice(0, 300).map((i) => [day(i.x.r.updatedAt), proj(i.x.r), i.x.machine, i.o, i.x.r.title.slice(0, 50)]),
      },
    ],
    notes: [
      items.length ? `${counted(items.length, "open item")} across ${across(rows)}; ${owner} read as steps only you can take (pasting a key, signing in, approving, merging).` : `Nothing left open in the notes for ${period(days)}.`,
      "Ask the Hub \"continue the session about …\" to pick one up: it offers a card that continues that session on its own machine.",
    ],
  };
}

/** Project Pulse: one row per project. */
export function projectPulse(all: MRow[], now: number, days: number): Parts {
  const rows = ownInWindow(all, now, days);
  const by = new Map<string, MRow[]>();
  for (const x of rows) by.set(proj(x.r), [...(by.get(proj(x.r)) ?? []), x]);
  const table = [...by.entries()]
    .map(([p, xs]) => {
      const notes = xs.map((x) => x.r.note).filter(Boolean);
      const topics = count(notes.flatMap((n) => n!.topics), (t) => t.toLowerCase()).slice(0, 4).map((t) => t.label).join(", ");
      return {
        p,
        sessions: xs.length,
        prompts: xs.reduce((n, x) => n + asked(x, now, days), 0),
        machines: [...new Set(xs.map((x) => x.machine))].join(", "),
        last: Math.max(...xs.map((x) => x.r.updatedAt)),
        done: notes.reduce((n, x) => n + x!.done.length, 0),
        open: notes.reduce((n, x) => n + x!.open.length, 0),
        topics,
      };
    })
    .sort((a, b) => b.prompts - a.prompts);
  return {
    kpis: [
      { label: "Active projects", value: String(table.length), accent: "cyan" },
      { label: "Busiest", value: table[0]?.p ?? "-", hint: table[0] ? counted(table[0].prompts, "prompt") : "", accent: "violet" },
      { label: "Most open", value: [...table].sort((a, b) => b.open - a.open)[0]?.p ?? "-", accent: "rose" },
      { label: "Unsorted sessions", value: String(by.get("Unsorted")?.length ?? 0), hint: "no project", accent: "amber" },
    ],
    charts: [
      { title: "Prompts by project", bars: table.filter((t) => t.p !== "Unsorted").slice(0, 12).map((t) => ({ label: t.p, value: t.prompts })) },
      { title: "Open items by project", bars: table.filter((t) => t.open).sort((a, b) => b.open - a.open).slice(0, 12).map((t) => ({ label: t.p, value: t.open })) },
    ],
    tables: [
      {
        title: "Projects",
        columns: ["Project", "Sessions", "Prompts", "Done", "Open", "Last active", "Machines", "Topics"],
        rows: table.map((t) => [t.p, t.sessions, t.prompts, t.done, t.open, day(t.last), t.machines, t.topics]),
      },
    ],
    notes: table.slice(0, 5).map((t) => `**${t.p}**: ${counted(t.sessions, "session")}, ${counted(t.prompts, "prompt")}, ${t.done} done, ${t.open} open, last ${day(t.last)} (${t.machines}).`),
  };
}

/** Machine Activity: who did the work, and when in the day. */
export function machineActivity(all: MRow[], now: number, days: number, extra: Record<string, { version?: string; online?: boolean; recordAge?: number }> = {}): Parts {
  const every = inWindow(all, now, days);
  const rows = ownInWindow(all, now, days);
  const machines = [...new Set(all.map((x) => x.machine))];
  const { cells } = activityGrid(all, now, days);
  const hours = Array.from({ length: 24 }, (_, h) => ({ label: hourText(h), value: cells.reduce((n, d) => n + d[h], 0) }));
  const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d, i) => ({ label: d, value: cells[i].reduce((n, v) => n + v, 0) }));
  const peak = [...hours].sort((a, b) => b.value - a.value)[0];
  return {
    kpis: [
      { label: "Machines", value: String(machines.length), hint: "with a session record", accent: "cyan" },
      { label: "Active", value: String(new Set(rows.map((x) => x.machine)).size), hint: period(days), accent: "lime" },
      { label: "Busiest hour", value: peak?.value ? peak.label : "-", accent: "violet" },
      { label: "Kept after deletion", value: String(real(all).filter((x) => x.r.goneAt).length), hint: "sessions gone from disk", accent: "amber" },
    ],
    charts: [
      { title: "Sessions at work by hour of day (local time)", kind: "columns", bars: hours },
      { title: "Sessions at work by weekday", kind: "columns", bars: weekdays },
      { title: "Prompts by machine", bars: count(every, (x) => x.machine, (x) => asked(x, now, days)).slice(0, 12) },
    ],
    tables: [
      {
        title: "Machines",
        columns: ["Machine", "Sessions (all)", "In period", "Prompts", "Noted", "Gone from disk", "Version", "Record updated"],
        rows: machines
          .map((m) => {
            const mine = all.filter((x) => x.machine === m && !isShort(x.r));
            const inP = rows.filter((x) => x.machine === m);
            const e = extra[m] ?? {};
            return [m, mine.length, inP.length, every.filter((x) => x.machine === m).reduce((n, x) => n + asked(x, now, days), 0), mine.filter((x) => x.r.note).length, mine.filter((x) => x.r.goneAt).length, e.version ?? "", e.recordAge ? `${Math.round((now - e.recordAge) / 3_600_000)} h ago` : ""] as (string | number)[];
          })
          .sort((a, b) => Number(b[2]) - Number(a[2])),
      },
    ],
    notes: [leftOut(every.length - rows.length), peak?.value ? `Most sessions are at work around ${peak.label}.` : "", `${counted(machines.length, "machine")} ${machines.length === 1 ? "keeps" : "keep"} a session record; a machine on an older version keeps none until it is updated.`].filter(Boolean),
  };
}

/** Topics & Trends: what the notes are about, this period against the one before. */
export function topicTrends(all: MRow[], now: number, days: number): Parts {
  const cur = ownInWindow(all, now, days).filter((x) => x.r.note);
  const prev = real(all).filter((x) => x.r.note && x.r.updatedAt >= now - 2 * days * DAY && x.r.updatedAt < now - days * DAY);
  const topics = (xs: MRow[]) => count(xs.flatMap((x) => x.r.note!.topics), (t) => t.toLowerCase());
  const c = topics(cur);
  const p = new Map(topics(prev).map((t) => [t.label, t.value]));
  const rising = c.map((t) => ({ label: t.label, value: t.value - (p.get(t.label) ?? 0) })).filter((t) => t.value > 0).sort((a, b) => b.value - a.value);
  const fading = [...p.entries()].map(([label, v]) => ({ label, value: v - (c.find((t) => t.label === label)?.value ?? 0) })).filter((t) => t.value > 0).sort((a, b) => b.value - a.value);
  return {
    kpis: [
      { label: "Topics", value: String(c.length), accent: "magenta" },
      { label: "Top topic", value: c[0]?.label ?? "-", hint: c[0] ? counted(c[0].value, "session") : "", accent: "cyan" },
      { label: "Rising", value: rising[0]?.label ?? "-", accent: "lime" },
      { label: "Fading", value: fading[0]?.label ?? "-", accent: "amber" },
    ],
    charts: [
      { title: "Top topics", bars: c.slice(0, 15) },
      { title: "Rising vs the previous period", bars: rising.slice(0, 12) },
      { title: "Fading vs the previous period", bars: fading.slice(0, 12) },
    ],
    tables: [
      {
        title: "Topics",
        columns: ["Topic", "Sessions now", "Before", "Projects"],
        rows: c.slice(0, 60).map((t) => [t.label, t.value, p.get(t.label) ?? 0, [...new Set(cur.filter((x) => x.r.note!.topics.some((y) => y.toLowerCase() === t.label)).map((x) => proj(x.r)))].slice(0, 4).join(", ")]),
      },
    ],
    notes: [c.length ? `Most-mentioned: ${c.slice(0, 6).map((t) => t.label).join(", ")}.` : "No topics yet: they come from session notes."],
  };
}

/** Web chats: what came in from ChatGPT / Claude.ai / Gemini app exports. */
const chatSource = (s: string): string => (s === "chatgpt" ? "ChatGPT" : s === "gemini" ? "Gemini app" : "Claude.ai");
export function webChats(convos: { source: string; title: string; createdAt: number; messageCount: number; processed: boolean }[], historyNotes: number, now: number, days: number): Parts {
  const months = count(convos.filter((c) => c.createdAt), (c) => new Date(c.createdAt).toISOString().slice(0, 7)).sort((a, b) => a.label.localeCompare(b.label)).slice(-18);
  const recent = convos.filter((c) => c.createdAt >= now - days * DAY);
  const processed = convos.filter((c) => c.processed).length;
  return {
    kpis: [
      { label: "Web chats", value: fmt(convos.length), hint: "in this machine's imports", accent: "cyan" },
      { label: "Distilled", value: pct(processed, convos.length), hint: `${processed} into notes`, accent: "lime" },
      { label: "History notes", value: String(historyNotes), hint: "in the vault, all machines", accent: "violet" },
      { label: `New in ${days} d`, value: String(recent.length), accent: "amber" },
    ],
    charts: [
      { title: "Web chats by source", kind: "share", bars: count(convos, (c) => chatSource(c.source)) },
      { title: "Web chats by month", kind: "trend", bars: months },
    ],
    tables: [
      {
        title: "Longest web chats",
        columns: ["Title", "Source", "Date", "Messages", "Distilled"],
        rows: [...convos].sort((a, b) => b.messageCount - a.messageCount).slice(0, 40).map((c) => [c.title.slice(0, 70), chatSource(c.source), day(c.createdAt), c.messageCount, c.processed ? "yes" : "not yet"]),
      },
    ],
    notes: [
      convos.length ? `${convos.length} web chats were imported on this machine; ${historyNotes} distilled History notes are in the shared vault, which the Hub searches.` : `No web chats imported on this machine; the vault holds ${historyNotes} History notes from earlier imports.`,
      "To add more: in ChatGPT, Settings → Data controls → Export data; in Claude.ai, Settings → Privacy → Export data; for the Gemini app, a Google Takeout export as JSON (the steps stand on Import). Leave the zip in Downloads: it is imported and distilled by itself within half an hour.",
    ],
  };
}

/** Sessions at work by weekday (0 = Sunday) and hour, local time: each hour of each day a session worked in (rule 331). */
export function activityGrid(all: MRow[], now: number, days: number): { cells: number[][]; max: number; total: number } {
  const cells = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  const rows = ownInWindow(all, now, days);
  const from = dayBack(now, days - 1);
  for (const x of rows) for (const s of spotsOf(x.r)) if (s.day >= from) cells[new Date(`${s.day}T12:00:00`).getDay()][s.hour]++;
  return { cells, max: Math.max(1, ...cells.flat()), total: rows.length };
}
