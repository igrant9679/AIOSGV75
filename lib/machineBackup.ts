import { spawn } from "child_process";
import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { CATEGORIES, MAX_REL, MC_DATA_SKIP, backupDue, shortRel, claudeJsonForBackup, cleanConfig, localDay, machineFolder, needsCopy, redactJson, redactToml, skipName, type BackupConfig, type CategoryId } from "./machineBackupRules";
import { vaultAvailable, vaultInfo } from "./vault";
import { readStored, readStoredSync, replaceFile, replaceWhole } from "./safeWrite";

/**
 * Machine backup (rule 65): each machine copies its own sessions, Claude data and skills into
 * <the synced library>/<folder>/<machine>/, once a night after the owner's hour and when asked. The setting is
 * one vault file (Cluster/machine-backup.json, the folder stored relative to the vault root like Project outputs,
 * rule 60), so every machine writes into its own copy of the same folder and SharePoint carries it; a network's
 * backups stay in that network's own library. Only new or changed files are copied; nothing in the backup is
 * ever deleted (SharePoint also keeps versions). Sign-in files never leave the machine; settings that can carry
 * keys are written redacted (lib/machineBackupRules.ts). Only the scheduler's instance runs a backup (rule 1):
 * "Back up now" leaves a request file it picks up.
 */
const DATA = path.join(process.cwd(), "data");
const STATE = path.join(DATA, "machine-backup-state.json");
const LOCAL = path.join(DATA, "machine-backup-local.json");
const REQUEST = path.join(DATA, "machine-backup-request.json");
const cfgFile = () => path.join(vaultInfo().base, "Cluster", "machine-backup.json");
const statusDir = () => path.join(vaultInfo().base, "Cluster", "machine-backup");

export interface CatResult {
  files: number;
  copied: number;
  bytes: number;
}
export interface BackupState {
  running: boolean;
  startedAt?: number;
  finishedAt?: number;
  lastDay?: string;
  dest?: string;
  copied: number;
  unchanged: number;
  bytes: number;
  perCategory: Partial<Record<CategoryId, CatResult>>;
  /** left out on purpose: too large, or looked like it held a key */
  leftOut: string[];
  errors: string[];
  error?: string;
  restore?: { running: boolean; from: string; startedAt: number; finishedAt?: number; copied: number; kept: number; error?: string };
}

function readJson<T>(f: string, fallback: T): T {
  try {
    return readStoredSync(f) as T;
  } catch {
    return fallback;
  }
}
async function writeJson(f: string, v: unknown): Promise<void> {
  await fsp.mkdir(path.dirname(f), { recursive: true });
  await replaceFile(f, JSON.stringify(v, null, 1)).catch((e) => console.warn(`[mission-control] backup: ${(e as Error).message}`));
}

export function readBackupConfig(): BackupConfig | null {
  const j = readJson<Record<string, unknown> | null>(cfgFile(), null);
  if (!j || typeof j.rel !== "string" || !j.rel) return null;
  return { ...cleanConfig(j), updatedAt: Number(j.updatedAt) || undefined };
}
export function backupFolderHere(c = readBackupConfig()): string | null {
  return c ? path.resolve(vaultInfo().root, c.rel) : null;
}
export function readState(): BackupState {
  return readJson<BackupState>(STATE, { running: false, copied: 0, unchanged: 0, bytes: 0, perCategory: {}, leftOut: [], errors: [] });
}
export function backupOffHere(): boolean {
  return readJson<{ off?: boolean }>(LOCAL, {}).off === true;
}
export async function setBackupOffHere(off: boolean): Promise<void> {
  await writeJson(LOCAL, { off, at: Date.now() });
  await shareOff().catch(() => {});
}

/** The other machines hear that this one is left out, so its old copy doesn't read as a late one there (rule 349). */
async function shareOff(): Promise<void> {
  if (!(await vaultAvailable())) return;
  const f = path.join(statusDir(), `${os.hostname()}.json`);
  const was = readJson<Record<string, unknown> | null>(f, null);
  const off = backupOffHere();
  if (was && typeof was.host === "string" && (was.off === true) !== off) await writeJson(f, { ...was, off });
}

