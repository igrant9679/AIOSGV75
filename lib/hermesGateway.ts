import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { cleanEnv } from "./runners";
import { chatName, datedName, revisionOf } from "./chatNameRules";
import { exeExists } from "./exeExists";
import { hermesSwitchedOff } from "./hermesBin";
import { tail } from "./hermesWebappRules";
import { runningSince } from "./selfUpdate";
import {
  cleanModelChoices,
  deltaOf,
  finishOf,
  gatewayBroken,
  gatewayOutdated,
  gatewayWork,
  launchTools,
  nextTools,
  openRefused,
  parseAttach,
  parseProcs,
  readFrame,
  refusal,
  restartDue,
  runsOldTools,
  sameTools,
  stepOf,
  toolsRestart,
  type Frame,
  type ProviderChoice,
  type ToolsState,
} from "./hermesGatewayRules";
import { replaceFileSync } from "./safeWrite";

/**
 * Rule 203: an open line to Hermes's running gateway on this machine, so a message to the front door doesn't start
 * Hermes from nothing each time (about 28 s before, 1.4 s on an open connection). Used for front-door messages, for the
 * list of models a machine can use, and to notice a gateway that runs old code. The rules are pure:
 * lib/hermesGatewayRules.ts. Hermes's own CLI hands out the connection (`gateway attach --json`); the ticket is used
 * at once and never kept, logged or shown. What a message may do is the tools it is given, as with `hermes chat -t`.
 */

type Answer = Extract<Frame, { kind: "answer" }>;
interface Turn {
  admission?: string;
  onEvent: (type: string, payload: Record<string, unknown>) => void;
  onClosed: () => void;
}
interface Conn {
  ws: WebSocket;
  closed: boolean;
  used: number;
  rpc: (method: string, params?: Record<string, unknown>, timeoutMs?: number) => Promise<Answer>;
  /** sessions opened on this connection, with the tools they were started with */
  mine: Map<string, string[]>;
  turns: Map<string, Turn>;
}
interface Shared {
  conns: Map<string, Promise<Conn>>;
  /** running messages by job id: how to stop one */
  jobs: Map<string, () => void>;
}
// one line per process: route handlers and the scheduler are separate module instances (rule 1)
const G = globalThis as unknown as { __mcHermesGateway?: Shared };
const shared = (): Shared => (G.__mcHermesGateway ??= { conns: new Map(), jobs: new Map() });

/** The gateway couldn't take the message at all: nothing was sent, so the caller may run Hermes the old way. */
export class GatewayUnready extends Error {}

const STATE = path.join(process.cwd(), "data", "hermes-gateway.json");
export interface GatewayState {
  at: number;
  /** the running gateway's code is not the installed code */
  outdated?: boolean;
  brokenAt?: number;
  lastRestart?: number;
  restarted?: { ok: boolean; say: string };
  /** rule 234: does it still run the program for Daedalus's tools from before an update? */
  tools?: ToolsState;
}
export function readGatewayState(): GatewayState | null {
  try {
    const j = JSON.parse(fs.readFileSync(STATE, "utf8")) as GatewayState;
    return j && typeof j.at === "number" ? j : null;
  } catch {
    return null;
  }
}
function saveState(p: Partial<GatewayState>): GatewayState {
  const next = { ...(readGatewayState() ?? { at: 0 }), ...p, at: Date.now() };
  try {
    replaceFileSync(STATE, JSON.stringify(next, null, 2));
  } catch {
    /* judged again next time */
  }
  return next;
}

export function hermesReady(): boolean {
  const bin = process.env.HERMES_BIN;
  return !!bin && !hermesSwitchedOff() && exeExists(bin);
}

