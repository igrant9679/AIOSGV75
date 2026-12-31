import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { readOutputs, outputsFolderHere, writeOutputs } from "./outputs";
import { cleanLimits, clientInText, docFiles } from "./outputsRules";
import { areaOfRepo } from "./levelupRules";
import { vaultInfo } from "./vault";
import { claudeTranscript } from "./sessionTools";
import { replaceFile } from "./safeWrite";

/**
 * Project outputs, the first run (rule 60): copy the DOCUMENTS this machine's Claude sessions wrote lately
 * (Markdown, Word, PDF, slides, spreadsheets, HTML, images; never code) into the outputs folder, one folder
 * per session under its client or project. COPIES only: the originals stay where the projects expect them.
 * Each session is copied once (data/outputs-backfill.json), so it can run again safely.
 */

const STATE = path.join(process.cwd(), "data", "outputs-backfill.json");
const STATUS = path.join(process.cwd(), "data", "outputs-backfill-status.json");
const PROJECTS = path.join(os.homedir(), ".claude", "projects");

export interface BackfillStatus { running: boolean; startedAt: number; finishedAt?: number; days: number; sessions: number; copied: number; files: number; folders: string[]; error?: string }

async function readJson<T>(f: string, d: T): Promise<T> {
  try {
    return JSON.parse(await fsp.readFile(f, "utf8")) as T;
  } catch {
    return d;
  }
}
const writeJson = async (f: string, v: unknown) => {
  await fsp.mkdir(path.dirname(f), { recursive: true });
  await replaceFile(f, JSON.stringify(v));
};
export const backfillStatus = () => readJson<BackfillStatus | null>(STATUS, null);

/** The session's transcript file: ~/.claude/projects/<folder>/<id>.jsonl */
function transcriptOf(id: string): string | null {
  try {
    for (const d of fs.readdirSync(PROJECTS)) {
      const f = path.join(PROJECTS, d, `${id}.jsonl`);
      if (fs.existsSync(f)) return f;
    }
  } catch {
    /* no Claude here */
  }
  return null;
}
/** Every file the session wrote or edited, from its Write / Edit tool calls, in order. */
async function writtenBy(file: string): Promise<string[]> {
  const out: string[] = [];
  const text = await fsp.readFile(file, "utf8").catch(() => "");
  for (const line of text.split("\n")) {
    if (!line.includes('"tool_use"') || !/"(Write|Edit|MultiEdit|NotebookEdit)"/.test(line)) continue;
    try {
      const j = JSON.parse(line);
      for (const b of j?.message?.content ?? []) {
        if (b?.type !== "tool_use" || !/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(b.name)) continue;
        const fp = b.input?.file_path ?? b.input?.notebook_path;
        if (typeof fp === "string" && !out.includes(fp)) out.push(fp);
      }
    } catch {
      /* a partial line */
    }
  }
  return out;
}

/** Which client or project a session's documents belong to. */
function groupOf(project: string, cwd: string, title = ""): string {
  // a title that names one client wins over the folder it was done in ("LSI Media … deck" made in a MeYouSocial folder)
  const named = clientInText(title);
  if (named) return named;
  const name = (project || path.basename(cwd || "")).trim();
  const area = areaOfRepo(`x/${name.toLowerCase().replace(/\s+/g, "-")}`) ?? areaOfRepo(`x/${path.basename(cwd || "").toLowerCase()}`);
  if (area) return area;
  if (!name || /^unsorted$/i.test(name) || name.toLowerCase() === path.basename(os.homedir()).toLowerCase()) return "Other";
  return name;
}

/**
 * Re-sort what is already in the outputs folder (run on one machine; the sync carries the moves): a session
 * folder whose README title names one client, or that sits in a repository's folder whose client is known,
 * moves into that client's folder. Moves only inside the outputs folder; never touches the owner's own files.
 */