/** Save the setting for every machine: the folder must be inside the synced library (as Project outputs). */
export async function saveBackupConfig(v: { folder?: string; enabled?: boolean; hour?: number; include?: unknown; maxFileMB?: number }): Promise<BackupConfig> {
  if (!(await vaultAvailable())) throw new Error("The vault isn't available on this machine.");
  const prev = readBackupConfig();
  let rel = prev?.rel ?? "";
  if (typeof v.folder === "string" && v.folder.trim()) {
    const { libraryRoot, checkLocalFolder } = await import("./outputs");
    const abs = path.resolve(v.folder.trim().replace(/^~(?=$|[\\/])/, os.homedir()));
    const lib = libraryRoot();
    if (!(abs + path.sep).toLowerCase().startsWith((lib + path.sep).toLowerCase())) throw new Error(`Pick a folder inside the synced SharePoint library (${lib}), so every machine has it. That one isn't.`);
    await fsp.mkdir(abs, { recursive: true }).catch(() => {});
    const c = await checkLocalFolder(abs);
    if (!c.ok) throw new Error(c.detail);
    rel = path.relative(vaultInfo().root, abs);
  }
  if (!rel) throw new Error("Choose the folder first.");
  const next = cleanConfig({ ...prev, ...v, rel }, prev);
  await writeJson(cfgFile(), next);
  return next;
}

// ─── what is backed up ───

type Source = { cat: CategoryId; src: string; dest: string; kind: "dir" | "file" | "json" | "toml" | "claudejson" };

/** The Claude desktop app's data folder (Windows: the MSIX build keeps it in %LOCALAPPDATA%\Claude-Data\claude_*). */
function desktopDirs(): string[] {
  const home = os.homedir();
  const out: string[] = [];
  const add = (p: string) => {
    try {
      if (fs.statSync(p).isDirectory() && ["claude-code-sessions", "local-agent-mode-sessions"].some((s) => fs.existsSync(path.join(p, s)))) out.push(p);
    } catch {
      /* not there */
    }
  };
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    const roaming = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    try {
      for (const d of fs.readdirSync(path.join(local, "Claude-Data"))) if (d.startsWith("claude_")) add(path.join(local, "Claude-Data", d));
    } catch {
      /* none */
    }
    add(path.join(roaming, "Claude"));
    try {
      for (const d of fs.readdirSync(path.join(local, "Packages"))) if (/^Claude_/i.test(d)) add(path.join(local, "Packages", d, "LocalCache", "Roaming", "Claude"));
    } catch {
      /* none */
    }
  } else if (process.platform === "darwin") add(path.join(home, "Library", "Application Support", "Claude"));
  else add(path.join(home, ".config", "Claude"));
  // the same folder can be reached two ways (MSIX redirection): keep one of each
  const seen = new Set<string>();
  return out.filter((p) => {
    let real = p;
    try {
      real = fs.realpathSync(p).toLowerCase();
    } catch {
      /* keep */
    }
    if (seen.has(real)) return false;
    seen.add(real);
    return true;
  });
}

