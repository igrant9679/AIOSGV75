import fs from "fs";
import os from "os";
import path from "path";
import { isClaudeModel, STAND_IN_CONTROLS, type ClaudeModel } from "./controlRules";
import { needsTools, namedFiles, onlyHereText, withoutTools } from "./owedRunRules";
import type { RunResult } from "./runners";
import { isAuthExpired, shortError } from "./signInRules";
import { cleanAnswer, LOOK_MS, nextOwn, outHere, signedOutWords, tryHere, WRITE_LOG_ID, writeLogId, WRITE_MAX, WRITE_MS, writersFrom, WRITES_AT_ONCE, type OwnCall, type WriteAnswer } from "./standInRules";
import { readStoredSync, readText, replaceFileSync } from "./safeWrite";

/**
 * Rule 261: Daedalus's own writing goes on while this machine's Claude is signed out. `writeText` is what
 * `claudeNoTools` (lib/githubReport.ts) runs: here when Claude works here, else on a machine signed in to the SAME
 * account, over the LAN only (POST /peer/claude-text), where Claude writes it with every tool off as it would have
 * been here. Nobody else's allowance, no web front, nothing kept on the other machine. Tasks, replies and missions
 * are NOT covered: they need this machine's folders and tools, and wait for the sign-in. A scheduled run is, as far as it
 * can be written without tools (`runOrStandIn`, rule 323); one that can't waits too.
 */

const DATA = path.join(process.cwd(), "data");
const OWN = path.join(DATA, "claude-own.json");
const HEALTH_SAYS = path.join(DATA, "claude-signin.json");
type Written = { text: string; error?: string; by?: string };

const g = globalThis as { __mcWriting?: number; __mcWriteLogged?: Set<string>; __mcClaudeOut?: { at: number; say: string | null; by?: string } };

const readJson = <T>(file: string): T | null => {
  try {
    return readStoredSync(file) as T;
  } catch {
    return null;
  }
};
const mtime = (file: string): number => {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};

/** This machine's own last writing, for Health (the newest of it and the tasks decides whether the sign-in works). */
export function ownCall(file = OWN): OwnCall | null {
  const o = readJson<OwnCall>(file);
  return o && typeof o.at === "number" && typeof o.ok === "boolean" ? o : null;
}

/** Can Claude's work run here? Read by the Claude meter too, so nothing is sent here meanwhile (rule 256). */
export function claudeOutHere(home = os.homedir(), data = DATA): "out" | "failing" | undefined {
  const file = path.join(data, "claude-signin.json");
  const p = readJson<{ problem?: unknown }>(file)?.problem;
  return outHere(p === "out" || p === "failing" ? p : undefined, mtime(file), ownCall(path.join(data, "claude-own.json")), mtime(path.join(home, ".claude", ".credentials.json")));
}

/** What a call here said about the sign-in. Called for every one (`claudeHere`); it writes only when something changed. */
export function noteOwnCall(r: { text: string; error?: string }): void {
  try {
    const auth = r.error && isAuthExpired(r.error) ? shortError(r.error) : undefined;
    const p = readJson<{ problem?: unknown }>(HEALTH_SAYS)?.problem;
    const next = nextOwn(ownCall(), { authError: auth, ok: !r.error && !!r.text.trim() }, Date.now(), p === "out" || p === "failing");
    if (!next) return;
    replaceFileSync(OWN, JSON.stringify(next));
    g.__mcClaudeOut = undefined;
  } catch {
    /* no data folder: nothing to keep it in */
  }
}

/** The machines that could write for this one now, best first. */
async function writers(): Promise<{ host: string; label: string }[]> {
  const [{ rankMachines }, { mergeRemoteSessions }, { claudeAccountLabel }] = await Promise.all([import("./dispatch"), import("./sessionShare"), import("./sessions")]);
  const account = (await claudeAccountLabel()).account;
  if (!account) return [];
  const [rows, { remote }] = await Promise.all([rankMachines({ tool: "claude", account }), mergeRemoteSessions([])]);
  const has = new Map(remote.map((m) => [m.host, m.controls ?? 0]));
  return writersFrom(rows, account, (h) => has.get(h) ?? 0, STAND_IN_CONTROLS);
}

const myLabel = async () => (await import("./cluster").then((m) => m.readConfig()).catch(() => null))?.label || os.hostname();

