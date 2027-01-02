import { modelFor } from "./aiModels";
import { isAuthExpired } from "./signInRules";
import { repoOfFolder } from "./folderRepo";
import { isTestProject, looksLikeCommand, notAProjectName } from "./folderRules";
import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { vaultInfo } from "./vault";
import { buildDocx, type Block } from "./docxWriter";
import { readStoredSync, replaceFile } from "./safeWrite";
import {
  asidesDue,
  cleanSettings,
  commitMarks,
  customPeriod,
  duePeriods,
  hasActivity,
  lastPeriod,
  oneReport,
  parseWritten,
  projectKey,
  reportBlocks,
  dayKey,
  digestHtml,
  digestNow,
  digestSubject,
  digestText,
  emailDue,
  inShortOf,
  type DigestItem,
  type DigestState,
  reportFileName,
  reportHtml,
  reportMarkdown,
  reportSubject,
  reportPrompt,
  safeName,
  sessionInPeriod,
  endCut,
  isCut,
  mayWrite,
  withTry,
  type CommitFact,
  type Facts,
  type Period,
  type ReportSettings,
  type SessionFact,
} from "./projectReportRules";

/**
 * Project reports (rule 183; pure parts lib/projectReportRules.ts). The owner asked (2026-12-17) for reports "like
 * the one attached" (their MissionCommand "What changed" document) about each project, daily, weekly, monthly and
 * on demand. A report is written by Claude Sonnet with every tool off over facts gathered here, and saved as a
 * Word file in Project outputs (<folder>/<client>/Project reports/<project>/), with a copy and the Markdown in
 * data/project-reports/ on the machine that made it. Never in the vault: commit messages of private repositories
 * stay out of it (rule 44).
 *
 * Facts: commits from GitHub with this machine's GitHub CLI sign-in (files and lines for up to 60), else the GitHub
 * report's own list (7 days, said in the report); merged pull requests, releases and closed issues from the report;
 * every machine's session notes for the project (rule 66); Work tasks finished and waiting on the owner; GitHub's
 * waiting-on-you signals and status documents; the living project page (rule 67).
 *
 * Scheduled reports are made by ONE machine, the Work home (else the master), in the scheduler's instance, one per
 * 10-minute tick, held by the fleet pause, capped per day, only for projects that had work in the period.
 * Settings: vault Cluster/project-reports.json. On demand: POST /api/project-reports, on the machine asked.
 */

const DATA = path.join(process.cwd(), "data", "project-reports");
const LOG = path.join(process.cwd(), "data", "project-reports.json");
const settingsFile = () => path.join(vaultInfo().base, "Cluster", "project-reports.json");
const TICK_MS = 10 * 60_000;
const DAY = 86_400_000;

export interface ReportEntry {
  id: string;
  key: string;
  project: string;
  kind: Period["kind"];
  label: string;
  periodKey: string;
  at: number;
  /** "same" / "small" (rule 268): its changes got no report of their own; `note` says why */
  state: "running" | "done" | "failed" | "empty" | "same" | "small";
  by: "schedule" | "you";
  note?: string;
  /** what a finished report told (rule 268): stays on this machine */
  marks?: string[];
  from?: number;
  to?: number;
  /** where the Word file was saved (Project outputs, relative to its folder), else only here */
  where?: string;
  file?: string;
  commits?: number;
  sessions?: number;
  error?: string;
  /** rule 387: how often a restart cut it off while it was being written */
  cuts?: number;
  /** rule 190: when it was emailed, how many tries, and the last reason it couldn't be */
  emailedAt?: number;
  emailTries?: number;
  emailTriedAt?: number;
  emailError?: string;
}

// ─── settings and the log ───

export function readSettings(): ReportSettings {
  try {
    return cleanSettings(readStoredSync(settingsFile()));
  } catch {
    return cleanSettings({});
  }
}
export async function saveSettings(patch: Partial<ReportSettings>): Promise<ReportSettings> {
  const next = cleanSettings({ ...readSettings(), ...patch, kinds: { ...readSettings().kinds, ...(patch.kinds ?? {}) } });
  await fsp.mkdir(path.dirname(settingsFile()), { recursive: true });
  await replaceFile(settingsFile(), JSON.stringify(next, null, 2));
  return next;
}

