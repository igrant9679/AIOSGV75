import { counted } from "./countWords";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { readConfig, isMasterNow } from "./cluster";
import { vaultAvailable, vaultInfo } from "./vault";
import { sessionsSnapshot, cleanPromptText, textOf, type SessionSummary, type SessionTool } from "./sessions";
import { broadcastPeers } from "./peer";
import { sendTelegram } from "./telegram";
import { redactSecrets } from "./sessionDigest";
import { hookStatus, installHooks, removeHooks } from "./hooks";
import { answeredByResult, askFromTool, asksOwner, ASK_LABEL, autoModeStopped, checkFailureText, opening, permissionSays, stoppedStep, suggestsNext, tapAnswers, waitLasts, type AskReason, type NextStep, type ToolAsk } from "./needsYouRules";
import { cleanGoing, goingOf, type GoingPick, type GoingTold } from "./keepGoingRules";
import { toldByWatch } from "./directRules";
import { drainSpoolFile } from "./hookSpool";
import { linesBack, linesFrom } from "./growingFile";
import { SESSION_TOOLS } from "./sessionTools";
import { mustRead, readStored, replaceFile } from "./safeWrite";

/**
 * Session events from Claude Code hooks and Codex's notify program
 * (scripts/mc-hook.mjs), on every machine:
 *
 *   waiting   a session needs you (permission prompt, or waiting for input)
 *   finished  a session finished a turn (how long it took, files changed)
 *   ended     a session was closed
 *
 * They feed Command → Needs you: open "waiting" events, plus turns that ran
 * long (default 5+ minutes) - from every machine. Events travel to the other
 * machines over the LAN at once (lib/peer.ts) and through the vault
 * (Agentic OS/Cluster/events/<host>.json) for Off-LAN machines.
 *
 * Settings shared by every machine: Agentic OS/Cluster/session-alerts.json.
 */

export type EventKind = "waiting" | "finished" | "ended";

export interface SessionEvent {
  id: string;
  host: string;
  hostLabel: string;
  kind: EventKind;
  tool: SessionTool;
  key: string;
  title: string;
  project: string;
  cwd: string;
  message: string;
  ts: number;
  /** finished: how long the turn ran, and what it did */
  turnMs?: number;
  filesChanged?: number;
  toolCalls?: number;
  long?: boolean;
  /** waiting because the turn ENDED by asking the owner for something (rule 68), not at a permission prompt */
  ask?: AskReason;
  /** the turn ended by asking (`message` is the ask): how its reply began, so a reply's card can show both (rule 241) */
  said?: string;
  /** finished: the next step the reply offered ("Want me to also update the docs?"), as a prompt to send; never a wait */
  suggest?: NextStep;
  /**
   * waiting: the choices the question offered, when the answer is simply the owner's next message (the Claude app's
   * wrap-up card; Yes / No for a plain "Shall I …?", rule 242). Each becomes a one-tap answer on the Inbox and Board. Not set for a card asked MID-turn (a tool
   * waiting for its own result): a message can't answer that one.
   */
  options?: string[];
  /**
   * waiting in the MIDDLE of a turn (Claude's Notification: a permission prompt in its terminal, the Claude app's
   * branch / folder / plan card). A message can't answer that: it would only be delivered after someone answered
   * in the session's own window. So the Inbox offers no reply box for it and says where to answer.
   */
  windowOnly?: boolean;
  /** …because its program takes no message from outside (Gemini CLI, ZCode): it can only be answered there (rule 361) */
  onlyThere?: boolean;
  /** …but the turn is over: auto mode refused its last step, and its window asks the owner about it (rule 284) */
  stopped?: boolean;
  /** the owner told this session to keep going by itself, and hasn't taken it back (rule 250) */
  going?: GoingTold;
}

export interface AlertSettings {
  /** keep the hook installed on every machine */
  hooks: boolean;
  /** a finished turn this long (minutes) is worth telling you about */
  longMinutes: number;
  telegram: { waiting: boolean; longFinished: boolean; daily: boolean; permissions?: boolean };
  /**
   * Permission prompts answered from the app (Claude Code's PermissionRequest hook):
   *  off - never; app - the app's own runs (replies, new sessions) wait for your answer;
   *  all - terminal sessions too: they wait waitSeconds for an answer from the app, then
   *        fall back to the normal prompt in the terminal.
   */
  permissions: { mode: "off" | "app" | "all"; waitSeconds: number };
}

const DEFAULTS: AlertSettings = {
  hooks: true,
  longMinutes: 5,
  telegram: { waiting: false, longFinished: false, daily: false, permissions: false },
  permissions: { mode: "app", waitSeconds: 60 },
};
const STORE = path.join(process.cwd(), "data", "session-events.json");
const SPOOL = path.join(process.cwd(), "data", "hook-spool.jsonl");
const SENT = path.join(process.cwd(), "data", "alerts-sent.json");
const NEEDS_WINDOW_MS = 24 * 60 * 60_000;