/** Written by another machine, or undefined when nobody could. */
async function elsewhere(prompt: string, model: ClaudeModel): Promise<Written | undefined> {
  if (prompt.length > WRITE_MAX) return undefined;
  const list = await writers().catch(() => []);
  if (!list.length) return undefined;
  const [{ peerFetch, probePeer }, { logRemote }, { claudeAccountLabel }, label] = await Promise.all([import("./peer"), import("./remoteLog"), import("./sessions"), myLabel()]);
  const account = (await claudeAccountLabel()).account;
  for (let round = 0; round < 3; round++) {
    let busy = false;
    for (const m of list) {
      if (!(await probePeer(m.host)).ok) continue; // off the LAN, or not answering: no five-minute wait for it
      const id = writeLogId(os.hostname(), m.host, Date.now());
      const log = (outcome: "sent" | "failed", reason?: string) => logOnce(id, () => logRemote({ id, dir: "out", host: m.host, hostLabel: m.label, from: os.hostname(), fromLabel: label, kind: "write", via: "lan", what: "Write Daedalus's own texts for this machine (Claude is signed out here)", access: "answer", outcome, ...(reason ? { reason } : {}) }));
      let a: WriteAnswer;
      try {
        a = cleanAnswer(await peerFetch(m.host, "/peer/claude-text", { body: { id, prompt, model, account }, timeoutMs: WRITE_MS + 15_000, force: true, lanOnly: true }));
      } catch (e) {
        await log("failed", (e as Error).message);
        continue;
      }
      if (a.busy) {
        busy = true;
        continue;
      }
      if (a.out) continue;
      await log("sent");
      // an error of Claude's own stands: the plan's limit is the account's, and a text that took too long would again
      return a.ok ? { text: a.text!, by: m.label } : { text: "", error: a.error, by: m.label };
    }
    if (!busy) return undefined;
    await new Promise((r) => setTimeout(r, 5_000));
  }
  return undefined;
}

async function logOnce(id: string, write: () => Promise<void>): Promise<void> {
  const seen = (g.__mcWriteLogged ??= new Set());
  if (seen.has(id)) return;
  if (seen.size > 200) seen.clear();
  seen.add(id);
  await write();
}

/** Claude, no tools: here, or on another machine of the same account while this one is signed out. */
export async function writeText(prompt: string, model: ClaudeModel): Promise<Written> {
  const { claudeHere } = await import("./githubReport");
  const out = claudeOutHere();
  let tried = false;
  if (tryHere(out, ownCall(), Date.now())) {
    tried = true;
    const r = await claudeHere(prompt, model);
    if (!r.error || !isAuthExpired(r.error)) return r;
    // found out by this very call: the card and the others' choice of machine shouldn't wait for the next check
    if (!out) void import("./claudeSignIn").then((m) => m.saySo()).catch(() => {});
  }
  const other = await elsewhere(prompt, model).catch(() => undefined);
  if (other) return other;
  if (!tried) {
    // signed in a moment ago, perhaps: only a call that fails here proves that it is still out
    const r = await claudeHere(prompt, model);
    if (!r.error || !isAuthExpired(r.error)) return r;
  }
  return { text: "", error: signedOutWords(await myLabel()) };
}

/**
 * For work that runs by itself and would be lost by failing (a schedule's slot, a brief, a change on a watched page):
 * null while Claude can write, here or through another machine; else why not, in words, and the work waits.
 */
export async function claudeOut(): Promise<string | null> {
  const out = claudeOutHere();
  if (!out || tryHere(out, ownCall(), Date.now())) return null;
  return (await look()).say;
}

/**
 * For a run that waits for the sign-in (rule 323): can it be done now, here or (unless it needs this machine) through another?
 * A sign-in that only fails is tried with one word first, so that nothing is started in vain.
 */
export async function claudeReady(onlyHere = false): Promise<boolean> {
  const out = claudeOutHere();
  if (!out || (!onlyHere && (await look()).by)) return true;
  if (!tryHere(out, ownCall(), Date.now())) return false;
  const r = await (await import("./githubReport")).claudeHere("Answer with one word: ready", "haiku");
  return !r.error || !isAuthExpired(r.error);
}

/** The notes a task names, for a machine that can't open them: in this vault only, never what coordinates the machines, three at most. */
async function notesNamed(task: string): Promise<{ name: string; text: string }[]> {
  const { vaultInfo } = await import("./vault");
  const root = path.resolve(vaultInfo().root);
  const cluster = path.join(path.resolve(vaultInfo().base), "Cluster").toLowerCase();
  const found = new Map<string, { name: string; text: string }>();
  for (const reads of namedFiles(task))
    for (const name of reads) {
      const file = [path.resolve(root, name), path.resolve(vaultInfo().base, name)].find((f) => {
        const low = f.toLowerCase();
        return low.startsWith(root.toLowerCase() + path.sep) && !low.startsWith(cluster) && !/[\\/]\./.test(f.slice(root.length)) && fs.statSync(f, { throwIfNoEntry: false })?.isFile();
      });
      if (!file) continue;
      const text = await readText(file).catch(() => null); // busy for two seconds: left out, and the writer says that a part isn't there
      if (text !== null && found.size < 3) found.set(file.toLowerCase(), { name, text: text.length > NOTE_MAX ? `${text.slice(0, NOTE_MAX)}\n…(the rest was left out by Daedalus)` : text });
      break; // the longest reading that exists is the one that is meant
    }
  return [...found.values()];
}
const NOTE_MAX = 20_000;