function readLog(): ReportEntry[] {
  try {
    const j = readStoredSync(LOG);
    return Array.isArray(j) ? (j as ReportEntry[]) : [];
  } catch {
    return [];
  }
}
let logChain: Promise<unknown> = Promise.resolve();
function updateLog(fn: (l: ReportEntry[]) => ReportEntry[]): Promise<void> {
  const run = logChain.then(async () => {
    const next = fn(readLog()).slice(-300);
    await fsp.mkdir(path.dirname(LOG), { recursive: true });
    await replaceFile(LOG, JSON.stringify(next, null, 1));
  });
  logChain = run.catch(() => {});
  return run;
}
export function recentReports(limit = 40): ReportEntry[] {
  return readLog().slice(-limit).reverse().map(({ marks: _marks, ...e }) => e);
}
/** The machine that writes the scheduled reports when it isn't this one (the Work home, else the master); null = this one. */
export async function reporterElsewhere(): Promise<string | null> {
  const { readWorkHome } = await import("./workHome");
  const h = readWorkHome();
  if (h) return h.host === os.hostname() ? null : h.host;
  const { clusterStatus } = await import("./cluster");
  const st = await clusterStatus().catch(() => null);
  return st?.master && st.master !== os.hostname() ? st.master : null;
}

const ENTRY_ID = /^[a-z0-9-]{6,80}$/;
/**
 * This machine's reports and the reporting machine's (the scheduled ones are written there), newest first; one from
 * elsewhere carries `host` / `hostLabel`. The other machine's list is read over the LAN only (private repository
 * names; rule 44) and cleaned here.
 */
export async function allRecentReports(limit = 40): Promise<(ReportEntry & { host?: string; hostLabel?: string })[]> {
  // reports made before rule 232 about a piece of a command aren't shown again (their files stay where they are)
  const mine = recentReports(limit).filter((e) => !looksLikeCommand(e.project));
  const other = await reporterElsewhere().catch(() => null);
  if (!other) return mine;
  const { peerFetch } = await import("./peer");
  const r = await peerFetch<{ recent?: unknown }>(other, `/peer/talos-get?path=${encodeURIComponent("/api/project-reports?recent=1&local=1")}`, { timeoutMs: 10_000, lanOnly: true }).catch(() => null);
  const { clusterStatus } = await import("./cluster");
  const label = ((await clusterStatus().catch(() => null))?.nodes.find((n) => n.host === other) as { label?: string } | undefined)?.label || other;
  const theirs = (Array.isArray(r?.recent) ? (r!.recent as ReportEntry[]) : [])
    .filter((e) => e && typeof e.id === "string" && ENTRY_ID.test(e.id) && typeof e.at === "number" && typeof e.project === "string" && !looksLikeCommand(e.project))
    .map((e) => ({ ...e, project: e.project.slice(0, 120), label: String(e.label ?? "").slice(0, 80), note: typeof e.note === "string" ? e.note.slice(0, 500) : undefined, host: other, hostLabel: label }));
  const seen = new Set(mine.map((e) => e.id));
  return [...mine, ...theirs.filter((e) => !seen.has(e.id))].sort((a, b) => b.at - a.at).slice(0, limit);
}

/** A report's file from the reporting machine (only that machine is asked; LAN only). */
export async function remoteReportFile(host: string, id: string, ext: "md" | "docx"): Promise<Buffer | null> {
  if (!ENTRY_ID.test(id) || host !== (await reporterElsewhere().catch(() => null))) return null;
  const { peerFetch } = await import("./peer");
  const r = await peerFetch<{ b64?: unknown }>(host, `/peer/talos-get?path=${encodeURIComponent(`/api/project-reports?file=${id}&fmt=${ext}&b64=1`)}`, { timeoutMs: 20_000, lanOnly: true }).catch(() => null);
  return typeof r?.b64 === "string" ? Buffer.from(r.b64, "base64") : null;
}

/** A report's Markdown or Word file, by id (ids are made here: letters, digits and dashes). */
export async function reportFile(id: string, ext: "md" | "docx"): Promise<Buffer | null> {
  if (!/^[a-z0-9-]{6,80}$/.test(id)) return null;
  return fsp.readFile(path.join(DATA, `${id}.${ext}`)).catch(() => null);
}

// ─── projects ───

export interface ProjectInfo {
  key: string;
  name: string;
  /** the name its sessions use, when it differs from the repository's */
  alias?: string;
  repo?: string;
  client?: string;
  lastActive?: number;
  sessions90: number;
  /** why the schedule leaves it out by itself (it can still be asked for): a test folder, the nightly notes backup */
  leftOut?: string;
}

async function noteRows() {
  const { readAllIndexes } = await import("./sessionIndex");
  const { dedupeRows } = await import("./sessionReportRules");
  return dedupeRows((await readAllIndexes()).flatMap((m) => Object.values(m.rows).map((r) => ({ machine: m.label, r }))));
}
const base = (folder?: string) => (folder ? path.basename(folder.replace(/[\\/]+$/, "")) : "");

