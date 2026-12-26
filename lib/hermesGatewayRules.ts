/**
 * Rule 203: talking to Hermes's running gateway instead of starting Hermes for every message. Pure parts, tested by
 * scripts/test-hermes-gateway.mjs; the connection itself is lib/hermesGateway.ts.
 *
 * `hermes [-p <bot>] gateway attach --json` prints how to connect: a WebSocket on this machine and a single-use ticket
 * (30 seconds). Then it is JSON-RPC 2.0: session.create / session.resume / prompt.submit, answers as events. Measured on
 * Raider18 (Hermes 0.23.6, 2026-12-23): about 28 s for a one-word answer through `hermes chat`, 1.4 s on an open
 * connection. The ticket is a credential for this machine: it is never logged, stored or shown.
 */

export interface Attach {
  url: string;
  protocols: string[];
  /** the running gateway's code and the installed code, as Hermes reports them: different = it runs old code */
  running?: string;
  installed?: string;
}

const SHA_RE = /^[0-9a-f]{7,64}$/i;
const sha = (v: unknown): string | undefined => (typeof v === "string" && SHA_RE.test(v) ? v.toLowerCase() : undefined);

/** What `gateway attach --json` printed, only when it is a gateway on THIS machine that is ready; else null. */
export function parseAttach(out: string): Attach | null {
  let j: Record<string, unknown>;
  try {
    // Hermes may print a notice before the JSON
    j = JSON.parse(out.slice(Math.max(0, out.indexOf("{"))));
  } catch {
    return null;
  }
  if (!j || j.state !== "ready" || typeof j.url !== "string" || !Array.isArray(j.protocols)) return null;
  let u: URL;
  try {
    u = new URL(j.url);
  } catch {
    return null;
  }
  if (u.protocol !== "ws:" || !["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) || u.username || u.password) return null;
  const protocols = j.protocols.filter((p): p is string => typeof p === "string" && /^[\w.~-]{1,400}$/.test(p));
  if (!protocols.length || protocols.length !== j.protocols.length) return null;
  const ep = (j.endpoint && typeof j.endpoint === "object" ? j.endpoint : {}) as Record<string, unknown>;
  const running = sha(ep.code_sha);
  const installed = sha(j.client_code_sha);
  return { url: u.toString(), protocols, ...(running ? { running } : {}), ...(installed ? { installed } : {}) };
}

/**
 * The gateway keeps running the code it was started with. After Hermes is updated under it (the Microsoft Store does
 * that by itself and removes the old files), it still answers but can't open a new session. Unknown is never "old".
 */
export function gatewayOutdated(a: { running?: string; installed?: string }): boolean {
  if (!a.running || !a.installed) return false;
  return !a.running.startsWith(a.installed) && !a.installed.startsWith(a.running);
}

export const RESTART_GAP_MS = 60 * 60_000;
/** A gateway restart is tried at most once an hour, and only for a reason. */
export function restartDue(o: { outdated: boolean; brokenAt?: number; lastRestart?: number; now: number }): boolean {
  if (o.lastRestart && o.now - o.lastRestart < RESTART_GAP_MS) return false;
  return o.outdated || (!!o.brokenAt && o.brokenAt > (o.lastRestart ?? 0));
}

/**
 * Rule 234: Hermes keeps the program that carries Daedalus's tools running for weeks. An update's new tools are loaded
 * into it by itself (scripts/daedalus-mcp.mjs); only when that program ITSELF changed, or is from before it could do
 * that, does the gateway have to be restarted. One started before its file last changed is the old one.
 */
export interface Proc {
  pid: number;
  parent: number;
  started: number;
  /** only for the ones that run our program */
  command?: string;
}
/** "pid|parent|started in ms|command line", one per line, as `procList` in lib/hermesGateway.ts prints them. */
export function parseProcs(out: string): Proc[] {
  return out.split(/\r?\n/).flatMap((line) => {
    const m = line.trim().match(/^(\d+)\|(\d+)\|(\d+)\|(.*)$/);
    return m ? [{ pid: Number(m[1]), parent: Number(m[2]), started: Number(m[3]), ...(m[4] ? { command: m[4] } : {}) }] : [];
  });
}
/** Does the gateway run a copy of `script` started before `changedAt`? Another program's copies (a one-off `hermes chat`) don't count: a restart wouldn't touch them. */
export function runsOldTools(procs: Proc[], gatewayPid: number, script: string, changedAt: number): boolean {
  const flat = (s: string) => s.replace(/[\\/]+/g, "/").toLowerCase();
  const by = new Map(procs.map((p) => [p.pid, p]));
  return procs.some((p) => {
    if (!p.command || !flat(p.command).includes(flat(script)) || p.started >= changedAt) return false;
    let at: Proc | undefined = p;
    for (let up = 0; at && up < 8; up++) {
      if (at.pid === gatewayPid) return true;
      const above: Proc | undefined = by.get(at.parent);
      // Windows gives numbers out again: a "parent" younger than its child is a stranger
      at = above && above.started <= at.started ? above : undefined;
    }
    return false;
  });
}

/** What Hermes's own status file says of its gateway: its process, and whether it is at work on anything. */
export function gatewayWork(v: unknown): { pid: number; busy: boolean } | null {
  const j = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  if (typeof j.pid !== "number" || !(j.pid > 0)) return null;
  const work = j.active_work;
  return { pid: j.pid, busy: (typeof j.active_agents === "number" && j.active_agents > 0) || (Array.isArray(work) && work.length > 0) };
}

/** Nobody has written in any conversation of this Hermes for this long: a restart interrupts no one. */
export const QUIET_MS = 10 * 60_000;
export const TOOL_TRIES = 3;
export interface ToolsState {
  /** when the program's file last changed: which version this is about */
  changedAt: number;
  old: boolean;
  tries?: number;
  /** a restart worked for this version: never a second one, whatever is still running */
  done?: boolean;
}
/** Restart for the tools? "wait" = yes, but not now. */
export function toolsRestart(o: { tools?: ToolsState; lastRestart?: number; busy: boolean; lastTalk: number; now: number }): "no" | "wait" | "go" {
  if (!o.tools?.old || o.tools.done || (o.tools.tries ?? 0) >= TOOL_TRIES) return "no";
  if (o.lastRestart && o.now - o.lastRestart < RESTART_GAP_MS) return "wait";
  return o.busy || o.now - o.lastTalk < QUIET_MS ? "wait" : "go";
}
/** The state after looking again: a newer file starts its own count of tries. */
export function nextTools(had: ToolsState | undefined, changedAt: number, old: boolean): ToolsState {
  const same = had && had.changedAt === changedAt;
  return { changedAt, old, ...(same && had.tries ? { tries: had.tries } : {}), ...(same && had.done ? { done: true } : {}) };
}

/** JSON-RPC "internal error" on opening a session: the gateway itself is broken, not the request. */
export function gatewayBroken(err: { code?: unknown } | undefined): boolean {
  return err?.code === -32603;
}

/** Hermes read the request to open a session and said no: nothing was opened, so it may be asked again differently. */
export function openRefused(err: { code?: unknown } | undefined): boolean {
  return typeof err?.code === "number" && err.code !== -1 && err.code !== -2 && !gatewayBroken(err);
}

export type Frame =
  | { kind: "answer"; id: number; result?: Record<string, unknown>; error?: { code?: number; message?: string } }
  | { kind: "event"; type: string; sessionId?: string; admissionId?: string; payload: Record<string, unknown> }
  | { kind: "request"; id: string | number; method: string }
  | { kind: "other" };

/** One message from the gateway. */
export function readFrame(raw: unknown): Frame {
  let f: Record<string, unknown>;
  try {
    f = JSON.parse(String(raw));
  } catch {
    return { kind: "other" };
  }
  if (!f || typeof f !== "object") return { kind: "other" };
  const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  if (typeof f.method === "string") {
    if (f.method === "event") {
      const p = obj(f.params);
      return { kind: "event", type: String(p.type ?? ""), ...(typeof p.session_id === "string" ? { sessionId: p.session_id } : {}), ...(typeof p.admission_id === "string" ? { admissionId: p.admission_id } : {}), payload: obj(p.payload) };
    }
    if (typeof f.id === "string" || typeof f.id === "number") return { kind: "request", id: f.id, method: f.method };
    return { kind: "other" };
  }
  if (typeof f.id === "number") {
    if (f.error) return { kind: "answer", id: f.id, error: obj(f.error) as { code?: number; message?: string } };
    return { kind: "answer", id: f.id, result: obj(f.result) };
  }
  return { kind: "other" };
}

/**
 * The gateway may ask whoever is connected for an approval, a password or a secret. Nobody sits at this connection, so
 * every such request is refused (rule 17: what a run may do is set by the tools it is given, never by an answer here).
 */
export function refusal(id: string | number): string {
  return JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "Nobody can answer here: this message was sent unattended by Daedalus." } });
}

