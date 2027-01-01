import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { vaultAvailable, vaultInfo } from "./vault";
import { cleanLimits, MB, outputFolder, pickFiles, safeRel, type OutLimits } from "./outputsRules";
import { readStoredSync, replaceFile } from "./safeWrite";

/**
 * Project outputs (rule 60): one folder where everything the fleet produces for the owner lands, whichever
 * machine did the work. The folder is in the SharePoint / OneDrive library every machine already syncs (the
 * vault lives there too), so each machine simply writes into its OWN synced copy and the sync carries it to
 * the others: no machine-to-machine transfer, and it works for a machine away from home.
 *
 * The library sits at a different path on each machine (D:\LSI Media LLC\… here, C:\Users\<name>\… there),
 * so the setting is stored RELATIVE TO THE VAULT FOLDER (e.g. "..\..\Fleet Outputs") and each machine
 * resolves it from its own vault path. The owner picks the folder as seen on whichever machine they are at.
 *
 * When a Work task, a LevelUp hand-off, a fleet agent or a Hub agent job finishes, the machine that ran it
 * writes <folder>/<client or project>/<date time> <title>/README.md (what was asked, the answer) and
 * files/… (the files it wrote in its folder). Settings: vault Cluster/outputs.json.
 */

export interface OutputsConfig { enabled: boolean; rel: string; updatedAt?: number; /** the owner's limits, in files and MB */ limits: { files: number; fileMB: number; totalMB: number } }
const asShown = (l: OutLimits) => ({ files: l.files, fileMB: l.fileBytes / MB, totalMB: l.totalBytes / MB });
export interface OutputPackage {
  title: string;
  group?: string;
  at: number;
  machine: string;
  tool?: string;
  prompt?: string;
  reply?: string;
  resultKey?: string;
  files: { rel: string; abs: string }[];
  skipped?: string[];
}

const cfgFile = () => path.join(vaultInfo().base, "Cluster", "outputs.json");
const LOG = path.join(process.cwd(), "data", "outputs-log.jsonl");

export function readOutputs(): OutputsConfig | null {
  try {
    const j = readStoredSync(cfgFile());
    if (typeof j?.rel !== "string" || !j.rel) return null;
    return { enabled: j.enabled !== false, rel: j.rel, updatedAt: j.updatedAt, limits: asShown(cleanLimits(j.limits)) };
  } catch {
    return null;
  }
}
/** The folder on THIS machine. */
export function outputsFolderHere(c = readOutputs()): string | null {
  return c ? path.resolve(vaultInfo().root, c.rel) : null;
}

/** The synced library on this machine: the folder that holds the vault, a few levels up (stop at the drive or home). */
export function libraryRoot(): string {
  // the vault is <library>\…\<vault>; the library is the highest ancestor that is not a drive root or the home folder
  let p = path.resolve(vaultInfo().root);
  let best = p;
  for (let i = 0; i < 6; i++) {
    const up = path.dirname(p);
    if (up === p || up === path.parse(p).root || path.resolve(up) === path.resolve(os.homedir())) break;
    best = up;
    p = up;
  }
  return best;
}

/** Turn a folder as the owner sees it on this machine into the stored setting; it must be inside the synced library. */
export async function saveOutputs(folder: string | null, enabled = true): Promise<OutputsConfig | null> {
  if (!(await vaultAvailable())) throw new Error("The vault isn't available on this machine.");
  const f = cfgFile();
  await fsp.mkdir(path.dirname(f), { recursive: true });
  if (folder === null) {
    await fsp.rm(f, { force: true });
    return null;
  }
  const abs = path.resolve(String(folder).trim().replace(/^~(?=$|[\\/])/, os.homedir()));
  const lib = libraryRoot();
  if (!(abs + path.sep).toLowerCase().startsWith((lib + path.sep).toLowerCase())) {
    throw new Error(`Pick a folder inside the synced SharePoint library (${lib}), so every machine has it. That one isn't.`);
  }
  const c = await checkLocalFolder(abs);
  if (!c.ok) throw new Error(c.detail);
  const next: OutputsConfig = { enabled, rel: path.relative(vaultInfo().root, abs), updatedAt: Date.now(), limits: readOutputs()?.limits ?? asShown(cleanLimits(null)) };
  await replaceFile(f, JSON.stringify(next, null, 1));
  return next;
}
/** Change how many files, and how large, one job may copy. */
export async function setOutputsLimits(v: unknown): Promise<OutputsConfig | null> {
  const c = readOutputs();
  if (!c) throw new Error("Choose the folder first.");
  const next = { ...c, limits: asShown(cleanLimits(v)), updatedAt: Date.now() };
  await replaceFile(cfgFile(), JSON.stringify(next, null, 1));
  return next;
}
export async function setOutputsEnabled(enabled: boolean): Promise<OutputsConfig | null> {
  const c = readOutputs();
  if (!c) return null;
  const next = { ...c, enabled, updatedAt: Date.now() };
  await replaceFile(cfgFile(), JSON.stringify(next, null, 1));
  return next;
}

