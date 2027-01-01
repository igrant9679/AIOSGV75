import { hasState, partAsked, savedAs, stateOf } from "./clipRules";
import { codeCall } from "./codeApi";
import { MAX_PIECE, type Piece } from "./codeOps";

/**
 * Rule 366: a file of a project as the browser wants it, from this machine or from the one that has it: all of it, or the part it asks for
 * (a clip is played in parts). It is read a piece at a time, and only as fast as the browser takes it: a clip of 2 GB never stands in memory, and
 * one that nobody goes on watching isn't read any further.
 */
export async function rawFile(w: { folder: unknown; path: unknown; host?: string }, o: { range?: string | null; ifRange?: string | null; ifNone?: string | null; save?: boolean; v?: string | null } = {}): Promise<Response> {
  const ask = async (from: number, length: number): Promise<Piece> => {
    try {
      return (await codeCall(w.host, "piece", { folder: w.folder, path: w.path, from, length })) as Piece;
    } catch (e) {
      // a machine from before this rule has the Workbench, but doesn't know this question
      if (/^unknown op$/i.test((e as Error).message)) throw Object.assign(new Error(`${w.host} runs an older version of Daedalus that can't hand out files. Update it first (Fleet → Versions).`), { status: 409 });
      throw e;
    }
  };
  // the size is only known with the first answer, so that one already brings the beginning of what is asked for
  const said = /^bytes=(\d{1,15})-(\d{0,15})$/.exec((o.range ?? "").trim());
  const start = said ? Number(said[1]) : 0;
  const first = await ask(start, o.ifNone ? 0 : said?.[2] ? Math.min(MAX_PIECE, Math.max(0, Number(said[2]) - start + 1)) : MAX_PIECE);
  const { size, at, media } = first;
  const state = stateOf(first);
  // the rest of a file is only the rest while it is the same file (an address with the time says it in another way: both are heard)
  const same = !o.ifRange || o.ifRange.trim() === state || o.ifRange.trim() === new Date(at).toUTCString();
  const part = same ? partAsked(o.range, size) : null;
  const name = first.path.split("/").pop() || "file";
  const shown = media && !o.save;
  const headers: Record<string, string> = {
    // anything a browser can't play or show is only ever saved: a page of a project must not run as a page of Daedalus
    "Content-Type": shown ? media.type : "application/octet-stream",
    "Content-Disposition": shown ? savedAs(name).replace(/^attachment/, "inline") : savedAs(name),
    "Accept-Ranges": "bytes",
    ETag: state,
    "Last-Modified": new Date(at).toUTCString(),
    "Cache-Control": o.v === String(at) ? "private, max-age=86400" : "private, no-cache",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
  if (hasState(o.ifNone, state)) return new Response(null, { status: 304, headers });
  if (part === "none") return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${size}` } });
  const [from, to] = part ? [part.from, part.to] : [0, size - 1];
  const answer = { status: part ? 206 : 200, headers: { ...headers, "Content-Length": String(to - from + 1), ...(part ? { "Content-Range": `bytes ${from}-${to}/${size}` } : {}) } };
  if (!size) return new Response(null, answer);
  let next = from;
  let have: Piece | null = first.from === from && first.data ? first : null;
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(c) {
        try {
          const p = have ?? (await ask(next, Math.min(MAX_PIECE, to - next + 1)));
          have = null;
          if (p.size !== size || p.at !== at) throw new Error("The file was changed while it was being read.");
          const data = Buffer.from(p.data, "base64").subarray(0, to - next + 1);
          if (!data.length) throw new Error("The file ended early.");
          c.enqueue(new Uint8Array(data));
          next += data.length;
          if (next > to) c.close();
        } catch (e) {
          c.error(e);
        }
      },
    },
    { highWaterMark: 0 },
  );
  return new Response(body, answer);
}