const me = () => os.hostname();
const clusterDir = () => path.join(vaultInfo().base, "Cluster");
const settingsFile = () => path.join(clusterDir(), "session-alerts.json");
const eventsDir = () => path.join(clusterDir(), "events");

// ─── settings ───

export async function readAlertSettings(): Promise<AlertSettings> {
  try {
    const f = (await readStored(settingsFile())) as Partial<AlertSettings>;
    return { ...DEFAULTS, ...f, telegram: { ...DEFAULTS.telegram, ...(f.telegram ?? {}) }, permissions: { ...DEFAULTS.permissions, ...(f.permissions ?? {}) } };
  } catch {
    return { ...DEFAULTS, telegram: { ...DEFAULTS.telegram }, permissions: { ...DEFAULTS.permissions } };
  }
}

export async function writeAlertSettings(
  patch: Omit<Partial<AlertSettings>, "telegram" | "permissions"> & { telegram?: Partial<AlertSettings["telegram"]>; permissions?: Partial<AlertSettings["permissions"]> },
): Promise<AlertSettings> {
  const cur = await readAlertSettings();
  const p = patch.permissions ?? {};
  const next: AlertSettings = {
    hooks: typeof patch.hooks === "boolean" ? patch.hooks : cur.hooks,
    longMinutes: typeof patch.longMinutes === "number" && patch.longMinutes >= 1 && patch.longMinutes <= 240 ? Math.round(patch.longMinutes) : cur.longMinutes,
    telegram: { ...cur.telegram, ...(patch.telegram ?? {}) },
    permissions: {
      mode: p.mode === "off" || p.mode === "app" || p.mode === "all" ? p.mode : cur.permissions.mode,
      waitSeconds: typeof p.waitSeconds === "number" && p.waitSeconds >= 10 && p.waitSeconds <= 600 ? Math.round(p.waitSeconds) : cur.permissions.waitSeconds,
    },
  };
  if (!(await vaultAvailable())) throw new Error("The vault isn't available, so the shared alert settings can't be saved.");
  await fsp.mkdir(clusterDir(), { recursive: true });
  await replaceFile(settingsFile(), JSON.stringify(next, null, 2));
  if (typeof patch.hooks === "boolean") await (patch.hooks ? installHooks() : removeHooks()).catch(() => {});
  return next;
}

// ─── store ───

interface Store {
  own: SessionEvent[];
  remote: SessionEvent[];
  dismissed: Record<string, number>;
}

async function readStore(): Promise<Store> {
  try {
    const s = (await readStored(STORE)) as Store;
    return { own: s.own ?? [], remote: s.remote ?? [], dismissed: s.dismissed ?? {} };
  } catch {
    return { own: [], remote: [], dismissed: {} };
  }
}

let chain: Promise<unknown> = Promise.resolve();
function mutate<T>(fn: (s: Store) => T): Promise<T> {
  const run = chain.then(async () => {
    const s = await readStore();
    mustRead(STORE);
    const out = fn(s);
    s.own = s.own.sort((a, b) => b.ts - a.ts).slice(0, 300);
    s.remote = s.remote.sort((a, b) => b.ts - a.ts).slice(0, 500);
    const cutoff = Date.now() - 3 * NEEDS_WINDOW_MS;
    for (const [id, at] of Object.entries(s.dismissed)) if (at < cutoff) delete s.dismissed[id];
    await fsp.mkdir(path.dirname(STORE), { recursive: true });
    await replaceFile(STORE, JSON.stringify(s));
    return out;
  });
  chain = run.catch(() => {});
  return run;
}

export async function ownEvents(limit = 80): Promise<SessionEvent[]> {
  return (await readStore()).own.slice(0, limit);
}

// ─── from the hook ───

interface TurnStats {
  turnMs?: number;
  filesChanged: number;
  toolCalls: number;
  lastText: string;
  /** a question the turn asked through a tool (the Claude app's wrap-up card, AskUserQuestion): rule 68 */
  toolAsk?: ToolAsk;
  /** the calls that have no result yet: what a permission notice is about is one of them */
  open?: { name: string; input: unknown }[];
  /** the turn's last call, when auto mode refused it (rule 284) */
  stopped?: { name: string; input: unknown };
  /** the last thing the owner's messages say about keeping going (rule 250); undefined = nothing in what was read */
  going?: { level: GoingPick; at: number };
}

/** how much of the end of a transcript is read when a turn ends */
const TURN_END_BYTES = 3 * 1024 * 1024;

