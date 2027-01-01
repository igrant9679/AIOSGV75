import fsp from "fs/promises";
import os from "os";
import path from "path";
import zlib from "zlib";
import { eachLine, readOn, type Reader } from "./growingFile";

/**
 * Codex's own session files (~/.codex/sessions/…/rollout-….jsonl, packed to .jsonl.zst once they rest), and whether a program has a
 * session open now. Read-only: nothing here writes to ~/.codex.
 *
 * Rule 361: a session in which Codex looks at pictures grows by a megabyte a minute (each one stands in the file as text), and every
 * look at the list of sessions read it whole again. It is read on from where the last reading stopped, like Claude's (rule 287).
 */
export async function readCodexText(file: string): Promise<string> {
  const buf = await fsp.readFile(file);
  if (file.endsWith(".zst")) {
    const z = zlib as unknown as { zstdDecompressSync?: (b: Buffer) => Buffer };
    if (!z.zstdDecompressSync) throw new Error("this Node version can't read .zst (needs Node 22.15+)");
    return z.zstdDecompressSync(buf).toString("utf8");
  }
  return buf.toString("utf8");
}

/** What `r` works out of a Codex session: read on while it grows; a packed one is read whole. */
export async function overCodex<S, R>(r: Reader<S, R>): Promise<R> {
  if (!r.file.endsWith(".zst")) return readOn(r);
  const state = r.fresh();
  let n = 0;
  for (const line of (await readCodexText(r.file)).split("\n")) {
    if (r.enough?.(state)) break;
    if (line && (!r.want || r.want.some((w) => line.includes(w)))) r.take(state, line, n, 0);
    n++;
  }
  return r.done(state);
}

/** Every line once, with its number. Return false when there is enough. */
export async function codexLines(file: string, take: (line: string, n: number) => boolean | void, want?: string[]): Promise<void> {
  if (!file.endsWith(".zst")) return eachLine(file, take, { want });
  const lines = (await readCodexText(file)).split("\n");
  for (let n = 0; n < lines.length; n++) if (lines[n] && (!want || want.some((w) => lines[n].includes(w))) && take(lines[n], n) === false) return;
}

const HEAD = /^\{"timestamp":"([^"]{10,40})"(?:,"ordinal":\d+)?,"type":"([a-z_]+)","payload":\{"type":"([a-z_]+)"/;
/** When a line was written and what it is, from its beginning: the result of a step can be megabytes long, and here only its time counts. */
export function codexHead(line: string): { ts: number; type: string; of: string } | null {
  const m = HEAD.exec(line.slice(0, 200));
  return m ? { ts: Date.parse(m[1]) || 0, type: m[2], of: m[3] } : null;
}
export const isStepResult = (of: string): boolean => /^(?:custom_tool_call|function_call|local_shell_call)_output$/.test(of);

const LOCKS = path.join(os.homedir(), ".codex", "thread-writer-locks");
const ID = /^([0-9a-f]{8}-[0-9a-f-]{20,40})\.lock$/i;
/** sessions that were seen open since this server started: one of them that isn't any more is closed for certain */
const G = ((globalThis as unknown as { __mcCodexSeen?: Set<string> }).__mcCodexSeen ??= new Set<string>());

/**
 * The sessions a Codex program has open now (its app, a terminal, a run). It keeps a lock on a file named after each, and Windows
 * refuses to read a locked one. An older Codex keeps none, and elsewhere a lock can't be seen like that: then nothing is known.
 */
export async function codexOpen(): Promise<{ open: Set<string>; state: (id: string) => boolean | undefined }> {
  const open = new Set<string>();
  for (const n of await fsp.readdir(LOCKS).catch(() => [] as string[])) {
    const id = ID.exec(n)?.[1];
    if (!id) continue;
    let fh: fsp.FileHandle | undefined;
    try {
      fh = await fsp.open(path.join(LOCKS, n), "r");
      await fh.read(Buffer.alloc(1), 0, 1, 0);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EBUSY") open.add(id.toLowerCase());
    } finally {
      await fh?.close().catch(() => {});
    }
  }
  for (const id of open) G.add(id);
  return { open, state: (id) => (open.has(id.toLowerCase()) ? true : G.has(id.toLowerCase()) ? false : undefined) };
}
