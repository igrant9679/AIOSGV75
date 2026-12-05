import { spawn, spawnSync, type ChildProcess } from "child_process";
import fsp from "fs/promises";
import path from "path";
import { cleanEnv } from "./runners";
import { resolveFolder } from "./codeOps";

/**
 * A terminal and a live preview for the Workbench (rule 85), on THIS machine only.
 *
 * A command typed here runs with the owner's own rights in a project folder: it is the most powerful thing in
 * Daedalus, so it is the most fenced. It is never reachable through the web front (lib/webFrontRules.ts NEVER),
 * no other machine can ask for it (there is no peer endpoint), only the owner may type a command, and every
 * command is written to data/terminal-log.jsonl. It is not a full terminal: no cursor control, no full-screen
 * programs; a command runs, its output is shown, and you can answer a prompt or stop it. That needs no native
 * module, so it installs everywhere the app does.
 *
 * A preview is the project's own dev server, started the same way and kept until stopped. Its command is read
 * from the project's files (`npm run dev`…), which is why a member may start it: they choose no command.
 * The page it serves is shown from http://localhost:<port>, so it shows in a browser on this machine.
 */
export interface Proc {
  id: string;
  kind: "run" | "preview";
  folder: string;
  command: string;
  at: number;
  endedAt?: number;
  running: boolean;
  code?: number | null;
  /** preview: the local port its output named */
  port?: number;
  by?: string;
}
interface Live extends Proc {
  child?: ChildProcess;
  out: string;
  /** characters dropped from the start of `out` (the buffer keeps the end) */
  dropped: number;
  timer?: NodeJS.Timeout;
}

const MAX_OUT = 400_000;
const MAX_RUNNING = 4;
const RUN_LIMIT_MS = 30 * 60_000;
const PREVIEW_LIMIT_MS = 8 * 60 * 60_000;
const KEEP = 30;

// one table for the whole process: route handlers are separate module instances (rule 1)
const g = globalThis as unknown as { __mcTerminal?: Map<string, Live> };
const procs = (): Map<string, Live> => (g.__mcTerminal ??= new Map());

const strip = (s: string) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\x1b\][^\x07]*(\x07|\x1b\\)/g, "").replace(/\r\n/g, "\n").replace(/[^\n]*\r(?!\n)/g, "");
const same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const view = (p: Live): Proc => ({ id: p.id, kind: p.kind, folder: p.folder, command: p.command, at: p.at, endedAt: p.endedAt, running: p.running, code: p.code, port: p.port, by: p.by });

function killTree(pid?: number): void {
  if (!pid) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
  else {
    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        /* already gone */
      }
    }
  }
}