/** What the last turn of a Claude Code session did, from the end of its transcript. */
async function claudeTurnStats(file: string, at: number): Promise<TurnStats> {
  const st = await fsp.stat(file).catch(() => null);
  const out: TurnStats = { filesChanged: 0, toolCalls: 0, lastText: "" };
  if (!st) return out;
  let turnStart = 0;
  let files = new Set<string>();
  let calls = 0;
  let text = "";
  let toolAsk: ToolAsk | undefined;
  let askId = "";
  let going: TurnStats["going"];
  const open = new Map<string, { name: string; input: unknown }>();
  let lastCall: { id: string; name: string; input: unknown } | undefined;
  let stopped: TurnStats["stopped"];
  const from = Math.max(0, st.size - TURN_END_BYTES);
  const want = ['"type":"user"', '"type":"assistant"'];
  let begun = false;
  for (const line of await linesFrom(file, from, want)) {
    let o: { type?: string; isMeta?: boolean; isSidechain?: boolean; isCompactSummary?: boolean; toolDenialKind?: unknown; timestamp?: string; message?: { content?: unknown } };
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    // the summary a long session makes of itself stands there like a message of the owner's, in the middle of a turn
    if (o.isSidechain || o.isMeta || o.isCompactSummary || !o.message) continue;
    const c = o.message.content;
    if (o.type === "user") {
      if (Array.isArray(c) && c.some((x) => (x as { type?: string })?.type === "tool_result")) {
        for (const x of c as { type?: string; tool_use_id?: unknown; content?: unknown }[]) {
          const id = String(x?.tool_use_id ?? "");
          open.delete(id);
          if (lastCall && id === lastCall.id) stopped = autoModeStopped(o.toolDenialKind, textOf(x.content)) ? { name: lastCall.name, input: lastCall.input } : undefined;
        }
        // the owner answered a question asked through a tool: it no longer waits
        if (toolAsk && askId && answeredByResult(toolAsk.tool) && c.some((x) => (x as { tool_use_id?: string })?.tool_use_id === askId)) toolAsk = undefined;
        continue;
      }
      const said = cleanPromptText(textOf(c));
      if (!said) continue;
      // a new prompt: the turn starts here
      begun = true;
      turnStart = o.timestamp ? Date.parse(o.timestamp) : 0;
      const g = goingOf(said);
      if (g) going = { level: g, at: turnStart || at };
      files = new Set();
      calls = 0;
      text = "";
      toolAsk = undefined;
      open.clear();
      lastCall = stopped = undefined;
    } else if (o.type === "assistant" && Array.isArray(c)) {
      for (const x of c as { type?: string; text?: string; name?: string; input?: { file_path?: string; notebook_path?: string } }[]) {
        if (x?.type === "text" && x.text?.trim()) text = x.text.trim();
        if (x?.type === "tool_use") {
          calls++;
          lastCall = { id: String((x as { id?: unknown }).id ?? ""), name: x.name ?? "", input: x.input };
          stopped = undefined;
          open.set(lastCall.id, { name: lastCall.name, input: x.input });
          const a = askFromTool(x.name, (x as { input?: unknown }).input);
          if (a) {
            toolAsk = a;
            askId = String((x as { id?: unknown }).id ?? "");
          }
          if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(x.name ?? "")) {
            const f = x.input?.file_path ?? x.input?.notebook_path;
            if (f) files.add(f);
          }
        }
      }
    }
  }
  // Pictures and long outputs make a turn bigger than that: its beginning stands further back. Without it nobody knew how long the turn
  // took, and the answer to a message that went into its window was looked for in the turn after it (rule 241).
  if (!begun && from > 0) {
    await linesBack(
      file,
      from,
      (line) => {
        if (line.includes('"type":"tool_result"')) return;
        let o: { type?: string; isMeta?: boolean; isSidechain?: boolean; isCompactSummary?: boolean; timestamp?: string; message?: { content?: unknown } };
        try {
          o = JSON.parse(line);
        } catch {
          return;
        }
        if (o.isSidechain || o.isMeta || o.isCompactSummary || !o.message) return;
        const c = o.message.content;
        if (o.type === "user") {
          const said = cleanPromptText(textOf(c));
          if (!said) return;
          turnStart = o.timestamp ? Date.parse(o.timestamp) : 0;
          const g = goingOf(said);
          if (g) going = { level: g, at: turnStart || at };
          return false;
        }
        if (o.type !== "assistant" || !Array.isArray(c)) return;
        for (const x of [...c].reverse() as { type?: string; text?: string; name?: string; input?: { file_path?: string; notebook_path?: string } }[]) {
          if (x?.type === "text" && !text) text = x.text?.trim() ?? "";
          if (x?.type !== "tool_use") continue;
          calls++;
          const f = /^(Edit|Write|MultiEdit|NotebookEdit)$/.test(x.name ?? "") ? (x.input?.file_path ?? x.input?.notebook_path) : undefined;
          if (f) files.add(f);
        }
      },
      { want },
    ).catch(() => {}); // what the end of it says still counts
  }
  return { turnMs: turnStart ? Math.max(0, at - turnStart) : undefined, filesChanged: files.size, toolCalls: calls, lastText: text, toolAsk, open: [...open.values()], stopped, going };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Was this session told to keep going (rule 250)? Said further back than the end of the transcript that was read: what its last event knew still stands. */
async function toldToGo(key: string, stats?: TurnStats): Promise<GoingTold | undefined> {
  return cleanGoing(stats?.going ?? (await ownEvents(300)).find((e) => e.key === key)?.going);
}