/** Hermes's own CLI, its two outputs apart. Arguments are passed straight to its .exe, never through cmd.exe. */
export function hermesCli(args: string[], timeoutMs: number): Promise<{ code: number; out: string; err: string }> {
  const bin = process.env.HERMES_BIN || "hermes";
  return new Promise((resolve) => {
    let out = "";
    let err = "";
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(bin, args, { windowsHide: true, env: cleanEnv(), shell: false });
    } catch (e) {
      return resolve({ code: -1, out: "", err: (e as Error).message });
    }
    const t = setTimeout(() => child.kill(), timeoutMs);
    child.stdout?.on("data", (d) => (out += d));
    child.stderr?.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(t);
      resolve({ code: -1, out, err: err || e.message });
    });
    child.on("close", (code) => {
      clearTimeout(t);
      resolve({ code: code ?? -1, out: out.trim(), err: err.trim() });
    });
  });
}

const BOT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

async function open(bot: string): Promise<Conn> {
  if (!hermesReady()) throw new GatewayUnready("Hermes isn't installed on this machine.");
  if (!BOT_RE.test(bot)) throw new GatewayUnready("Not a Hermes Bot.");
  const r = await hermesCli([...(bot === "default" ? [] : ["-p", bot]), "gateway", "attach", "--json"], 60_000);
  const a = parseAttach(r.out);
  if (!a) throw new GatewayUnready("Hermes's gateway isn't running here (or this Hermes is too old to be spoken to directly).");
  const outdated = gatewayOutdated(a);
  if (outdated !== (readGatewayState()?.outdated ?? false) || !readGatewayState()) saveState({ outdated });
  const ws = new WebSocket(a.url, a.protocols);
  const waits = new Map<number, (f: Answer) => void>();
  let n = 0;
  const conn: Conn = {
    ws,
    closed: false,
    used: Date.now(),
    mine: new Map(),
    turns: new Map(),
    rpc: (method, params = {}, timeoutMs = 60_000) =>
      new Promise((resolve) => {
        if (conn.closed) return resolve({ kind: "answer", id: 0, error: { code: -1, message: "The connection to Hermes closed." } });
        const id = ++n;
        const t = setTimeout(() => {
          waits.delete(id);
          resolve({ kind: "answer", id, error: { code: -2, message: "Hermes didn't answer in time." } });
        }, timeoutMs);
        waits.set(id, (f) => {
          clearTimeout(t);
          resolve(f);
        });
        ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
      }),
  };
  const end = () => {
    if (conn.closed) return;
    conn.closed = true;
    for (const [id, w] of waits) w({ kind: "answer", id, error: { code: -1, message: "The connection to Hermes closed." } });
    waits.clear();
    for (const t of conn.turns.values()) t.onClosed();
    conn.turns.clear();
  };
  ws.onmessage = (m: MessageEvent) => {
    const f = readFrame(m.data);
    if (f.kind === "answer") {
      const w = waits.get(f.id);
      waits.delete(f.id);
      w?.(f);
    } else if (f.kind === "request") ws.send(refusal(f.id));
    else if (f.kind === "event" && f.sessionId) {
      const t = conn.turns.get(f.sessionId);
      if (t && (!t.admission || !f.admissionId || t.admission === f.admissionId)) t.onEvent(f.type, f.payload);
    }
  };
  ws.onclose = end;
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new GatewayUnready("Hermes's gateway didn't take the connection.")), 15_000);
    ws.onopen = () => {
      clearTimeout(t);
      resolve();
    };
    ws.onerror = () => {
      clearTimeout(t);
      end();
      reject(new GatewayUnready("Hermes's gateway refused the connection."));
    };
  });
  return conn;
}

/** The open connection for a Bot, made when there is none (Hermes's own CLI takes 5-14 s to hand one out). */
async function connect(bot: string): Promise<Conn> {
  const { conns } = shared();
  const have = conns.get(bot);
  if (have) {
    const c = await have.catch(() => null);
    if (c && !c.closed) return c;
    if (conns.get(bot) === have) conns.delete(bot);
  }
  const again = conns.get(bot);
  if (again) return again;
  const made = open(bot);
  conns.set(bot, made);
  made.catch(() => conns.get(bot) === made && conns.delete(bot));
  return made;
}

