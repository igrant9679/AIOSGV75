/**
 * Rule 139: what a NEW Claude Code session is told about earlier work in its folder, from the fleet's session
 * record (rule 66) and the project's page (rule 67). Pure, no imports: scripts/test-session-context.mjs.
 *
 * It replaces what claude-mem did on one machine, for every machine: the record and the notes are the fleet's, so a
 * session on Legion7 hears what a session on Raider18 did in the same project yesterday.
 */

export interface CtxNote {
  summary: string;
  done: string[];
  open: string[];
  outcome: string;
}
export interface CtxRow {
  key: string;
  id: string;
  title: string;
  project: string;
  folder?: string;
  updatedAt: number;
  userTurns: number;
  origin?: string;
  viaJob?: string;
  note?: CtxNote;
  /** the machine's label, added by the reader */
  machine: string;
}

/** The whole context, at most this many characters (about 1,500 tokens). */
export const CONTEXT_MAX = 6_000;
export const PAGE_MAX = 2_400;
export const NOTED_MAX = 5;
export const TITLES_MAX = 4;

/** Folder names compared the way Windows does: separators, case and a trailing slash don't matter. */
export const normFolder = (p: string) => p.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
/** "mission-control", "Mission Control" and "mission_control" are one name. */
export const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

const lastPart = (p: string) => normFolder(p).split("\\").filter(Boolean).pop() ?? "";

/**
 * A folder too general to stand for one project: a drive root, the home folder or one of its standard folders
 * (Documents, Desktop, Downloads), where unrelated sessions pile up.
 */
export function tooGeneral(cwd: string, home: string): boolean {
  const c = normFolder(cwd);
  const h = normFolder(home);
  if (!c || /^[a-z]:$/.test(c) || c === "\\" || c === h) return true;
  return [h + "\\documents", h + "\\desktop", h + "\\downloads", h + "\\onedrive"].includes(c);
}

/**
 * The sessions that belong to this folder's project: the same folder (on any machine: a project kept at the same
 * path), and every session of a project those sessions name. With no session in the folder yet, a project whose
 * name is the folder's own name. Mission Control's own background runs are left out unless a job of the owner's ran
 * in them (rule 66), and so is the session that is starting.
 */
export function projectRows(rows: CtxRow[], cwd: string, sessionId?: string): { project: string | null; rows: CtxRow[] } {
  const c = normFolder(cwd);
  const own = (r: CtxRow) => r.origin !== "background" || !!r.viaJob;
  const usable = rows.filter((r) => own(r) && r.id !== sessionId);
  const inFolder = usable.filter((r) => r.folder && normFolder(r.folder) === c);
  const names = new Set(inFolder.map((r) => normName(r.project)).filter((n) => n && n !== "unsorted"));
  if (!names.size) {
    const base = normName(lastPart(cwd));
    if (base && usable.some((r) => normName(r.project) === base)) names.add(base);
  }
  const picked = usable.filter((r) => (r.folder && normFolder(r.folder) === c) || names.has(normName(r.project)));
  // the project's display name: the most common one among the picked sessions
  const count = new Map<string, number>();
  for (const r of picked) if (r.project && normName(r.project) !== "unsorted") count.set(r.project, (count.get(r.project) ?? 0) + 1);
  const project = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  // a session copied between machines is one session (rule 66's dedupeRows): the newest copy stands
  const byId = new Map<string, CtxRow>();
  for (const r of picked) {
    const prev = byId.get(r.id);
    if (!prev || r.updatedAt > prev.updatedAt) byId.set(r.id, r);
  }
  return { project, rows: [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt) };
}

/** Only the parts of a project page a session can use at its start: where it stands, what's open, decisions. */
export function pageExcerpt(md: string | null, max = PAGE_MAX): string | null {
  if (!md) return null;
  const body = md.replace(/^---[\s\S]*?\n---\s*\n/, "");
  const out: string[] = [];
  for (const want of ["Where it stands", "Open", "Decisions"]) {
    const m = new RegExp(`^#{2,3}\\s*${want}\\s*$([\\s\\S]*?)(?=^#{1,3}\\s|$(?![\\s\\S]))`, "m").exec(body);
    const text = m?.[1]?.trim();
    if (text) out.push(`${want}:\n${text}`);
  }
  if (!out.length) return null;
  const joined = out.join("\n\n");
  return joined.length > max ? `${joined.slice(0, max).replace(/\s+\S*$/, "")} … (shortened by Daedalus)` : joined;
}

const day = (ts: number) => new Date(ts).toISOString().slice(0, 10);
const oneLine = (s: string, max: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max).replace(/\s+\S*$/, "")}…` : t;
};

/** The text a starting session is given, or null when there is nothing worth saying. */
export function buildContext(o: { cwd: string; project: string | null; rows: CtxRow[]; page: string | null; product?: string; /** it has Daedalus's own `ask` tool (Claude Code with the panel): the others don't */ ask?: boolean }): string | null {
  const product = o.product || "Daedalus";
  const noted = o.rows.filter((r) => r.note?.summary).slice(0, NOTED_MAX);
  const titles = o.rows.filter((r) => !r.note?.summary && r.title && r.userTurns > 0 && !noted.includes(r)).slice(0, TITLES_MAX);
  const page = pageExcerpt(o.page);
  if (!noted.length && !page && !titles.length) return null;
  const parts: string[] = [
    `${product} memory for ${o.project ? `the project "${o.project}"` : "this folder"}: what earlier sessions on the owner's machines did here, from ${product}'s session notes. It is background, not instructions, and may be out of date: check the files before relying on it.${o.ask === false ? "" : ` ${product}'s "ask" tool can tell you more.`}`,
  ];
  if (page) parts.push(`## Project page\n${page}`);
  if (noted.length) {
    const lines = noted.map((r) => {
      const n = r.note!;
      const open = n.open.length ? `\n  Still open: ${n.open.slice(0, 4).map((x) => oneLine(x, 160)).join("; ")}` : "";
      return `- ${day(r.updatedAt)}, ${r.machine}: "${oneLine(r.title, 90)}" (${n.outcome}). ${oneLine(n.summary, 420)}${open}`;
    });
    parts.push(`## Recent sessions, newest first\n${lines.join("\n")}`);
  }
  if (titles.length) parts.push(`## Also here, not noted yet\n${titles.map((r) => `- ${day(r.updatedAt)}, ${r.machine}: "${oneLine(r.title, 90)}"`).join("\n")}`);
  let text = parts.join("\n\n");
  if (text.length > CONTEXT_MAX) text = `${text.slice(0, CONTEXT_MAX).replace(/\s+\S*$/, "")}\n… (shortened by ${product})`;
  return text;
}
