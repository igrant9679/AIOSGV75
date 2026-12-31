import { spawn } from "child_process";
import { runQuiet } from "./runQuiet";
import crypto from "crypto";
import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { appFor, batchLine, canTry, cleanApp, cleanUrl, dueRuns, freeId, isLocal, openTests, parseResults, sitesIn, testerPrompt, toRetry, triedLine, type Batch, type RunLike, type TesterApp } from "./testerRules";
import { readStored, renameOver } from "./safeWrite";

/**
 * The tester (rule 157). On each machine, it works through the things its Autopilot runs said to test (rule 155):
 * by itself once a run has stopped (Settings: auto), or when the owner presses Test now. Each batch is ONE Claude
 * session (`claude -p`, Sonnet by default) in the project's folder that may read the project and drive a headless
 * browser of its own (scripts/tester-browser.mjs, its only MCP server), and may not edit files, run commands or use
 * the web. It opens the app's staging address (an app the owner named, matched by repository or folder), else the
 * project's own dev server (started for it through the Workbench's preview, and stopped after), else it reads the
 * code. A saved test account (lib/testerLogins.ts) is filled in by the browser script, never seen by the model.
 * Verdicts go onto the run's test list (by "tester"): a failure goes back to a running Autopilot by itself, and for a
 * finished run it leaves the session waiting on the owner with "Ask it to fix this" (Board, Inbox, phone).
 * One batch at a time per machine, held by the fleet pause, at most `perDay` started by itself.
 * Rule 308: a run that goes on until it is stopped is tried meanwhile, a batch every GAP_MS at most, once the owner has said where
 * the app is (`tryAt`, one tap on the session's card). At an address people use (`live`) the browser lets nothing be changed.
 */

const DIR = path.join(process.cwd(), "data");
const SETTINGS = path.join(DIR, "tester.json");
const STATE = path.join(DIR, "tester-state.json");
const WORK = path.join(DIR, "tester");
const SCRIPT = path.join(process.cwd(), "scripts", "tester-browser.mjs");
const KEEP = 40;

export interface TesterSettings {
  auto: boolean;
  model: "sonnet" | "opus" | "haiku";
  minutes: number;
  preview: boolean;
  perDay: number;
  apps: TesterApp[];
}
const DEFAULTS: TesterSettings = { auto: true, model: "sonnet", minutes: 15, preview: true, perDay: 12, apps: [] };

export async function readSettings(): Promise<TesterSettings> {
  try {
    const v = (await readStored(SETTINGS)) as Partial<TesterSettings>;
    return { ...DEFAULTS, ...v, apps: Array.isArray(v.apps) ? v.apps : [] };
  } catch {
    return { ...DEFAULTS };
  }
}

async function writeJson(file: string, v: unknown): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(v, null, 1));
  await renameOver(tmp, file);
}

async function readBatches(): Promise<Batch[]> {
  try {
    const v = JSON.parse(await fsp.readFile(STATE, "utf8"));
    return Array.isArray(v?.batches) ? v.batches : [];
  } catch {
    return [];
  }
}
let chain: Promise<unknown> = Promise.resolve();
function mutate<T>(fn: (b: Batch[]) => T): Promise<T> {
  const run = chain.then(async () => {
    const all = await readBatches();
    const out = fn(all);
    await writeJson(STATE, { batches: all.slice(0, KEEP) });
    return out;
  });
  chain = run.catch(() => {});
  return run;
}

/** Is this the tester's own session? What it says at its end is a report for Daedalus: it is nobody's to answer, and rings nowhere. */
export async function testersOwn(sessionId: string): Promise<boolean> {
  return (await readBatches()).some((b) => b.session === `claude:${sessionId}`);
}

/** a folder's remote, asked once in ten minutes: every page that shows a run wants to know which app it is */
const remotes = ((globalThis as unknown as { __mcRemotes?: Map<string, { at: number; url: string | null }> }).__mcRemotes ??= new Map());
async function appOf(folder: string, apps: TesterApp[]): Promise<TesterApp | null> {
  if (!apps.length) return null;
  const had = remotes.get(folder);
  const url = had && Date.now() - had.at < 10 * 60_000 ? had.url : await gitRemote(folder).catch(() => null);
  if (url !== had?.url || !had) remotes.set(folder, { at: Date.now(), url });
  return appFor(folder, url, apps);
}

