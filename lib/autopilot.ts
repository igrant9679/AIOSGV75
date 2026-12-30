import fsp from "fs/promises";
import path from "path";
import {
  cleanCaps,
  decide,
  harvestTests,
  mergeTests,
  type CheckFacts,
  type LastTurn,
  type RunState,
  type TestItem,
  type TestStatus,
} from "./autopilotRules";

/**
 * Autopilot (rule 155): a coding session that carries on by itself until its goal is met. It runs on the machine
 * that has the project (the Workbench sends its requests there, like every /api/code op). Each turn is a reply
 * job of this machine's own (lib/sessionActions.ts) "sent when free", so it never talks over a session the owner
 * has open, and its checks run after each turn by themselves (rule 83). It stops when the session says the goal is
 * met, asks the owner for something, its checks fail three turns running, its plan hits its limit, or a cap is
 * reached, and says so on the Board, in the Inbox and on the phone. It works on its own branch and commits there;
 * it never pushes, deploys or merges (the owner does, from the Workbench). The things to test that each turn names
 * become the run's test list, for the owner or the tester.
 */

export interface AutopilotRun {
  id: string;
  folder: string;
  /** the session it drives (set after the first turn when it started a new one) */
  key?: string;
  tool: string;
  goal: string;
  done?: string;
  maxTurns: number;
  maxHours: number;
  /** let the session run commands by itself (Claude's auto mode, where this machine allows it) */
  permitAuto: boolean;
  branch?: string;
  startedAt: number;
  endedAt?: number;
  state: RunState;
  why?: string;
  turns: number;
  checkFails: number;
  errors: number;
  lastJobId?: string;
  log: { at: number; text: string }[];
  tests: TestItem[];
}

const FILE = path.join(process.cwd(), "data", "autopilot.json");
const KEEP = 30;
const LOG_KEEP = 60;

