import crypto from "crypto";
import { spawn } from "child_process";
import fs from "fs";
import { exeExists } from "./exeExists";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { readConfig } from "./cluster";
import { vaultAvailable, vaultInfo } from "./vault";
import { cleanEnv } from "./runners";
import { listMcpServers } from "./mcp";
import { skillHash } from "./skillCopy";
import { CONTROL_BOT_RE, parseChange } from "./controlRules";
import { signInTarget } from "./hermesSignInRules";
import { claudeTarget } from "./claudeSignInRules";
import { codexTarget } from "./codexSignInRules";
import { blockedBy, busyText, cliTarget, provedBadText, TOOL_NAME, updatedText, type LevelTool } from "./toolLevelRules";
import { renameOver } from "./safeWrite";

/**
 * Fleet → Setup: what each machine's AI tools are set up with, side by side.
 *
 *   Agentic OS/Cluster/setup/<host>.json   (one per machine, written by it, every 15 minutes)
 *
 * NAMES AND VERSIONS ONLY. An MCP server's arguments, environment and headers can hold API keys,
 * so only its name, kind and the file name of its command leave this machine. Skills and plugins
 * by name; CLAUDE.md / AGENTS.md by size and a short hash (to spot copies that differ).
 *
 * Changes go through the official CLIs, never by editing Claude's files behind its back (Claude
 * Code rewrites ~/.claude.json all the time):
 *   - an MCP server of your own is "turned off" by saving its definition in data/mcp-parked.json
 *     (this machine only; it can hold keys, like data/registry.json) and `claude mcp remove -s user`;
 *     turned back on with `claude mcp add-json -s user`, exactly as it was;
 *   - a plugin (and with it its MCP servers and skills) with `claude plugin disable / enable`.
 * Sessions already running keep what they started with; new sessions get the change.
 */

export interface SetupMcp {
  name: string;
  /** "user" = your own (~/.claude.json), "plugin" = comes with a plugin, "mission-control" = data/mcp.json */
  source: "user" | "plugin" | "mission-control";
  plugin?: string;
  kind: string;
  /** file name of the command (or the URL's host): never its arguments */
  command?: string;
  enabled: boolean;
  /** turned off from Fleet → Setup (its definition waits in data/mcp-parked.json) */
  parked?: boolean;
}

export interface SetupPlugin {
  id: string;
  version?: string;
  enabled: boolean;
  mcp: string[];
  skills: string[];
}

export interface MachineSetup {
  v: 1;
  host: string;
  label: string;
  at: number;
  clis: { name: string; version?: string }[];
  mcp: SetupMcp[];
  /** skills in ~/.claude/skills (plugin skills are listed under their plugin) */
  skills: string[];
  /** a fingerprint of each of those skills' contents, so a copy that differs shows (lib/skillCopy.ts) */
  skillHashes?: Record<string, string>;
  /** models in this machine's Ollama (names and sizes only); missing = Ollama isn't running here */
  ollamaModels?: { name: string; gb: number }[];
  /** Ollama's own version (its API), when it is running */
  ollamaVersion?: string;
  /** a model being added here, or added / failed in the last day (lib/ollamaAdmin.ts) */
  modelPull?: { model: string; state: "running" | "done" | "failed"; completed?: number; total?: number; error?: string; at: number };
  /** the model this machine keeps loaded, and what the memory guard unloaded in the last day (rule 96) */
  warmModel?: string | null;
  modelUnloads?: { model: string; gb: number; pressure: number; at: number }[];
  /** rule 179: llama.cpp here: its build, the Qwen 4 added (router name), whether its server is on / answering, a download */
  llamacpp?: { version?: string; enabled: boolean; ref?: string; running: boolean; status?: string; pull?: { ref: string; state: "running" | "done" | "failed"; completed?: number; total?: number; error?: string; at: number } };
  /** this machine's RAM in GB, so another machine's Setup can suggest a model size for it */
  ramGb?: number;
  /** rule 130: light mode is on here (lib/lightMode.ts) */
  light?: boolean;
  /** rule 188: the background level and night window (older machines send only `light`) */
  background?: { level: "full" | "gentle" | "light"; from: number; to: number; quietCpu: number };
  /** rule 273: coding sessions run one step below normal priority here; missing = an older version, or not Windows */
  giveWay?: boolean;
  /** rule 135: can it turn speech into text here (faster-whisper with a downloaded model), and if not, why */
  voice?: { ok: boolean; model?: string; why?: string };
  plugins: SetupPlugin[];
  /** Claude Code hooks: event → how many */
  hooks: Record<string, number>;
  claudeMd?: { bytes: number; hash: string };
  codexAgentsMd?: { bytes: number; hash: string };
  /** Windows Security as it affects Claude (rule 76, lib/windowsSecurity.ts): states and blocked file names only */
  winsec?: { at: number; sac: 0 | 1 | 2 | null; cfa: number | null; blocks: number; capped?: boolean; blocked: { file: string; count: number; lastAt?: number }[]; hints: string[] };
}

const HOME = os.homedir();
const CLAUDE_JSON = path.join(HOME, ".claude.json");
const CLAUDE_DIR = path.join(HOME, ".claude");
const PARKED_FILE = path.join(process.cwd(), "data", "mcp-parked.json");
const CLI_CACHE = path.join(process.cwd(), "data", "setup-clis.json");
const CLI_TTL_MS = 6 * 60 * 60_000;
const CLI_MISSED_MS = 5 * 60_000;
const PUBLISH_EVERY_MS = 15 * 60_000;
export const SETUP_NAME_RE = /^[\w@.:-]{1,100}$/;

const readJson = <T>(file: string): T | null => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as T;
  } catch {
    return null;
  }
};

const fingerprint = (file: string) => {
  try {
    const b = fs.readFileSync(file);
    return { bytes: b.length, hash: crypto.createHash("sha1").update(b).digest("hex").slice(0, 10) };
  } catch {
    return undefined;
  }
};

