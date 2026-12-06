import fsp from "fs/promises";
import path from "path";
import { readChecks } from "./projectChecks";
import { readLimits } from "./sessionLimits";
import { resolveFolder } from "./codeOps";

/**
 * Checks for the Workbench (rule 83): the project's own test / lint / build commands, run on demand and after
 * every turn that changed files, so "it says it's done" becomes "the tests pass".
 *
 * The commands are the machine's own list (lib/projectChecks.ts, rule 21): this module never takes a command
 * from a request. Another machine can ask for a folder's checks to RUN (by name, or all of them) and read how
 * they ended; it can't define one, and it is told the names, not the commands.
 */
export interface CheckResult {
  name: string;
  state: "queued" | "running" | "passed" | "failed";
  jobId: string;
  at: number;
  finishedAt?: number;
  exitCode?: number;
  /** the end of the output: where a failing test or compiler says what broke */
  tail?: string;
  error?: string;
}
export interface ChecksView {
  folder: string;
  defined: { name: string; command?: string; timeoutSec: number }[];
  results: CheckResult[];
  /** commands this project seems to have, offered when none are set (never run until the owner saves them) */
  suggestions: { name: string; command: string }[];
  /** this machine runs them by itself after a turn that changed files */
  auto: boolean;
}

const same = (a: string, b: string) => path.resolve(a).replace(/[\\/]+$/, "").toLowerCase() === path.resolve(b).replace(/[\\/]+$/, "").toLowerCase();

async function readJson(file: string): Promise<Record<string, unknown> | null> {
  try {
    const j = JSON.parse(await fsp.readFile(file, "utf8")) as unknown;
    return j && typeof j === "object" ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
const exists = (p: string) => fsp.stat(p).then(() => true).catch(() => false);

/** What this project's own files say its checks are. Read-only; nothing here runs. */
export async function suggestChecks(folder: string): Promise<{ name: string; command: string }[]> {
  const out: { name: string; command: string }[] = [];
  const add = (name: string, command: string) => {
    if (!out.some((x) => x.name === name)) out.push({ name, command });
  };
  const pkg = await readJson(path.join(folder, "package.json"));
  if (pkg) {
    const scripts = (pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {}) as Record<string, unknown>;
    const has = (k: string) => typeof scripts[k] === "string" && (scripts[k] as string).trim() !== "";
    const deps = { ...((pkg.dependencies as object) ?? {}), ...((pkg.devDependencies as object) ?? {}) } as Record<string, unknown>;
    const types = ["typecheck", "type-check", "types", "tsc"].find(has);
    if (types) add("types", `npm run ${types}`);
    else if (deps.typescript && (await exists(path.join(folder, "tsconfig.json")))) add("types", "npx tsc --noEmit");
    if (has("lint")) add("lint", "npm run lint");
    if (has("test") && !/no test specified/i.test(String(scripts.test))) add("test", "npm test");
    if (has("build")) add("build", "npm run build");
  }
  if ((await exists(path.join(folder, "pyproject.toml"))) || (await exists(path.join(folder, "pytest.ini"))) || (await exists(path.join(folder, "requirements.txt")))) {
    if ((await exists(path.join(folder, "tests"))) || (await exists(path.join(folder, "pytest.ini")))) add("test", "python -m pytest -q");
    const py = await fsp.readFile(path.join(folder, "pyproject.toml"), "utf8").catch(() => "");
    if (/\[tool\.ruff/.test(py)) add("lint", "ruff check .");
  }
  if (await exists(path.join(folder, "Cargo.toml"))) add("test", "cargo test");
  if (await exists(path.join(folder, "go.mod"))) add("test", "go test ./...");
  return out.slice(0, 6);
}

/** A folder's checks and how each last ended. `commands: false` for another machine's request: names only. */
export async function checksView(folderIn: unknown, opts: { commands?: boolean } = {}): Promise<ChecksView> {
  const folder = await resolveFolder(folderIn);
  const defined = await readChecks(folder);
  const { listJobs } = await import("./sessionActions");
  const jobs = (await listJobs()).filter((j) => j.mode === "check" && j.cwd && same(j.cwd, folder)).sort((a, b) => b.createdAt - a.createdAt);
  const results: CheckResult[] = [];
  for (const c of defined) {
    const j = jobs.find((x) => x.check === c.name);
    if (!j) continue;
    const state: CheckResult["state"] = j.status === "queued" || j.status === "sent" ? "queued" : j.status === "running" ? "running" : j.status === "done" && j.exitCode === 0 ? "passed" : "failed";
    results.push({ name: c.name, state, jobId: j.id, at: j.createdAt, finishedAt: j.finishedAt, exitCode: j.exitCode, tail: state === "failed" || state === "passed" ? String(j.reply ?? "").slice(-4000) : undefined, error: state === "failed" ? j.error : undefined });
  }
  return {
    folder,
    defined: defined.map((c) => ({ name: c.name, timeoutSec: c.timeoutSec, ...(opts.commands === false ? {} : { command: c.command }) })),
    results,
    suggestions: defined.length ? [] : await suggestChecks(folder).catch(() => []),
    auto: readLimits().autoChecks,
  };
}

/** Run a folder's checks now: all of them, or the one named. One already waiting or running is not started twice. */
export async function runChecks(folderIn: unknown, nameIn?: unknown, follows?: string): Promise<{ reply: string; started: string[] }> {
  const folder = await resolveFolder(folderIn);
  const defined = await readChecks(folder);
  if (!defined.length) throw new Error("No checks are set for this project on that machine yet. Set them in the Workbench on the machine itself.");
  const name = typeof nameIn === "string" && nameIn ? nameIn : undefined;
  const wanted = name ? defined.filter((c) => c.name === name) : defined;
  if (!wanted.length) throw new Error(`No check named "${name}" is set for this project.`);
  const { listJobs, startJob } = await import("./sessionActions");
  const active = (await listJobs()).filter((j) => j.mode === "check" && j.cwd && same(j.cwd, folder) && (j.status === "queued" || j.status === "running"));
  const started: string[] = [];
  for (const c of wanted) {
    if (active.some((j) => j.check === c.name)) continue;
    await startJob({ mode: "check", folder, check: c.name, follows });
    started.push(c.name);
  }
  return { started, reply: started.length ? `Started ${started.join(", ")}.` : "Those checks are already running." };
}

/**
 * After a turn that may have edited files: run the folder's checks when this machine does that by itself and
 * the files really changed during the turn. Never throws (it runs after the job is settled).
 */
export async function checksAfterTurn(folder: string, checkpoint?: string, sessionKey?: string): Promise<void> {
  try {
    if (!readLimits().autoChecks) return;
    if (!(await readChecks(folder)).length) return;
    if (checkpoint) {
      const { changedSince } = await import("./codeOps");
      if (!(await changedSince(folder, checkpoint).catch(() => true))) return;
    }
    await runChecks(folder, undefined, sessionKey);
  } catch {
    /* the turn itself is done; a check that couldn't start is not its failure */
  }
}
