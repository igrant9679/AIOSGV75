/**
 * The session and chat inventory's pure parts (lib/inventory.ts gathers; scripts/test-inventory.mjs tests this).
 *
 * The owner asked the Hub (2026-11-30) for "an inventory of all the chats/sessions, across all of the machines,
 * that have been dormant for 6 months" and got "I can't give you a reliable inventory": every list Daedalus could
 * read was cut (500 sessions per machine in the shared copies, 20,000 characters per read), this machine's own
 * sessions were in none of them, and nothing could filter by date. So the inventory filters where the data is,
 * says what it covered, and returns compact rows.
 */

export type InvKind = "session" | "chat";

export interface InvRow {
  kind: InvKind;
  /** the machine's label (a chat: the machine it was had on) */
  machine: string;
  /** a session: claude / codex / …; a chat: the agent */
  tool: string;
  project: string;
  title: string;
  /** last activity, ms */
  last: number;
  started: number;
  turns: number;
  /** a session's key, for de-duplication (a session copied between machines) */
  key?: string;
  /** its note (rule 66): what it was for and did, and what it left open */
  summary?: string;
  open?: string[];
  /** no longer on its machine's disk: known from the machine's session record */
  gone?: boolean;
}

export interface InvQuery {
  kind: "sessions" | "chats" | "all";
  /** last activity before this (ms): dormant / idle since */
  lastBefore?: number;
  /** last activity on or after this (ms): active since */
  lastAfter?: number;
  machines: string[];
  tools: string[];
  q: string;
  /** only sessions whose note lists something left open */
  open: boolean;
  limit: number;
  sort: "oldest" | "newest";
}

const DAY = 86_400_000;

/** "180", "180d", "6m", "26w", "1y" → that long before `now` (months and years by the calendar). */
export function agoFrom(spec: string, now: number): number | undefined {
  const m = /^\s*(\d{1,4})\s*(d|day|days|w|wk|week|weeks|m|mo|month|months|y|yr|year|years)?\s*$/i.exec(spec);
  if (!m) return undefined;
  const n = Number(m[1]);
  const unit = (m[2] ?? "d").toLowerCase();
  if (unit.startsWith("d")) return now - n * DAY;
  if (unit.startsWith("w")) return now - n * 7 * DAY;
  const d = new Date(now);
  if (unit.startsWith("m")) d.setMonth(d.getMonth() - n);
  else d.setFullYear(d.getFullYear() - n);
  return d.getTime();
}