/** Not a project: a name that isn't one (rule 232), a tool's own hidden folder (claude-mem's observer sessions), or the vault itself. */
function notAProject(folder?: string, name?: string): boolean {
  if (name !== undefined && notAProjectName(name)) return true;
  if (!folder) return false;
  if (/[\\/]\.[^\\/]+[\\/]/.test(folder + "/")) return true;
  const v = path.resolve(vaultInfo().root).toLowerCase();
  const f = folder.toLowerCase();
  return f === v || f.startsWith(v + path.sep) || /[\\/]ai mission control[\\/]/i.test(folder);
}

type RepoRow = { r: { project: string; folder?: string; repo?: string } };
let aliasCache: { at: number; map: Map<string, string> } | null = null;
/**
 * Folder name -> repository. Each machine writes the repository of a session's folder in its record, so a folder that
 * is only on another machine is known too; then every machine's folder of the same name counts as that repository
 * ("mission-control" is igrant9679/AIOSGV75).
 */
function repoAliases(rows: RepoRow[]): Map<string, string> {
  if (aliasCache && Date.now() - aliasCache.at < 30 * 60_000) return aliasCache.map;
  const map = new Map<string, string>();
  for (const { r } of rows) {
    const k = projectKey(base(r.folder));
    if (!k || map.has(k) || notAProject(r.folder, r.project)) continue;
    const repo = r.repo ?? repoOfFolder(r.folder);
    if (repo) map.set(k, repo);
  }
  aliasCache = { at: Date.now(), map };
  return map;
}

/** The keys a session row answers to: its repository, its project and its folder's name. */
function rowKeys(r: { project: string; folder?: string; repo?: string }, aliases?: Map<string, string>): string[] {
  const k = [projectKey(r.project), projectKey(base(r.folder))].filter(Boolean);
  const repo = r.repo ?? aliases?.get(projectKey(base(r.folder)));
  if (repo) k.unshift(projectKey(repo.split("/")[1]));
  return k;
}

/** Every project there is something to report on: the GitHub report's repositories and the session notes' projects. */
export async function listProjects(now = Date.now()): Promise<ProjectInfo[]> {
  const by = new Map<string, ProjectInfo>();
  const { readGithubReport } = await import("./githubReport");
  const rep = await readGithubReport().catch(() => null);
  for (const r of rep?.repos ?? []) {
    if (r.archived || r.fork) continue;
    const key = projectKey(r.name);
    if (!key) continue;
    by.set(key, { key, name: r.name, repo: r.id, lastActive: r.pushedAt ? Date.parse(r.pushedAt) : undefined, sessions90: 0 });
  }
  const rows = await noteRows().catch(() => []);
  const aliases = repoAliases(rows);
  const names = new Map<string, Map<string, number>>(); // what the owner's sessions call each repository
  for (const { r } of rows) {
    if (r.updatedAt < now - 90 * DAY || r.userTurns < 1 || notAProject(r.folder, r.project)) continue;
    const name = r.project.trim();
    const key = rowKeys(r, aliases).find((k) => by.has(k)) ?? projectKey(name);
    if (!key) continue;
    const p = by.get(key) ?? { key, name, sessions90: 0 };
    if (p.repo) {
      const m = names.get(key) ?? new Map<string, number>();
      m.set(name, (m.get(name) ?? 0) + 1);
      names.set(key, m);
    }
    p.sessions90++;
    p.lastActive = Math.max(p.lastActive ?? 0, r.updatedAt);
    by.set(key, p);
  }
  // a repository's sessions name it as the owner knows it ("Mission Control" for AIOSGV75): the name most of them use
  for (const [key, m] of names) {
    const top = [...m.entries()].sort((a, b) => b[1] - a[1])[0][0];
    if (projectKey(top) !== key) by.get(key)!.alias = top;
  }
  const backup = await import("./vaultBackup").then((v) => v.readBackupConfig()?.repo.toLowerCase()).catch(() => undefined);
  for (const p of by.values()) {
    if (backup && p.repo?.toLowerCase() === backup) p.leftOut = "the nightly copy of the notes";
    else if (isTestProject(p.name)) p.leftOut = "a test folder";
  }
  const { readAreas } = await import("./levelup");
  const { areaOfRepo } = await import("./levelupRules");
  const { clientInText } = await import("./outputsRules");
  const map = readAreas().repos;
  for (const p of by.values()) p.client = (p.repo ? areaOfRepo(p.repo, map) : null) ?? clientInText(p.name) ?? undefined;
  return [...by.values()].filter((p) => p.repo || p.sessions90 > 0).sort((a, b) => (b.lastActive ?? 0) - (a.lastActive ?? 0));
}

