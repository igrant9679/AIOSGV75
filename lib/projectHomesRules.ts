/**
 * Project homes (rule 199): a project that lives on ONE machine says so, once, for the whole network. The owner
 * (2026-12-22): MissionForge's work happens on WIN-06, but nothing in Daedalus could tell. Its sessions run in a handoff
 * folder (notes, a test rig), its code is a separate clone, the network has no GitHub list, and neither folder is named
 * after the repository, so Work, Incidents and the Hub found no machine at all, and Hermes would have had to guess.
 *
 * A home is: a name (+ other words it is called by), the machine, the folder its sessions start in, and the folder its
 * code is in (the same folder unless said otherwise), with the repository read from that folder's own git remote on the
 * machine. Everything that places work automatically (Work, Incidents, Community intake, LevelUp hand-offs) sends a
 * homed repository's work there and nowhere else; a request that names the project (the Hub, Hermes, Telegram, the
 * Claude connector) starts there. Pure: no imports, tested by scripts/test-project-homes.mjs.
 */

export interface ProjectHome {
  /** a slug of the name */
  id: string;
  name: string;
  /** other names it goes by (the repository's own name is matched without being listed) */
  words: string[];
  /** "owner/name", lowercase: read from the code folder's git remote when the home was saved */
  repo?: string;
  /** the machine's computer name, and its label when saved */
  host: string;
  hostLabel?: string;
  /** where its sessions start */
  folder: string;
  /** where its code is, when that isn't `folder` (a handoff folder of notes beside a clone, say) */
  code?: string;
  at: number;
  by?: string;
}

export const MAX_HOMES = 100;
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._&+'-]{1,59}$/u;
const HOST_RE = /^[\w.-]{1,80}$/;
const REPO_RE = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
/** words that are Daedalus's own, or too common to mean one project: a home may not be called by them */
const RESERVED = new Set(
  "all any app apps the my our this that it work hub fleet board inbox flow projects project sessions session agents agent machines machine network networks daedalus hermes claude codex glm telegram jarvis talos github levelup level up incidents incident updates update reports report settings".split(" "),
);

export const homeId = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "project";

/** An absolute folder (Windows drive or POSIX), no "..", no control characters; else null. "~" is not a home. */
export function cleanFolder(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const f = v.trim().replace(/[\\/]+$/, "");
  if (!f || f.length > 400 || /[\u0000-\u001f]/.test(f)) return null;
  if (!/^[A-Za-z]:[\\/]/.test(f) && !f.startsWith("/")) return null;
  if (f.split(/[\\/]/).some((p) => p === "..")) return null;
  return f;
}

const cleanWord = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const w = v.replace(/\s+/g, " ").trim();
  if (w.length < 3 || w.length > 40 || !NAME_RE.test(w) || RESERVED.has(w.toLowerCase())) return null;
  return w;
};

/** One home from anything (the file, a request); null when a part that matters is missing or wrong. */
export function cleanHome(x: unknown): ProjectHome | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  const name = cleanWord(o.name);
  const host = typeof o.host === "string" && HOST_RE.test(o.host) ? o.host : null;
  const folder = cleanFolder(o.folder);
  if (!name || !host || !folder) return null;
  const code = cleanFolder(o.code);
  const words = [...new Set((Array.isArray(o.words) ? o.words : []).map(cleanWord).filter((w): w is string => !!w && w.toLowerCase() !== name.toLowerCase()))].slice(0, 8);
  const repo = typeof o.repo === "string" && REPO_RE.test(o.repo.trim()) ? o.repo.trim().toLowerCase() : undefined;
  return {
    id: homeId(name),
    name,
    words,
    ...(repo ? { repo } : {}),
    host,
    ...(typeof o.hostLabel === "string" && o.hostLabel.trim() ? { hostLabel: o.hostLabel.trim().slice(0, 80) } : {}),
    folder,
    ...(code && code.toLowerCase() !== folder.toLowerCase() ? { code } : {}),
    at: typeof o.at === "number" && Number.isFinite(o.at) ? o.at : 0,
    ...(typeof o.by === "string" && o.by.trim() ? { by: o.by.replace(/[\r\n<>]/g, " ").trim().slice(0, 60) } : {}),
  };
}

export function cleanHomes(x: unknown): ProjectHome[] {
  const list = Array.isArray(x) ? x : x && typeof x === "object" && Array.isArray((x as { homes?: unknown }).homes) ? (x as { homes: unknown[] }).homes : [];
  const out: ProjectHome[] = [];
  for (const h of list.map(cleanHome)) if (h && !out.some((o) => o.id === h.id)) out.push(h);
  return out.slice(0, MAX_HOMES);
}

/** Where a home's code work runs: its code folder, else the folder its sessions use. */
export const codeFolder = (h: Pick<ProjectHome, "folder" | "code">): string => h.code || h.folder;

