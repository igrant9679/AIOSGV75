import { subscribe } from "node:diagnostics_channel";

/**
 * Rule 389: between two programs of ONE computer nothing is handed over in a piece of 64 KB or more.
 *
 * Measured on a PC with Windows 11: of answers over 64 KB written at once to 127.0.0.1, some never arrived. Windows sends
 * such a piece as one packet of that size, loses it, sends it again for 19 seconds (0.3 + 0.6 + … + 9.6) and then breaks
 * the connection off. A bare server with nothing of this app in it lost 16 of 23 that way; cut up, 26,000 in a row arrived. So the Inbox,
 * Work or Email page stood still for 19 seconds and then showed nothing, on that computer and on the phone that
 * looks through it. Which program or driver loses them isn't known; not making such packets works whoever it is.
 *
 * Every connection this server takes or makes writes through `inPieces`. Another computer's packets are small by
 * themselves: those connections are left alone, so that a build goes over in one go. What another program (Ollama, Hermes)
 * sends to this app is that program's to cut.
 */
export const PIECE = 32 * 1024;

type Done = (e?: Error | null) => void;
type Chunk = { chunk: Uint8Array | string; encoding?: BufferEncoding };
/** the two doors of a Node stream everything written goes through (documented for who builds a stream), one call at a time */
export interface Writes {
  remoteAddress?: string;
  _write(data: Uint8Array | string, encoding: BufferEncoding | "buffer", done: Done): void;
  _writev?(list: Chunk[], done: Done): void;
}

/** An address of this computer itself: 127.x.x.x, ::1, or the first written the long way. */
export const isHere = (address?: string): boolean => !!address && (address === "::1" || /^(?:::ffff:)?127\./i.test(address));

const bytes = (c: Uint8Array | string, e?: BufferEncoding | "buffer"): Uint8Array => (typeof c === "string" ? Buffer.from(c, e === "buffer" ? undefined : e) : c);

/**
 * From now on `socket` writes at most PIECE bytes at a time when the other end is this computer, the next piece when Node says that the
 * last one is out. Who writes to it notices nothing: `done` comes once, after the last piece or with the first error.
 */
export function inPieces(socket: Writes): void {
  const write = socket._write.bind(socket);
  const writev = socket._writev?.bind(socket);
  const all = (b: Uint8Array, done: Done) => {
    let at = 0;
    const step = () => {
      // a loop where Node says "out" at once, so that a long film doesn't pile up calls
      for (let more = true; more; ) {
        more = false;
        let now = true;
        // who is at the other end is known once the connection stands: a first piece written before that waits in Node
        const size = at > 0 && !isHere(socket.remoteAddress) ? b.length : PIECE;
        const piece = b.subarray(at, at + size);
        at += piece.length;
        write(piece, "buffer", (e) => {
          if (e || at >= b.length) return done(e);
          if (now) more = true;
          else step();
        });
        now = false;
      }
    };
    step();
  };
  const away = () => !!socket.remoteAddress && !isHere(socket.remoteAddress);
  socket._write = (data, encoding, done) => {
    if (away()) return write(data, encoding, done);
    const b = bytes(data, encoding);
    return b.length <= PIECE ? write(data, encoding, done) : all(b, done);
  };
  if (writev)
    socket._writev = (list, done) => {
      if (away()) return writev(list, done);
      const parts = list.map((x) => bytes(x.chunk, x.encoding));
      return parts.reduce((n, p) => n + p.length, 0) <= PIECE ? writev(list, done) : all(Buffer.concat(parts), done);
    };
}

/** Once per process, before the first connection: Node tells of every connection a server takes and of every one this app opens. */
export function startSmallPieces(): void {
  const g = globalThis as { __mcSmallPieces?: boolean };
  if (g.__mcSmallPieces) return;
  g.__mcSmallPieces = true;
  const each = (m: unknown) => {
    const s = (m as { socket?: Writes }).socket;
    if (s && typeof s._write === "function") inPieces(s);
  };
  subscribe("net.server.socket", each);
  subscribe("net.client.socket", each);
}