function commandName(v: { command?: unknown; url?: unknown }): string | undefined {
  if (typeof v.url === "string") {
    try {
      return new URL(v.url).host;
    } catch {
      return undefined;
    }
  }
  return typeof v.command === "string" ? path.basename(v.command) : undefined;
}

function run(cmd: string, args: string[], timeoutMs: number): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    let out = "";
    let child: ReturnType<typeof spawn>;
    try {
      // shell on Windows for .cmd shims (codex, gemini); the arguments here are fixed or checked names
      child = spawn(cmd, args, { windowsHide: true, env: cleanEnv(), shell: process.platform === "win32" && !/\.exe$/i.test(cmd) });
    } catch {
      return resolve({ code: -1, out: "" });
    }
    const t = setTimeout(() => child.kill(), timeoutMs);
    child.stdout?.on("data", (d) => (out += d));
    child.stderr?.on("data", (d) => (out += d));
    child.on("error", () => {
      clearTimeout(t);
      resolve({ code: -1, out });
    });
    child.on("close", (code) => {
      clearTimeout(t);
      resolve({ code: code ?? -1, out: out.trim() });
    });
  });
}

/** The claude executable: the native install first (no shell needed for JSON arguments). */
export function claudeBin(): string {
  const native = path.join(HOME, ".local", "bin", process.platform === "win32" ? "claude.exe" : "claude");
  return fs.existsSync(native) ? native : "claude";
}

/** Does this machine's Claude Code know `--effort`? Asked of the CLI itself (an older one would refuse the whole run). */
let effortKnown: { at: number; ok: boolean } | null = null;
export async function claudeTakesEffort(): Promise<boolean> {
  if (effortKnown && Date.now() - effortKnown.at < 60 * 60_000) return effortKnown.ok;
  const r = await run(claudeBin(), ["--help"], 30_000);
  if (r.code !== 0) return false; // asked again next time
  effortKnown = { at: Date.now(), ok: /--effort\b/.test(r.out) };
  return effortKnown.ok;
}

const CLIS: { name: string; cmd: string; args: string[]; pattern?: RegExp }[] = [
  { name: "Claude Code", cmd: "claude", args: ["--version"] },
  { name: "Codex", cmd: "codex", args: ["--version"] },
  // "Hermes Agent v0.18.2 (2026.7.7.2) …": its own line, not the first number (Legion7 showed "3.14", its Python)
  { name: "Hermes", cmd: "hermes", args: ["--version"], pattern: /Hermes Agent v?(\d+\.\d+(?:\.\d+)?)/i },
  { name: "Gemini", cmd: "gemini", args: ["--version"] },
  { name: "Ollama", cmd: "ollama", args: ["--version"] },
  { name: "Node", cmd: "node", args: ["--version"] },
  { name: "Git", cmd: "git", args: ["--version"] },
  // rule 180: read from Pi's own script (piVersion), not a "pi" on PATH
  { name: "Pi", cmd: "", args: [] },
];

/**
 * Versions of the CLIs (cached 6 hours: a cold Hermes or Gemini start can take many seconds). The cache is
 * keyed by how versions are read and which Hermes runs, so a fix to the reading or a new Hermes launcher
 * shows at once instead of after six hours (Legion7 kept showing "3.14" after the fix, 2026-12-04).
 */
const CLI_READ = 3;
async function cliVersions(force = false): Promise<MachineSetup["clis"]> {
  const key = `${CLI_READ}|${process.env.HERMES_BIN || "hermes"}`;
  const cached = readJson<{ at: number; key?: string; missed?: number; clis: MachineSetup["clis"] }>(CLI_CACHE);
  if (cached && !force && cached.key === key && Date.now() - cached.at < (cached.missed ? CLI_MISSED_MS : CLI_TTL_MS)) return cached.clis;
  const clis = await Promise.all(
    CLIS.map(async (c) => {
      if (c.name === "Hermes" && /^(off|none|disabled|no)$/i.test((process.env.HERMES_BIN ?? "").trim())) return { name: c.name, version: undefined }; // rule 177
      if (c.name === "Pi") return { name: c.name, version: (await (await import("./piAgent")).piVersion().catch(() => null)) ?? undefined };
      const cmd = c.name === "Claude Code" ? claudeBin() : c.name === "Hermes" ? process.env.HERMES_BIN || "hermes" : c.cmd;
      const r = await run(cmd, c.args, 30_000);
      const own = r.code === 0 && c.pattern ? r.out.match(c.pattern)?.[1] : undefined;
      const m = r.code === 0 && !c.pattern ? r.out.match(/\d+\.\d+(?:\.\d+)?(?:[-.\w]*)?/) : null;
      return { name: c.name, version: own ?? (m ? m[0] : undefined) };
    }),
  );
  // one that answered before and doesn't now is asked again soon (rule 2): a version read while Codex was being
  // updated said "not found" for six hours (2026-12-26). A few times, then it is really gone.
  const gone = cached?.key === key && clis.some((c) => !c.version && (cached.missed || cached.clis.some((o) => o.name === c.name && o.version)));
  const missed = gone && (cached?.missed ?? 0) < 6 ? (cached?.missed ?? 0) + 1 : 0;
  try {
    fs.writeFileSync(CLI_CACHE, JSON.stringify({ at: Date.now(), key, ...(missed ? { missed } : {}), clis }), "utf8");
  } catch {
    /* next time */
  }
  return clis;
}

interface Parked {
  [name: string]: { config: Record<string, unknown>; at: number };
}
const readParked = (): Parked => readJson<Parked>(PARKED_FILE) ?? {};
const writeParked = (p: Parked) => {
  fs.mkdirSync(path.dirname(PARKED_FILE), { recursive: true });
  fs.writeFileSync(PARKED_FILE, JSON.stringify(p, null, 2), "utf8");
};

