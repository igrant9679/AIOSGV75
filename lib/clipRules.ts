import { pictureType } from "./fileLinkRules";

/**
 * Rule 366: what a session made can be played, looked at and downloaded where you are: a clip, a sound, a PDF, a picture of any size.
 * Pure, tested by scripts/test-clips.mjs.
 *
 * A browser asks for a clip in parts ("bytes=1048576-"), and an iPhone plays none at all from a server that doesn't answer with just that part.
 */
export interface Media {
  kind: "video" | "audio" | "pdf" | "picture";
  /** what the browser is told it is */
  type: string;
}

/** What a browser can play or show, by how the file begins and never by its name. */
export function mediaOf(head: Uint8Array): Media | null {
  const picture = pictureType(head);
  if (picture) return { kind: "picture", type: picture };
  const says = (at: number, words: string) => [...words].every((c, i) => head[at + i] === c.charCodeAt(0));
  // "ID3 tags explained" is a text about a sound, not a sound: these five all have a byte 0 near the beginning, and no text has one
  const signed = (at: number, words: string) => says(at, words) && head.subarray(0, 64).includes(0);
  const holds = (words: string, within: number) => {
    for (let i = 0; i < Math.min(within, head.length - words.length); i++) if (says(i, words)) return true;
    return false;
  };
  if (says(0, "%PDF-")) return { kind: "pdf", type: "application/pdf" };
  if (signed(4, "ftyp")) {
    if (says(8, "M4A ") || says(8, "M4B ")) return { kind: "audio", type: "audio/mp4" };
    if (says(8, "avif")) return { kind: "picture", type: "image/avif" };
    // an iPhone's photo: most browsers can't show it
    if (["heic", "heix", "hevc", "heif", "mif1", "msf1"].some((b) => says(8, b))) return null;
    // a .mov holds the same kind of clip, and under its own name Firefox and Chrome would refuse it
    return { kind: "video", type: "video/mp4" };
  }
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return { kind: "video", type: holds("webm", 80) ? "video/webm" : "video/x-matroska" };
  if (signed(0, "OggS")) return holds("theora", 200) ? { kind: "video", type: "video/ogg" } : { kind: "audio", type: "audio/ogg" };
  if (signed(0, "RIFF") && says(8, "WAVE")) return { kind: "audio", type: "audio/wav" };
  if (signed(0, "fLaC")) return { kind: "audio", type: "audio/flac" };
  // the sign an MP3 without a title begins with; a text file in UTF-16 begins with FF FE, which is not one
  if (signed(0, "ID3") || (head[0] === 0xff && [0xfb, 0xfa, 0xf3, 0xf2].includes(head[1]) && head[2] >> 4 !== 15 && ((head[2] >> 2) & 3) !== 3)) return { kind: "audio", type: "audio/mpeg" };
  return null;
}

/** The part of a file a browser asks for, both ends included. Null: all of it. "none": a part that isn't there. */
export function partAsked(range: string | null | undefined, size: number): { from: number; to: number } | "none" | null {
  const m = /^bytes=(\d{0,15})-(\d{0,15})$/.exec((range ?? "").trim());
  if (!m || (!m[1] && !m[2])) return null; // none asked for, or several at once: all of it is a right answer too
  if (!m[1]) {
    const last = Number(m[2]);
    return !last || !size ? "none" : { from: Math.max(0, size - last), to: size - 1 };
  }
  const [from, to] = [Number(m[1]), m[2] ? Number(m[2]) : size - 1];
  if (from >= size) return "none";
  return to < from ? null : { from, to: Math.min(to, size - 1) };
}

/**
 * Which state of a file an answer holds. A player that jumps, and a download that goes on after a break, say which one they have (`If-Range`): after a
 * change they get all of the new file, never the rest of another one. `If-None-Match`: the browser has it already.
 */
export const stateOf = (f: { at: number; size: number }): string => `"${f.at.toString(36)}-${f.size.toString(36)}"`;
export const hasState = (said: string | null | undefined, state: string): boolean => (said ?? "").split(",").some((x) => x.trim().replace(/^W\//, "") === state);

/** The name a file is saved under: as it is, and once more in plain letters for an old browser. */
export function savedAs(name: string): string {
  const plain = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "'");
  const whole = encodeURIComponent(name.replace(/[\r\n]/g, " ")).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${plain}"; filename*=UTF-8''${whole}`;
}

/** A text file's words. PowerShell writes its own logs in UTF-16, which looks like no text at all to anyone who doesn't expect it. */
export function textOf(buf: Uint8Array): string | null {
  const utf16 = buf[0] === 0xff && buf[1] === 0xfe ? "utf-16le" : buf[0] === 0xfe && buf[1] === 0xff ? "utf-16be" : null;
  if (utf16) return new TextDecoder(utf16).decode(buf.subarray(0, buf.length - (buf.length % 2)));
  return buf.subarray(0, 8000).includes(0) ? null : new TextDecoder("utf-8", { ignoreBOM: true }).decode(buf);
}

/** The address a browser plays, shows or saves a file from. `at`: when the file was last changed, where that is known: then the browser may keep it. */
export const rawHref = (w: { host?: string; folder: string; path: string; at?: number; save?: boolean }): string =>
  `/api/code/raw?${new URLSearchParams({ folder: w.folder, path: w.path, ...(w.host ? { host: w.host } : {}), ...(w.at ? { v: String(w.at) } : {}), ...(w.save ? { save: "1" } : {}) })}`;

/**
 * The same address once more, as one of its own: a browser that shows a picture anywhere on a page uses it again for the same address without asking,
 * however often the file was written since. The first one keeps the plain address.
 */
export const againAt = (address: string, nth: number): string => (nth > 1 ? `${address}&n=${nth}` : address);

/** A file whose name says that a browser can show it in the middle of a text. (Whether it really is one, `mediaOf` says.) */
export const namesPicture = (file: string): boolean => /\.(?:png|jpe?g|gif|webp|avif)$/i.test(file);