/** A tool call as a step line: "Read the fleet: LSI Media" rather than a raw name. */
export function stepOf(payload: Record<string, unknown>): string | null {
  const name = String(payload.name ?? payload.tool_name ?? "").replace(/^mcp[-_]+daedalus[-_]+/, "").replace(/^daedalus_/, "").replace(/_/g, " ").trim();
  if (!name) return null;
  const context = String(payload.context ?? "").replace(/\s+/g, " ").trim();
  return `${name}${context && context.toLowerCase() !== name.toLowerCase() ? `: ${context}` : ""}`.slice(0, 120);
}

/** The text a delta event adds. */
export function deltaOf(payload: Record<string, unknown>): string {
  const v = payload.text ?? payload.delta ?? payload.content;
  return typeof v === "string" ? v : "";
}

/** How a turn ended (message.complete). */
export function finishOf(payload: Record<string, unknown>): { ok: boolean; text: string; error?: string } {
  const text = typeof payload.text === "string" ? payload.text.trim() : "";
  if (payload.status === "complete" && text) return { ok: true, text };
  const why = [payload.error, payload.failure_reason].find((x) => typeof x === "string" && x) as string | undefined;
  if (payload.status === "interrupted") return { ok: false, text, error: "Hermes was stopped before it finished." };
  return { ok: false, text, error: (why ?? (text || "Hermes finished without writing a reply.")).replace(/\s+/g, " ").slice(0, 800) };
}