/** Let go of every connection (before Hermes's gateway is stopped, restarted or updated). */
export async function closeGateway(): Promise<void> {
  const { conns } = shared();
  const all = [...conns.values()];
  conns.clear();
  for (const p of all) await p.then((c) => c.ws.close()).catch(() => {});
}

export interface GatewayAsk {
  jobId: string;
  bot: string;
  /** may still be on its way (the notes for it are being searched): the session is opened meanwhile (rule 210) */
  prompt: string | Promise<string>;
  /** exactly the toolsets this message may use (as `hermes chat -t`) */
  toolsets: string[];
  cwd?: string;
  /** a session this conversation carries on in; continued only when it was started with exactly these tools */
  resume?: string;
  model?: string;
  provider?: string;
  maxTurns?: number;
  /** how hard it thinks in this conversation (rule 209); a new one only: a conversation keeps what it was started with */
  effort?: string;
  /** the owner's own words: a new conversation is named after them, or the phone app calls it "Untitled" (rule 212) */
  words?: string;
  timeoutMs: number;
  onProgress?: (text: string, steps: string[]) => void;
}
export interface GatewayAnswer {
  ok: boolean;
  text: string;
  error?: string;
  sid: string;
  timedOut?: boolean;
  /** the effort this conversation was opened with, when it took the one asked for */
  effort?: string;
}

/** Give a just-opened session its name (rule 212). Whatever happens, the question goes on: at most a second and a half. */
async function nameSession(c: Conn, sid: string, revision: number | null, words?: string): Promise<void> {
  const name = chatName(words);
  if (!name || revision === null) return;
  const rename = (title: string) => c.rpc("session.mutate", { session_id: sid, request_id: crypto.randomUUID(), expected_revision: revision, operation: "rename", payload: { title } }, 700).catch(() => ({ error: { code: -1 } }));
  const r = await rename(name);
  // another chat has that name: the same with its day and time. No answer in time = leave it.
  if (r.error && r.error.code !== -1 && r.error.code !== -2) await rename(datedName(name, Date.now()));
}

/**
 * One message to a Bot over the open line. Throws GatewayUnready only when NOTHING was sent, so the caller can run
 * `hermes chat` instead; once Hermes has the message, whatever happens is the answer (never a second run of it).
 */