// ─── facts ───

interface GhCommit { sha: string; commit: { message: string; author?: { name?: string; date?: string }; committer?: { date?: string } } }
interface GhCommitFull { stats?: { additions?: number; deletions?: number }; files?: { filename?: string }[]; commit?: { message?: string } }

async function commitsFromGithub(repo: string, account: string | undefined, p: Period): Promise<{ list: CommitFact[]; note?: string } | null> {
  const { ghToken, rest } = await import("./github");
  const token = account ? await ghToken(account) : null;
  if (!token) return null;
  const list: CommitFact[] = [];
  const since = new Date(p.from).toISOString();
  const until = new Date(p.to).toISOString();
  for (let page = 1; page <= 5; page++) {
    const got = await rest<GhCommit[]>(`/repos/${repo}/commits?since=${since}&until=${until}&per_page=100&page=${page}`, token).catch(() => null);
    if (!got) return list.length ? { list, note: "GitHub stopped answering part-way, so the list may be incomplete." } : null;
    for (const c of got) list.push({ sha: c.sha, date: Date.parse(c.commit.committer?.date ?? c.commit.author?.date ?? "") || p.from, title: c.commit.message.split("\n")[0], author: c.commit.author?.name });
    if (got.length < 100) break;
  }
  // files and lines for the first 60 (one call each)
  for (const c of list.slice(0, 60)) {
    const full = await rest<GhCommitFull>(`/repos/${repo}/commits/${c.sha}`, token).catch(() => null);
    if (!full) continue;
    c.files = Array.isArray(full.files) ? full.files.length : undefined;
    c.fileNames = Array.isArray(full.files) ? full.files.map((x) => String(x.filename ?? "")).filter(Boolean).slice(0, 15) : undefined;
    const msg = String(full.commit?.message ?? "");
    const body = msg.split("\n").slice(1).join("\n").replace(/^\s*Co-Authored-By:.*$/gim, "").trim();
    if (body) c.body = body.slice(0, 1500);
    c.added = full.stats?.additions;
    c.removed = full.stats?.deletions;
  }
  return { list, note: list.length > 60 ? `Files and lines are shown for the first 60.` : undefined };
}

async function workTasks(): Promise<{ repo: string; title: string; status: string; owner: boolean; assignee?: { kind: string }; updatedAt: number; closedBy?: string; goneFromSource?: boolean; history?: { at: number; what: string }[] }[]> {
  const { isWorkHome, readWorkHome } = await import("./workHome");
  if (!readWorkHome() || isWorkHome()) {
    const { readTasks } = await import("./repoTasks");
    return (await readTasks().catch(() => [])) as never;
  }
  // another machine is the Work home: ask this machine's own /api/work, which forwards there (rule 48)
  const port = process.env.PORT || "3000";
  const j = await fetch(`http://127.0.0.1:${port}/api/work`, { signal: AbortSignal.timeout(20_000) })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  return Array.isArray(j?.tasks) ? j.tasks : [];
}