/**
 * A session keeps the tools it was started with. A message may continue one only when those are exactly the tools this
 * message is allowed (rule 17); unknown = not the same.
 */
export function sameTools(had: unknown, want: string[]): boolean {
  if (!Array.isArray(had) || !had.every((x) => typeof x === "string")) return false;
  const a = [...new Set(had as string[])].sort();
  const b = [...new Set(want)].sort();
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** The tools a session was started with, from session.create / session.resume. */
export function launchTools(result: Record<string, unknown> | undefined): unknown {
  const info = (result?.info ?? {}) as { launch_request?: { toolsets?: unknown } };
  return info?.launch_request?.toolsets;
}

export interface ModelChoice {
  id: string;
  /** dollars per million tokens, as the provider lists them ("$2.00"); missing = not listed */
  in?: string;
  out?: string;
  free?: boolean;
}
export interface ProviderChoice {
  slug: string;
  name: string;
  current?: boolean;
  models: ModelChoice[];
}

const SLUG_RE = /^[a-z0-9][a-z0-9_.-]{0,63}$/i;
/** A model's id as Hermes writes it: "z-ai/glm-5.3:US", "gemini-4-neon", "qwen4:35b". */
export const HERMES_MODEL_RE = /^[A-Za-z0-9][\w.:/+-]{0,119}$/;
const money = (v: unknown): string | undefined => (typeof v === "string" && /^\$?\d{1,5}(\.\d{1,4})?$/.test(v.trim()) ? (v.trim().startsWith("$") ? v.trim() : `$${v.trim()}`) : undefined);

/** `model.options` as the settings page needs it: only providers that machine is signed in to, names and prices only. */
export function cleanModelChoices(v: unknown): ProviderChoice[] {
  const list = (v as { providers?: unknown })?.providers;
  if (!Array.isArray(list)) return [];
  const out: ProviderChoice[] = [];
  for (const p of list.slice(0, 40) as Record<string, unknown>[]) {
    if (!p || typeof p !== "object" || p.authenticated !== true || typeof p.slug !== "string" || !SLUG_RE.test(p.slug)) continue;
    const prices = (p.pricing && typeof p.pricing === "object" ? p.pricing : {}) as Record<string, { input?: unknown; output?: unknown; free?: unknown }>;
    const models = (Array.isArray(p.models) ? p.models : [])
      .map((m) => (typeof m === "string" ? m : String((m as { id?: unknown })?.id ?? "")))
      .filter((m, i, a) => HERMES_MODEL_RE.test(m) && a.indexOf(m) === i)
      .slice(0, 200)
      .map((id): ModelChoice => {
        const c = prices[id];
        const input = money(c?.input);
        const output = money(c?.output);
        return { id, ...(input ? { in: input } : {}), ...(output ? { out: output } : {}), ...(c?.free === true ? { free: true } : {}) };
      });
    if (!models.length) continue;
    out.push({ slug: p.slug, name: String(p.name ?? p.slug).replace(/[^\w .()/&-]/g, "").slice(0, 60) || p.slug, ...(p.is_current === true ? { current: true } : {}), models });
  }
  return out.sort((a, b) => Number(!!b.current) - Number(!!a.current) || a.name.localeCompare(b.name));
}