/** Rule 308: what a run's card says about trying out what it built. */
export async function tryingOf(run: RunLike & { did?: { text: string }[]; forMe?: { text: string }[]; last?: { at: number; text?: string } }): Promise<{ app?: { url: string; live?: true; login?: true; after?: true }; sites?: string[]; trying?: number }> {
  const { moduleOn } = await import("./modules");
  if (!moduleOn("tester") || !run.until) return {};
  const [s, batches] = await Promise.all([readSettings(), readBatches()]);
  if (!s.auto) return {};
  const app = await appOf(run.folder, s.apps);
  if (!app) return { sites: sitesIn([...(run.did ?? []), ...(run.forMe ?? []), ...run.tests, ...(run.last?.text ? [{ text: run.last.text }] : [])].map((x) => x.text)) };
  const b = busy(batches, s);
  return { app: { url: app.url, ...(app.live ? { live: true as const } : {}), ...(app.loginId ? { login: true as const } : {}), ...(canTry(run, app) ? {} : { after: true as const }) }, ...(b?.runId === run.id ? { trying: b.tests.length } : {}) };
}

/** Rule 308: the owner says where the tester opens what this run builds. `live`: people use it, so it only looks. */
export async function tryAt(run: RunLike, urlIn: unknown, live: boolean): Promise<string> {
  const raw = String(urlIn ?? "").trim();
  const url = cleanUrl(/^https?:/i.test(raw) ? raw : raw ? `https://${raw}` : "");
  if (!url || !/^https?:\/\/(localhost|[^/]+\.[^/]+|\[::1\])/i.test(url)) throw Object.assign(new Error("Give the app's address, like https://app.example.com."), { status: 400 });
  const cur = await readSettings();
  const had = await appOf(run.folder, cur.apps);
  const repo = ((await gitRemote(run.folder)) ?? "").toLowerCase().replace(/\.git$/, "").replace(/^.*github\.com[:/]/, "");
  const base = path.basename(run.folder);
  const app = cleanApp({ id: had?.id, name: had?.name ?? base, url, match: had?.match ?? [/^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : base], loginId: had?.loginId, live: live && !isLocal(url) }, (await (await import("./testerLogins")).listLogins()).map((l) => l.id));
  if (!app) throw Object.assign(new Error("Give the app's address, like https://app.example.com."), { status: 400 });
  if (!had) app.id = freeId(app.id, cur.apps.map((a) => a.id));
  // a sign-in belongs to one site only
  if (had && new URL(had.url).origin !== new URL(url).origin) delete app.loginId;
  await writeJson(SETTINGS, { ...cur, apps: [...cur.apps.filter((a) => a.id !== app.id), app].slice(-30) });
  void testerTick().catch(() => {});
  return `The tester opens ${url.replace(/^https:\/\//, "").replace(/\/$/, "")} ${canTry(run, app) ? "and starts within a few minutes" : "when Autopilot stops: until then the work stays on its PC"}.${app.live ? " It only looks there, and changes nothing." : ""}`;
}

/** A batch still marked running long after its time limit died with an earlier server. */
function busy(batches: Batch[], s: TesterSettings): Batch | undefined {
  return batches.find((b) => b.state === "running" && Date.now() - b.at < (s.minutes + 10) * 60_000);
}

async function gitRemote(folder: string): Promise<string | null> {
  const r = await runQuiet("git", ["-C", folder, "remote", "get-url", "origin"], { timeoutMs: 10_000 });
  return r.code === 0 ? r.out.trim() || null : null;
}

// ─── the view ───