/** Is the folder there on this machine and writable? (Names the folders in it, to show it is the right one.) */
export async function checkLocalFolder(dir: string): Promise<{ ok: boolean; detail: string }> {
  try {
    const st = await fsp.stat(dir);
    if (!st.isDirectory()) return { ok: false, detail: `${dir} is a file, not a folder.` };
    // a name of its own each time: two looks at once wrote and removed the same file, and the second said the folder can't be used (rule 349)
    const probe = path.join(dir, `.daedalus-test-${process.pid}-${Math.random().toString(36).slice(2, 10)}`);
    await fsp.writeFile(probe, "ok", "utf8");
    await fsp.rm(probe, { force: true });
    const subs = (await fsp.readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory() && !d.name.startsWith(".")).map((d) => d.name).slice(0, 30);
    return { ok: true, detail: `It is here and can be written to.${subs.length ? ` Folders in it: ${subs.join(", ")}.` : " It's empty."}` };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return { ok: false, detail: code === "ENOENT" ? `There's no folder ${dir} on this machine (if you just made it on another machine, give SharePoint a minute to sync).` : `Can't write to ${dir} (${(e as Error).message.slice(0, 120)}).` };
  }
}

/**
 * The same for a page that only shows it: what was found in the last ten minutes, a minute when it couldn't be used. Each look writes a
 * file into a folder that is synced, and Fleet and Work look again and again.
 */
const looks = new Map<string, { at: number; r: Promise<{ ok: boolean; detail: string }> }>();
export async function folderLook(dir: string): Promise<{ ok: boolean; detail: string }> {
  const had = looks.get(dir);
  if (had && Date.now() - had.at < ((await had.r).ok ? 10 : 1) * 60_000) return had.r;
  const r = checkLocalFolder(dir);
  looks.set(dir, { at: Date.now(), r });
  return r;
}