async function readRuns(): Promise<AutopilotRun[]> {
  try {
    const v = JSON.parse(await fsp.readFile(FILE, "utf8"));
    return Array.isArray(v?.runs) ? v.runs : [];
  } catch {
    return [];
  }
}
/** Every run on this machine, newest first (the tester reads their test lists: rule 157). */
export const autopilotRuns = (): Promise<AutopilotRun[]> => readRuns();
let chain: Promise<unknown> = Promise.resolve();
function mutate<T>(fn: (runs: AutopilotRun[]) => T | Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    const runs = await readRuns();
    const out = await fn(runs);
    await fsp.mkdir(path.dirname(FILE), { recursive: true });
    const tmp = `${FILE}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify({ runs: runs.slice(0, KEEP) }, null, 1));
    await fsp.rename(tmp, FILE);
    return out;
  });
  chain = run.catch(() => {});
  return run;
}

const sameFolder = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const newId = () => `ap-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const live = (r: AutopilotRun) => r.state === "running" || r.state === "held";
const note = (r: AutopilotRun, text: string) => {
  r.log.push({ at: Date.now(), text: text.slice(0, 400) });
  r.log = r.log.slice(-LOG_KEEP);
};

export interface AutopilotView {
  run: AutopilotRun | null;
  /** earlier runs in this folder, newest first (no log) */
  earlier: Omit<AutopilotRun, "log">[];
  /** what the session is doing right now, in words */
  now?: string;
  canAuto: boolean;
}

/** The Workbench's view for a folder: its current (or last) run and the ones before. */
export async function autopilotView(folderIn: unknown): Promise<AutopilotView> {
  const { resolveFolder } = await import("./codeOps");
  const folder = await resolveFolder(folderIn);
  const runs = (await readRuns()).filter((r) => sameFolder(r.folder, folder));
  const run = runs[0] ?? null;
  let now: string | undefined;
  if (run && live(run) && run.lastJobId) {
    const j = (await (await import("./sessionActions")).listJobs()).find((x) => x.id === run.lastJobId);
    if (j) now = j.status === "running" ? `Turn ${run.turns} is running${j.progress?.steps?.length ? `: ${j.progress.steps.slice(-1)[0]}` : ""}` : j.status === "queued" ? j.waitReason || "Waiting for the session to be free" : undefined;
  }
  const { readLimits } = await import("./sessionLimits");
  return { run, earlier: runs.slice(1, 8).map(({ log: _log, ...r }) => r), now, canAuto: readLimits().commands };
}

export interface StartBody {
  folder?: unknown;
  key?: unknown;
  tool?: unknown;
  goal?: unknown;
  done?: unknown;
  maxTurns?: unknown;
  maxHours?: unknown;
  permitAuto?: unknown;
  branch?: unknown;
}

/** Start a run in a folder (one at a time per folder). */
export async function autopilotStart(b: StartBody): Promise<{ reply: string; run: AutopilotRun }> {
  const { resolveFolder, isRepo, codeStatus, codeBranch } = await import("./codeOps");
  const folder = await resolveFolder(b.folder);
  const goal = typeof b.goal === "string" ? b.goal.trim().slice(0, 4000) : "";
  if (goal.length < 8) throw new Error("Say what the session should get done (the goal) first.");
  const runs = await readRuns();
  if (runs.some((r) => live(r) && sameFolder(r.folder, folder))) throw new Error("Autopilot is already running in this project. Stop it first.");
  const key = typeof b.key === "string" && /^[a-z]+:[\w-]{6,80}$/.test(b.key) ? b.key : undefined;
  if (key) {
    const { sessionsSnapshot } = await import("./sessions");
    const s = (await sessionsSnapshot()).sessions.find((x) => x.key === key);
    if (!s) throw new Error("That session isn't on this machine.");
    if (!s.cwd || !sameFolder(s.cwd, folder)) throw new Error("That session works in another folder.");
  }
  const caps = cleanCaps(typeof b.maxTurns === "number" ? b.maxTurns : Number(b.maxTurns) || undefined, typeof b.maxHours === "number" ? b.maxHours : Number(b.maxHours) || undefined);
  let branch: string | undefined;
  const said: string[] = [];
  if (b.branch !== false && (await isRepo(folder))) {
    const st = await codeStatus(folder);
    if (st.onBase || !st.branch || /^(main|master|trunk|develop)$/.test(st.branch)) {
      const words = goal.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").slice(0, 5).join("-");
      const r = await codeBranch(folder, `autopilot/${words || Date.now().toString(36)}`);
      branch = r.branch;
      said.push(r.reply);
    } else branch = st.branch;
  }
  const run: AutopilotRun = {
    id: newId(),
    folder,
    key,
    tool: key ? key.split(":")[0] : typeof b.tool === "string" && /^[a-z]{2,12}$/.test(b.tool) ? b.tool : "claude",
    goal,
    done: typeof b.done === "string" && b.done.trim() ? b.done.trim().slice(0, 2000) : undefined,
    ...caps,
    permitAuto: b.permitAuto === true,
    branch,
    startedAt: Date.now(),
    state: "running",
    turns: 0,
    checkFails: 0,
    errors: 0,
    log: [],
    tests: [],
  };
  note(run, `Started${branch ? ` on the branch ${branch}` : ""}: at most ${run.maxTurns} turns or ${run.maxHours} hours.`);
  await mutate((all) => void all.unshift(run));
  void autopilotTick().catch(() => {});
  return { reply: [...said, `Autopilot started. It carries on by itself until the goal is met, it needs you, or it reaches ${run.maxTurns} turns / ${run.maxHours} hours.`].join(" "), run };
}

/** Stop a run: the turn already running finishes (or is stopped too with `now`). */
export async function autopilotStop(folderIn: unknown, opts: { now?: boolean } = {}): Promise<{ reply: string }> {
  const { resolveFolder } = await import("./codeOps");
  const folder = await resolveFolder(folderIn);
  const r = await mutate((all) => {
    const x = all.find((y) => live(y) && sameFolder(y.folder, folder));
    if (!x) return null;
    x.state = "stopped";
    x.why = "You stopped it.";
    x.endedAt = Date.now();
    note(x, "Stopped by you.");
    return { ...x };
  });
  if (!r) return { reply: "Autopilot isn't running here." };
  if (opts.now && r.lastJobId) await (await import("./sessionActions")).startJob({ mode: "stop", jobId: r.lastJobId }).catch(() => {});
  return { reply: opts.now ? "Autopilot stopped, and its turn too." : "Autopilot stopped. A turn already running finishes; nothing new is sent." };
}

/** Mark an item on a run's test list (owner or tester), or add one by hand. */
export async function autopilotTest(folderIn: unknown, b: { id?: unknown; status?: unknown; note?: unknown; text?: unknown; by?: unknown }): Promise<{ reply: string }> {
  const { resolveFolder } = await import("./codeOps");
  const folder = await resolveFolder(folderIn);
  const status = ["open", "passed", "failed", "needs-you"].includes(String(b.status)) ? (b.status as TestStatus) : undefined;
  const text = typeof b.text === "string" ? b.text.replace(/\s+/g, " ").trim().slice(0, 300) : "";
  const reply = await mutate((all) => {
    const run = all.find((y) => sameFolder(y.folder, folder));
    if (!run) throw new Error("There is no Autopilot run in this project.");
    if (!b.id && text) {
      run.tests = mergeTests(run.tests, [text], run.turns, Date.now(), () => `t-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`);
      return "Added to the test list.";
    }
    const t = run.tests.find((x) => x.id === b.id);
    if (!t || !status) throw new Error("That test isn't on the list.");
    t.status = status;
    t.sentAt = undefined;
    t.note = typeof b.note === "string" && b.note.trim() ? b.note.trim().slice(0, 1000) : t.note;
    t.by = typeof b.by === "string" ? b.by.slice(0, 30) : "owner";
    return status === "failed" ? "Marked failed. If Autopilot is running, its next turn is told to fix it." : "Saved.";
  });
  return { reply };
}

// ─── the tick ───

let ticking = false;

/** Every 20 seconds on every machine: move each of this machine's live runs on by one step. */
export async function autopilotTick(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    const runs = (await readRuns()).filter(live);
    for (const r of runs) await step(r.id).catch((e: Error) => console.error(`[mission-control] autopilot: ${e.message}`));
  } finally {
    ticking = false;
  }
}