function sources(): Source[] {
  const h = os.homedir();
  const c = path.join(h, ".claude");
  const x = path.join(h, ".codex");
  const s: Source[] = [
    { cat: "claudeSessions", src: path.join(c, "projects"), dest: "claude-code/projects", kind: "dir" },
    { cat: "claudeSessions", src: path.join(c, "sessions"), dest: "claude-code/sessions", kind: "dir" },
    { cat: "claudeSessions", src: path.join(c, "history.jsonl"), dest: "claude-code/history.jsonl", kind: "file" },
    { cat: "claudeSetup", src: path.join(c, "settings.json"), dest: "claude-code/settings.json", kind: "json" },
    { cat: "claudeSetup", src: path.join(c, "settings.local.json"), dest: "claude-code/settings.local.json", kind: "json" },
    { cat: "claudeSetup", src: path.join(c, "CLAUDE.md"), dest: "claude-code/CLAUDE.md", kind: "file" },
    { cat: "claudeSetup", src: path.join(c, "keybindings.json"), dest: "claude-code/keybindings.json", kind: "file" },
    { cat: "claudeSetup", src: path.join(c, "agents"), dest: "claude-code/agents", kind: "dir" },
    { cat: "claudeSetup", src: path.join(c, "commands"), dest: "claude-code/commands", kind: "dir" },
    { cat: "claudeSetup", src: path.join(c, "output-styles"), dest: "claude-code/output-styles", kind: "dir" },
    { cat: "claudeSetup", src: path.join(c, "scheduled-tasks"), dest: "claude-code/scheduled-tasks", kind: "dir" },
    { cat: "claudeSetup", src: path.join(c, "dev-mods"), dest: "claude-code/dev-mods", kind: "dir" },
    { cat: "claudeSetup", src: path.join(c, "plugins", "installed_plugins.json"), dest: "claude-code/plugins/installed_plugins.json", kind: "file" },
    { cat: "claudeSetup", src: path.join(c, "plugins", "known_marketplaces.json"), dest: "claude-code/plugins/known_marketplaces.json", kind: "file" },
    { cat: "claudeSetup", src: path.join(h, ".claude.json"), dest: "claude-code/claude.json (MCP servers, keys blanked).json", kind: "claudejson" },
    { cat: "skills", src: path.join(c, "skills"), dest: "skills/claude", kind: "dir" },
    { cat: "skills", src: path.join(x, "skills"), dest: "skills/codex", kind: "dir" },
    { cat: "skills", src: path.join(h, ".agents", "skills"), dest: "skills/agents", kind: "dir" },
    { cat: "codex", src: path.join(x, "sessions"), dest: "codex/sessions", kind: "dir" },
    { cat: "codex", src: path.join(x, "session_index.jsonl"), dest: "codex/session_index.jsonl", kind: "file" },
    { cat: "codex", src: path.join(x, "config.toml"), dest: "codex/config.toml", kind: "toml" },
    { cat: "codex", src: path.join(x, "AGENTS.md"), dest: "codex/AGENTS.md", kind: "file" },
    { cat: "codex", src: path.join(x, "prompts"), dest: "codex/prompts", kind: "dir" },
    { cat: "codex", src: path.join(x, "rules"), dest: "codex/rules", kind: "dir" },
    { cat: "codex", src: path.join(x, "memories"), dest: "codex/memories", kind: "dir" },
  ];
  desktopDirs().forEach((d, i) => {
    const at = i ? `claude-app-${i + 1}` : "claude-app";
    s.push(
      { cat: "desktop", src: path.join(d, "claude-code-sessions"), dest: `${at}/claude-code-sessions`, kind: "dir" },
      { cat: "desktop", src: path.join(d, "local-agent-mode-sessions"), dest: `${at}/local-agent-mode-sessions`, kind: "dir" },
      { cat: "desktop", src: path.join(d, "claude_desktop_config.json"), dest: `${at}/claude_desktop_config.json`, kind: "json" },
    );
  });
  return s;
}

/** Every file under a folder, skipping links, caches and sign-in files. */
async function* walk(dir: string, rel = ""): AsyncGenerator<{ abs: string; rel: string; size: number; mtimeMs: number }> {
  let list: fs.Dirent[];
  try {
    list = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const d of list) {
    if (d.isSymbolicLink()) continue;
    const abs = path.join(dir, d.name);
    const r = rel ? `${rel}/${d.name}` : d.name;
    if (d.isDirectory()) {
      if (skipName(d.name, true)) continue;
      yield* walk(abs, r);
    } else if (d.isFile()) {
      if (skipName(d.name, false)) continue;
      try {
        const st = await fsp.stat(abs);
        yield { abs, rel: r, size: st.size, mtimeMs: st.mtimeMs };
      } catch {
        /* gone meanwhile */
      }
    }
  }
}