/** What a reply's last words make of a turn that is over: it asks the owner for something, offers a next step, or is done. */
function endedWith(text: string, going: boolean): { kind: EventKind; message: string; ask?: AskReason; said: string; options: string[]; suggest: NextStep | null } {
  const asked = asksOwner(text, going);
  if (!asked) return { kind: "finished", message: text, said: "", options: [], suggest: suggestsNext(text) };
  const start = opening(text, 300);
  return { kind: "waiting", message: asked.text, ask: asked.reason, said: start && !asked.text.startsWith(start.replace(/…$/, "")) ? start : "", options: tapAnswers(asked), suggest: null };
}

/** An event comes once. One that is known already takes its place when it is the later one: an end that was a guess (rule 361). */
const withNewer = (l: SessionEvent[], e: SessionEvent): SessionEvent[] => (l.some((x) => x.id === e.id && x.ts >= e.ts) ? l : [e, ...l.filter((x) => x.id !== e.id)]);

/** One event from scripts/mc-hook.mjs (or the spool), or from the watcher of the programs without a hook (lib/directTurns.ts). */
export async function ingestHook(body: { source?: string; payload?: Record<string, unknown>; at?: number }): Promise<SessionEvent | null> {
  const p = body.payload ?? {};
  const at = typeof body.at === "number" ? body.at : Date.now();
  const tool: SessionTool = body.source === "codex" || body.source === "gemini" || body.source === "zcode" ? body.source : "claude";
  let kind: EventKind;
  let sessionId: string;
  let message = "";
  let stats: TurnStats | undefined;
  let ask: AskReason | undefined;
  let said = "";
  let suggest: NextStep | null = null;
  let options: string[] = [];
  let windowOnly = false;
  let stopped = false; // rule 284
  let onlyThere = false; // rule 361
  let stamp = at; // what the event is known by
  let going: GoingTold | undefined; // rule 250
  let askedAfter: number | undefined; // rule 259: a card from the middle of a turn, that long after the owner wrote
  const cwd = String(p.cwd ?? "");

  if (tool === "claude") {
    const ev = String(p.hook_event_name ?? "");
    sessionId = String(p.session_id ?? "");
    if (ev === "Notification") {
      message = String(p.message ?? "Waiting for you");
      // "waiting for your input" after an idle minute just repeats the Stop event - only real asks count
      if (p.notification_type === "idle_prompt" || /waiting for your input/i.test(message)) return null;
      kind = "waiting";
      windowOnly = true;
      // "Claude needs your permission to use Propose Branch": the Claude app's own question cards arrive worded as a
      // permission request. Read the pending call, so it says what is asked (and isn't taken for an Allow/Deny prompt).
      const perm = /permission to use (.+?)\.?$/i.exec(message);
      if (typeof p.transcript_path === "string") {
        const st = await claudeTurnStats(p.transcript_path, at).catch(() => undefined);
        askedAfter = st?.turnMs;
        const norm = (x: string) => x.toLowerCase().replace(/[^a-z]/g, "");
        if (perm && st?.toolAsk?.tool && norm(st.toolAsk.tool.split("__").pop() ?? "") === norm(perm[1])) {
          ask = st.toolAsk.reason;
          message = st.toolAsk.text + (st.toolAsk.options.length ? ` (${st.toolAsk.options.join(" / ")})` : "");
        } else if (perm && (st?.open?.length || st?.stopped)) {
          // "…to use Bash" names no step: what the call is for in Claude's own words, and the command itself, are what a yes
          // is for (rule 262); never one that holds a key
          const [{ summarize }, { secretIn }] = await Promise.all([import("./sessionThread"), import("./vaultBackupRules")]);
          const step = (x: { name: string; input: unknown }, short = false) => {
            const says = (x.input as { description?: unknown } | undefined)?.description;
            const why = typeof says === "string" && !secretIn(says) ? says.trim() : "";
            // each text by itself too: inside JSON the quotes around a password are escaped, and it isn't recognised
            const texts = [JSON.stringify(x.input ?? ""), ...(x.input && typeof x.input === "object" ? Object.values(x.input).filter((v) => typeof v === "string") : [])];
            const call = texts.some((v) => secretIn(v)) ? "" : summarize(x.name, x.input).slice(x.name.length + 1).trim();
            return why && (short || !call || call === why) ? why : why ? `${why} (${call})` : call;
          };
          const asks = st.open?.length ? null : stoppedStep(message, st.stopped && { name: st.stopped.name, what: step(st.stopped, true) });
          if (asks) {
            message = asks;
            ask = "approve";
            stopped = true;
            said = opening(st.lastText, 300);
          } else message = permissionSays(message, (st.open ?? []).map((x) => ({ name: x.name, what: step(x) })));
        }
      }
    } else if (ev === "Stop") {
      if (p.stop_hook_active) return null;
      kind = "finished";
      if (typeof p.transcript_path === "string") stats = await claudeTurnStats(p.transcript_path, at).catch(() => undefined);
      message = stats?.lastText ?? "";
      // a turn that ends by asking the owner to sign in / approve / answer / do something leaves the session waiting on
      // them, though Claude Code calls it idle (rule 68)
      going = await toldToGo(`${tool}:${sessionId}`, stats);
      const asked = stats?.toolAsk ?? asksOwner(message || (typeof p.last_assistant_message === "string" ? p.last_assistant_message : ""), Boolean(going));
      if (asked) {
        kind = "waiting";
        ask = asked.reason;
        const offered = stats?.toolAsk === asked ? stats.toolAsk.options : [];
        const opts = offered.length ? ` (${offered.join(" / ")})` : "";
        message = asked.text + opts;
        // the reply's own opening, unless the ask is all it said
        const start = opening(stats?.lastText ?? "", 300);
        if (start && !message.startsWith(start.replace(/…$/, ""))) said = start;
        // the turn is over, so the answer is the next message: the choices can be tapped (rule 68), and a plain
        // "Shall I commit and push it?" gets Yes and No (rule 242)
        options = tapAnswers(asked);
      } else suggest = suggestsNext(message || (typeof p.last_assistant_message === "string" ? p.last_assistant_message : ""));
    } else if (ev === "SessionEnd") {
      kind = "ended";
      message = `Closed${p.reason ? ` (${String(p.reason)})` : ""}`;
    } else return null;
  } else {
    sessionId = String(p["thread-id"] ?? p.thread_id ?? "");
    // Codex's own hook, about a turn that was read from its file already
    if (p.watched !== true && p.type === "agent-turn-complete" && toldByWatch(at, (await readStore()).own.filter((e) => e.key === `${tool}:${sessionId}`))) return null;
    message = String(p["last-assistant-message"] ?? "");
    const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
    if (n(p["turn-ms"]) !== undefined) stats = { turnMs: n(p["turn-ms"]), filesChanged: 0, toolCalls: n(p["tool-calls"]) ?? 0, lastText: message };
    stamp = n(p["turn-began"]) ?? at;
    if (p.type === "turn-stopped") {
      // whoever sits there stopped it: what it asked before is over, and there is nothing to tell
      kind = "finished";
      message = "Stopped before it was done.";
      stats = undefined;
    } else if (p.type === "turn-failed") {
      // an error ended it (its plan is used up, no connection): it doesn't go on by itself
      kind = "waiting";
      ask = "action";
      message = `It stopped with an error: ${message.replace(/\s+/g, " ").trim()}`;
      if (!SESSION_TOOLS[tool].answers) windowOnly = onlyThere = true;
    } else if (p.type === "turn-asks") {
      // a question of its program's own, standing in its window in the middle of a turn
      kind = "waiting";
      ask = "question";
      windowOnly = true;
      if (!SESSION_TOOLS[tool].answers) onlyThere = true;
    } else if (p.type === "agent-turn-complete") {
      going = await toldToGo(`${tool}:${sessionId}`);
      ({ kind, message, ask, said, options, suggest } = endedWith(message, Boolean(going)));
      if (typeof p.asks === "string" && p.asks && kind !== "waiting") {
        // it asked in a card while it worked on, and nobody has answered
        said = opening(message, 300);
        [kind, ask, message, options, suggest] = ["waiting", "question", p.asks, [], null];
      }
      if (!SESSION_TOOLS[tool].answers) {
        [options, suggest] = [[], null];
        if (kind === "waiting") windowOnly = onlyThere = true;
      }
    } else return null;
  }
  if (!/^[\w-]{6,80}$/.test(sessionId)) return null;

  // the tester's own session (rule 308): its report is read by Daedalus, up to a dozen times a day
  if (tool === "claude" && (await import("./tester").then((m) => m.testersOwn(sessionId)).catch(() => false))) return null;

  const key = `${tool}:${sessionId}`;
  const [snap, cfg, settings] = await Promise.all([sessionsSnapshot().catch(() => null), readConfig().catch(() => null), readAlertSettings()]);
  const s: SessionSummary | undefined = snap?.sessions.find((x) => x.key === key);
  going ??= await toldToGo(key, stats);
  // rule 276: Autopilot reads this turn itself and answers it, or keeps its question for the owner on a card of its own
  const piloted = p.hook_event_name === "Stop" || tool === "codex" ? await import("./autopilot").then((m) => m.piloted(key)).catch(() => false) : false;
  if (piloted) {
    kind = "finished";
    message = stats?.lastText ?? message;
    [ask, suggest, options, said] = [undefined, null, [], ""];
  }
  const ev: SessionEvent = {
    id: `ev-${stamp.toString(36)}-${sessionId.slice(0, 8)}-${kind[0]}`,
    host: me(),
    hostLabel: cfg?.label || me(),
    kind,
    tool,
    key,
    title: s?.title ?? (cwd ? path.basename(cwd) : "Session"),
    project: s?.project ?? (cwd ? path.basename(cwd) : ""),
    cwd: cwd || s?.cwd || "",
    message: redactSecrets(opening(message, 400)),
    ts: at,
    turnMs: stats?.turnMs ?? askedAfter,
    filesChanged: stats?.filesChanged,
    toolCalls: stats?.toolCalls,
    ...(ask ? { ask } : {}),
    ...(said ? { said: redactSecrets(said) } : {}),
    ...(suggest ? { suggest } : {}),
    ...(options.length ? { options } : {}),
    ...(windowOnly ? { windowOnly } : {}),
    ...(stopped ? { stopped } : {}),
    ...(onlyThere ? { onlyThere } : {}),
    ...(going ? { going } : {}),
  };
  ev.long = !piloted && kind === "finished" && (ev.turnMs ?? 0) >= settings.longMinutes * 60_000;
  await mutate((st) => {
    st.own = withNewer(st.own, ev);
  });
  void broadcastPeers("/peer/event", { events: [ev] }).catch(() => {});
  schedulePublish();
  return ev;
}