/** The names a home answers to, lowercase: its name, its words and the repository's own name. */
export function namesOf(h: Pick<ProjectHome, "name" | "words" | "repo">): string[] {
  const repoName = h.repo?.split("/")[1];
  return [...new Set([h.name, ...h.words, ...(repoName && repoName.length >= 3 ? [repoName] : [])].map((w) => w.toLowerCase()))];
}

/**
 * Add or replace a home (by its id). A repository has one home, and a name or word one project: a clash is refused in
 * words, never resolved by guessing which was meant.
 */
export function upsertHome(list: ProjectHome[], h: ProjectHome): { homes: ProjectHome[] } | { error: string } {
  const others = list.filter((o) => o.id !== h.id);
  if (h.repo) {
    const same = others.find((o) => o.repo === h.repo);
    if (same) return { error: `${h.repo} already has a home: ${same.name} on ${same.hostLabel ?? same.host}. Change that one instead.` };
  }
  const mine = namesOf(h);
  for (const o of others) {
    const clash = namesOf(o).find((w) => mine.includes(w));
    if (clash) return { error: `"${clash}" already means ${o.name}. Pick another name or word.` };
  }
  if (others.length >= MAX_HOMES) return { error: `${MAX_HOMES} homes at most.` };
  return { homes: [...others, h].sort((a, b) => a.name.localeCompare(b.name)) };
}

export const homeForRepo = (homes: ProjectHome[], repo: string | undefined | null): ProjectHome | undefined =>
  repo ? homes.find((h) => h.repo && h.repo === repo.toLowerCase()) : undefined;

export function homeByName(homes: ProjectHome[], v: unknown): ProjectHome | undefined {
  if (typeof v !== "string" || !v.trim()) return undefined;
  const q = v.trim().toLowerCase();
  return homes.find((h) => h.id === q) ?? homes.find((h) => namesOf(h).includes(q)) ?? homes.find((h) => h.repo === q);
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A project with a home named in a request. `leading`: the request STARTS with it ("MissionForge: fix…", "@MissionForge
 * fix…", "In MissionForge, fix…", "For MissionForge - …"), and `rest` is the request without that part. Named anywhere
 * else, `rest` is the whole text. The longest name wins ("MissionForge App" over "MissionForge"); whole words only.
 */
export function homeInText(text: string, homes: ProjectHome[]): { home: ProjectHome; name: string; leading: boolean; rest: string } | null {
  const t = text.trim();
  if (!t || !homes.length) return null;
  const all = homes.flatMap((h) => namesOf(h).map((n) => ({ h, n }))).sort((a, b) => b.n.length - a.n.length);
  for (const { h, n } of all) {
    const name = esc(n).replace(/\\? /g, "[\\s_-]+");
    const lead = new RegExp(`^(?:@|(?:in|for|on)\\s+(?:the\\s+)?)?${name}(?:'s)?(?:\\s+(?:app|project|repo(?:sitory)?))?\\s*(?::|,|-|–|—)\\s*`, "i").exec(t) ?? new RegExp(`^@${name}\\b\\s*`, "i").exec(t);
    if (lead) return { home: h, name: n, leading: true, rest: t.slice(lead[0].length).trim() };
    if (new RegExp(`(?:^|[^\\p{L}\\p{N}_-])${name}(?![\\p{L}\\p{N}_-])`, "iu").test(t)) return { home: h, name: n, leading: false, rest: t };
  }
  return null;
}

/**
 * Whether a code folder's state is safe for work nobody watches (an Incidents fix, Autopilot) to commit in. Autopilot
 * makes its own branch only from the main line; on any other branch it commits to THAT branch. On 2026-12-22
 * MissionForge's clone on WIN-06 was on PhoenixRaise's feature branch with 22 files not committed: a fix there would have
 * landed on PhoenixRaise's work. Fine: on the base, a main-line name, or one of Autopilot's own branches (a second try).
 */
export function codeFolderProblem(st: { git?: boolean; branch?: string; onBase?: boolean; base?: string; detached?: boolean } | null | undefined): string | null {
  if (!st) return "its code folder couldn't be read";
  if (!st.git) return "its code folder isn't a git folder";
  if (st.detached || !st.branch) return "its code folder isn't on a branch";
  if (st.onBase || /^(main|master|trunk|develop)$/.test(st.branch) || st.branch.startsWith("autopilot/")) return null;
  return `its code folder is on the branch ${st.branch}, not ${(st.base ?? "main").replace(/^origin\//, "")}: a fix there would land on that branch's work`;
}

/** "MissionForge's home is WIN-06" */
export const homeLine = (h: Pick<ProjectHome, "name" | "host" | "hostLabel">): string => `${h.name}'s home is ${h.hostLabel ?? h.host}`;