async function statOrNull(p: string): Promise<{ size: number; mtimeMs: number } | null> {
  try {
    const st = await fsp.stat(p);
    return { size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return null;
  }
}

/** Write text only when it differs from what is there (so SharePoint doesn't upload the same file nightly). */
async function writeIfChanged(dest: string, text: string): Promise<boolean> {
  const old = await fsp.readFile(dest, "utf8").catch(() => null);
  if (old === text) return false;
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await fsp.writeFile(dest, text, "utf8");
  return true;
}

// ─── long paths (machineBackupRules.ts shortRel) ───

const LONG_MAP = "long-paths.json";

/** Move files an earlier version wrote under over-long paths to their short names, then drop the emptied folders. */
async function shortenExisting(dest: string, map: Record<string, string>, errors: string[]): Promise<number> {
  let moved = 0;
  const long: { abs: string; rel: string }[] = [];
  for await (const f of walk(dest)) if (f.rel.length > MAX_REL) long.push(f);
  for (const f of long) {
    const short = shortRel(f.rel);
    if (short === f.rel) continue;
    const to = path.join(dest, ...short.split("/"));
    try {
      if (fs.existsSync(to)) await fsp.rm(f.abs, { force: true }); // already copied under the short name
      else {
        await fsp.mkdir(path.dirname(to), { recursive: true });
        await fsp.rename(f.abs, to);
      }
      map[short] = f.rel;
      moved++;
    } catch (e) {
      if (errors.length < 60) errors.push(`shortening ${f.rel.slice(0, 80)}…: ${(e as Error).message.slice(0, 100)}`);
    }
  }
  // Every run, not only after a move: an older version left EMPTY folders with over-long paths, and
  // OneDrive stops on those with "the path is too long" as well (WINAI5, 2026-12-01). A backup holds
  // files only, so an empty folder in it is never anything to keep.
  await pruneEmpty(dest, true);
  return moved;
}

async function pruneEmpty(dir: string, top = false): Promise<boolean> {
  let list: fs.Dirent[];
  try {
    list = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  let empty = true;
  for (const d of list) {
    if (d.isDirectory() && !d.isSymbolicLink()) {
      if (!(await pruneEmpty(path.join(dir, d.name)))) empty = false;
    } else empty = false;
  }
  if (empty && !top) await fsp.rmdir(dir).catch(() => {});
  return empty;
}

// ─── online-only ───

/**
 * The backup folder lives in a library each machine keeps "always on this device" (the vault's), so every machine was
 * downloading every other machine's backup in full: 16,000 files and 4.8 GB queued on Raider18 the morning after the
 * first nightly run, with the vault's heartbeats stuck behind them (2026-12-01). On Windows the folder is marked
 * online-only (Files On-Demand: attrib +U -P), so the files stay in SharePoint and a machine downloads one only when it
 * is opened (Restore). This machine's own copies are freed once uploaded; size and time are still readable, so the
 * nightly "only changed files" check doesn't download anything. Hourly and after each run.
 */
let onlineOnlyAt = 0;
async function keepOnlineOnly(root: string, force = false): Promise<void> {
  if (process.platform !== "win32" || (!force && Date.now() - onlineOnlyAt < 3600_000)) return;
  onlineOnlyAt = Date.now();
  const run = (args: string[]) =>
    new Promise<void>((resolve) => {
      const c = spawn("attrib.exe", args, { windowsHide: true, stdio: "ignore" });
      const t = setTimeout(() => c.kill(), 10 * 60_000);
      c.on("close", () => (clearTimeout(t), resolve()));
      c.on("error", () => (clearTimeout(t), resolve()));
    });
  await run(["+U", "-P", root]);
  await run(["+U", "-P", path.join(root, "*"), "/S", "/D"]);
}

// ─── running ───

let running = false;
/** when the night's backup didn't get through: again after half an hour, not at every look */
let failedAt = 0;
const AGAIN_MS = 30 * 60_000;

/** One backup of THIS machine (the scheduler's instance only). */
export async function runBackup(requestedBy = "schedule"): Promise<BackupState> {
  if (running) return readState();
  const cfg = readBackupConfig();
  const root = backupFolderHere(cfg);
  if (!cfg || !root) throw new Error("Choose the backup folder first (Fleet → Machine backup).");
  running = true;
  const { secretIn } = await import("./vaultBackupRules");
  const { readConfig } = await import("./cluster");
  const label = (await readConfig().catch(() => null))?.label || os.hostname();
  const dest = path.join(root, machineFolder(label));
  const st: BackupState = { running: true, startedAt: Date.now(), dest, copied: 0, unchanged: 0, bytes: 0, perCategory: {}, leftOut: [], errors: [], restore: readState().restore, lastDay: readState().lastDay };
  await writeJson(STATE, st);
  let lastSave = Date.now();
  const maxBytes = cfg.maxFileMB * 1024 * 1024;
  const note = (arr: string[], s: string) => arr.length < 60 && arr.push(s);
  try {
    await fsp.mkdir(dest, { recursive: true });
    // the names it gave long paths before: without them a Restore couldn't give those files their place back. None yet, or damaged = made
    // again from the files there are; one that can't be read tonight (open elsewhere, OneDrive off) stays as it is, and the copy goes on
    let mapKept = true;
    const longMap: Record<string, string> = await readStored(path.join(dest, LONG_MAP)).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT" && !(e instanceof SyntaxError)) {
        mapKept = false;
        note(st.errors, `${LONG_MAP} couldn't be read (${e.code ?? e.message}): left as it was`);
      }
      return {};
    });
    const mapBefore = JSON.stringify(longMap);
    if (mapKept) await shortenExisting(dest, longMap, st.errors);
    for (const s of sources()) {
      if (!cfg.include[s.cat]) continue;
      const cat = (st.perCategory[s.cat] ??= { files: 0, copied: 0, bytes: 0 });
      const target = path.join(dest, ...s.dest.split("/"));
      try {
        if (s.kind === "dir") {
          for await (const f of walk(s.src)) {
            cat.files++;
            if (f.size > maxBytes) {
              note(st.leftOut, `${s.dest}/${f.rel} (${Math.round(f.size / 1048576)} MB, over the ${cfg.maxFileMB} MB limit)`);
              continue;
            }
            const full = `${s.dest}/${f.rel}`;
            const rel = shortRel(full); // SharePoint's path limit (machineBackupRules.ts)
            if (rel !== full) longMap[rel] = full;
            const to = path.join(dest, ...rel.split("/"));
            if (!needsCopy(f, await statOrNull(to))) {
              st.unchanged++;
              continue;
            }
            try {
              await fsp.mkdir(path.dirname(to), { recursive: true });
              await fsp.copyFile(f.abs, to);
              await fsp.utimes(to, new Date(), new Date(f.mtimeMs)).catch(() => {});
              cat.copied++;
              cat.bytes += f.size;
              st.copied++;
              st.bytes += f.size;
            } catch (e) {
              note(st.errors, `${s.dest}/${f.rel}: ${(e as Error).message.slice(0, 120)}`);
            }
            if (Date.now() - lastSave > 3000) {
              lastSave = Date.now();
              await writeJson(STATE, st);
            }
          }
        } else {
          const src = await statOrNull(s.src);
          if (!src) continue;
          cat.files++;
          if (s.kind === "file") {
            if (!needsCopy(src, await statOrNull(target))) {
              st.unchanged++;
              continue;
            }
            await fsp.mkdir(path.dirname(target), { recursive: true });
            await fsp.copyFile(s.src, target);
            await fsp.utimes(target, new Date(), new Date(src.mtimeMs)).catch(() => {});
          } else {
            const text = await fsp.readFile(s.src, "utf8");
            let out: string;
            if (s.kind === "toml") out = redactToml(text, secretIn);
            else {
              const j = JSON.parse(text.replace(/^\uFEFF/, ""));
              out = JSON.stringify(s.kind === "claudejson" ? claudeJsonForBackup(j, secretIn) : redactJson(j, secretIn), null, 2);
            }
            if (!(await writeIfChanged(target, out))) {
              st.unchanged++;
              continue;
            }
          }
          cat.copied++;
          cat.bytes += src.size;
          st.copied++;
          st.bytes += src.size;
        }
      } catch (e) {
        note(st.errors, `${s.dest}: ${(e as Error).message.slice(0, 160)}`);
      }
    }
    if (cfg.include.missionControl) {
      const cat = (st.perCategory.missionControl ??= { files: 0, copied: 0, bytes: 0 });
      for (const name of await fsp.readdir(DATA).catch(() => [] as string[])) {
        if (!name.endsWith(".json") || MC_DATA_SKIP.has(name) || skipName(name, false) || name.startsWith("machine-backup")) continue;
        const p = path.join(DATA, name);
        const s = await statOrNull(p);
        if (!s || s.size > maxBytes) continue;
        cat.files++;
        try {
          const text = await fsp.readFile(p, "utf8");
          if (secretIn(text)) {
            note(st.leftOut, `daedalus-data/${name} (looks like it holds a key)`);
            continue;
          }
          if (await writeIfChanged(path.join(dest, "daedalus-data", name), text)) {
            cat.copied++;
            cat.bytes += s.size;
            st.copied++;
            st.bytes += s.size;
          } else st.unchanged++;
        } catch (e) {
          note(st.errors, `daedalus-data/${name}: ${(e as Error).message.slice(0, 120)}`);
        }
      }
    }
    if (mapKept && JSON.stringify(longMap) !== mapBefore) {
      const sorted = Object.fromEntries(Object.entries(longMap).sort(([a], [b]) => a.localeCompare(b)));
      await replaceWhole(path.join(dest, LONG_MAP), JSON.stringify(sorted, null, 1));
    }
    st.lastDay = localDay(new Date());
    await writeIfChanged(path.join(dest, "README.md"), readme(label, cfg, st));
  } catch (e) {
    st.error = (e as Error).message.slice(0, 300);
    failedAt = Date.now();
  } finally {
    running = false;
    st.running = false;
    st.finishedAt = Date.now();
    await writeJson(STATE, st);
    await publishStatus(label, st, requestedBy).catch(() => {});
    await keepOnlineOnly(root, true).catch(() => {});
  }
  return st;
}