/**
 * A check that ran by itself after a session's turn (rule 83) and how it ended. A failure is a "waiting" event for
 * that session (ask "check"), so it reaches everything a waiting session reaches: the Board and Inbox on every
 * machine, Telegram and the phone. A pass after an open failure is a "finished" event, which closes it everywhere
 * (a waiting event ends when its session has a later one). Never throws: the check itself is already settled.
 */
export async function recordCheckResult(r: { key?: string; cwd: string; name: string; passed: boolean; error?: string; tail?: string }): Promise<SessionEvent | null> {
  try {
    const now = Date.now();
    const same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
    const st = await readStore();
    const mine = st.own.filter((e) => e.host === me() && e.cwd && same(e.cwd, r.cwd));
    // the newest event of each session in this folder: an open check failure is one that is still its session's last word
    const open = mine.filter((e) => e.ask === "check" && e.kind === "waiting" && !st.dismissed[e.id] && now - e.ts < waitLasts(e) && !mine.some((x) => x.key === e.key && x.ts > e.ts));
    let key = r.key;
    if (r.passed) {
      if (!open.length) return null;
      key = open[0].key;
    } else if (key && (await import("./autopilot").then((m) => m.piloted(key!)).catch(() => false))) return null; // Autopilot has it fixed (rule 276)
    const m = key ? /^([a-z]+):([\w-]{6,80})$/.exec(key) : null;
    if (!m || !key) return null;
    const [snap, cfg] = await Promise.all([sessionsSnapshot().catch(() => null), readConfig().catch(() => null)]);
    const s = snap?.sessions.find((x) => x.key === key);
    const ev: SessionEvent = {
      id: `ev-${now.toString(36)}-${m[2].slice(0, 8)}-${r.passed ? "p" : "c"}`,
      host: me(),
      hostLabel: cfg?.label || me(),
      kind: r.passed ? "finished" : "waiting",
      tool: m[1] as SessionTool,
      key,
      title: s?.title ?? path.basename(r.cwd),
      project: s?.project ?? path.basename(r.cwd),
      cwd: r.cwd,
      message: r.passed ? `The "${r.name}" check passes again.` : checkFailureText(r.name, r.error, r.tail ?? ""),
      ts: now,
      ...(r.passed ? {} : { ask: "check" as AskReason }),
    };
    await mutate((store) => {
      if (!store.own.some((e) => e.id === ev.id)) store.own.unshift(ev);
    });
    void broadcastPeers("/peer/event", { events: [ev] }).catch(() => {});
    schedulePublish();
    return ev;
  } catch {
    return null;
  }
}