async function checkFacts(folder: string, since: number): Promise<CheckFacts> {
  const [{ listJobs }, { readChecks }, { readLimits }, { checkFailureText }] = await Promise.all([import("./sessionActions"), import("./projectChecks"), import("./sessionLimits"), import("./needsYouRules")]);
  const expected = Boolean(readLimits().autoChecks) && (await readChecks(folder).catch(() => [])).length > 0;
  const after = (await listJobs()).filter((j) => j.mode === "check" && j.cwd && sameFolder(j.cwd, folder) && j.createdAt >= since - 2_000);
  // the newest run of each check
  const latest = new Map<string, (typeof after)[number]>();
  for (const j of after) if (!latest.has(j.check ?? "") || (latest.get(j.check ?? "")?.createdAt ?? 0) < j.createdAt) latest.set(j.check ?? "", j);
  const list = [...latest.values()];
  return {
    expected,
    running: list.some((j) => j.status === "queued" || j.status === "running" || j.status === "sent"),
    failed: list.filter((j) => (j.status === "done" && j.exitCode !== 0) || j.status === "error").map((j) => ({ name: j.check ?? "check", message: checkFailureText(j.check ?? "check", j.error, String(j.reply ?? "").slice(-4000)) })),
  };
}

async function step(id: string): Promise<void> {
  const runs = await readRuns();
  const run = runs.find((r) => r.id === id);
  if (!run || !live(run)) return;
  const [{ listJobs, startJob }, { isPaused }, needs] = await Promise.all([import("./sessionActions"), import("./fleetPause"), import("./needsYouRules")]);
  const job = run.lastJobId ? (await listJobs()).find((j) => j.id === run.lastJobId) : undefined;
  if (run.lastJobId && !job) {
    await finish(run.id, "stopped", "Its last turn disappeared from this machine's list.");
    return;
  }
  const last: LastTurn | null = job ? { status: job.status as LastTurn["status"], reply: job.reply, error: job.error, finishedAt: job.finishedAt } : null;
  const checks = job && job.status === "done" ? await checkFacts(run.folder, job.finishedAt ?? Date.now()) : { expected: false, running: false, failed: [] };
  // the tester's (or owner's) failed items since the last turn are part of what to fix
  const failedTests = run.tests.filter((t) => t.status === "failed" && !t.sentAt);
  for (const t of failedTests) checks.failed.push({ name: "test", message: `A tester found a problem: "${t.text}" failed${t.note ? `: ${t.note}` : ""}.` });
  const asked = last?.status === "done" ? needs.asksOwner(last.reply) : null;
  // 'Say "push the release now"' is the owner's to say: it gets an ordinary nudge instead (rules 155, 263)
  const offered = last?.status === "done" ? needs.suggestsNext(last.reply) : null;
  const suggest = offered && !needs.ownersWord(offered) ? offered : null;
  const d = decide(run, last, checks, Date.now(), { paused: isPaused(), asked: asked ? asked.text : null, suggest });

  // what the last turn said: the session it landed in, and new things to test
  const harvest = (r: AutopilotRun) => {
    if (!job || job.status !== "done") return;
    if (job.resultKey && job.resultKey !== r.key) r.key = job.resultKey;
    const found = harvestTests(job.reply);
    if (found.length) r.tests = mergeTests(r.tests, found, r.turns, Date.now(), (i) => `t-${Date.now().toString(36)}${i}${Math.random().toString(36).slice(2, 4)}`);
  };

  if (d.action === "wait") {
    await mutate((all) => {
      const r = all.find((x) => x.id === id);
      if (!r || !live(r)) return;
      const held = d.why === "The fleet is paused.";
      if (held !== (r.state === "held")) {
        r.state = held ? "held" : "running";
        note(r, held ? "Held: the fleet is paused." : "Carrying on: the fleet is no longer paused.");
      }
    });
    return;
  }
  if (d.action === "stop") {
    await mutate((all) => {
      const r = all.find((x) => x.id === id);
      if (r) harvest(r);
    });
    await finish(id, d.state, d.why, asked?.reason);
    return;
  }

  // nudge
  const fresh = (await readRuns()).find((x) => x.id === id);
  if (!fresh || !live(fresh)) return;
  harvest(fresh);
  const key = fresh.key;
  let started;
  try {
    started = await startJob(
      key
        ? { mode: "reply", key, prompt: d.prompt, access: "edit", fork: false, same: true, whenFree: true, origin: "autopilot", ...(fresh.permitAuto ? { permit: "auto" as const } : {}) }
        : { mode: "new", folder: fresh.folder, tool: fresh.tool as never, prompt: d.prompt, access: "edit", origin: "autopilot", ...(fresh.permitAuto ? { permit: "auto" as const } : {}) },
    );
  } catch (e) {
    await mutate((all) => {
      const r = all.find((x) => x.id === id);
      if (r) Object.assign(r, { tests: fresh.tests, key: fresh.key });
    });
    await finish(id, "stopped", `Couldn't send the next turn: ${(e as Error).message}`);
    return;
  }
  await mutate((all) => {
    const r = all.find((x) => x.id === id);
    if (!r || !live(r)) return;
    r.key = fresh.key;
    r.tests = fresh.tests.map((t) => (t.status === "failed" && !t.sentAt ? { ...t, sentAt: Date.now() } : t));
    r.lastJobId = started.id;
    r.turns += 1;
    r.checkFails = d.checkFails;
    r.errors = d.errors;
    note(r, `Turn ${r.turns}: ${d.why}.`);
  });
}

