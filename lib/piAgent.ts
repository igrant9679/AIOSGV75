import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { cleanEnv } from "./runners";
import { parsePiSession, piModelsJson, type PiParsed } from "./piRules";

/**
 * Pi (rule 180): a lean coding agent (read, bash, edit, write) by the earendil-works team, run as session tool "pi"
 * on this machine's own Qwen 4 through llama.cpp's router. Daedalus gives it a folder of its own (data/pi-agent:
 * PI_CODING_AGENT_DIR) holding only models.json, written from the llama.cpp settings, so the owner's own ~/.pi is
 * never read or changed and Pi's built-in "llama.cpp" provider (which found no models here) isn't needed.
 * Installed by npm from the official package, per user, by setup action "pi-install"; the request names nothing
 * else. The old package @mariozechner/pi-coding-agent is deprecated in favour of this one.
 */
export const PI_PACKAGE = "@earendil-works/pi-coding-agent";

/** npm's global folder: %APPDATA%\npm on Windows, else `npm prefix -g`'s usual answer. */
function npmPrefix(): string {
  if (process.platform === "win32") return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "npm");
  return process.env.npm_config_prefix || "/usr/local";
}

/** Pi's own script as a full path (run with this Node, no shell), or null when Pi isn't installed for this user. */
export function piCli(): string | null {
  const roots = process.platform === "win32" ? [path.join(npmPrefix(), "node_modules")] : [path.join(npmPrefix(), "lib", "node_modules"), path.join(os.homedir(), ".npm-global", "lib", "node_modules")];
  for (const r of roots) {
    const dir = path.join(r, ...PI_PACKAGE.split("/"));
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")) as { bin?: string | Record<string, string> };
      const rel = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.pi;
      if (rel && fs.existsSync(path.join(dir, rel))) return path.join(dir, rel);
    } catch {
      /* not here */
    }
  }
  return null;
}

export function runNode(args: string[], timeoutMs: number, opts: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    let out = "";
    let err = "";
    let c;
    try {
      c = spawn(process.execPath, args, { windowsHide: true, cwd: opts.cwd, env: opts.env ?? cleanEnv() });
    } catch (e) {
      return resolve({ code: -1, out: "", err: (e as Error).message });
    }
    const t = setTimeout(() => c.kill(), timeoutMs);
    c.stdout?.on("data", (d) => (out += d));
    c.stderr?.on("data", (d) => (err += d));
    c.stdin?.end();
    c.on("close", (code) => {
      clearTimeout(t);
      resolve({ code: code ?? -1, out, err });
    });
    c.on("error", (e) => {
      clearTimeout(t);
      resolve({ code: -1, out, err: e.message });
    });
  });
}

export async function piVersion(): Promise<string | null> {
  const cli = piCli();
  if (!cli) return null;
  const r = await runNode([cli, "--version"], 60_000);
  return (r.out + r.err).match(/\d+\.\d+\.\d+[\w.-]*/)?.[0] ?? null;
}

/** npm's own script beside this Node (no shell, no PATH lookup: the server's PATH isn't a terminal's, rule 39). */
function npmCli(): string | null {
  const p = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  return fs.existsSync(p) ? p : null;
}

/** Setup action "pi-install": install or update Pi for this user through npm. */
export async function installPi(label: string): Promise<string> {
  const npm = npmCli();
  if (!npm) throw new Error(`npm wasn't found beside Node on ${label}.`);
  const before = await piVersion();
  const r = await runNode([npm, "install", "-g", `${PI_PACKAGE}@latest`, "--no-fund", "--no-audit"], 15 * 60_000);
  const after = await piVersion();
  if (!after) {
    const lines = (r.err || r.out).replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    throw new Error(`npm didn't install Pi on ${label}: ${lines.slice(-4).join(" · ")}`.slice(0, 600));
  }
  return before === after ? `Pi ${after} is already the newest on ${label}.` : before ? `Pi updated on ${label}: ${before} → ${after}.` : `Pi ${after} installed on ${label}. It uses this machine's Qwen 4 through llama.cpp.`;
}

/** Daedalus's own Pi folder: models.json and the sessions it runs. Never the owner's ~/.pi. */
export const PI_AGENT_DIR = path.join(process.cwd(), "data", "pi-agent");
const SESSIONS_DIR = path.join(PI_AGENT_DIR, "sessions");

/** Write models.json for this machine's served Qwen 4 (only when it changed). The served id, or null when there is none. */
export async function writePiModels(): Promise<{ modelId: string } | null> {
  const { servedQwen } = await import("./localModel");
  const { LLAMA_BASE_URL, contextFor } = await import("./llamaCppRules");
  const lm = await servedQwen();
  if (!lm) return null;
  const text = piModelsJson({ baseUrl: LLAMA_BASE_URL, modelId: lm.model, contextWindow: contextFor(undefined) });
  const file = path.join(PI_AGENT_DIR, "models.json");
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text) return { modelId: lm.model };
  fs.mkdirSync(PI_AGENT_DIR, { recursive: true });
  fs.writeFileSync(file + ".tmp", text);
  fs.renameSync(file + ".tmp", file);
  return { modelId: lm.model };
}

function sessionFiles(): string[] {
  const out: string[] = [];
  let dirs: fs.Dirent[] = [];
  try {
    dirs = fs.readdirSync(SESSIONS_DIR, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    try {
      for (const f of fs.readdirSync(path.join(SESSIONS_DIR, d.name))) if (f.endsWith(".jsonl")) out.push(path.join(SESSIONS_DIR, d.name, f));
    } catch {
      /* gone meanwhile */
    }
  }
  return out;
}

/** The file of one session, by its id (the file name ends _<id>.jsonl). */
export function piSessionFile(id: string): string | null {
  return sessionFiles().find((f) => f.endsWith(`_${id}.jsonl`)) ?? null;
}

const cache = new Map<string, { mtime: number; size: number; parsed: PiParsed }>();

export function readPiSession(file: string): PiParsed | null {
  try {
    const st = fs.statSync(file);
    const hit = cache.get(file);
    if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.parsed;
    const parsed = parsePiSession(fs.readFileSync(file, "utf8"));
    cache.set(file, { mtime: st.mtimeMs, size: st.size, parsed });
    return parsed;
  } catch {
    return null;
  }
}

export interface PiSession {
  id: string;
  cwd: string;
  title: string;
  firstPrompt: string;
  startedAt: number;
  updatedAt: number;
  userTurns: number;
}

/** Every session Daedalus ran with Pi on this machine, newest first. */
export function piSessions(): PiSession[] {
  const out: PiSession[] = [];
  for (const f of sessionFiles()) {
    const p = readPiSession(f);
    if (!p?.id || !p.cwd) continue;
    const first = p.entries.find((e) => e.kind === "user")?.text ?? "";
    out.push({ id: p.id, cwd: p.cwd, title: p.name ?? "", firstPrompt: first.slice(0, 2000), startedAt: p.startedAt ?? 0, updatedAt: p.updatedAt ?? p.startedAt ?? 0, userTurns: p.userTurns });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}