export async function askGateway(o: GatewayAsk): Promise<GatewayAnswer> {
  const c = await connect(o.bot);
  c.used = Date.now();
  let sid = "";
  let effort: string | undefined;
  let named: Promise<unknown> | undefined;
  if (o.resume) {
    const had = c.mine.get(o.resume);
    if (had && sameTools(had, o.toolsets)) sid = o.resume;
    else {
      const r = await c.rpc("session.resume", { session_id: o.resume }, 45_000);
      if (r.error || !sameTools(launchTools(r.result), o.toolsets)) throw new GatewayUnready("Hermes couldn't reopen that conversation with these tools.");
      sid = o.resume;
    }
  } else {
    const cwd = o.cwd && o.cwd !== "~" ? o.cwd : os.homedir();
    const create = (reasoning?: string) =>
      c.rpc("session.create", {
        source: "oneshot",
        cwd,
        row_cwd: cwd,
        toolsets: o.toolsets,
        request_id: crypto.randomUUID(),
        ...(o.model ? { model: o.model } : {}),
        ...(o.provider ? { provider: o.provider } : {}),
        ...(o.maxTurns ? { max_turns: o.maxTurns } : {}),
        ...(reasoning ? { reasoning } : {}),
      });
    let r = await create(o.effort);
    if (!r.error) effort = o.effort;
    // Hermes 1.0.6 refuses an effort the model doesn't take: the question matters more than how hard it is thought about
    else if (o.effort && openRefused(r.error)) r = await create();
    if (gatewayBroken(r.error)) saveState({ brokenAt: Date.now() });
    sid = typeof r.result?.session_id === "string" ? r.result.session_id : "";
    if (r.error || !sid) throw new GatewayUnready(`Hermes's gateway couldn't open a session (${r.error?.message ?? "no session"}).`);
    // an older gateway that doesn't say which tools the session got is not trusted with them (rule 17)
    if (!sameTools(launchTools(r.result), o.toolsets)) throw new GatewayUnready("Hermes's gateway didn't confirm the tools this message may use.");
    // while the notes are searched. NOT `title` in session.create: Hermes takes that as "the chat with this name" and
    // would put a question asked twice into the first one's conversation.
    named = nameSession(c, sid, revisionOf(r.result), o.words);
  }
  c.mine.set(sid, o.toolsets);
  const prompt = await o.prompt;
  await named; // before the question: the turn moves the session on, and a rename has to know where it is
  if (c.closed) throw new GatewayUnready("The connection to Hermes closed before the message was sent.");

  return new Promise<GatewayAnswer>((resolve, reject) => {
    const { jobs } = shared();
    let text = "";
    const steps: string[] = [];
    let settled = false;
    let sent = false;
    let last = 0;
    const say = () => {
      const now = Date.now();
      if (!o.onProgress || now - last < 700) return;
      last = now;
      o.onProgress(text, steps);
    };
    const finish = (a: Omit<GatewayAnswer, "sid">) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      c.turns.delete(sid);
      jobs.delete(o.jobId);
      c.used = Date.now();
      resolve({ ...a, sid, ...(effort ? { effort } : {}) });
    };
    const stop = () => void c.rpc("session.interrupt", { session_id: sid }, 5_000);
    const timer = setTimeout(() => {
      stop();
      finish({ ok: false, text, timedOut: true, error: "It ran out of time." });
    }, o.timeoutMs);
    jobs.set(o.jobId, () => {
      stop();
      finish({ ok: false, text, error: "Stopped." });
    });
    const turn: Turn = {
      onEvent: (type, payload) => {
        if (type === "message.delta") {
          text += deltaOf(payload);
          say();
        } else if (type === "tool.start") {
          const s = stepOf(payload);
          if (s) steps.push(s);
          text = ""; // what was written before a tool call was a note on the way, not the answer
          say();
        } else if (type === "message.complete") finish(finishOf(payload));
      },
      onClosed: () => finish({ ok: false, text, error: "Hermes's gateway stopped while it was answering." }),
    };
    c.turns.set(sid, turn);
    void c.rpc("prompt.submit", { session_id: sid, text: prompt, submission_id: crypto.randomUUID(), finite: true }).then((r) => {
      if (settled) return;
      const known = typeof r.result?.admission_id === "string" ? r.result.admission_id : undefined;
      if (!r.error) {
        sent = true;
        turn.admission = known;
        return;
      }
      if (sent) return;
      // refused outright: nothing runs. A lost connection or no answer may mean it does, so that is never sent twice.
      const refused = typeof r.error.code === "number" && r.error.code !== -1 && r.error.code !== -2;
      if (!refused) return finish({ ok: false, text, error: r.error.message ?? "Hermes didn't take the message." });
      settled = true;
      clearTimeout(timer);
      c.turns.delete(sid);
      jobs.delete(o.jobId);
      reject(new GatewayUnready(`Hermes's gateway refused the message (${r.error.message ?? "no reason given"}).`));
    });
  });
}

/** Stop a message that is being answered over the line. Returns whether there was one. */
export function stopGatewayAsk(jobId: string): boolean {
  const f = shared().jobs.get(jobId);
  f?.();
  return !!f;
}