export async function testerView() {
  const [{ autopilotRuns }, { listLogins, canStore }, { sessionsSnapshot }, s, batches] = await Promise.all([import("./autopilot"), import("./testerLogins"), import("./sessions"), readSettings(), readBatches()]);
  const [runs, snap] = await Promise.all([autopilotRuns(), sessionsSnapshot().catch(() => null)]);
  // a session that works in the home folder was called by that folder's name
  const titles = new Map(runs.map((r) => [r.id, (r.key && snap?.sessions.find((x) => x.key === r.key)?.title) || path.basename(r.folder)]));
  const apps = new Map(await Promise.all(runs.map(async (r) => [r.id, await appOf(r.folder, s.apps)] as const)));
  const due = new Set(dueRuns(runs, batches, Date.now(), new Set(runs.filter((r) => canTry(r, apps.get(r.id) ?? null)).map((r) => r.id))).map((r) => r.id));
  const browser = (() => {
    const c = [process.env.CHROME_PATH, "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"].filter((x): x is string => !!x);
    return c.find((p) => fs.existsSync(p)) ?? null;
  })();
  return {
    settings: s,
    logins: await listLogins(),
    canStore: canStore(),
    browser: browser ? path.basename(browser) : null,
    running: busy(batches, s) ?? null,
    batches: batches.slice(0, 20).map((b) => ({ ...b, title: titles.get(b.runId), line: batchLine(b) })),
    runs: runs
      .filter((r) => r.tests.length)
      .slice(0, 12)
      .map((r) => ({ id: r.id, folder: r.folder, project: path.basename(r.folder), title: titles.get(r.id), goal: r.goal.slice(0, 200), state: r.state, endedAt: r.endedAt, key: r.key, open: r.tests.filter((t) => t.status === "open").length, failed: r.tests.filter((t) => t.status === "failed").length, passed: r.tests.filter((t) => t.status === "passed").length, needsYou: r.tests.filter((t) => t.status === "needs-you").length, due: due.has(r.id), app: apps.get(r.id)?.name ?? null, goesOn: Boolean(r.until), canNow: canTry(r, apps.get(r.id) ?? null) })),
  };
}

// ─── one batch ───

export async function testRun(runId: unknown, opts: { by: string; auto?: boolean }): Promise<{ said: string; batch?: Batch }> {
  const [{ autopilotRuns }, s] = await Promise.all([import("./autopilot"), readSettings()]);
  const run = (await autopilotRuns()).find((r) => r.id === runId);
  if (!run) throw Object.assign(new Error("That Autopilot run isn't on this machine."), { status: 404 });
  if ((run.state === "running" || run.state === "held") && !canTry(run, await appOf(run.folder, s.apps)))
    throw Object.assign(new Error(run.until ? (run.until.live ? "Say where the app is first (Apps it tests, below), so that it can be tried while the session goes on." : "Its work stays on its PC, so it isn't at that address yet. The tester starts by itself when Autopilot stops.") : "Autopilot is still working on it. The tester starts by itself when it stops (or stop Autopilot first)."), { status: 409 });
  const all = await readBatches();
  const tests = openTests(run, all);
  if (!tests.length) return { said: "Nothing on its test list is open." };
  const b0 = busy(all, s);
  if (b0) throw Object.assign(new Error(`The tester is already testing ${path.basename(b0.folder)} on this machine. One at a time.`), { status: 409 });
  if (opts.auto && all.filter((b) => b.by === "tester" && Date.now() - b.at < 86_400_000).length >= s.perDay) return { said: `The tester has started ${s.perDay} batches by itself today; press Test now to run more.` };
  const batch: Batch = { id: `tb-${Date.now().toString(36)}${crypto.randomBytes(2).toString("hex")}`, runId: run.id, folder: run.folder, at: Date.now(), state: "running", by: opts.by, tests, results: [], shots: [] };
  await mutate((b) => void b.unshift(batch));
  void execute(batch.id, s).catch(async (e: Error) => {
    await mutate((b) => {
      const x = b.find((y) => y.id === batch.id);
      if (x && x.state === "running") Object.assign(x, { state: "error", error: e.message.slice(0, 400), endedAt: Date.now() });
    });
  });
  return { said: `Testing ${tests.length} thing${tests.length === 1 ? "" : "s"} from ${path.basename(run.folder)}: a few minutes. The results go on its test list.`, batch };
}

async function waitPort(folder: string, id: string, ms: number): Promise<number | null> {
  const { termList } = await import("./terminal");
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const p = (await termList(folder)).procs.find((x) => x.id === id);
    if (!p?.running) return null;
    if (p.port) return p.port;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return null;
}