export async function gatherFacts(project: ProjectInfo, period: Period): Promise<Facts> {
  const inP = (t?: number | string) => {
    const n = typeof t === "string" ? Date.parse(t) : t;
    return typeof n === "number" && Number.isFinite(n) && n >= period.from && n < period.to;
  };
  const f: Facts = { project: project.alias ?? project.name, repo: project.repo, period, commits: [], sessions: [], merged: [], releases: [], issuesClosed: [], waiting: [], workDone: [], docs: [] };
  const { readGithubReport } = await import("./githubReport");
  const rep = await readGithubReport().catch(() => null);
  const r = project.repo ? rep?.repos.find((x) => x.id === project.repo) : undefined;
  if (r) {
    f.about = r.summary?.about ?? r.description ?? r.readme?.slice(0, 600);
    f.merged = r.prs.merged.filter((x) => inP(x.at)).map((x) => ({ title: x.title, at: Date.parse(x.at) }));
    f.releases = r.releases.filter((x) => inP(x.at)).map((x) => ({ name: x.name || x.tag, at: Date.parse(x.at) }));
    f.issuesClosed = r.issues.closed.filter((x) => inP(x.at)).map((x) => x.title);
    f.waiting = [...r.waiting.map((w) => ({ item: w.title, why: w.detail })), ...r.docs.flatMap((d) => d.waiting.filter((x) => x.direct).map((x) => ({ item: x.text, why: `${d.path}, ${x.section}` })))];
    f.docs = r.docs.map((d) => d.path).slice(0, 8);
    f.docExcerpts = r.docs.filter((d) => d.excerpt).map((d) => ({ path: d.path, text: d.excerpt })).slice(0, 4);
    // every "waiting on you" line the status documents hold, not only those addressed to the owner directly
    for (const d of r.docs) for (const x of d.waiting.filter((w) => !w.direct)) f.waiting.push({ item: x.text, why: `${d.path}, ${x.section}` });
  }
  if (project.repo) {
    const gh = await commitsFromGithub(project.repo, r?.account, period).catch(() => null);
    if (gh) {
      f.commits = gh.list;
      f.commitsNote = gh.note;
    } else if (r) {
      f.commits = r.commits.items.filter((c) => inP(c.date)).map((c) => ({ sha: c.sha, date: Date.parse(c.date), title: c.message.split("\n")[0], author: c.author }));
      const reportFrom = Date.parse(rep!.since);
      f.commitsNote =
        period.from < reportFrom
          ? `This machine has no GitHub sign-in for ${r.account}, so the commits come from the GitHub report, which covers only since ${new Date(reportFrom).toDateString().slice(4)}: earlier commits in the period are missing, and files and lines aren't shown.`
          : "Files and lines aren't shown: this machine has no GitHub sign-in for that account.";
    }
  }
  const rows = await noteRows().catch(() => []);
  const aliases = repoAliases(rows);
  for (const { machine, r: row } of rows) {
    if (row.userTurns < 1 || notAProject(row.folder, row.project) || !rowKeys(row, aliases).includes(project.key)) continue;
    const when = sessionInPeriod(row.startedAt, row.updatedAt, period);
    if (!when) continue;
    const n = row.note;
    const s: SessionFact = { ...when, machine, title: row.title || row.firstPrompt || "(untitled)", summary: n?.summary, done: n?.done, open: n?.open, outcome: n?.outcome, commits: n?.commits, files: n?.files?.slice(0, 12) };
    f.sessions.push(s);
  }
  f.sessions.sort((a, b) => a.date - b.date);
  if (project.repo) {
    const tasks = await workTasks();
    for (const t of tasks) {
      if (t.repo !== project.repo) continue;
      if (t.closedBy === "source" || (t.goneFromSource && t.status !== "review")) continue; // left its document: neither done nor waiting (rule 231)
      if (t.status === "done" && (t.history ?? []).some((h) => inP(h.at) && /done|accepted/i.test(h.what))) f.workDone.push(t.title);
      else if ((t.status === "todo" || t.status === "inbox" || t.status === "review") && (t.owner || t.assignee?.kind === "me")) f.waiting.push({ item: t.title, why: t.status === "review" ? "finished by the fleet, waiting for your review in Work" : "assigned to you in Work" });
    }
  }
  const { readProjectPage } = await import("./projectPages");
  f.page = (await readProjectPage(project.alias ?? project.name).catch(() => null)) ?? (project.alias ? (await readProjectPage(project.name).catch(() => null)) ?? undefined : undefined);
  return f;
}

// ─── writing and saving ───