async function log(entry: Record<string, unknown>): Promise<void> {
  const file = path.join(process.cwd(), "data", "terminal-log.jsonl");
  await fsp.mkdir(path.dirname(file), { recursive: true }).catch(() => {});
  await fsp.appendFile(file, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`).catch(() => {});
}

function prune(): void {
  const all = [...procs().values()].filter((p) => !p.running).sort((a, b) => b.at - a.at);
  for (const p of all.slice(KEEP)) procs().delete(p.id);
}

function start(kind: Proc["kind"], folder: string, command: string, by?: string): Proc {
  const running = [...procs().values()].filter((p) => p.running);
  if (running.length >= MAX_RUNNING) throw new Error(`${MAX_RUNNING} commands are already running on this machine. Stop one first.`);
  const id = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const p: Live = { id, kind, folder, command, at: Date.now(), running: true, out: "", dropped: 0, by };
  const env = { ...cleanEnv(), FORCE_COLOR: "0", NO_COLOR: "1", ...(kind === "preview" ? { BROWSER: "none" } : {}) };
  const child = spawn(command, { cwd: folder, shell: true, env, windowsHide: true, detached: process.platform !== "win32" });
  p.child = child;
  const add = (chunk: Buffer) => {
    p.out += strip(chunk.toString("utf8"));
    if (p.out.length > MAX_OUT) {
      const cut = p.out.length - MAX_OUT;
      p.out = p.out.slice(cut);
      p.dropped += cut;
    }
    if (kind === "preview" && !p.port) {
      // the address a dev server prints when it is ready
      const m = p.out.match(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})/i);
      if (m && Number(m[1]) > 0 && Number(m[1]) < 65536) p.port = Number(m[1]);
    }
  };
  child.stdout?.on("data", add);
  child.stderr?.on("data", add);
  const end = (code: number | null, note?: string) => {
    if (!p.running) return;
    p.running = false;
    p.code = code;
    p.endedAt = Date.now();
    p.child = undefined;
    if (p.timer) clearTimeout(p.timer);
    if (note) p.out += `\n${note}\n`;
    prune();
  };
  child.on("error", (e) => end(-1, `Couldn't start: ${e.message}`));
  child.on("close", (code) => end(code));
  p.timer = setTimeout(() => {
    p.out += `\nStopped by Daedalus after ${kind === "preview" ? "8 hours" : "30 minutes"}.\n`;
    killTree(child.pid);
  }, kind === "preview" ? PREVIEW_LIMIT_MS : RUN_LIMIT_MS);
  p.timer.unref?.();
  procs().set(id, p);
  void log({ kind, folder, command, by: by ?? "owner", id });
  return view(p);
}

/** Run one command line in a project folder. */
export async function termRun(folderIn: unknown, commandIn: unknown, by?: string): Promise<Proc> {
  const folder = await resolveFolder(folderIn);
  const command = typeof commandIn === "string" ? commandIn.trim() : "";
  if (!command || command.length > 2000 || /[\r\n]/.test(command)) throw new Error("Type one command line (up to 2,000 characters).");
  return start("run", folder, command, by);
}

/** What this project's own files say starts it for development. */
export async function devCommand(folder: string): Promise<{ command: string | null; scripts: string[] }> {
  try {
    const pkg = JSON.parse(await fsp.readFile(path.join(folder, "package.json"), "utf8")) as { scripts?: Record<string, string> };
    const scripts = Object.keys(pkg.scripts ?? {}).slice(0, 30);
    const pick = ["dev", "start", "serve", "preview"].find((s) => scripts.includes(s));
    return { command: pick ? (pick === "start" ? "npm start" : `npm run ${pick}`) : null, scripts };
  } catch {
    /* not a Node project */
  }
  const has = (f: string) => fsp.stat(path.join(folder, f)).then(() => true).catch(() => false);
  if (await has("manage.py")) return { command: "python manage.py runserver", scripts: [] };
  if (await has("index.html")) return { command: "npx --yes serve -l 4173 .", scripts: [] };
  return { command: null, scripts: [] };
}

/**
 * Start the project's dev server. `custom` is the owner's own command; anyone else gets the command the
 * project's files name, never one they typed. One preview per folder.
 */
export async function previewStart(folderIn: unknown, custom: string | undefined, by?: string): Promise<Proc> {
  const folder = await resolveFolder(folderIn);
  const already = [...procs().values()].find((p) => p.kind === "preview" && p.running && same(p.folder, folder));
  if (already) return view(already);
  const command = custom?.trim() || (await devCommand(folder)).command;
  if (!command) throw new Error("This project doesn't say how to start it (no dev or start script). Ask the session to add one, or type the command.");
  if (command.length > 2000 || /[\r\n]/.test(command)) throw new Error("The command must be one line.");
  return start("preview", folder, command, by);
}

export function termStop(idIn: unknown): Proc {
  const p = typeof idIn === "string" ? procs().get(idIn) : undefined;
  if (!p) throw new Error("That command isn't in the list any more.");
  if (p.running) {
    p.out += "\nStopped.\n";
    killTree(p.child?.pid);
  }
  return view(p);
}

/** Answer a prompt: a line for the command's input. */
export function termInput(idIn: unknown, textIn: unknown): Proc {
  const p = typeof idIn === "string" ? procs().get(idIn) : undefined;
  if (!p?.running || !p.child?.stdin?.writable) throw new Error("That command isn't running.");
  const text = typeof textIn === "string" ? textIn.slice(0, 2000) : "";
  p.child.stdin.write(`${text}\n`);
  p.out += `${text}\n`;
  return view(p);
}

/** Output from character `from` on (positions count from the command's start, even after the buffer dropped its beginning). */
export function termRead(idIn: unknown, from = 0): Proc & { out: string; next: number; cut?: boolean } {
  const p = typeof idIn === "string" ? procs().get(idIn) : undefined;
  if (!p) throw new Error("That command isn't in the list any more.");
  const total = p.dropped + p.out.length;
  const start = Math.max(from, p.dropped);
  return { ...view(p), out: p.out.slice(start - p.dropped), next: total, ...(from < p.dropped ? { cut: true } : {}) };
}

export async function termList(folderIn: unknown): Promise<{ procs: Proc[]; dev: string | null; scripts: string[] }> {
  const folder = await resolveFolder(folderIn);
  const d = await devCommand(folder);
  return { procs: [...procs().values()].filter((p) => same(p.folder, folder)).sort((a, b) => b.at - a.at).map(view), dev: d.command, scripts: d.scripts };
}