/** This machine's setup, read now. */
export async function collectSetup(forceClis = false): Promise<MachineSetup> {
  const cfg = await readConfig().catch(() => null);
  const claudeJson = readJson<{ mcpServers?: Record<string, { type?: string; command?: string; url?: string }> }>(CLAUDE_JSON);
  const settings = readJson<{ enabledPlugins?: Record<string, boolean>; hooks?: Record<string, unknown[]> }>(path.join(CLAUDE_DIR, "settings.json"));
  const installed = readJson<{ plugins?: Record<string, { installPath?: string; version?: string }[]> }>(path.join(CLAUDE_DIR, "plugins", "installed_plugins.json"));

  const mcp: SetupMcp[] = Object.entries(claudeJson?.mcpServers ?? {}).map(([name, v]) => ({
    name,
    source: "user",
    kind: v.type || (v.url ? "http" : "stdio"),
    command: commandName(v),
    enabled: true,
  }));
  for (const [name, p] of Object.entries(readParked())) {
    if (mcp.some((m) => m.source === "user" && m.name === name)) continue; // added back by hand: it is on
    mcp.push({ name, source: "user", kind: String(p.config.type || (p.config.url ? "http" : "stdio")), command: commandName(p.config), enabled: false, parked: true });
  }

  const plugins: SetupPlugin[] = [];
  for (const [id, installs] of Object.entries(installed?.plugins ?? {})) {
    const inst = installs?.[0];
    const dir = inst?.installPath ?? "";
    const enabled = settings?.enabledPlugins?.[id] !== false && Boolean(settings?.enabledPlugins && id in settings.enabledPlugins);
    const pm = readJson<{ mcpServers?: Record<string, { type?: string; command?: string; url?: string }> }>(path.join(dir, ".mcp.json"))?.mcpServers ?? {};
    const skillsDir = path.join(dir, "skills");
    const skills = fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir).filter((s) => fs.existsSync(path.join(skillsDir, s, "SKILL.md"))) : [];
    plugins.push({ id, version: inst?.version, enabled, mcp: Object.keys(pm), skills });
    for (const [name, v] of Object.entries(pm)) mcp.push({ name, source: "plugin", plugin: id, kind: v.type || (v.url ? "http" : "stdio"), command: commandName(v), enabled });
  }
  for (const s of await listMcpServers().catch(() => [])) mcp.push({ name: s.name, source: "mission-control", kind: s.transport, enabled: true });

  const skillsRoot = path.join(CLAUDE_DIR, "skills");
  const skills = fs.existsSync(skillsRoot)
    ? fs
        .readdirSync(skillsRoot)
        .filter((s) => fs.existsSync(path.join(skillsRoot, s, "SKILL.md")))
        .sort()
    : [];

  return {
    v: 1,
    host: os.hostname(),
    label: cfg?.label || os.hostname(),
    at: Date.now(),
    clis: await cliVersions(forceClis),
    mcp,
    skills,
    skillHashes: skillHashes(skills),
    ollamaModels: await ollamaModels(),
    ...(await ollamaState()),
    llamacpp: await import("./llamaCpp").then((m) => m.llamaState()).catch(() => undefined),
    ramGb: await import("./machineLoad").then((m) => m.readLoad()?.memTotalGb).catch(() => undefined),
    ...(await import("./modelMemory").then((m) => {
      const x = m.modelMemorySummary();
      return { warmModel: x.warm, modelUnloads: x.unloads.slice(-5) };
    }).catch(() => ({}))),
    light: await import("./lightMode").then((m) => m.lightMode()).catch(() => false),
    // rule 188: the level and night window; its presence is the capability (rule 25): older machines know only `light`
    background: await import("./lightMode").then((m) => m.backgroundSettings()).catch(() => undefined),
    giveWay: await import("./giveWay").then((m) => (m.giveWayHere() ? m.giveWayOn() : undefined)).catch(() => undefined),
    voice: await import("./voice").then((m) => m.voiceCapability()).then((c) => ({ ok: c.ok, ...(c.model ? { model: c.model } : {}), ...(c.why ? { why: c.why } : {}) })).catch(() => undefined),
    plugins,
    hooks: Object.fromEntries(Object.entries(settings?.hooks ?? {}).map(([k, v]) => [k, Array.isArray(v) ? v.length : 0])),
    claudeMd: fingerprint(path.join(CLAUDE_DIR, "CLAUDE.md")),
    codexAgentsMd: fingerprint(path.join(HOME, ".codex", "AGENTS.md")),
    winsec: await import("./windowsSecurity").then((m) => {
      const w = m.readWinSec();
      return w ? { at: w.at, sac: w.sac, cfa: w.cfa, blocks: w.blocks, capped: w.capped, blocked: w.blocked.slice(0, 5), hints: w.hints } : undefined;
    }).catch(() => undefined),
  };
}

/** Skill fingerprints, cached 10 minutes (each one reads the whole skill folder). */
let hashCache: { at: number; v: Record<string, string> } | null = null;
function skillHashes(skills: string[]): Record<string, string> {
  if (hashCache && Date.now() - hashCache.at < 10 * 60_000 && skills.every((s) => s in hashCache!.v)) return hashCache.v;
  const v: Record<string, string> = {};
  for (const s of skills) {
    const h = skillHash(s);
    if (h) v[s] = h;
  }
  hashCache = { at: Date.now(), v };
  return v;
}

/** Ollama's version here, and a model download in progress or just finished (Fleet → Setup → Local AI, rule 93). */
async function ollamaState(): Promise<Pick<MachineSetup, "ollamaVersion" | "modelPull">> {
  const a = await import("./ollamaAdmin");
  const v = await a.ollamaVersion();
  const p = a.readPullProgress();
  // a finished or failed download is worth showing for a day, then it is history
  const show = p && (p.state === "running" || Date.now() - p.at < 24 * 3600_000);
  return { ...(v ? { ollamaVersion: v } : {}), ...(show ? { modelPull: { model: p.model, state: p.state, completed: p.completed, total: p.total, error: p.error, at: p.at } } : {}) };
}