const choices = new Map<string, { at: number; list: ProviderChoice[] }>();
/** The models this machine's Hermes can use, from the providers it is signed in to (kept 10 minutes). */
export async function modelChoices(bot: string, fresh = false): Promise<ProviderChoice[]> {
  const had = choices.get(bot);
  if (had && !fresh && Date.now() - had.at < 10 * 60_000) return had.list;
  const c = await connect(bot);
  c.used = Date.now();
  let r = await c.rpc("model.options", {});
  if (r.error) throw new Error(`Hermes couldn't list its models: ${r.error.message ?? "no reason given"}`);
  // prices are fetched by Hermes in the background the first time: ask once more shortly after
  if (JSON.stringify(r.result ?? {}).includes('"pricing_pending":true')) {
    await new Promise((x) => setTimeout(x, 2500));
    const again = await c.rpc("model.options", {});
    if (!again.error) r = again;
  }
  const list = cleanModelChoices(r.result);
  choices.set(bot, { at: Date.now(), list });
  return list;
}
/** The same list for a question that is waiting: the one we have, however old (looked up again behind it), else asked now. */
export async function offeredModels(bot: string): Promise<ProviderChoice[]> {
  const had = choices.get(bot);
  if (!had) return modelChoices(bot);
  if (Date.now() - had.at > 10 * 60_000) void modelChoices(bot).catch(() => {});
  return had.list;
}
export function forgetModelChoices(): void {
  choices.clear();
}

let restarting = false;
/**
 * Restart Hermes's gateway with its own command. Never -y: Hermes then waits for, or refuses over, work in progress.
 */
export async function restartGateway(why: string): Promise<{ ok: boolean; say: string }> {
  if (restarting) return { ok: false, say: "Hermes's gateway is already being restarted." };
  if (!hermesReady()) return { ok: false, say: "Hermes isn't installed on this machine." };
  restarting = true;
  try {
    await closeGateway();
    saveState({ lastRestart: Date.now() });
    const r = await hermesCli(["-p", "default", "gateway", "restart"], 5 * 60_000);
    const ok = r.code === 0;
    const say = ok ? `Restarted Hermes's gateway (${why}).` : `Hermes didn't restart its gateway: ${tail(`${r.out}\n${r.err}`)}`;
    forgetModelChoices();
    saveState({ restarted: { ok, say }, ...(ok ? { outdated: false, brokenAt: undefined } : {}) });
    console.log(`[mission-control] ${say}`);
    return { ok, say };
  } finally {
    restarting = false;
  }
}

const TOOLS_PROGRAM = path.join(process.cwd(), "scripts", "daedalus-mcp.mjs");
/** This PC's processes as `parseProcs` reads them; the command line only of the ones that run our program. */
function procList(): Promise<string> {
  const ps =
    "Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,CommandLine | Where-Object { $_.CreationDate } | ForEach-Object { " +
    "$c = [string]$_.CommandLine; if ($c -notmatch 'daedalus-mcp\\.mjs') { $c = '' }; " +
    "'{0}|{1}|{2}|{3}' -f $_.ProcessId, $_.ParentProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(), ($c -replace '[\\r\\n]', ' ') }";
  return new Promise((resolve) => {
    let out = "";
    const c = spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", ps], { windowsHide: true, env: cleanEnv() });
    const t = setTimeout(() => c.kill(), 30_000);
    c.stdout.on("data", (b) => (out += b));
    c.on("error", () => (clearTimeout(t), resolve("")));
    c.on("close", (code) => (clearTimeout(t), resolve(code === 0 ? out : "")));
  });
}

/** Hermes's own word on its gateway here: which process it is, and whether it is at work. */
async function workNow() {
  const { hermesHome } = await import("./hermesSessions");
  try {
    return gatewayWork(JSON.parse(fs.readFileSync(path.join(hermesHome(), "gateway_state.json"), "utf8")));
  } catch {
    return null;
  }
}

/**
 * Rule 234: does the gateway still run the tools program of before an update? Windows only (elsewhere it is not known
 * and nothing is restarted). Not judged while an update is on its way: the new file is there, its server isn't yet.
 */
