import os from "os";
import * as ops from "./codeOps";

/**
 * One door for the Workbench (rule 80): reads and git steps on a project folder, here or on the machine that has
 * it. `codeRead` / `codeWrite` run on THIS machine; `codeCall` sends a request to the machine named, over the
 * LAN link (GET /peer/code for reads, POST /peer/code for changes: edit access there, logged on both ends).
 */
export const READ_OPS = ["status", "diff", "tree", "file", "piece", "pr-status", "checks", "copies", "autopilot", "autopilot-tests"] as const;
export const WRITE_OPS = ["branch", "commit", "push", "pull", "pr", "checkpoint", "restore", "discard", "check-run", "copy-new", "copy-merge", "copy-sync", "copy-remove", "autopilot-start", "autopilot-stop", "autopilot-tell", "autopilot-test"] as const;
export type ReadOp = (typeof READ_OPS)[number];
export type WriteOp = (typeof WRITE_OPS)[number];
export const isReadOp = (o: unknown): o is ReadOp => READ_OPS.includes(o as ReadOp);
export const isWriteOp = (o: unknown): o is WriteOp => WRITE_OPS.includes(o as WriteOp);

export interface CodeQuery {
  folder?: unknown;
  path?: unknown;
  base?: unknown;
  run?: unknown;
  /** rule 366: where a piece of a file begins, and how long it is */
  from?: unknown;
  length?: unknown;
}

export async function codeRead(op: ReadOp, q: CodeQuery, remote = false): Promise<unknown> {
  switch (op) {
    case "checks":
      // another machine is told the names of this machine's checks, never the commands (rule 21)
      return (await import("./codeChecks")).checksView(q.folder, { commands: !remote });
    case "status":
      return ops.codeStatus(q.folder);
    case "diff":
      return ops.codeDiff(q.folder, { base: typeof q.base === "string" ? q.base.slice(0, 40) : undefined, path: typeof q.path === "string" && q.path ? q.path : undefined });
    case "tree":
      return ops.codeTree(q.folder, q.path);
    case "file":
      return ops.codeFile(q.folder, q.path);
    case "piece":
      return ops.codePiece(q.folder, q.path, q.from, q.length);
    case "pr-status":
      return ops.codePrStatus(q.folder);
    case "copies":
      return (await import("./worktrees")).copiesView(q.folder);
    case "autopilot":
      return (await import("./autopilot")).autopilotView(q.folder);
    case "autopilot-tests":
      return (await import("./autopilot")).autopilotTests(q.run);
  }
}

export interface CodeBody extends CodeQuery {
  op?: unknown;
  name?: unknown;
  message?: unknown;
  files?: unknown;
  title?: unknown;
  body?: unknown;
  draft?: unknown;
  id?: unknown;
  label?: unknown;
  allowBase?: unknown;
  /** Autopilot (rule 155) */
  key?: unknown;
  tool?: unknown;
  goal?: unknown;
  done?: unknown;
  maxTurns?: unknown;
  maxHours?: unknown;
  permitAuto?: unknown;
  branch?: unknown;
  status?: unknown;
  note?: unknown;
  text?: unknown;
  now?: unknown;
  /** rule 325: an answer that holds for every question like it */
  all?: unknown;
  /** rule 276: until the owner stops it; its first words, what they answer, and what is done to one of its questions */
  until?: unknown;
  live?: unknown;
  asked?: unknown;
  say?: unknown;
  answers?: unknown;
  run?: unknown;
  what?: unknown;
  item?: unknown;
  /** who asked, when it wasn't the owner (a person's name: rule 84); goes into the commit as a trailer */
  by?: unknown;
}