const q = (a: string) => (/[\s"&|<>^()]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);

function runTester(prompt: string, args: string[], cwd: string, ms: number): Promise<{ text: string; session?: string; error?: string }> {
  return new Promise((resolve) => {
    void import("./runners").then(({ cleanEnv }) => {
      const child = spawn(["claude", ...args].map(q).join(" "), [], { shell: true, cwd, env: cleanEnv(), windowsHide: true });
      let out = "";
      let err = "";
      const timer = setTimeout(() => {
        void import("./sessionActions").then((m) => m.killTree(child.pid));
        resolve({ text: "", error: `It took longer than ${Math.round(ms / 60_000)} minutes and was stopped.` });
      }, ms);
      child.stdout.on("data", (c: Buffer) => (out += c.toString("utf8")));
      child.stderr.on("data", (c: Buffer) => (err = (err + c.toString("utf8")).slice(-1500)));
      child.on("error", (e) => {
        clearTimeout(timer);
        resolve({ text: "", error: e.message });
      });
      child.on("close", () => {
        clearTimeout(timer);
        try {
          const j = JSON.parse(out) as { result?: string; is_error?: boolean; session_id?: string };
          resolve({ text: j.result ?? "", session: j.session_id, error: j.is_error ? (j.result ?? "the tester's run failed").slice(0, 400) : undefined });
        } catch {
          resolve({ text: out.trim(), error: out.trim() ? undefined : (err.trim() || "no output").slice(0, 400) });
        }
      });
      child.stdin.end(prompt);
    });
  });
}

async function execute(id: string, s: TesterSettings): Promise<void> {
  const batch = (await readBatches()).find((b) => b.id === id);
  if (!batch) return;
  const [{ autopilotRuns, autopilotTest }, { LOGINS_FILE, listLogins }] = await Promise.all([import("./autopilot"), import("./testerLogins")]);
  const run = (await autopilotRuns()).find((r) => r.id === batch.runId);
  if (!run) throw new Error("The Autopilot run was removed.");
  const app = await appOf(run.folder, s.apps);
  const login = app?.loginId && (await listLogins()).some((l) => l.id === app.loginId) ? app.loginId : undefined;

  // the project's own dev server when there's no staging address
  let preview: string | null = null;
  let startedPreview: string | null = null;
  if (!app && s.preview) {
    try {
      const { devCommand, previewStart, termList } = await import("./terminal");
      if ((await devCommand(run.folder)).command) {
        const before = (await termList(run.folder)).procs.find((p) => p.kind === "preview" && p.running);
        const p = before ?? (await previewStart(run.folder, undefined, "tester"));
        if (!before) startedPreview = p.id;
        const port = p.port ?? (await waitPort(run.folder, p.id, 90_000));
        if (port) preview = `http://localhost:${port}`;
      }
    } catch {
      /* no preview: it tests what it can */
    }
  }

  const shots = path.join(WORK, "shots", id);
  const mcpFile = path.join(WORK, `mcp-${id}.json`);
  await writeJson(mcpFile, { mcpServers: { tester: { command: process.execPath, args: [SCRIPT], env: { TESTER_SHOTS: shots, ...(app?.live ? { TESTER_LOOK_ONLY: "1" } : {}), ...(login ? { TESTER_LOGINS: LOGINS_FILE, TESTER_LOGIN: login } : {}) } } } });
  // named beforehand, so that its last words are known for the tester's when they come
  const sid = crypto.randomUUID();
  await mutate((b) => {
    const x = b.find((y) => y.id === id);
    if (x) Object.assign(x, { app: app?.name, url: app?.url ?? preview ?? undefined, session: `claude:${sid}` });
  });

  const prompt = testerPrompt({ goal: run.goal || (run.did ?? []).slice(-5).map((d) => d.text).join(" ") || path.basename(run.folder), tests: batch.tests, app: app ? { name: app.name, url: app.url, login: !!login, live: app.live } : null, preview, folder: run.folder });
  const args = ["-p", "--output-format", "json", "--session-id", sid, "--model", s.model, "--strict-mcp-config", "--mcp-config", mcpFile, "--allowedTools", "mcp__tester", "--disallowedTools", "Bash,PowerShell,Edit,Write,MultiEdit,NotebookEdit,WebFetch,WebSearch,Task"];
  let r: Awaited<ReturnType<typeof runTester>>;
  try {
    r = await runTester(prompt, args, run.folder, Math.max(3, Math.min(60, s.minutes)) * 60_000);
  } finally {
    await fsp.rm(mcpFile, { force: true }).catch(() => {});
    if (startedPreview) await import("./terminal").then((m) => m.termStop(startedPreview)).catch(() => {});
  }
  const { results, summary } = parseResults(r.text, batch.tests.map((t) => t.id));
  const shotFiles = await fsp.readdir(shots).then((l) => l.filter((f) => f.endsWith(".png")).sort()).catch(() => [] as string[]);
  if (!results.length) {
    await mutate((b) => {
      const x = b.find((y) => y.id === id);
      if (x) Object.assign(x, { state: "error", error: r.error ?? "The tester didn't report its results in the expected form.", endedAt: Date.now(), shots: shotFiles, ...(r.session ? { session: `claude:${r.session}` } : {}) });
    });
    return;
  }
  for (const x of results) await autopilotTest(run.folder, { run: run.id, id: x.id, status: x.status, note: x.note, by: "tester" }).catch(() => {});
  await mutate((b) => {
    const x = b.find((y) => y.id === id);
    if (x) Object.assign(x, { state: "done", results, summary, endedAt: Date.now(), shots: shotFiles, ...(r.session ? { session: `claude:${r.session}` } : {}) });
  });
  await (await import("./autopilot")).autopilotNote(run.id, triedLine({ results })).catch(() => {});

  // a finished run whose tests failed: the session waits on the owner, with Ask it to fix this
  const failed = results.filter((x) => x.status === "failed");
  const stillOpen = (await autopilotRuns()).find((x) => x.id === run.id);
  if (failed.length && run.key && stillOpen && stillOpen.state !== "running" && stillOpen.state !== "held") {
    const text = (tid: string) => batch.tests.find((t) => t.id === tid)?.text ?? tid;
    const lines = failed.slice(0, 3).map((f) => `"${text(f.id)}" failed: ${f.note}`);
    await (await import("./sessionEvents")).recordSessionNote({ key: run.key, cwd: run.folder, needsYou: true, ask: "check", message: `The tester found ${failed.length} problem${failed.length === 1 ? "" : "s"}: ${lines.join(" ")}` });
  }
}

// ─── the tick, settings ───

let ticking = false;

/** Every minute on every machine: test a run that stopped with open tests, or one that goes on without an end (rule 308), one batch at a time. */
export async function testerTick(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    const [{ moduleOn }, { isPaused }] = await Promise.all([import("./modules"), import("./fleetPause")]);
    if (!moduleOn("tester") || isPaused()) return;
    const s = await readSettings();
    if (!s.auto) return;
    const batches = await readBatches();
    if (busy(batches, s)) return;
    // a batch left "running" by a server that died: say so
    const dead = batches.filter((b) => b.state === "running" && !busy([b], s));
    if (dead.length)
      await mutate((all) => {
        for (const b of all) if (dead.some((d) => d.id === b.id)) Object.assign(b, { state: "error", error: "Daedalus restarted while it was testing.", endedAt: Date.now() });
      });
    const { autopilotRuns, autopilotTest } = await import("./autopilot");
    let runs = await autopilotRuns();
    // rule 308: what it found broken in a run that goes on, after the run has had a turn to put it right
    const open = new Set<string>();
    for (const r of runs) {
      if (!r.until || !r.tests.length || !canTry(r, await appOf(r.folder, s.apps))) continue;
      open.add(r.id);
      for (const id of toRetry(r, batches)) await autopilotTest(r.folder, { run: r.id, id, status: "open", note: `Tried again after the next turn (was: ${r.tests.find((t) => t.id === id)?.note ?? "failed"})`, by: "tester" }).catch(() => {});
    }
    if (open.size) runs = await autopilotRuns();
    const due = dueRuns(runs, batches, Date.now(), open);
    if (due.length) {
      await testRun(due[0].id, { by: "tester", auto: true }).catch((e: Error) => console.error(`[mission-control] tester: ${e.message}`));
      return;
    }
    // a fix finished in a session after the tester failed something there (Ask it to fix this): test those again
    const jobs = await (await import("./sessionActions")).listJobs();
    for (const r of runs) {
      if (r.state === "running" || r.state === "held" || !r.key) continue;
      const failed = r.tests.filter((t) => t.status === "failed" && t.by === "tester");
      if (!failed.length) continue;
      const last = batches.find((b) => b.runId === r.id);
      if (!last?.endedAt || Date.now() - last.endedAt > 7 * 86_400_000) continue;
      const fixed = jobs.some((j) => j.mode === "reply" && j.status === "done" && (j.key === r.key || j.resultKey === r.key) && (j.finishedAt ?? 0) > last.endedAt!);
      if (!fixed) continue;
      for (const t of failed) await autopilotTest(r.folder, { run: r.id, id: t.id, status: "open", note: `Testing again after a fix (was: ${t.note ?? "failed"})`, by: "tester" }).catch(() => {});
      await testRun(r.id, { by: "tester", auto: true }).catch((e: Error) => console.error(`[mission-control] tester: ${e.message}`));
      return;
    }
  } finally {
    ticking = false;
  }
}

export async function testerPost(b: Record<string, unknown>, req: Request): Promise<unknown> {
  const { actorOf } = await import("./people");
  const me = await actorOf(req);
  if (b.action === "run") return testRun(b.runId, { by: me.name || "owner" });
  if (me.role !== "owner") throw Object.assign(new Error("The tester's settings are the owner's."), { status: 403 });
  const logins = await import("./testerLogins");
  if (b.action === "settings") {
    const cur = await readSettings();
    const v = (b.settings ?? {}) as Partial<TesterSettings>;
    const next: TesterSettings = {
      ...cur,
      ...(typeof v.auto === "boolean" ? { auto: v.auto } : {}),
      ...(typeof v.preview === "boolean" ? { preview: v.preview } : {}),
      ...(v.model === "sonnet" || v.model === "opus" || v.model === "haiku" ? { model: v.model } : {}),
      ...(typeof v.minutes === "number" ? { minutes: Math.max(3, Math.min(60, Math.round(v.minutes))) } : {}),
      ...(typeof v.perDay === "number" ? { perDay: Math.max(1, Math.min(50, Math.round(v.perDay))) } : {}),
    };
    await writeJson(SETTINGS, next);
    return { said: "Saved." };
  }
  if (b.action === "app-save") {
    const ids = (await logins.listLogins()).map((l) => l.id);
    const app = cleanApp(b.app, ids);
    if (app && isLocal(app.url)) delete app.live;
    if (!app) throw Object.assign(new Error("Give the app a name and its address (https://…)."), { status: 400 });
    const cur = await readSettings();
    await writeJson(SETTINGS, { ...cur, apps: [...cur.apps.filter((a) => a.id !== app.id), app].slice(0, 30) });
    return { said: `${app.name} saved.` };
  }
  if (b.action === "app-remove") {
    const cur = await readSettings();
    await writeJson(SETTINGS, { ...cur, apps: cur.apps.filter((a) => a.id !== b.id) });
    return { said: "Removed." };
  }
  if (b.action === "login-save" || b.action === "login-remove") {
    if (!logins.fromOwnScreen(req)) throw Object.assign(new Error("For your safety a test account's sign-in is saved or removed only on this machine's own screen: not through the web front, Telegram, another machine or a session."), { status: 403 });
    if (b.action === "login-remove") return { said: (await logins.removeLogin(b.id)) ? "Sign-in removed." : "It wasn't there." };
    const meta = await logins.saveLogin(b);
    return { said: `Saved, encrypted with your Windows account on this machine. Pick "${meta.label}" for an app below.`, id: meta.id };
  }
  throw Object.assign(new Error("Unknown action."), { status: 400 });
}

/** A screenshot from a batch (local only). */
export async function testerShot(batchId: string, file: string): Promise<Buffer | null> {
  if (!/^tb-[a-z0-9]{4,20}$/.test(batchId) || !/^[a-z0-9-]{1,60}\.png$/.test(file)) return null;
  return fsp.readFile(path.join(WORK, "shots", batchId, file)).catch(() => null);
}