const newId = (key: string) => `${key.slice(0, 40)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/** Where the Word file goes: <outputs>/<client or project>/Project reports/<project>/, the owner's own folder name kept. */
async function saveToOutputs(project: ProjectInfo, fileName: string, data: Buffer): Promise<string | null> {
  const { readOutputs, outputsFolderHere } = await import("./outputs");
  const cfg = readOutputs();
  const root = outputsFolderHere(cfg);
  if (!cfg?.enabled || !root || !fs.existsSync(root)) return null;
  const k = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
  const safe = (s: string) => safeName(s) || "Project";
  const shown = project.alias ?? project.name;
  const wanted = safe(project.client ?? shown);
  const group = fs.readdirSync(root, { withFileTypes: true }).find((d) => d.isDirectory() && k(d.name) === k(wanted))?.name ?? wanted;
  const dir = path.join(root, group, "Project reports", safe(shown));
  if (!path.resolve(dir).startsWith(path.resolve(root) + path.sep)) return null;
  await fsp.mkdir(dir, { recursive: true });
  let target = path.join(dir, fileName);
  for (let i = 2; fs.existsSync(target) && i < 50; i++) target = path.join(dir, fileName.replace(/\.docx$/, ` (${i}).docx`));
  await fsp.writeFile(target, data);
  return path.relative(root, target);
}

/** the reports this server is writing: whatever else says "running" was cut off by a restart (rule 387) */
const writing = ((globalThis as { __mcReportsWriting?: Set<string> }).__mcReportsWriting ??= new Set<string>());
async function endCutOnes(): Promise<void> {
  const here = (id: string) => writing.has(id);
  const log = readLog();
  if (endCut(log, here) !== log) await updateLog((l) => endCut(l, here));
}

/** Make one report now. Resolves when it is written (a minute or two). */
export async function makeReport(project: ProjectInfo, period: Period, by: ReportEntry["by"], id = newId(project.key)): Promise<ReportEntry> {
  const shown = project.alias ?? project.name;
  const entry: ReportEntry = { id, key: project.key, project: shown, kind: period.kind, label: period.label, periodKey: period.key, at: Date.now(), state: "running", by };
  writing.add(id);
  await updateLog((l) => withTry(l, entry));
  const finish = async (patch: Partial<ReportEntry>) => {
    Object.assign(entry, patch);
    await updateLog((l) => l.map((x) => (x.id === id ? entry : x)));
    return entry;
  };
  try {
    const facts = await gatherFacts(project, period);
    if (!hasActivity(facts)) return finish({ state: "empty", error: "No commits, sessions or finished work in this period." });
    const told = by === "schedule" && readSettings().once ? oneReport(facts, project.key, readLog()) : null; // rule 268
    if (told) return finish(told);
    const { claudeNoTools } = await import("./githubReport");
    const { redactSecrets } = await import("./sessionDigest");
    const redact = (t: string): string => redactSecrets(String(t ?? ""));
    const r = await claudeNoTools(reportPrompt(facts), modelFor("project-reports"));
    const written = r.error ? null : parseWritten(r.text);
    if (!written) return finish({ state: "failed", error: r.error ? r.error.slice(0, 300) : "The writer's answer wasn't in the expected shape." });
    const { productName } = await import("./netSettings").catch(() => ({ productName: () => "Daedalus" }));
    const blocks = reportBlocks(facts, written, { preparedAt: Date.now(), product: productName() });
    const clean: Block[] = blocks.map((b): Block => (b.t === "table" ? { ...b, head: b.head.map(redact), rows: b.rows.map((row) => row.map(redact)) } : { ...b, text: redact(b.text) }));
    const name = reportFileName(shown, period);
    const docx = buildDocx(clean, { title: `${shown}: what changed, ${period.label}`, footer: `${shown} · ${period.label}` });
    await fsp.mkdir(DATA, { recursive: true });
    await fsp.writeFile(path.join(DATA, `${id}.docx`), docx);
    await fsp.writeFile(path.join(DATA, `${id}.md`), reportMarkdown(clean), "utf8");
    await fsp.writeFile(path.join(DATA, `${id}.html`), reportHtml(clean, `Sent by ${productName()}. The Word file is attached.`), "utf8");
    const where = await saveToOutputs(project, name, docx).catch(() => null);
    const done = await finish({ state: "done", file: name, where: where ?? undefined, commits: facts.commits.length, sessions: facts.sessions.length, marks: commitMarks(facts.commits), from: period.from, to: period.to });
    if (readSettings().email.mode === "each") await emailReport(done).catch(() => {});
    return done;
  } catch (e) {
    return finish({ state: "failed", error: (e as Error).message.slice(0, 300) });
  } finally {
    writing.delete(id);
  }
}

// ─── email (rule 190) ───

const G2 = globalThis as { __mcReportMailing?: Set<string> };
const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
/** Microsoft Graph's sendMail takes a message up to about 4 MB; leave room for the HTML. */
const ATTACH_MAX = 2_800_000;

/** Email one finished report: HTML in the body, the Word file attached, to the owner's own mailbox and the extras. */
export async function emailReport(e: ReportEntry): Promise<"sent" | "off" | "failed"> {
  const s = readSettings();
  if (!s.email.on || e.state !== "done" || e.emailedAt) return "off";
  const busy = (G2.__mcReportMailing ??= new Set());
  if (busy.has(e.id)) return "off";
  busy.add(e.id);
  try {
    const [docx, md] = await Promise.all([reportFile(e.id, "docx"), reportFile(e.id, "md")]);
    if (!md) throw new Error("The report's text is no longer on this machine.");
    const html = await fsp.readFile(path.join(DATA, `${e.id}.html`), "utf8").catch(() => null);
    const files = docx && docx.length <= ATTACH_MAX ? [{ name: e.file ?? `${e.project}.docx`, type: DOCX_TYPE, data: docx }] : [];
    const note = docx && !files.length ? `\n\nThe Word file is too big to attach (${Math.round(docx.length / 1e6)} MB); it is in Project outputs${e.where ? `: ${e.where}` : ""}.` : "";
    const { sendAsOwner } = await import("./mailAgent");
    const subject = reportSubject(e.project, e.kind, e.label);
    await sendAsOwner({ toSelf: true, subject, text: md.toString("utf8") + note, html: html ?? undefined, files });
    for (const to of s.email.extra) await sendAsOwner({ to, subject, text: md.toString("utf8") + note, html: html ?? undefined, files });
    await updateLog((l) => l.map((x) => (x.id === e.id ? { ...x, emailedAt: Date.now(), emailTries: (x.emailTries ?? 0) + 1, emailTriedAt: Date.now(), emailError: undefined } : x)));
    return "sent";
  } catch (err) {
    const why = (err as Error).message.slice(0, 200);
    await updateLog((l) => l.map((x) => (x.id === e.id ? { ...x, emailTries: (x.emailTries ?? 0) + 1, emailTriedAt: Date.now(), emailError: why } : x)));
    return "failed";
  } finally {
    busy.delete(e.id);
  }
}

/** Reports that weren't emailed (no mailbox yet, a refusal): tried again hourly for 3 days, 6 tries ("each" mode). */
async function emailPending(now: number): Promise<void> {
  const s = readSettings();
  if (!s.email.on || s.email.mode !== "each") return;
  for (const e of emailDue(readLog(), now).slice(0, 3)) await emailReport(e);
}

const DIGEST_FILE = path.join(process.cwd(), "data", "project-reports-digest.json");
const readDigest = (): DigestState => {
  try {
    return readStoredSync(DIGEST_FILE) as DigestState;
  } catch {
    return {};
  }
};
const writeDigest = (d: DigestState) => replaceFile(DIGEST_FILE, JSON.stringify(d, null, 1)).catch(() => {});

/** The day's one email: every finished report not emailed yet (last 3 days), a summary of each, the Word files attached. */
export async function sendDigest(now = Date.now()): Promise<{ ok: boolean; count: number; error?: string }> {
  const s = readSettings();
  const list = emailDue(readLog(), now + 60 * 60_000).filter((e) => !looksLikeCommand(e.project)).sort((a, b) => a.at - b.at);
  if (!list.length) return { ok: true, count: 0 };
  const items: DigestItem[] = [];
  const files: { name: string; type: string; data: Buffer }[] = [];
  let size = 0;
  for (const e of list) {
    const [docx, md] = await Promise.all([reportFile(e.id, "docx"), reportFile(e.id, "md")]);
    const attach = !!docx && size + docx.length <= ATTACH_MAX;
    if (attach) {
      files.push({ name: e.file ?? `${e.project}.docx`, type: DOCX_TYPE, data: docx! });
      size += docx!.length;
    }
    items.push({ project: e.project, kind: e.kind, label: e.label, commits: e.commits, sessions: e.sessions, inShort: inShortOf(md?.toString("utf8") ?? ""), file: e.file, attached: attach, where: e.where });
  }
  const { productName } = await import("./netSettings").catch(() => ({ productName: () => "Daedalus" }));
  const beside = asidesDue(readLog(), now).sort((a, b) => a.at - b.at);
  const asides = beside.map((e) => ({ project: e.project, label: e.label, note: e.note! }));
  const mail = { subject: digestSubject(items, now), text: digestText(items, { now, asides }), html: digestHtml(items, { now, product: productName(), asides }), files };
  const ids = new Set([...list, ...beside].map((e) => e.id));
  try {
    const { sendAsOwner } = await import("./mailAgent");
    await sendAsOwner({ ...mail, toSelf: true });
    for (const to of s.email.extra) await sendAsOwner({ ...mail, to });
    await updateLog((l) => l.map((x) => (ids.has(x.id) ? { ...x, emailedAt: now, emailTriedAt: now, emailError: undefined } : x)));
    await writeDigest({ day: dayKey(now), sentAt: now, count: items.length });
    return { ok: true, count: items.length };
  } catch (err) {
    const why = (err as Error).message.slice(0, 200);
    await updateLog((l) => l.map((x) => (ids.has(x.id) ? { ...x, emailTriedAt: now, emailError: why } : x)));
    await writeDigest({ ...readDigest(), triedAt: now, error: why });
    return { ok: false, count: items.length, error: why };
  }
}

/** The tick's digest check; `allWritten` = nothing more for the schedule to write today. */
async function digestTick(now: number, allWritten: boolean): Promise<void> {
  const s = readSettings();
  if (!s.email.on || s.email.mode !== "digest") return;
  const waiting = emailDue(readLog(), now + 60 * 60_000).filter((e) => !looksLikeCommand(e.project)).length;
  if (digestNow({ now, hour: s.hour, allWritten, waiting, state: readDigest() })) await sendDigest(now);
}

export const digestState = readDigest;

/** Send a report again by hand (the Reports page's Email it). */
export async function emailAgain(id: string): Promise<{ ok: boolean; error?: string }> {
  const e = readLog().find((x) => x.id === id);
  if (!e || e.state !== "done") return { ok: false, error: "That report isn't a finished one on this machine." };
  if (!readSettings().email.on) return { ok: false, error: "Emailing reports is switched off (Schedule)." };
  const r = await emailReport({ ...e, emailedAt: undefined });
  return r === "sent" ? { ok: true } : { ok: false, error: readLog().find((x) => x.id === id)?.emailError ?? "Not sent." };
}

/** On demand (the Reports page, the Hub, Talos): starts in the background and returns the entry's id. */
export async function startReport(o: { key: string; kind: Period["kind"]; from?: string; to?: string; days?: number }): Promise<{ id?: string; error?: string }> {
  const project = (await listProjects()).find((p) => p.key === projectKey(o.key));
  if (!project) return { error: "No such project." };
  const now = Date.now();
  const period = o.kind === "custom" ? customPeriod({ from: o.from, to: o.to, days: o.days }, now) : o.kind === "daily" || o.kind === "weekly" || o.kind === "monthly" ? lastPeriod(o.kind, now) : null;
  if (!period) return { error: "That period isn't valid." };
  const id = newId(project.key);
  void makeReport(project, period, "you", id);
  return { id };
}

// ─── the schedule ───

const G = globalThis as { __mcProjReportAt?: number; __mcProjReportBusy?: boolean };

async function amReporter(): Promise<boolean> {
  const { readWorkHome, isWorkHome } = await import("./workHome");
  if (readWorkHome()) return isWorkHome();
  const { isMasterNow } = await import("./cluster");
  return isMasterNow().catch(() => false);
}

/** The scheduler's pass: at most one scheduled report per 10 minutes, on the reporting machine only. */
export async function projectReportsTick(now = Date.now()): Promise<void> {
  if (G.__mcProjReportBusy || now - (G.__mcProjReportAt ?? 0) < TICK_MS) return;
  G.__mcProjReportAt = now;
  await endCutOnes().catch(() => {});
  const { isPaused } = await import("./fleetPause");
  if (isPaused() || !(await amReporter())) return;
  await emailPending(now).catch(() => {});
  const s = readSettings();
  const due = duePeriods(s, now);
  const allWritten = () => digestTick(now, true).catch(() => {});
  if (!due.length) return void (await allWritten());
  const log = readLog();
  const todayStart = new Date(now).setHours(0, 0, 0, 0);
  if (await import("./standIn").then((m) => m.claudeOut())) return; // rule 261: nothing can write them now
  if (log.filter((x) => x.by === "schedule" && x.at >= todayStart && !isCut(x) && (x.state === "done" || x.state === "failed" || x.state === "running")).length >= s.perDay) return void (await allWritten());
  // a project with sessions before one without: of two copies of a repository, the one the work was done in tells it (rule 268)
  const projects = (await listProjects(now)).filter((p) => !p.leftOut && !s.skip.includes(p.key)).sort((a, b) => Number(b.sessions90 > 0) - Number(a.sessions90 > 0));
  let free = 0;
  for (const period of due) {
    for (const p of projects) {
      if ((p.lastActive ?? 0) < period.from) continue; // nothing since the period began
      if (!mayWrite(log, p.key, period.key, now, (e) => isAuthExpired(e))) continue;
      G.__mcProjReportBusy = true;
      try {
        const e = await makeReport(p, period, "schedule");
        // nothing was written: on to the next one now, a few at a time
        if ((e.state === "empty" || e.state === "same" || e.state === "small") && ++free < 6) continue;
        if (e.state === "failed" && /limit|rate/i.test(e.error ?? "")) G.__mcProjReportAt = now + 60 * 60_000; // Claude at its limit: an hour's rest
      } finally {
        G.__mcProjReportBusy = false;
      }
      await digestTick(now, false).catch(() => {}); // late in the day it goes anyway
      return; // one per tick
    }
  }
  await allWritten();
}

export function reporterHost(): string {
  return os.hostname();
}