async function lookAtTools(): Promise<void> {
  const { hermesBots } = await import("./hermesBots");
  if (process.platform !== "win32" || !hermesBots().some((b) => b.door)) {
    if (readGatewayState()?.tools) saveState({ tools: undefined });
    return;
  }
  const changedAt = Math.floor(fs.statSync(TOOLS_PROGRAM).mtimeMs);
  if ((runningSince() ?? 0) < changedAt) return;
  const work = await workNow();
  const procs = work ? parseProcs(await procList()) : [];
  if (work && procs.length) saveState({ tools: nextTools(readGatewayState()?.tools, changedAt, runsOldTools(procs, work.pid, TOOLS_PROGRAM, changedAt)) });
}

const CHECK_MS = 60 * 60_000;
const IDLE_MS = 10 * 60_000;
let lastCheck = 0;
/** first a few minutes after a start, when an update has settled; then hourly, and soon after every restart */
let lastTools = Date.now() - CHECK_MS + 3 * 60_000;
let ticking = false;
/**
 * The scheduler's pass, each minute: keep the line open on the machine that is the front door (so the first message is
 * quick too), let go of idle ones elsewhere, and once an hour ask whether the gateway runs old code. An outdated or
 * broken gateway is restarted, at most once an hour, never while it is answering something of ours. One that only runs
 * the old program for Daedalus's tools (rule 234) works, so its restart waits until nobody has used Hermes for a while.
 */
export async function hermesGatewayTick(): Promise<void> {
  if (ticking || restarting || !hermesReady()) return;
  ticking = true;
  try {
    const { conns, jobs } = shared();
    const door = await import("./frontDoor").then((m) => m.frontDoor()).catch(() => null);
    const warm = door?.ready && door.host === os.hostname() ? (door.bot ?? "default") : null;
    for (const [bot, p] of conns) {
      const c = await p.catch(() => null);
      if (!c || c.closed) conns.delete(bot);
      else if (bot !== warm && !c.turns.size && Date.now() - c.used > IDLE_MS) {
        conns.delete(bot);
        c.ws.close();
      }
    }
    if (warm && !conns.has(warm)) await connect(warm).catch(() => null);
    // the list a Hub question's own model is checked against (rule 210), there before the first question
    if (warm && !choices.has(warm)) void modelChoices(warm).catch(() => {});
    if (Date.now() - lastCheck > CHECK_MS) {
      lastCheck = Date.now();
      const a = parseAttach((await hermesCli(["-p", "default", "gateway", "attach", "--json"], 60_000)).out);
      if (a) saveState({ outdated: gatewayOutdated(a) });
    }
    // a restart asked for in Settings runs in another module instance (rule 1): the state file tells
    const restartedAt = readGatewayState()?.lastRestart ?? 0;
    if (Date.now() - lastTools > CHECK_MS || (restartedAt > lastTools && Date.now() - restartedAt > 2 * 60_000)) {
      lastTools = Date.now();
      await lookAtTools().catch(() => {});
    }
    const st = readGatewayState();
    if (st && !jobs.size && restartDue({ outdated: st.outdated === true, brokenAt: st.brokenAt, lastRestart: st.lastRestart, now: Date.now() })) {
      await restartGateway(st.outdated ? "it was still running the version from before Hermes updated" : "it couldn't open new sessions");
    } else if (st?.tools?.old && !jobs.size) {
      const { hermesSessions } = await import("./hermesSessions");
      const work = await workNow();
      const lastTalk = hermesSessions().reduce((at, s) => Math.max(at, s.updatedAt), 0);
      if (toolsRestart({ tools: st.tools, lastRestart: st.lastRestart, busy: work?.busy ?? true, lastTalk, now: Date.now() }) === "go") {
        const tools = { ...st.tools, tries: (st.tools.tries ?? 0) + 1 };
        saveState({ tools });
        const r = await restartGateway("Daedalus was updated and Hermes needed its new tools");
        if (r.ok) saveState({ tools: { ...tools, old: false, done: true } });
      }
    }
  } finally {
    ticking = false;
  }
}