/**
 * A scheduled run of Claude (rule 323): here with its tools (`run`), or, while Claude is signed out here, written on another
 * machine of the same sign-in from what the task holds and the notes it names. `prompt`: all of it, `task`: the owner's own words.
 */
export async function runOrStandIn(prompt: string, task: string, run: () => Promise<RunResult>): Promise<RunResult> {
  const out = claudeOutHere();
  if (tryHere(out, ownCall(), Date.now())) {
    const r = await run();
    noteOwnCall(r);
    if (!r.error || !isAuthExpired(r.error)) return r;
    if (!out) void import("./claudeSignIn").then((m) => m.saySo()).catch(() => {});
  }
  const began = Date.now();
  const label = await myLabel();
  const model = await import("./aiModels").then((m) => m.readAiSettings().claude.model).catch(() => undefined);
  const other = await elsewhere(withoutTools(prompt, await notesNamed(task).catch(() => []), label), model ?? "opus").catch(() => undefined);
  const ms = Date.now() - began;
  if (!other) return { text: "", ms, error: signedOutWords(label) };
  const needs = needsTools(other.text);
  return needs ? { text: "", ms, error: onlyHereText(label, needs) } : { ...other, ms };
}

/** The machine that writes for this one now, for Health and the "Sign in again" card. */
export async function standInNow(): Promise<string | undefined> {
  return (await look()).by;
}

async function look(): Promise<{ say: string | null; by?: string }> {
  const c = g.__mcClaudeOut;
  if (c && Date.now() - c.at < LOOK_MS) return c;
  const list = await writers().catch(() => []);
  const { probePeer } = await import("./peer");
  let by: string | undefined;
  for (const m of list)
    if ((await probePeer(m.host)).ok) {
      by = m.label;
      break;
    }
  const now = { at: Date.now(), say: by ? null : signedOutWords(await myLabel()), ...(by ? { by } : {}) };
  g.__mcClaudeOut = now;
  return now;
}

// ─── the machine that is asked ───

/**
 * POST /peer/claude-text { id, prompt, model, account }: write this with Claude here, every tool off. Refused unless this
 * machine is signed in to that same account; no second machine is asked from here, so two can't send it to and fro.
 */
export async function writeFor(body: unknown, from: string, label: string): Promise<WriteAnswer> {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.prompt !== "string" || !b.prompt.trim() || b.prompt.length > WRITE_MAX || !isClaudeModel(b.model)) throw Object.assign(new Error("Nothing to write."), { status: 400 });
  const mine = (await (await import("./sessions")).claudeAccountLabel()).account;
  if (!mine || b.account !== mine) return { ok: false, out: true, error: `${label} is signed in to another Claude account.` };
  if (claudeOutHere()) return { ok: false, out: true, error: `Claude is signed out on ${label}.` };
  const { memPressure, readLoad } = await import("./machineLoad");
  const { MEM_FULL } = await import("./runPlacement");
  if ((g.__mcWriting ?? 0) >= WRITES_AT_ONCE || (memPressure(readLoad()) ?? 0) >= MEM_FULL) return { ok: false, busy: true, error: `${label} is busy.` };
  g.__mcWriting = (g.__mcWriting ?? 0) + 1;
  try {
    const id = typeof b.id === "string" && WRITE_LOG_ID.test(b.id) ? b.id : writeLogId(from, os.hostname(), Date.now());
    await logOnce(`in:${id}`, async () =>
      (await import("./remoteLog")).logRemote({ id, dir: "in", host: os.hostname(), hostLabel: label, from, kind: "write", via: "lan", what: `Write Daedalus's own texts for ${from} (its Claude is signed out)`, access: "answer", outcome: "accepted" }),
    );
    const { claudeHere } = await import("./githubReport");
    const r = await claudeHere(b.prompt, b.model, WRITE_MS);
    if (!r.error && r.text.trim()) return { ok: true, text: r.text };
    const error = r.error || "no answer came back";
    return { ok: false, error: error.slice(0, 600), ...(isAuthExpired(error) ? { out: true } : {}) };
  } finally {
    g.__mcWriting = Math.max(0, (g.__mcWriting ?? 1) - 1);
  }
}