/**
 * A note about a session from Daedalus itself (rule 155, Autopilot): `needsYou` makes it a "waiting" event that
 * reaches the Board, the Inbox, Telegram and the phone like a session's own question; otherwise a "finished" event
 * (which also closes an open one). Never throws.
 */
export async function recordSessionNote(r: { key: string; cwd: string; message: string; needsYou: boolean; ask?: AskReason }): Promise<SessionEvent | null> {
  try {
    const m = /^([a-z]+):([\w-]{6,80})$/.exec(r.key);
    if (!m) return null;
    const now = Date.now();
    const [snap, cfg] = await Promise.all([sessionsSnapshot().catch(() => null), readConfig().catch(() => null)]);
    const s = snap?.sessions.find((x) => x.key === r.key);
    const ev: SessionEvent = {
      id: `ev-${now.toString(36)}-${m[2].slice(0, 8)}-a`,
      host: me(),
      hostLabel: cfg?.label || me(),
      kind: r.needsYou ? "waiting" : "finished",
      tool: m[1] as SessionTool,
      key: r.key,
      title: s?.title ?? path.basename(r.cwd),
      project: s?.project ?? path.basename(r.cwd),
      cwd: r.cwd,
      message: clip(r.message.replace(/\s+/g, " ").trim(), 400),
      ts: now,
      ...(r.needsYou ? { ask: r.ask ?? ("action" as AskReason) } : {}),
    };
    await mutate((store) => {
      if (!store.own.some((e) => e.id === ev.id)) store.own.unshift(ev);
    });
    void broadcastPeers("/peer/event", { events: [ev] }).catch(() => {});
    schedulePublish();
    return ev;
  } catch {
    return null;
  }
}