function readme(label: string, cfg: BackupConfig, st: BackupState): string {
  const lines = CATEGORIES.filter((c) => cfg.include[c.id]).map((c) => `- **${c.label}**: ${c.what}`);
  return [
    `# ${label}: machine backup`,
    "",
    `Made by Daedalus (Fleet → Machine backup) on ${label} (${os.hostname()}). Each night only new or changed files are copied; nothing here is deleted when it goes from the machine. SharePoint keeps earlier versions of each file.`,
    "",
    "What is here:",
    ...lines,
    "",
    "Never copied: sign-in files (Claude's .credentials.json, Codex's auth.json, tokens, keys, cookies). Settings files that can hold keys (settings.json, the MCP server lists, Codex's config.toml) are written with those values blanked, so they show the setup but must be signed in / given keys again. Transcripts are copied as they are: anything said in a session is in its transcript.",
    "",
    "Paths longer than SharePoint allows are shortened (the longest names become their first 12 characters, ~ and a code); long-paths.json lists each one's real path, and Restore puts them back under it.",
    "",
    "To restore on a machine: Fleet → Machine backup → Restore copies skills, Claude Code sessions and memory, agents and commands from here into that machine, only files it doesn't already have. By hand: copy claude-code/projects into ~/.claude/projects, skills/claude into ~/.claude/skills, codex/sessions into ~/.codex/sessions.",
    "",
    `Last backup finished ${new Date().toISOString()}: ${st.copied} files copied, ${st.unchanged} unchanged.`,
    "",
  ].join("\n");
}