/** Write one job's outputs into this machine's copy of the folder. Only inside it, never over anything. */
export async function writeOutputs(pkg: OutputPackage): Promise<{ folder: string; files: number }> {
  const cfg = readOutputs();
  const root = outputsFolderHere(cfg);
  if (!cfg?.enabled || !root) throw new Error("Copying outputs is switched off.");
  if (!fs.existsSync(root)) throw new Error(`The outputs folder isn't on this machine (${root}). Is SharePoint syncing it here?`);
  const { group: wanted, name } = outputFolder(pkg.group, pkg.title, pkg.at);
  // use the owner's own folder for that client or project when it differs only in spaces, dashes or capitals
  // ("LSI-Media" for the area "LSI Media"), rather than starting a second one
  const key = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
  const existing = fs.readdirSync(root, { withFileTypes: true }).find((d) => d.isDirectory() && key(d.name) === key(wanted));
  const group = existing?.name ?? wanted;
  let dir = path.join(root, group, name);
  for (let i = 2; fs.existsSync(dir) && i < 50; i++) dir = path.join(root, group, `${name} (${i})`);
  await fsp.mkdir(dir, { recursive: true });
  const lines = [
    `# ${pkg.title.replace(/\s+/g, " ").slice(0, 200)}`,
    "",
    `- When: ${new Date(pkg.at).toLocaleString()}`,
    `- Done by: ${pkg.tool ?? "an AI"} on ${pkg.machine}`,
    pkg.group ? `- For: ${pkg.group}` : "",
    pkg.resultKey ? `- Session: ${pkg.resultKey} (open it in Daedalus → Projects)` : "",
    pkg.files.length ? `- Files: in the files folder beside this note (${pkg.files.length})` : "",
    pkg.skipped?.length ? `- Not copied: ${pkg.skipped.join("; ").slice(0, 600)}` : "",
    "",
    "## What was asked",
    "",
    String(pkg.prompt ?? "").slice(0, 20000),
    "",
    "## The answer",
    "",
    String(pkg.reply ?? "(no written answer)").slice(0, 200000),
    "",
  ];
  await fsp.writeFile(path.join(dir, "README.md"), lines.filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n"), "utf8");
  let n = 0;
  const filesDir = path.join(dir, "files");
  for (const f of pkg.files) {
    const rel = safeRel(f.rel);
    if (!rel) continue;
    const target = path.join(filesDir, ...rel.split("/"));
    if (!path.resolve(target).startsWith(path.resolve(filesDir) + path.sep)) continue;
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.copyFile(f.abs, target);
    n++;
  }
  return { folder: dir, files: n };
}

async function note(entry: Record<string, unknown>): Promise<void> {
  try {
    await fsp.mkdir(path.dirname(LOG), { recursive: true });
    await fsp.appendFile(LOG, `${JSON.stringify(entry)}\n`, "utf8");
  } catch {
    /* the copy is what matters */
  }
}
/** Copies this machine made lately, newest first. */
export async function recentOutputs(limit = 20): Promise<Record<string, unknown>[]> {
  try {
    return (await fsp.readFile(LOG, "utf8")).trim().split("\n").slice(-limit).map((l) => JSON.parse(l)).reverse();
  } catch {
    return [];
  }
}

/** On the machine that ran a job: copy its answer and the files it wrote into the outputs folder. */
/**
 * Copy a finished result that isn't a session job (a project run's delivery, a Tools answer) to the outputs
 * folder. Never throws: returns where it went, "off", or why not, for the caller to log.
 */
export async function saveResultOutput(o: { title: string; group?: string; prompt?: string; reply: string; tool?: string; at?: number; written?: string[]; cwd?: string }): Promise<string> {
  const cfg = readOutputs();
  if (!cfg?.enabled) return "off";
  try {
    const { cleanLimits, pickFiles } = await import("./outputsRules");
    const lim = cleanLimits(cfg.limits);
    const files: { rel: string; abs: string }[] = [];
    const skipped: string[] = [];
    let total = 0;
    for (const f of o.written?.length && o.cwd ? pickFiles(o.written, o.cwd, lim.files) : []) {
      const st = await fsp.stat(f.abs).catch(() => null);
      if (!st?.isFile()) continue;
      if (st.size > lim.fileBytes || total + st.size > lim.totalBytes) { skipped.push(`${f.rel} (over the limits)`); continue; }
      total += st.size;
      files.push(f);
    }
    const { readConfig } = await import("./cluster");
    const me = (await readConfig().catch(() => null))?.label || os.hostname();
    const r = await writeOutputs({ title: o.title, group: o.group, at: o.at ?? Date.now(), machine: me, tool: o.tool, prompt: o.prompt, reply: o.reply, files, skipped });
    return `copied to ${path.relative(outputsFolderHere(cfg)!, r.folder)}${r.files ? ` (${r.files} file${r.files === 1 ? "" : "s"})` : ""}`;
  } catch (e) {
    return `not copied: ${(e as Error).message.slice(0, 200)}`;
  }
}

export async function collectOutputs(job: { id: string; title?: string; prompt?: string; project?: string; outputsGroup?: string; outputsTitle?: string; cwd?: string; reply?: string; resultKey?: string; tool?: string; written?: string[]; finishedAt?: number }): Promise<string> {
  const cfg = readOutputs();
  if (!cfg?.enabled) return "off";
  const { readConfig } = await import("./cluster");
  const me = (await readConfig().catch(() => null))?.label || os.hostname();
  const lim = cleanLimits(cfg.limits);
  const files: OutputPackage["files"] = [];
  const skipped: string[] = [];
  let total = 0;
  const picked = pickFiles(job.written ?? [], job.cwd ?? "", lim.files + 1);
  if (picked.length > lim.files) skipped.push(`more than ${lim.files} files: the first ${lim.files} were copied`);
  for (const f of picked.slice(0, lim.files)) {
    try {
      const st = await fsp.stat(f.abs);
      if (!st.isFile()) continue;
      if (st.size > lim.fileBytes || total + st.size > lim.totalBytes) {
        skipped.push(`${f.rel} (${Math.round(st.size / 1024)} KB: over the ${st.size > lim.fileBytes ? `${lim.fileBytes / MB} MB per file` : `${lim.totalBytes / MB} MB per job`} limit)`);
        continue;
      }
      total += st.size;
      files.push(f);
    } catch {
      skipped.push(`${f.rel} (gone)`);
    }
  }
  const title = job.outputsTitle || job.title || String(job.prompt ?? "").split("\n")[0].slice(0, 90) || "Result";
  const r = await writeOutputs({ title, group: job.outputsGroup ?? job.project, at: job.finishedAt ?? Date.now(), machine: me, tool: job.tool === "claude" ? "Claude Code" : job.tool === "glm" ? "GLM (Claude Code)" : job.tool === "pi" ? "Pi (Qwen 4)" : job.tool, prompt: job.prompt, reply: job.reply, resultKey: job.resultKey, files, skipped });
  const shown = path.relative(outputsFolderHere(cfg)!, r.folder);
  await note({ at: Date.now(), job: job.id, title, folder: shown, files: r.files });
  return `copied to ${shown}${r.files ? ` (${r.files} file${r.files === 1 ? "" : "s"})` : ""}`;
}