export async function refileOutputs(repoAreas: Record<string, string> = {}): Promise<{ moved: string[]; kept: number }> {
  const root = outputsFolderHere();
  if (!root || !fs.existsSync(root)) throw new Error("The outputs folder isn't on this machine.");
  const key = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
  const groups = (await fsp.readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory() && !d.name.startsWith("."));
  const clientFolder = (client: string) => groups.find((g) => key(g.name) === key(client))?.name ?? client;
  const isClient = (name: string) => ["LSI Media", "CommunityForce", "MeYouSocial", "Personal", ...Object.values(repoAreas)].some((c) => key(c) === key(name));
  // a repository's folder name (as Work files it) → its client, from the owner's choices and the name rules
  const repoClient = (folder: string): string | null => {
    for (const [repo, area] of Object.entries(repoAreas)) if (key(repo.split("/")[1] ?? repo) === key(folder) && area) return area;
    return areaOfRepo(`x/${folder.toLowerCase().replace(/\s+/g, "-")}`);
  };
  const moved: string[] = [];
  let kept = 0;
  for (const g of groups) {
    const inClient = isClient(g.name);
    let movedHere = 0;
    for (const s of await fsp.readdir(path.join(root, g.name), { withFileTypes: true })) {
      if (!s.isDirectory()) continue;
      const src = path.join(root, g.name, s.name);
      const title = (await fsp.readFile(path.join(src, "README.md"), "utf8").catch(() => "")).split("\n")[0].replace(/^#\s*/, "");
      // in a client's folder only a title naming a DIFFERENT client moves it; elsewhere the repository's client counts too
      const client = inClient ? clientInText(title) : (clientInText(title) ?? repoClient(g.name));
      if (!client || key(client) === key(g.name)) {
        kept++;
        continue;
      }
      const destDir = path.join(root, clientFolder(client));
      await fsp.mkdir(destDir, { recursive: true });
      let dest = path.join(destDir, s.name);
      for (let i = 2; fs.existsSync(dest) && i < 50; i++) dest = path.join(destDir, `${s.name} (${i})`);
      await fsp.rename(src, dest);
      moved.push(`${g.name}/${s.name} → ${path.basename(destDir)}`);
      movedHere++;
    }
    // only a folder THIS run emptied is removed: the owner's own empty folders stay (2026-11-29: four were removed)
    if (movedHere && !inClient && !(await fsp.readdir(path.join(root, g.name))).length) await fsp.rmdir(path.join(root, g.name)).catch(() => {});
  }
  return { moved, kept };
}

export async function backfillOutputs(days = 30): Promise<BackfillStatus> {
  const cur = await backfillStatus();
  if (cur?.running && Date.now() - cur.startedAt < 30 * 60_000) return cur;
  const cfg = readOutputs();
  const root = outputsFolderHere(cfg);
  const status: BackfillStatus = { running: true, startedAt: Date.now(), days, sessions: 0, copied: 0, files: 0, folders: [] };
  await writeJson(STATUS, status);
  try {
    if (!cfg?.enabled || !root || !fs.existsSync(root)) throw new Error("The outputs folder isn't set, switched on and synced on this machine.");
    const lim = cleanLimits(cfg.limits);
    const done = await readJson<Record<string, number>>(STATE, {});
    const { sessionsSnapshot } = await import("./sessions");
    const { listJobs } = await import("./sessionActions");
    const jobs = await listJobs().catch(() => []);
    const { readConfig } = await import("./cluster");
    const me = (await readConfig().catch(() => null))?.label || os.hostname();
    const since = Date.now() - days * 24 * 3600e3;
    const skipRoots = [vaultInfo().root, root, path.join(os.homedir(), ".claude"), path.join(os.homedir(), "AppData")];
    const sessions = (await sessionsSnapshot()).sessions.filter((s) => s.host === os.hostname() && claudeTranscript(s.tool) && s.updatedAt >= since && !done[s.key]);
    for (const s of sessions) {
      status.sessions++;
      const t = transcriptOf(s.id);
      if (!t) continue;
      const files = docFiles(await writtenBy(t), s.cwd, os.homedir(), skipRoots, lim.files);
      const present: { abs: string; rel: string }[] = [];
      const skipped: string[] = [];
      let total = 0;
      for (const f of files) {
        const st = await fsp.stat(f.abs).catch(() => null);
        if (!st?.isFile()) continue;
        if (st.size > lim.fileBytes || total + st.size > lim.totalBytes) {
          skipped.push(`${f.rel} (over the limits)`);
          continue;
        }
        total += st.size;
        present.push(f);
      }
      if (!present.length) {
        done[s.key] = Date.now();
        continue;
      }
      const job = jobs.find((j) => j.resultKey === s.key || j.key === s.key);
      const r = await writeOutputs({
        title: job?.outputsTitle || s.title || s.firstPrompt?.slice(0, 80) || "Session",
        group: job?.outputsGroup ?? (job?.project && job.collect ? job.project : groupOf(s.project, s.cwd, s.title || s.firstPrompt?.slice(0, 120) || "")),
        at: s.updatedAt,
        machine: me,
        tool: "Claude Code",
        prompt: job?.prompt ?? s.firstPrompt ?? "",
        reply: job?.reply ?? `Documents this session wrote in ${s.cwd || "its folder"}. The whole conversation is in Daedalus → Projects.`,
        resultKey: s.key,
        files: present,
        skipped,
      });
      done[s.key] = Date.now();
      status.copied++;
      status.files += r.files;
      status.folders.push(path.relative(root, r.folder));
      await writeJson(STATE, done);
      await writeJson(STATUS, status);
    }
    await writeJson(STATE, done);
  } catch (e) {
    status.error = (e as Error).message.slice(0, 300);
  }
  status.running = false;
  status.finishedAt = Date.now();
  await writeJson(STATUS, status);
  return status;
}