/** Events pushed by another machine over the LAN. */
export async function ingestRemote(events: SessionEvent[]): Promise<boolean> {
  const good = (events ?? []).filter((e) => e && typeof e.id === "string" && typeof e.host === "string" && e.host !== me() && typeof e.ts === "number").slice(0, 50);
  if (!good.length) return true;
  await mutate((st) => {
    for (const e of good) st.remote = withNewer(st.remote, e);
  });
  return true;
}

export async function dismissEvents(ids: string[]): Promise<void> {
  await mutate((st) => {
    for (const id of ids) st.dismissed[id] = Date.now();
  });
}

// ─── to the vault (Off-LAN machines) ───

let publishTimer: NodeJS.Timeout | null = null;
function schedulePublish(): void {
  if (publishTimer) return;
  publishTimer = setTimeout(() => {
    publishTimer = null;
    void publishEvents().catch(() => {});
  }, 20_000);
}

async function publishEvents(): Promise<void> {
  const cfg = await readConfig().catch(() => null);
  if (!cfg?.enabled || !(await vaultAvailable())) return;
  const own = (await readStore()).own.slice(0, 100);
  await fsp.mkdir(eventsDir(), { recursive: true });
  const file = path.join(eventsDir(), `${me().replace(/[^A-Za-z0-9_-]+/g, "_")}.json`);
  await replaceFile(file, JSON.stringify({ host: me(), at: Date.now(), events: own }));
}

async function vaultEvents(): Promise<SessionEvent[]> {
  if (!(await vaultAvailable())) return [];
  const names = await fsp.readdir(eventsDir()).catch(() => [] as string[]);
  const out: SessionEvent[] = [];
  for (const n of names) {
    if (!n.endsWith(".json")) continue;
    try {
      const f = JSON.parse(await fsp.readFile(path.join(eventsDir(), n), "utf8")) as { host?: string; events?: SessionEvent[] };
      if (!f.host || f.host === me()) continue;
      out.push(...(f.events ?? []));
    } catch {
      /* mid-sync */
    }
  }
  return out;
}

/** What one session reported lately, on whichever machine it is, and which of it was put away (rule 258). */
export async function eventsOfSession(key: string, extra: SessionEvent[] = []): Promise<{ events: SessionEvent[]; dismissed: (id: string) => boolean }> {
  const [st, vault] = await Promise.all([readStore(), vaultEvents()]);
  const byId = new Map<string, SessionEvent>();
  for (const e of [...st.own, ...st.remote, ...vault, ...extra]) if (e?.id && e.key === key && !byId.has(e.id)) byId.set(e.id, e);
  return { events: [...byId.values()], dismissed: (id) => Boolean(st.dismissed[id]) };
}

/** Every event any machine reported between two times (daily summary). */
export async function eventsBetween(from: number, to: number): Promise<SessionEvent[]> {
  const [st, vault] = await Promise.all([readStore(), vaultEvents()]);
  const byId = new Map<string, SessionEvent>();
  for (const e of [...st.own, ...st.remote, ...vault]) if (e?.id && e.ts >= from && e.ts < to && !byId.has(e.id)) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => a.ts - b.ts);
}

// ─── the view ───

export interface NeedsItem extends SessionEvent {
  reason: "waiting" | "long";
}

export interface EventsView {
  needs: NeedsItem[];
  recent: SessionEvent[];
  /** the last event of each session, when it finished offering a next step (not dismissed, under a day old) */
  suggestions: SessionEvent[];
  settings: AlertSettings;
}

/**
 * Everything every machine reported, merged. A "waiting" event stays open
 * until a later event from that session (it moved on), the session is no
 * longer waiting, its time is over (`waitLasts`), or you dismiss it. `sessions` (the merged
 * session list) lets it check current status.
 */