export async function codeWrite(op: WriteOp, b: CodeBody): Promise<unknown> {
  const by = typeof b.by === "string" && b.by.trim() ? { name: b.by.trim().slice(0, 60) } : undefined;
  switch (op) {
    case "branch":
      return ops.codeBranch(b.folder, b.name);
    case "commit":
      return ops.codeCommit(b.folder, b.message, b.files, by);
    case "push":
      return ops.codePush(b.folder, { allowBase: b.allowBase === true });
    case "pull":
      return ops.codePull(b.folder);
    case "pr":
      return ops.codePr(b.folder, { title: b.title, body: b.body, draft: b.draft });
    case "checkpoint": {
      const cp = await ops.codeCheckpoint(b.folder, typeof b.label === "string" ? b.label : "checkpoint");
      return cp ? { checkpoint: cp, reply: "Saved a checkpoint of the files as they are now." } : { reply: "This folder has no git history, so there is nothing to save a checkpoint with." };
    }
    case "restore":
      return ops.codeRestore(b.folder, b.id);
    case "discard":
      return ops.codeDiscard(b.folder, b.path);
    case "check-run":
      // by name only: the command is whatever this machine's own list says
      return (await import("./codeChecks")).runChecks(b.folder, b.name);
    // task copies (rule 134): a git worktree per task, merged back or removed without losing work
    case "copy-new":
      return (await import("./worktrees")).copyNew(b.folder, b.name);
    case "copy-merge":
      return (await import("./worktrees")).copyMerge(b.folder, by);
    case "copy-sync":
      return (await import("./worktrees")).copySync(b.folder);
    case "copy-remove":
      return (await import("./worktrees")).copyRemove(b.folder);
    // Autopilot (rule 155): runs here, on the machine that has the project
    case "autopilot-start":
      return (await import("./autopilot")).autopilotStart(b);
    case "autopilot-stop":
      return (await import("./autopilot")).autopilotStop(b.folder, { now: b.now === true, id: b.run });
    case "autopilot-tell":
      return (await import("./autopilot")).autopilotTell({ id: b.run, what: b.what, item: b.item, text: b.text, asked: b.asked, live: b.live, all: b.all });
    case "autopilot-test":
      return (await import("./autopilot")).autopilotTest(b.folder, { run: b.run, id: b.id, status: b.status, note: b.note, text: b.text, by: by?.name ?? "owner" });
  }
}

/** What a change was, in a few words, for the remote-actions log. */
export function describeCode(op: string, b: CodeBody): string {
  const folder = typeof b.folder === "string" ? b.folder.split(/[\\/]/).filter(Boolean).pop() : "?";
  const extra = op === "commit" ? `: ${String(b.message ?? "").split("\n")[0].slice(0, 60)}` : op === "autopilot-start" ? (b.until === true ? `: until it is stopped, ${b.live === true ? "live too" : "on its PC"}` : `: ${String(b.goal ?? "").replace(/\s+/g, " ").slice(0, 60)}`) : op === "branch" || op === "check-run" || op === "copy-new" ? ` ${String(b.name ?? (op === "check-run" ? "(all)" : "")).slice(0, 60)}` : op === "discard" ? ` ${String(b.path ?? "").slice(0, 80)}` : "";
  return `code ${op} in ${folder}${extra}`;
}

const HOST_RE = /^[\w.-]{1,64}$/;

/** A machine that doesn't know /peer/code runs a version from before the Workbench: say that, not "unknown peer endpoint". */
async function askPeer<T>(host: string, ask: () => Promise<T>): Promise<T> {
  try {
    return await ask();
  } catch (e) {
    if (/unknown peer endpoint/i.test((e as Error).message)) throw new Error(`${host} runs an older version of Daedalus that has no Workbench. Update it first (Fleet → Versions).`);
    // a network failure: say whether it is off, away without the web front, or just not answering
    const peer = await import("./peer");
    if (e instanceof peer.PeerUnavailable) throw Object.assign(new Error(await peer.explainUnreachable(host, (e as Error).message)), { status: 503 });
    throw e;
  }
}

/** Run an op here, or on the machine named. */
export async function codeCall(host: unknown, op: string, b: CodeBody): Promise<unknown> {
  const here = !host || host === os.hostname();
  if (!here && (typeof host !== "string" || !HOST_RE.test(host))) throw new Error("bad machine");
  if (isReadOp(op)) {
    if (here) return codeRead(op, b);
    const { peerFetch } = await import("./peer");
    const q = new URLSearchParams({ op, folder: String(b.folder ?? ""), ...(typeof b.path === "string" ? { path: b.path } : {}), ...(typeof b.base === "string" ? { base: b.base } : {}), ...(typeof b.run === "string" ? { run: b.run } : {}), ...(op === "piece" ? { from: String(b.from ?? 0), length: String(b.length ?? 0) } : {}) });
    return askPeer(host as string, () => peerFetch(host as string, `/peer/code?${q}`, { timeoutMs: 45_000, force: true }));
  }
  if (!isWriteOp(op)) throw new Error("unknown action");
  if (here) return codeWrite(op, b);
  const [{ peerFetch }, { logRemote }, { readConfig }] = await Promise.all([import("./peer"), import("./remoteLog"), import("./cluster")]);
  const cfg = await readConfig().catch(() => null);
  const rid = `code-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const entry = { id: rid, dir: "out" as const, host: host as string, hostLabel: host as string, from: os.hostname(), fromLabel: cfg?.label || os.hostname(), kind: "code" as const, via: "lan" as const, what: describeCode(op, b) };
  try {
    const r = await askPeer(host as string, () => peerFetch(host as string, "/peer/code", { body: { ...b, op, rid }, timeoutMs: 200_000, force: true }));
    await logRemote({ ...entry, outcome: "sent" }).catch(() => {});
    return r;
  } catch (e) {
    await logRemote({ ...entry, outcome: "failed", reason: (e as Error).message.slice(0, 200) }).catch(() => {});
    throw e;
  }
}