async function publishStatus(label: string, st: BackupState, requestedBy: string): Promise<void> {
  if (!(await vaultAvailable())) return;
  const { restore: _r, ...rest } = st;
  void _r;
  await writeJson(path.join(statusDir(), `${os.hostname()}.json`), { host: os.hostname(), label, requestedBy, off: backupOffHere(), ...rest, leftOut: rest.leftOut.slice(0, 20), errors: rest.errors.slice(0, 20) });
}

/** Every machine's last backup, from the vault (this machine's from its own state). */
export async function fleetBackupStatus(): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (const n of await fsp.readdir(statusDir()).catch(() => [] as string[])) {
    if (!n.endsWith(".json")) continue;
    const j = readJson<Record<string, unknown> | null>(path.join(statusDir(), n), null);
    if (j && typeof j.host === "string" && j.host !== os.hostname()) out.push({ host: j.host, label: j.label, startedAt: j.startedAt, finishedAt: j.finishedAt, copied: j.copied, unchanged: j.unchanged, bytes: j.bytes, perCategory: j.perCategory, errors: (j.errors as unknown[] | undefined)?.length ?? 0, error: j.error, running: j.running, off: j.off === true });
  }
  return out;
}

/** "Back up now" here: the scheduler's instance picks the request up within half a minute. */
export async function requestBackup(by: string): Promise<void> {
  if (!readBackupConfig()) throw new Error("Choose the backup folder first.");
  await writeJson(REQUEST, { by, at: Date.now() });
}