export async function eventsView(sessions?: SessionSummary[], extra: SessionEvent[] = []): Promise<EventsView> {
  const [st, vault, settings, { readSnoozes, snoozedEvents, snoozeLasts }] = await Promise.all([readStore(), vaultEvents(), readAlertSettings(), import("./snooze")]);
  const snoozes = readSnoozes();
  const byId = new Map<string, SessionEvent>();
  for (const e of [...st.own, ...st.remote, ...vault, ...extra, ...snoozedEvents(snoozes)]) if (e?.id && !byId.has(e.id)) byId.set(e.id, e);
  const all = [...byId.values()].sort((a, b) => b.ts - a.ts);
  const latestByKey = new Map<string, number>();
  for (const e of all) latestByKey.set(`${e.host}|${e.key}`, Math.max(latestByKey.get(`${e.host}|${e.key}`) ?? 0, e.ts));
  const status = new Map((sessions ?? []).map((s) => [s.key, s]));
  const now = Date.now();
  const needs: NeedsItem[] = [];
  const suggestions: SessionEvent[] = [];
  for (const e of all) {
    // rule 275: snoozed, it stays until some days after its time; past its usual ones only when nothing has happened in the
    // session since: what came after it may have left this list by its own age
    const usual = Math.max(NEEDS_WINDOW_MS, e.kind === "waiting" ? waitLasts(e) : 0);
    const lasts = (own: number) => Math.max(own, snoozeLasts(`${e.kind === "waiting" ? "needs" : "next"}:${e.id}`, e.ts, snoozes));
    if (st.dismissed[e.id] || now - e.ts > lasts(usual)) continue;
    if (now - e.ts > usual && (status.get(e.key)?.updatedAt ?? 0) > e.ts + 60_000) continue;
    const movedOn = (latestByKey.get(`${e.host}|${e.key}`) ?? 0) > e.ts;
    const s = status.get(e.key);
    const standsStill = !s || s.status === "waiting" || s.status === "idle" || s.updatedAt <= e.ts + 5_000;
    if (e.kind === "waiting") {
      if (!movedOn && now - e.ts < lasts(waitLasts(e)) && standsStill) needs.push({ ...e, reason: "waiting" });
    } else if (e.kind === "finished" && e.long && !movedOn) {
      needs.push({ ...e, reason: "long" });
    }
    // a session that is at work again has been told something else (or this very thing): its offer is over
    if (e.kind === "finished" && e.suggest && !movedOn && standsStill) suggestions.push(e);
  }
  return { needs, recent: all.slice(0, 60), suggestions, settings };
}

// ─── background duties ───

/** Pick up events the hook spooled while Mission Control was down. */
export async function drainSpool(): Promise<void> {
  await drainSpoolFile(SPOOL, (e) => ingestHook(e));
}

let lastHookCheck = 0;
/** Keep the hook installed (or removed) here, per the shared setting. Every 10 minutes. */
export async function maintainHooks(force = false): Promise<void> {
  if (!force && Date.now() - lastHookCheck < 10 * 60_000) return;
  lastHookCheck = Date.now();
  await import("./startMemory").then((m) => m.keepStartMemory()).catch((e) => console.warn(`[start memory] ${(e as Error).message}`)); // a switch of its own (rule 362)
  const settings = await readAlertSettings();
  const st = await hookStatus();
  if (settings.hooks && (st.claude === "missing" || st.claude === "outdated" || st.codex === "missing" || st.codex === "outdated")) await installHooks();
  if (!settings.hooks && ((st.claude !== "missing" && st.claude !== "unreadable") || st.codex === "installed" || st.codex === "outdated")) await removeHooks();
}

/** Master only: Telegram pings for new needs-you items, when turned on. */
export async function alertsTick(sessions: SessionSummary[]): Promise<void> {
  if (!(await isMasterNow())) return;
  const view = await eventsView(sessions);
  const t = view.settings.telegram;
  if (!t.waiting && !t.longFinished) return;
  let sent: string[] | null = null;
  try {
    sent = await readStored(SENT) as string[];
  } catch {
    sent = null;
  }
  // first run: don't flood you with everything that's already open
  if (!sent) {
    await replaceFile(SENT, JSON.stringify(view.needs.map((n) => n.id)));
    return;
  }
  let fresh = view.needs.filter((n) => !sent!.includes(n.id) && ((n.reason === "waiting" && t.waiting) || (n.reason === "long" && t.longFinished)));
  if (fresh.some((n) => n.reason === "waiting")) {
    // rule 259: Telegram waits for whoever sits at the session exactly as the phone does
    const [{ atItsWindow, wroteHere }, { effectiveNetSettings }, { listJobs }] = await Promise.all([import("./inboxRules"), import("./netSettings"), import("./sessionActions")]);
    const ms = effectiveNetSettings().alertsWait * 60_000;
    const jobs = ms ? await listJobs().catch(() => []) : [];
    fresh = fresh.filter((n) => n.reason !== "waiting" || !atItsWindow({ at: n.ts, hereAt: wroteHere(n, jobs), going: n.going }) || Date.now() >= n.ts + ms);
  }
  for (const n of fresh) {
    const mins = n.turnMs ? Math.round(n.turnMs / 60_000) : 0;
    const text =
      n.reason === "waiting"
        ? `⏳ ${n.hostLabel} · ${n.title}\n${n.ask ? `${ASK_LABEL[n.ask]}: ` : ""}${n.message}`
        : `✅ ${n.hostLabel} · ${n.title} finished after ${mins} min${n.filesChanged ? ` · ${counted(n.filesChanged, "file")} changed` : ""}\n${clip(n.message, 300)}`;
    // rule 197: a waiting session is on the Board, so the Inbox's own notification tells the phone (pushed)
    await sendTelegram(text, { pushed: n.reason === "waiting" }).catch(() => false);
    sent.push(n.id);
  }
  if (fresh.length) await replaceFile(SENT, JSON.stringify(sent.slice(-500)));
}