/** "2026-05-30" (start of that day, UTC) or any date Date.parse reads. */
export function dateFrom(spec: string): number | undefined {
  const s = spec.trim();
  if (!s) return undefined;
  const t = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T00:00:00Z`) : Date.parse(s);
  return Number.isFinite(t) ? t : undefined;
}

const list = (v: string | null) =>
  (v ?? "")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 20);

/**
 * Query parameters: kind=sessions|chats|all; idle=6m (or idleDays=180, or before=YYYY-MM-DD): last activity
 * before then; active=7d (or activeDays=7, or after=YYYY-MM-DD): last activity since then; machine=a,b; tool=a,b;
 * q=words (every one) in the title, project or note; open=1: only sessions with something left open; sort=oldest|newest; limit (1-5000, default 200).
 */
export function parseInventoryQuery(sp: URLSearchParams, now = Date.now()): InvQuery {
  const kindRaw = (sp.get("kind") ?? "all").toLowerCase();
  const kind = kindRaw.startsWith("session") ? "sessions" : kindRaw.startsWith("chat") ? "chats" : "all";
  const idle = sp.get("idle") ?? (sp.get("idleDays") ? `${sp.get("idleDays")}d` : "");
  const active = sp.get("active") ?? (sp.get("activeDays") ? `${sp.get("activeDays")}d` : "");
  const lastBefore = (idle ? agoFrom(idle, now) : undefined) ?? dateFrom(sp.get("before") ?? "");
  const lastAfter = (active ? agoFrom(active, now) : undefined) ?? dateFrom(sp.get("after") ?? "");
  const limit = Math.max(1, Math.min(5000, Math.floor(Number(sp.get("limit")) || 200)));
  const sortRaw = (sp.get("sort") ?? "").toLowerCase();
  // a "dormant" question reads best oldest first; anything else newest first
  const sort = sortRaw === "oldest" || sortRaw === "newest" ? sortRaw : lastBefore !== undefined && lastAfter === undefined ? "oldest" : "newest";
  return { kind, lastBefore, lastAfter, machines: list(sp.get("machine")), tools: list(sp.get("tool")), q: (sp.get("q") ?? "").trim().toLowerCase().slice(0, 200), open: /^(1|true|yes)$/i.test(sp.get("open") ?? ""), limit, sort };
}

/** The same filters as query parameters again, for asking another machine for its own rows. */
export function queryParams(q: InvQuery, limit = 5000): string {
  const p = new URLSearchParams();
  if (q.lastBefore !== undefined) p.set("before", new Date(q.lastBefore).toISOString());
  if (q.lastAfter !== undefined) p.set("after", new Date(q.lastAfter).toISOString());
  if (q.tools.length) p.set("tool", q.tools.join(","));
  if (q.q) p.set("q", q.q);
  if (q.open) p.set("open", "1");
  p.set("limit", String(limit));
  return p.toString();
}

/** A machine filter matches its label or computer name, whole or in part ("legion" = IdrisLegion7). */
export function machineMatches(filter: string[], label: string, host = ""): boolean {
  if (!filter.length) return true;
  const a = label.toLowerCase(), b = host.toLowerCase();
  return filter.some((f) => a.includes(f) || (b && b.includes(f)));
}

export function rowMatches(r: InvRow, q: InvQuery, host = ""): boolean {
  if (q.kind === "sessions" && r.kind !== "session") return false;
  if (q.kind === "chats" && r.kind !== "chat") return false;
  if (q.lastBefore !== undefined && !(r.last < q.lastBefore)) return false;
  if (q.lastAfter !== undefined && !(r.last >= q.lastAfter)) return false;
  if (!machineMatches(q.machines, r.machine, host)) return false;
  if (q.tools.length && !q.tools.some((t) => r.tool.toLowerCase().includes(t))) return false;
  if (q.open && !r.open?.length) return false;
  if (q.q) {
    const text = `${r.title} ${r.project} ${r.summary ?? ""} ${(r.open ?? []).join(" ")}`.toLowerCase();
    if (!q.q.split(/\s+/).filter(Boolean).every((w) => text.includes(w))) return false;
  }
  return true;
}

/** One session seen on two machines (copied or moved) counts once: the copy with the later activity. */
export function dedupe(rows: InvRow[]): InvRow[] {
  const byKey = new Map<string, InvRow>();
  const out: InvRow[] = [];
  for (const r of rows) {
    if (!r.key) {
      out.push(r);
      continue;
    }
    const prev = byKey.get(r.key);
    if (!prev || r.last > prev.last) byKey.set(r.key, r);
  }
  return [...out, ...byKey.values()];
}

const day = (t: number) => (t > 0 ? new Date(t).toISOString().slice(0, 10) : "");
const tally = (rows: InvRow[], key: (r: InvRow) => string) => {
  const m: Record<string, number> = {};
  for (const r of rows) m[key(r) || "unknown"] = (m[key(r) || "unknown"] ?? 0) + 1;
  return Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1]));
};

export const COLUMNS = ["kind", "machine", "tool", "project", "title", "lastActive", "started", "turns", "summary", "open"] as const;

/** Counts over everything that matched, then the first `limit` rows as compact arrays (COLUMNS). */
export function summarize(rows: InvRow[], q: InvQuery) {
  const sorted = [...rows].sort((a, b) => (q.sort === "oldest" ? a.last - b.last : b.last - a.last));
  const shown = sorted.slice(0, q.limit);
  return {
    matched: rows.length,
    byKind: tally(rows, (r) => r.kind),
    byMachine: tally(rows, (r) => r.machine),
    byTool: tally(rows, (r) => r.tool),
    oldest: day(sorted.length ? Math.min(...sorted.map((r) => r.last).filter((t) => t > 0)) : 0),
    newest: day(sorted.length ? Math.max(...sorted.map((r) => r.last)) : 0),
    columns: COLUMNS,
    rows: shown.map((r) => [r.kind, r.machine, r.tool, r.project, r.title.replace(/\s+/g, " ").slice(0, 90) + (r.gone ? " (no longer on the machine)" : ""), day(r.last), day(r.started), r.turns, (r.summary ?? "").slice(0, 240), (r.open ?? []).join("; ").slice(0, 240)]),
    notShown: Math.max(0, sorted.length - shown.length),
  };
}

/** Plain words for the filters, so an answer can say what was asked for. */
export function describeQuery(q: InvQuery): string {
  const parts = [q.kind === "all" ? "sessions and chats" : q.kind];
  if (q.lastBefore !== undefined) parts.push(`last active before ${day(q.lastBefore)}`);
  if (q.lastAfter !== undefined) parts.push(`last active on or after ${day(q.lastAfter)}`);
  if (q.machines.length) parts.push(`on ${q.machines.join(", ")}`);
  if (q.tools.length) parts.push(`tool ${q.tools.join(", ")}`);
  if (q.q) parts.push(`mentioning "${q.q}"`);
  if (q.open) parts.push("with something left open");
  return parts.join(", ");
}
