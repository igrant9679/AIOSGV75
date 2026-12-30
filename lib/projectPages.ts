import { modelFor } from "./aiModels";
import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { vaultInfo } from "./vault";
import { cleanPage, newNotes, pageFile, pageMarkdown, pagePrompt, pageProjects, readPageMeta, type PRow } from "./projectPagesRules";
import { renameOver } from "./safeWrite";

/**
 * Living project pages (rule 67; pure parts lib/projectPagesRules.ts): Agentic OS/Project Pages/<project>.md, written by
 * the MASTER only (one writer: two machines revising one page would undo each other), from every machine's session
 * notes (rule 66). Every 10 minutes at most one page, the project with the newest notes it hasn't taken in; up to
 * PER_DAY a day; never while the fleet is paused or Claude is at its limit. Claude Sonnet, every tool off.
 */

const dir = () => path.join(vaultInfo().base, "Project Pages");
const STATE = path.join(process.cwd(), "data", "project-pages-state.json");
const PER_DAY = 30;
const TICK_MS = 10 * 60_000;

interface State {
  day?: string;
  count?: number;
  lastAt?: number;
  last?: string;
  lastError?: string;
  pausedUntil?: number;
}
const readState = (): State => {
  try {
    return JSON.parse(fs.readFileSync(STATE, "utf8")) as State;
  } catch {
    return {};
  }
};
const writeState = (s: State) => {
  try {
    fs.mkdirSync(path.dirname(STATE), { recursive: true });
    fs.writeFileSync(STATE, JSON.stringify(s), "utf8");
  } catch {
    /* best effort */
  }
};
const today = () => new Date().toISOString().slice(0, 10);

/** Every machine's noted sessions, a copy counted once; none whose project isn't one (rule 232). */
async function allRows(): Promise<PRow[]> {
  const { readAllIndexes } = await import("./sessionIndex");
  const { isTestProject, notAProjectName } = await import("./folderRules");
  const { dedupeRows } = await import("./sessionReportRules");
  return dedupeRows((await readAllIndexes()).flatMap((m) => Object.values(m.rows).filter((r) => !notAProjectName(r.project) && !isTestProject(r.project)).map((r) => ({ machine: m.label, r }))));
}

async function readPage(project: string): Promise<string | null> {
  return fsp.readFile(path.join(dir(), pageFile(project)), "utf8").catch(() => null);
}

const G = globalThis as { __mcPagesAt?: number; __mcPagesBusy?: boolean };

export async function projectPagesTick(): Promise<void> {
  if (G.__mcPagesBusy || Date.now() - (G.__mcPagesAt ?? 0) < TICK_MS) return;
  G.__mcPagesAt = Date.now();
  G.__mcPagesBusy = true;
  try {
    const { isMasterNow } = await import("./cluster");
    if (!(await isMasterNow().catch(() => false))) return;
    const { isPaused } = await import("./fleetPause");
    if (isPaused()) return;
    const st = readState();
    if ((st.pausedUntil ?? 0) > Date.now()) return;
    if (st.day === today() && (st.count ?? 0) >= PER_DAY) return;
    if (await import("./standIn").then((m) => m.claudeOut())) return; // rule 261
    for (const p of pageProjects(await allRows())) {
      const prev = await readPage(p.project);
      const meta = prev ? readPageMeta(prev) : null;
      if (meta && meta.through >= p.newestNote) continue;
      await updatePage(p.project, p.rows, prev, meta);
      return; // one a tick
    }
  } finally {
    G.__mcPagesBusy = false;
  }
}

async function updatePage(project: string, rows: PRow[], prev: string | null, meta: ReturnType<typeof readPageMeta>): Promise<void> {
  const fresh = newNotes(rows, meta);
  if (!fresh.length) return;
  const { claudeNoTools } = await import("./githubReport");
  const { redactSecrets } = await import("./sessionDigest");
  const { secretIn } = await import("./vaultBackupRules");
  const res = await claudeNoTools(pagePrompt(project, prev, fresh), modelFor("project-pages"));
  const st = readState();
  const count = st.day === today() ? (st.count ?? 0) : 0;
  if (res.error || !res.text) {
    const { isLimitError } = await import("./fallbackPlan");
    writeState({ ...st, day: today(), count, lastError: `${project}: ${(res.error ?? "no reply").slice(0, 160)}`, ...(isLimitError(res.error) ? { pausedUntil: Date.now() + 60 * 60_000 } : {}) });
    return;
  }
  const body = cleanPage(res.text, redactSecrets);
  if (!body || secretIn(body)) {
    writeState({ ...st, day: today(), count: count + 1, lastError: `${project}: ${body ? "the page looked like it held a key, so it was not kept" : "the reply wasn't a usable page"}` });
    return;
  }
  const through = Math.max(...rows.map((x) => x.r.note!.at));
  const product = await import("./netSettings").then((m) => m.productName()).catch(() => "Mission Control");
  const md = pageMarkdown(project, body, { project, through, sessions: rows.length, updated: Date.now() }, product);
  await fsp.mkdir(dir(), { recursive: true });
  const file = path.join(dir(), pageFile(project));
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, md, "utf8");
  await fsp.rename(tmp, file).catch(async () => {
    await new Promise((r) => setTimeout(r, 500));
    await renameOver(tmp, file);
  });
  writeState({ ...st, day: today(), count: count + 1, lastAt: Date.now(), last: project, lastError: undefined });
}

/** For GET /api/project-pages: every page (name, updated, sessions), and one page's Markdown. */
export async function listPages(): Promise<{ project: string; updated: number; sessions: number }[]> {
  const names = (await fsp.readdir(dir()).catch(() => [] as string[])).filter((f) => f.endsWith(".md"));
  const out: { project: string; updated: number; sessions: number }[] = [];
  for (const n of names) {
    const meta = readPageMeta(await fsp.readFile(path.join(dir(), n), "utf8").catch(() => ""));
    out.push({ project: meta?.project || n.replace(/\.md$/, ""), updated: meta?.updated ?? 0, sessions: meta?.sessions ?? 0 });
  }
  return out.sort((a, b) => b.updated - a.updated);
}

export async function readProjectPage(name: string): Promise<string | null> {
  const pages = await listPages();
  const want = name.trim().toLowerCase();
  const hit = pages.find((p) => p.project.toLowerCase() === want) ?? pages.find((p) => p.project.toLowerCase().includes(want) || want.includes(p.project.toLowerCase()));
  return hit ? readPage(hit.project) : null;
}

export function pagesStatus(): State {
  return readState();
}