async function finish(id: string, state: Exclude<RunState, "running" | "held">, why: string, ask?: import("./needsYouRules").AskReason): Promise<void> {
  const r = await mutate((all) => {
    const x = all.find((y) => y.id === id);
    if (!x || !live(x)) return null;
    x.state = state;
    x.why = why;
    x.endedAt = Date.now();
    note(x, state === "done" ? `Done: ${why}` : state === "needs-you" ? `Needs you: ${why}` : `Stopped: ${why}`);
    return { ...x };
  });
  if (!r?.key) return;
  const open = r.tests.filter((t) => t.status === "open").length;
  const tests = open ? ` ${open} thing${open === 1 ? "" : "s"} to test on its list (Workbench → Autopilot).` : "";
  const msg = state === "done" ? `Autopilot finished after ${r.turns} turns: ${why}${tests}` : state === "needs-you" ? `Autopilot needs you (turn ${r.turns}): ${why}${tests}` : `Autopilot stopped after ${r.turns} turns: ${why}${tests}`;
  await (await import("./sessionEvents")).recordSessionNote({ key: r.key, cwd: r.folder, message: msg, needsYou: state !== "done", ask: ask ?? "action" });
}

/** Board count: live runs on this machine and open tests (rule 155). */
export async function autopilotSummary(): Promise<{ running: number; open: number; runs: { folder: string; state: RunState; turns: number; open: number; key?: string }[] }> {
  const runs = (await readRuns()).filter((r) => live(r) || (r.endedAt && Date.now() - r.endedAt < 7 * 86_400_000));
  return {
    running: runs.filter(live).length,
    open: runs.reduce((n, r) => n + r.tests.filter((t) => t.status === "open").length, 0),
    runs: runs.map((r) => ({ folder: r.folder, state: r.state, turns: r.turns, open: r.tests.filter((t) => t.status === "open").length, key: r.key })),
  };
}