/** The models this machine's Ollama has (its own API on localhost; nothing leaves the machine). */
async function ollamaModels(): Promise<{ name: string; gb: number }[] | undefined> {
  try {
    const r = await fetch("http://127.0.0.1:11434/api/tags", { signal: AbortSignal.timeout(2_000) });
    if (!r.ok) return undefined;
    const b = (await r.json()) as { models?: { name?: string; size?: number }[] };
    return (b.models ?? [])
      .filter((m) => typeof m.name === "string")
      .map((m) => ({ name: m.name!, gb: Math.round(((m.size ?? 0) / 1e9) * 10) / 10 }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return undefined;
  }
}

// ─── sharing ───

const dir = () => path.join(vaultInfo().base, "Cluster", "setup");
const fileFor = (host: string) => path.join(dir(), `${host.replace(/[^A-Za-z0-9_-]+/g, "_")}.json`);

let lastPublish = 0;
/** Write this machine's setup to the vault (every 15 minutes from the scheduler, or right after a change). */
export async function publishSetup(force = false): Promise<MachineSetup | null> {
  if (!force && Date.now() - lastPublish < PUBLISH_EVERY_MS) return null;
  const cfg = await readConfig().catch(() => null);
  if (!cfg?.enabled || !(await vaultAvailable())) return null;
  lastPublish = Date.now();
  const s = await collectSetup();
  await fsp.mkdir(dir(), { recursive: true });
  const tmp = `${fileFor(s.host)}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(s), "utf8");
  await fsp.rename(tmp, fileFor(s.host)).catch(async () => {
    await new Promise((r) => setTimeout(r, 500));
    await renameOver(tmp, fileFor(s.host));
  });
  return s;
}

/** Every machine's setup: this one read now, the others from their vault files. */
export async function allSetups(): Promise<MachineSetup[]> {
  const mine = await collectSetup();
  const out = [mine];
  const names = await fsp.readdir(dir()).catch(() => [] as string[]);
  for (const n of names) {
    if (!n.endsWith(".json")) continue;
    try {
      const s = JSON.parse(await fsp.readFile(path.join(dir(), n), "utf8")) as MachineSetup;
      if (s?.host && s.host.toLowerCase() !== mine.host.toLowerCase() && Array.isArray(s.mcp)) out.push(s);
    } catch {
      /* mid-sync */
    }
  }
  return out;
}

/** Each machine's CLI versions, by computer name: this one's now, the others' from their shared files (rule 204). */
export async function sharedClis(): Promise<Map<string, MachineSetup["clis"]>> {
  const out = new Map<string, MachineSetup["clis"]>();
  for (const n of await fsp.readdir(dir()).catch(() => [] as string[])) {
    const s = n.endsWith(".json") ? readJson<MachineSetup>(path.join(dir(), n)) : null;
    if (s?.host && Array.isArray(s.clis)) out.set(s.host.toLowerCase(), s.clis);
  }
  out.set(os.hostname().toLowerCase(), await cliVersions());
  return out;
}

/** Rule 236: AI tools whose files Smart App Control blocked on a machine this week, by computer name. */
export function blockedTools(): Map<string, LevelTool[]> {
  const out = new Map<string, LevelTool[]>();
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir()).filter((n) => n.endsWith(".json"));
  } catch {
    return out;
  }
  for (const n of files) {
    const s = readJson<MachineSetup>(path.join(dir(), n));
    if (s?.host && s.winsec?.sac === 1) out.set(s.host.toLowerCase(), blockedBy(s.winsec.blocked.map((b) => b.file)));
  }
  return out;
}

// ─── changes (this machine only; another machine's request arrives as a job, lib/sessionActions.ts) ───

/** "skill-install" carries a packed skill with it (lib/skillCopy.ts); the others name what to switch. */
export type SetupAction = "mcp-off" | "mcp-on" | "plugin-off" | "plugin-on" | "skill-install" | "panel-on" | "panel-off" | "hermes-update" | "hermes-bot-new" | "hermes-bot-model" | "winsec-allow" | "winsec-sac-off" | "project-new" | "project-remove" | "project-restore" | "project-purge" | "ollama-update" | "model-add" | "model-test" | "model-warm" | "light-on" | "light-off" | "gentle-on" | "giveway-on" | "giveway-off" | "voice-setup" | "llamacpp-install" | "llamacpp-model" | "llamacpp-on" | "llamacpp-off" | "llamacpp-test" | "llamacpp-hermes" | "pi-install" | "hermes-glm" | "hermes-set" | "hermes-restart" | "hermes-door" | "hermes-signin" | "claude-signin" | "codex-signin" | "cli-update";
export const SETUP_ACTIONS: SetupAction[] = ["claude-signin", "codex-signin", "mcp-off", "mcp-on", "plugin-off", "plugin-on", "skill-install", "panel-on", "panel-off", "hermes-update", "hermes-bot-new", "hermes-bot-model", "winsec-allow", "winsec-sac-off", "project-new", "project-remove", "project-restore", "project-purge", "ollama-update", "model-add", "model-test", "model-warm", "light-on", "light-off", "gentle-on", "giveway-on", "giveway-off", "voice-setup", "llamacpp-install", "llamacpp-model", "llamacpp-on", "llamacpp-off", "llamacpp-test", "llamacpp-hermes", "pi-install", "hermes-glm", "hermes-set", "hermes-restart", "hermes-door", "hermes-signin", "cli-update"];
/** Setup changes that can take minutes (they wait for a CLI, or for someone to answer Windows' prompt there). */
export const SLOW_SETUP_ACTIONS: SetupAction[] = ["claude-signin", "codex-signin", "hermes-update", "hermes-bot-new", "hermes-bot-model", "winsec-allow", "winsec-sac-off", "project-new", "project-remove", "project-restore", "project-purge", "ollama-update", "model-add", "model-test", "voice-setup", "llamacpp-install", "llamacpp-model", "llamacpp-on", "llamacpp-test", "llamacpp-hermes", "pi-install", "hermes-glm", "hermes-set", "hermes-restart", "hermes-door", "hermes-signin", "cli-update"];
/** Rule 204: the changes made from Settings → Models & settings; a machine without `controls` in its summary doesn't know them (rule 25). */
export const CONTROL_ACTIONS: SetupAction[] = ["hermes-set", "hermes-restart", "hermes-door", "hermes-signin", "claude-signin", "codex-signin", "cli-update"];
/** What a setup request names, checked where it is asked for, where it arrives and where it is done. */
export function setupTargetOk(action: SetupAction, target: unknown): target is string {
  if (typeof target !== "string") return false;
  if (action === "hermes-set") return parseChange(target) !== null;
  if (action === "hermes-restart") return target === "hermes";
  if (action === "hermes-door") return CONTROL_BOT_RE.test(target);
  if (action === "hermes-signin") return signInTarget(target) !== null;
  if (action === "claude-signin") return claudeTarget(target) !== null;
  if (action === "codex-signin") return codexTarget(target);
  if (action === "cli-update") return cliTarget(target) !== null;
  return SETUP_NAME_RE.test(target);
}
/** The project actions: done by their job in lib/sessionActions.ts with lib/projectFolders.ts, never by applySetupAction. */
export const PROJECT_ACTIONS: SetupAction[] = ["project-new", "project-remove", "project-restore", "project-purge"];

/** The panel for the Claude app that ships in this repository (claude-mods/, rule 58), as Claude's CLI names it. */
export const PANEL_MARKET = "daedalus-local";
export const PANEL_ID = `daedalus@${PANEL_MARKET}`;

/**
 * Setup action "cli-update" (rule 204): Claude Code or Codex updated by its own `update` command (which uses the package
 * manager when that is how it was installed). Not while a session Daedalus started runs in that tool here: its files
 * would change under it. Sessions in the owner's own windows keep the version they started with. A new Claude Code is
 * tried with one small unattended call (rule 236). Hermes goes through "hermes-update".
 */
async function updateCli(target: string, label: string): Promise<string> {
  const { tool, level } = cliTarget(target)!;
  const name = TOOL_NAME[tool];
  const { listJobs } = await import("./sessionActions");
  const busy = (await listJobs()).filter((j) => j.tool === tool && j.status === "running" && ["new", "reply"].includes(j.mode) && j.host === os.hostname());
  if (busy.length) {
    // rule 236: the run that brings every machine level asks again later; that is not a failure to put on the Board
    if (level) return busyText(label, busy.length, name);
    throw new Error(busyText(label, busy.length, name));
  }
  if (tool === "hermes") return applySetupAction("hermes-update", "hermes");
  const bin = tool === "claude" ? claudeBin() : "codex";
  const version = async () => (await run(bin, ["--version"], 30_000)).out.match(/\d+\.\d+\.\d+(?:[-.\w]*)?/)?.[0];
  const before = await version();
  if (!before) throw new Error(`${name} isn't installed on ${label} (or doesn't answer).`);
  const r = await run(bin, ["update"], 10 * 60_000);
  const after = await version();
  void cliVersions(true).then(() => publishSetup(true)).catch(() => {});
  const words = r.out.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-3).join(" · ").slice(0, 400);
  if (!after) throw new Error(`${name} on ${label} doesn't answer after the update: ${words}`);
  if (after === before && r.code !== 0) throw new Error(`${name} on ${label} is still ${before}: ${words || `its update stopped with code ${r.code}`}`);
  if (tool !== "claude") return updatedText(label, name, before, after);
  // rule 78: everything Daedalus does by itself is `claude -p`; Health would find out hours later, on every machine
  const p = await (await import("./health")).proveHeadless(after.match(/\d+\.\d+\.\d+/)?.[0] ?? after).catch((e: Error) => ({ proof: "unknown" as const, why: e.message.slice(0, 160) }));
  if (p.proof === "no") throw new Error(provedBadText(label, name, before, after, p.why ?? "no reason given"));
  return updatedText(label, name, before, after, p);
}

/**
 * Apply one change here. The target is checked against this machine's own setup, never taken on
 * trust from a request. Returns a sentence for the job's reply.
 */
export async function applySetupAction(action: SetupAction, target: string): Promise<string> {
  if (!SETUP_ACTIONS.includes(action) || !setupTargetOk(action, target)) throw new Error("bad setup change");
  if (CONTROL_ACTIONS.includes(action)) {
    const label = (await readConfig().catch(() => null))?.label || os.hostname();
    if (action === "cli-update") return updateCli(target, label);
    if (action === "hermes-signin") return (await import("./hermesSignIn")).runSignIn(target, label);
    if (action === "claude-signin") return (await import("./claudeSignIn")).runClaudeSignIn(target, label);
    if (action === "codex-signin") return (await import("./codexSignIn")).runCodexSignIn(target, label);
    const h = await import("./hermesControls");
    return action === "hermes-set" ? h.applyHermesChange(target, label) : action === "hermes-door" ? h.connectDoor(target, label) : h.restartHermes(label);
  }
  if (action === "skill-install") throw new Error("A skill copy needs the skill itself (lib/skillCopy.ts).");
  if (PROJECT_ACTIONS.includes(action)) throw new Error("A project is made, removed or put back by its job (lib/projectFolders.ts).");
  if (action === "winsec-allow" || action === "winsec-sac-off") {
    // rule 76: the script on THIS machine, as administrator; Windows asks on this machine's screen
    if (target !== "windows") throw new Error("bad setup change");
    const ws = await import("./windowsSecurity");
    const label = (await readConfig().catch(() => null))?.label || os.hostname();
    const reply = await ws.runWinSecChange(action === "winsec-allow" ? "allow" : "sac-off", label);
    void publishSetup(true).catch(() => {});
    return reply;
  }
  if (action === "light-on" || action === "light-off" || action === "gentle-on") {
    // rules 130, 188: this machine's optional background work off, at night / when quiet, or back to full
    const l = await import("./lightMode");
    const r = await import("./backgroundRules");
    if (action === "gentle-on") {
      const g = r.parseGentleTarget(target);
      if (!g) throw new Error("bad setup change");
      const s = l.setBackground("gentle", { from: g.from, to: g.to, quietCpu: g.quietCpu });
      void publishSetup(true).catch(() => {});
      return r.bgReply(s);
    }
    if (target !== "daedalus") throw new Error("bad setup change");
    const s = l.setBackground(action === "light-on" ? "light" : "full");
    void publishSetup(true).catch(() => {});
    return r.bgReply(s);
  }
  if (action === "giveway-on" || action === "giveway-off") {
    // rule 273: this machine's coding sessions one step below normal priority, or like every other program
    if (target !== "daedalus") throw new Error("bad setup change");
    const label = (await readConfig().catch(() => null))?.label || os.hostname();
    const reply = await (await import("./giveWay")).setGiveWay(action === "giveway-on", label);
    void publishSetup(true).catch(() => {});
    return reply;
  }
  if (action === "voice-setup") {
    // rule 135: faster-whisper and its small English model, on this machine, by Python's own installer
    if (target !== "voice") throw new Error("bad setup change");
    const label = (await readConfig().catch(() => null))?.label || os.hostname();
    const reply = await (await import("./voice")).setupVoice(label);
    void publishSetup(true).catch(() => {});
    return reply;
  }
  if (action === "model-warm") {
    // rule 96: keep one model loaded here, or stop ("off"); the memory guard still unloads it when memory runs short
    const a = await import("./ollamaAdmin");
    if (target !== "off" && !a.LIBRARY_MODEL_RE.test(target)) throw new Error("That isn't a model name from Ollama's library.");
    const label = (await readConfig().catch(() => null))?.label || os.hostname();
    const reply = await (await import("./modelMemory")).setWarmModel(target, label);
    void publishSetup(true).catch(() => {});
    return reply;
  }
  if (action === "ollama-update" || action === "model-add" || action === "model-test") {
    // rule 93: Ollama's own installer (winget) / Ollama's own API; the request names "ollama" or a library model
    const a = await import("./ollamaAdmin");
    const label = (await readConfig().catch(() => null))?.label || os.hostname();
    if (action === "ollama-update") {
      if (target !== "ollama") throw new Error("bad setup change");
      return a.updateOllama(label);
    }
    if (!a.LIBRARY_MODEL_RE.test(target)) throw new Error("That isn't a model name from Ollama's library.");
    if (action === "model-test") return a.testModel(target, label);
    return a.addModel(target, label);
  }
  if (action.startsWith("llamacpp-")) {
    // rule 179: llama.cpp by winget, Qwen 4 by llama.cpp's own downloader; the request names "llamacpp" or a quantization
    const l = await import("./llamaCpp");
    const label = (await readConfig().catch(() => null))?.label || os.hostname();
    let reply: string;
    if (action === "llamacpp-model") {
      const { quantInfo } = await import("./llamaCppRules");
      if (!quantInfo(target)) throw new Error("That isn't one of Unsloth's quantizations of Qwen 4 35B-A3B.");
      const ram = (await import("./machineLoad")).readLoad()?.memTotalGb;
      reply = await l.addQwen(target, label, ram);
    } else {
      if (target !== "llamacpp") throw new Error("bad setup change");
      reply = action === "llamacpp-install" ? await l.installLlamaCpp(label) : action === "llamacpp-test" ? await l.testQwen(label) : action === "llamacpp-hermes" ? await l.hermesQwenBot(label) : await l.setRouter(action === "llamacpp-on", label);
    }
    void publishSetup(true).catch(() => {});
    return reply;
  }
  if (action === "pi-install") {
    // rule 180: Pi from npm's official package for this user; the request names "pi" and nothing else
    if (target !== "pi") throw new Error("bad setup change");
    const label = (await readConfig().catch(() => null))?.label || os.hostname();
    const reply = await (await import("./piAgent")).installPi(label);
    void cliVersions(true).then(() => publishSetup(true)).catch(() => {});
    return reply;
  }
  if (action === "hermes-glm") {
    // The Hermes Bot "glm" on the owner's GLM Coding Plan, made and set by Hermes's own CLI (rule 33): a profile, the
    // key THIS machine already has (Settings → GLM Coding Plan, shared by the primary: rule 75) added to that profile's
    // own credential pool by `hermes -p glm auth add zai` under the label "daedalus" (an earlier one of that label is
    // removed first, so pressing again replaces it), then Hermes's own Z.AI provider pointed at the Coding Plan's
    // address (the generic one bills the wallet, not the plan). The request names nothing: the key never travels in it.
    if (target !== "hermes") throw new Error("bad setup change");
    const label = (await readConfig().catch(() => null))?.label || os.hostname();
    const g = await import("./glm");
    const key = await g.glmKey();
    if (!key) throw new Error(`${label} has no GLM Coding Plan key (Fleet → Agents & fallback → GLM Coding Plan key, or Copy from the primary).`);
    const hb = process.env.HERMES_BIN || "hermes";
    // the key goes to Hermes as an argument: only straight to its own .exe, never through cmd.exe
    if (!/\.exe$/i.test(hb) || !exeExists(hb)) throw new Error(`Hermes's own program wasn't found on ${label} (update Hermes there first).`);
    const { findHermesBot, forgetBots } = await import("./hermesBots");
    const bot = g.GLM_BOT;
    const hide = (t: string) => t.split(key).join("[key]").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-4).join(" · ").slice(0, 500);
    const had = findHermesBot(bot);
    if (had && had.provider && had.provider !== "zai") throw new Error(`${label} already has a Hermes Bot named "${bot}" on ${had.provider}; it was left as it is.`);
    if (!had) {
      const made = await run(hb, ["profile", "create", bot, "--no-alias"], 5 * 60_000);
      forgetBots();
      if (!findHermesBot(bot)) throw new Error(`hermes profile create didn't finish: ${hide(made.out)}`);
    }
    await run(hb, ["-p", bot, "auth", "remove", "zai", "daedalus"], 2 * 60_000);
    const added = await run(hb, ["-p", bot, "auth", "add", "zai", "--type", "api-key", "--label", "daedalus", "--api-key", key], 2 * 60_000);
    if (added.code !== 0) throw new Error(`hermes -p ${bot} auth add zai didn't work: ${hide(added.out)}`);
    for (const [k, v] of [["model.provider", "zai"], ["model.base_url", g.GLM_CODING_URL], ["model.default", g.GLM_MODELS.sonnet]] as const) {
      const r = await run(hb, ["-p", bot, "config", "set", k, v], 2 * 60_000);
      if (r.code !== 0) throw new Error(`hermes -p ${bot} config set ${k} didn't work: ${hide(r.out)}`);
    }
    forgetBots();
    const now = findHermesBot(bot);
    void import("./sessionShare").then((m) => m.shareNow()).catch(() => {});
    void cliVersions(true).then(() => publishSetup(true)).catch(() => {});
    if (now?.model !== g.GLM_MODELS.sonnet) throw new Error(`Hermes didn't take the model (it says ${now?.model ?? "nothing"}).`);
    return `${had ? "Set" : "Made"} the Hermes Bot "${bot}" on ${label}: it runs ${g.GLM_MODELS.sonnet} on your GLM Coding Plan, with this machine's key. Pick "Hermes · ${bot}" wherever a tool is chosen.`;
  }
  if (action === "hermes-bot-new") {
    // A new, empty Hermes Bot (profile) by Hermes's own CLI (rule 33): `hermes profile create <name> --no-alias`. The
    // request names only the Bot (rule 72's name pattern); its model and sign-in are chosen at the machine
    // (`hermes -p <name> model`), because a provider sign-in is the owner's and is tied to that machine.
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(target) || target === "default") throw new Error("A Bot's name is lowercase letters, digits, - and _.");
    const { findHermesBot } = await import("./hermesBots");
    if (findHermesBot(target)) return `Hermes already has a Bot named "${target}" here.`;
    const hb = process.env.HERMES_BIN || "hermes";
    const made = await run(hb, ["profile", "create", target, "--no-alias"], 5 * 60_000);
    void cliVersions(true).then(() => publishSetup(true)).catch(() => {});
    if (made.code !== 0 && !findHermesBot(target)) {
      const lines = made.out.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      throw new Error(`hermes profile create didn't finish: ${lines.slice(-5).join(" · ")}`.slice(0, 700));
    }
    return `Made the Hermes Bot "${target}". Pick its model and sign in at this machine: hermes -p ${target} model`;
  }
  if (action === "hermes-bot-model") {
    // A Bot's default model, by Hermes's own CLI (rule 33): `hermes -p <bot> config set model.default <model>`. The
    // request names the Bot and a model NAME ("<bot>@<model>"); the provider and its sign-in stay as they are, so only
    // a model that provider offers works (Hermes says so if not). Never the default profile: that is the owner's Hermes.
    const [bot, model, extra] = target.split("@");
    const { MODEL_NAME_RE } = await import("./repoTaskRules");
    if (extra !== undefined || !bot || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(bot) || bot === "default" || !model || !MODEL_NAME_RE.test(model)) throw new Error("Name a Bot and a model: lowercase names only.");
    const { findHermesBot, forgetBots } = await import("./hermesBots");
    const before = findHermesBot(bot);
    if (!before) throw new Error(`There is no Hermes Bot named "${bot}" here.`);
    if (before.model === model) return `Hermes · ${bot} already runs ${model} here.`;
    const hb = process.env.HERMES_BIN || "hermes";
    const r = await run(hb, ["-p", bot, "config", "set", "model.default", model], 2 * 60_000);
    forgetBots();
    const after = findHermesBot(bot);
    void import("./sessionShare").then((m) => m.shareNow()).catch(() => {});
    if (after?.model !== model) {
      const lines = r.out.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      throw new Error(`Hermes didn't change it (still ${after?.model ?? "unknown"}): ${lines.slice(-4).join(" · ")}`.slice(0, 600));
    }
    return `Hermes · ${bot} now runs ${model} here (was ${before.model ?? "unset"}).`;
  }
  if (action === "hermes-update") {
    // Hermes updates itself (rule 33: a tool's own CLI): `hermes update --yes` pulls its code, reinstalls its
    // packages and migrates its config, keeping profiles, memory and sign-ins. The request names nothing else.
    if (target !== "hermes") throw new Error("bad setup change");
    const hb = process.env.HERMES_BIN || "hermes";
    const before = (await run(hb, ["--version"], 60_000)).out.match(/Hermes Agent v?(\d+\.\d+(?:\.\d+)?)/i)?.[1];
    if (!before) throw new Error("Hermes isn't installed on this machine (or doesn't answer).");
    // Hermes's updater refuses while a Hermes process runs, and this app keeps one: the Control Room's dashboard.
    // Stop that one (only that one), update, start it again. Never --force: other Hermes processes are the owner's.
    const daemons = await import("./daemons");
    // rule 182: where the gateway serves the Webapp, it is the Hermes process in the way: stopped with its own
    // `gateway stop` (it drains; never forced), and started again below through the same daemon entry
    const webapp = await import("./hermesWebapp");
    const stopped = (await webapp.stopGatewayForUpdate().catch(() => false)) || (await daemons.stopHermesDashboard().catch(() => false));
    const up = await run(hb, ["update", "--yes"], 15 * 60_000);
    // an update to 0.23+ installs Hermes's own launcher: use it from now on (lib/hermesBin.ts)
    await import("./hermesBin").then((m) => m.preferHermesLauncher()).catch(() => null);
    // and may bring the Webapp: move to it now rather than at the next daily pass (it starts the gateway itself)
    void webapp.hermesWebappTick().catch(() => null);
    const after = (await run(process.env.HERMES_BIN || hb, ["--version"], 60_000)).out.match(/Hermes Agent v?(\d+\.\d+(?:\.\d+)?)/i)?.[1];
    const restarted: { ok: boolean; error?: string } | null = stopped ? await daemons.startDaemon("hermes-dashboard").catch((e: Error) => ({ ok: false, error: e.message })) : null;
    const dash = !restarted ? "" : restarted.ok ? " Its dashboard (Control Room) was stopped for the update and started again." : ` Its dashboard was stopped for the update and hasn't come back yet (${restarted.error ?? "starting"}).`;
    void cliVersions(true).then(() => publishSetup(true)).catch(() => {});
    if (up.code !== 0 && after === before) {
      // keep what Hermes names (the processes in the way), not only its last words: the head used to be cut off
      const lines = up.out.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const named = lines.filter((l) => /pid|process|running|gateway|close|stop/i.test(l)).slice(0, 8).join(" · ");
      throw new Error(`hermes update didn't finish${stopped ? " (its dashboard was stopped first)" : ""}: ${named || lines.slice(-6).join(" · ")}`.slice(0, 900) + dash);
    }
    return (after && after !== before ? `Updated Hermes ${before} → ${after}. Its profiles (Bots), memory and sign-ins are kept.` : `Hermes is up to date (${after ?? before}).`) + dash;
  }
  const bin = claudeBin();
  if (action === "panel-on" || action === "panel-off") {
    // The panel is installed from THIS machine's own copy of the app, by Claude's own installer: a request
    // names no folder and carries no code (rule 21's reasoning), so another machine can only say "install yours".
    if (target !== "daedalus") throw new Error("bad setup change");
    const folder = path.join(process.cwd(), "claude-mods");
    if (action === "panel-on") {
      if (!fs.existsSync(path.join(folder, "daedalus", "hooks", "register.tsx"))) throw new Error("This machine's copy of the app doesn't have the panel yet: update it first (Fleet, Versions).");
      const add = await run(bin, ["plugin", "marketplace", "add", folder], 90_000);
      if (add.code !== 0 && !/already/i.test(add.out)) throw new Error(`claude plugin marketplace add failed: ${add.out.slice(-200)}`);
      const ins = await run(bin, ["plugin", "install", PANEL_ID, "-s", "user"], 90_000);
      if (ins.code !== 0 && !/already installed/i.test(ins.out)) throw new Error(`claude plugin install failed: ${ins.out.slice(-200)}`);
      void publishSetup(true).catch(() => {});
      (await import("./machineUpkeep")).setPanelChoice(true);
      return "Installed the panel in the Claude app here. It shows beside the chat the next time the Claude app starts a session on this machine.";
    }
    const un = await run(bin, ["plugin", "uninstall", PANEL_ID, "-s", "user"], 90_000);
    if (un.code !== 0 && !/not (installed|found)/i.test(un.out)) throw new Error(`claude plugin uninstall failed: ${un.out.slice(-200)}`);
    await run(bin, ["plugin", "marketplace", "remove", PANEL_MARKET], 60_000).catch(() => null);
    (await import("./machineUpkeep")).setPanelChoice(false); // updates leave it off on this machine
    void publishSetup(true).catch(() => {});
    return "Removed the panel from the Claude app here. Sessions already open keep it until they end.";
  }
  const s = await collectSetup();
  if (action === "mcp-off") {
    const claudeJson = readJson<{ mcpServers?: Record<string, Record<string, unknown>> }>(CLAUDE_JSON);
    const config = claudeJson?.mcpServers?.[target];
    if (!config) {
      if (s.mcp.some((m) => m.name === target && m.source === "plugin")) throw new Error(`${target} comes with a plugin: turn the plugin off instead.`);
      throw new Error(`No MCP server of your own called ${target} on this machine.`);
    }
    // save it FIRST, so a failed remove loses nothing
    writeParked({ ...readParked(), [target]: { config, at: Date.now() } });
    const r = await run(bin, ["mcp", "remove", target, "-s", "user"], 60_000);
    if (r.code !== 0) throw new Error(`claude mcp remove failed: ${r.out.slice(-200)}`);
    void publishSetup(true).catch(() => {});
    return `Turned off ${target}. New Claude sessions here won't start it; sessions already open keep theirs until they end. Turn it back on any time; its settings are kept on this machine.`;
  }
  if (action === "mcp-on") {
    const p = readParked()[target];
    if (!p) throw new Error(`${target} wasn't turned off from here, so there is nothing to restore.`);
    const r = await run(bin, ["mcp", "add-json", target, JSON.stringify(p.config), "-s", "user"], 60_000);
    if (r.code !== 0 && !/already exists/i.test(r.out)) throw new Error(`claude mcp add-json failed: ${r.out.slice(-200)}`);
    const rest = readParked();
    delete rest[target];
    writeParked(rest);
    void publishSetup(true).catch(() => {});
    return `Turned ${target} back on, as it was. New Claude sessions here start it again.`;
  }
  const plugin = s.plugins.find((p) => p.id === target);
  if (!plugin) throw new Error(`No plugin called ${target} on this machine.`);
  const on = action === "plugin-on";
  const r = await run(bin, ["plugin", on ? "enable" : "disable", target, "-s", "user"], 60_000);
  if (r.code !== 0 && !/already (enabled|disabled)/i.test(r.out)) throw new Error(`claude plugin ${on ? "enable" : "disable"} failed: ${r.out.slice(-200)}`);
  void publishSetup(true).catch(() => {});
  const what = [plugin.mcp.length ? `MCP server${plugin.mcp.length > 1 ? "s" : ""} ${plugin.mcp.join(", ")}` : "", plugin.skills.length ? `${plugin.skills.length} skill${plugin.skills.length > 1 ? "s" : ""}` : ""].filter(Boolean).join(" and ");
  return on ? `Turned ${target} back on${what ? ` (${what})` : ""} for new Claude sessions here.` : `Turned ${target} off${what ? `, and with it its ${what}` : ""}, for new Claude sessions here. Sessions already open keep it until they end.`;
}