/** The scheduler's instance, every 30 s: a waiting request, or the night's backup when it is due. */
export async function backupTick(): Promise<void> {
  if (running) return;
  const req = readJson<{ by?: string; at?: number } | null>(REQUEST, null);
  if (req) {
    await fsp.rm(REQUEST, { force: true }).catch(() => {});
    if (readBackupConfig()) await runBackup(req.by || "asked");
    return;
  }
  const cfg = readBackupConfig();
  if (!cfg) return;
  const here = backupFolderHere(cfg);
  if (here && fs.existsSync(here)) await keepOnlineOnly(here).catch(() => {});
  if (Date.now() - failedAt < AGAIN_MS) return;
  if (backupOffHere()) await shareOff().catch(() => {}); // left out on an older version: nobody was told
  if (backupDue({ enabled: cfg.enabled, off: backupOffHere(), hour: cfg.hour, now: new Date(), lastDay: readState().lastDay, running })) await runBackup("schedule");
}

// ─── restore ───

/**
 * Copy another machine's (or this machine's own) backed-up skills, Claude Code sessions and memory, agents and
 * commands into THIS machine: only files it doesn't have, never over one that is there. Runs on the machine itself
 * (refused through the web front: it adds skills, which Claude follows).
 */
export async function restoreFrom(fromLabel: string, cats: CategoryId[]): Promise<void> {
  const root = backupFolderHere();
  if (!root) throw new Error("Choose the backup folder first.");
  const from = path.join(root, machineFolder(fromLabel));
  if (!fs.existsSync(from)) throw new Error(`There is no backup of ${fromLabel} in ${root} on this machine (yet).`);
  const allowed = new Set<CategoryId>(["skills", "claudeSessions", "claudeSetup", "codex"]);
  const longMap = readJson<Record<string, string>>(path.join(from, LONG_MAP), {});
  const pick = sources().filter((s) => s.kind === "dir" && allowed.has(s.cat) && cats.includes(s.cat) && !s.dest.startsWith("claude-app"));
  const st = readState();
  st.restore = { running: true, from: fromLabel, startedAt: Date.now(), copied: 0, kept: 0 };
  await writeJson(STATE, st);
  try {
    for (const s of pick) {
      for await (const f of walk(path.join(from, ...s.dest.split("/")))) {
        const stored = `${s.dest}/${f.rel}`;
        const orig = longMap[stored] ?? stored; // a shortened path goes back under its real name
        if (!orig.startsWith(`${s.dest}/`)) continue;
        const to = path.join(s.src, ...orig.slice(s.dest.length + 1).split("/"));
        if (fs.existsSync(to)) {
          st.restore.kept++;
          continue;
        }
        await fsp.mkdir(path.dirname(to), { recursive: true });
        await fsp.copyFile(f.abs, to, fs.constants.COPYFILE_EXCL).catch(() => {});
        st.restore.copied++;
      }
    }
  } catch (e) {
    st.restore.error = (e as Error).message.slice(0, 300);
  }
  st.restore.running = false;
  st.restore.finishedAt = Date.now();
  await writeJson(STATE, { ...readState(), restore: st.restore });
}

/**
 * A Claude Code session's transcript in a machine's backup (claude-code/projects/<project>/<id>.jsonl), found through
 * long-paths.json when its path was shortened. For reading a session, or writing its note, while that machine is off
 * (rule 66). The backup folder is online-only, so opening the file downloads just that one.
 */
export function backupTranscriptFile(label: string, sessionId: string): string | null {
  const root = backupFolderHere();
  if (!root || !/^[\w-]{8,80}$/.test(sessionId)) return null;
  const dir = path.join(root, machineFolder(label));
  const want = `/${sessionId}.jsonl`;
  for (const [stored, orig] of Object.entries(readJson<Record<string, string>>(path.join(dir, LONG_MAP), {}))) {
    if (orig.startsWith("claude-code/projects/") && orig.endsWith(want)) {
      const f = path.join(dir, ...stored.split("/"));
      if (fs.existsSync(f)) return f;
    }
  }
  const projects = path.join(dir, "claude-code", "projects");
  try {
    for (const d of fs.readdirSync(projects)) {
      const f = path.join(projects, d, `${sessionId}.jsonl`);
      if (fs.existsSync(f)) return f;
    }
  } catch {
    /* no backup of that machine's Claude Code sessions here */
  }
  return null;
}

/** The machines that have a backup in the folder (as this machine sees it). */
export async function backedUpMachines(): Promise<string[]> {
  const root = backupFolderHere();
  if (!root) return [];
  return (await fsp.readdir(root, { withFileTypes: true }).catch(() => [] as fs.Dirent[])).filter((d) => d.isDirectory() && !d.name.startsWith(".")).map((d) => d.name);
}
