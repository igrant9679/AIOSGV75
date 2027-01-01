import { createReadStream } from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import type { Transform } from "stream";
import zlib from "zlib";
import { eachLine, readOn, type Reader } from "./growingFile";

/**
 * Codex's own session files (~/.codex/sessions/…/rollout-….jsonl, packed to .jsonl.zst once they rest), and whether a program has a
 * session open now. Read-only: nothing here writes to ~/.codex.
 *
 * Rule 361: a session in which Codex looks at pictures grows by a megabyte a minute (each one stands in the file as text), and every
 * look at the list of sessions read it whole again. It is read on from where the last reading stopped, like Claude's (rule 287).
 */

/** longer than any line of words or pictures, and far below what fits into one text */
const LINE_MAX = 200 * 1024 * 1024;
/**
 * The lines of a packed session, unpacked piece by piece: whole, a long one with pictures is more than fits into one text, and the
 * server stood still for it at every look.
 */
async function packedLines(file: string, take: (line: string, n: number) => boolean | void): Promise<void> {
  const z = zlib as unknown as { createZstdDecompress?: () => Transform };
  if (!z.createZstdDecompress) throw new Error("this Node version can't read .zst (needs Node 22.15+)");
  const from = createReadStream(file, { highWaterMark: 1 << 20 });
  const out = z.createZstdDecompress();
  from.on("error", (e) => out.destroy(e));
  from.pipe(out);
  const text = (parts: Buffer[]) => (parts.reduce((n, p) => n + p.length, 0) > LINE_MAX ? "" : (parts.length === 1 ? parts[0] : Buffer.concat(parts)).toString("utf8"));
  let rest: Buffer[] = [];
  let n = 0;
  try {
    for await (const piece of out as AsyncIterable<Buffer>) {
      let at = 0;
      for (let end = piece.indexOf(10); end >= 0; end = piece.indexOf(10, at)) {
        const line = text([...rest, piece.subarray(at, end)]);
        [rest, at] = [[], end + 1];
        if (take(line, n++) === false) return;
      }
      if (at < piece.length) rest.push(piece.subarray(at));
    }
    if (rest.length) take(text(rest), n);
  } finally {
    from.destroy();
    out.destroy();
  }
}

/** What `r` works out of a Codex session: read on while it grows; a packed one is read whole. */
export async function overCodex<S, R>(r: Reader<S, R>): Promise<R> {
  if (!r.file.endsWith(".zst")) return readOn(r);
  const state = r.fresh();
  await packedLines(r.file, (line, n) => {
    if (r.enough?.(state)) return false;
    if (line && (!r.want || r.want.some((w) => line.includes(w)))) r.take(state, line, n, 0);
  });
  return r.done(state);
}

/** Every line once, with its number. Return false when there is enough. */
export async function codexLines(file: string, take: (line: string, n: number) => boolean | void, want?: string[]): Promise<void> {
  if (!file.endsWith(".zst")) return eachLine(file, take, { want });
  await packedLines(file, (line, n) => (line && (!want || want.some((w) => line.includes(w))) ? take(line, n) : undefined));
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
