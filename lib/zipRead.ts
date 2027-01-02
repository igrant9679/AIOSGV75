import fs from "fs/promises";
import { createReadStream, createWriteStream } from "fs";
import path from "path";
import { Transform } from "stream";
import { pipeline } from "stream/promises";
import zlib from "zlib";

/**
 * Rule 374: single files out of a zip, by their exact names. The unpacking program of Windows takes patterns, whose `*` also fits a slash (so more
 * left the zip than was meant), ends with an error when one name has a sign its code page lacks, and says nothing when a file is damaged.
 * Nothing is unpacked but what is asked for; a file counts only when its length and its checksum are right. scripts/test-zip-read.mjs.
 */
export interface ZipEntry {
  name: string;
  /** 0 = as it is, 8 = deflated; anything else can't be read here */
  method: number;
  packed: number;
  size: number;
  crc: number;
  /** where its own header begins */
  at: number;
}

const TOP = 0x02014b50;
const END = 0x06054b50;
const LOCAL = 0x04034b50;
/** names of a million files; more than that is no chat export */
const DIRECTORY_MOST = 256 * 1024 * 1024;

async function part(h: fs.FileHandle, at: number, length: number): Promise<Buffer | null> {
  const b = Buffer.alloc(length);
  const { bytesRead } = await h.read(b, 0, length, at);
  return bytesRead === length ? b : null;
}

/** What a zip says it holds, without its folders. Null: no whole zip (still being written, cut off, something else). */
export async function zipEntries(file: string): Promise<ZipEntry[] | null> {
  const h = await fs.open(file, "r").catch(() => null);
  if (!h) return null;
  try {
    const { size } = await h.stat();
    const tail = size >= 22 ? await part(h, Math.max(0, size - 65_557), Math.min(size, 65_557)) : null;
    let end = tail ? tail.length - 22 : -1;
    while (end >= 0 && tail!.readUInt32LE(end) !== END) end--;
    if (!tail || end < 0) return null;
    let length = tail.readUInt32LE(end + 12);
    let at = tail.readUInt32LE(end + 16);
    if (at === 0xffffffff || length === 0xffffffff || tail.readUInt16LE(end + 10) === 0xffff) {
      // more than 4 GB or 65,535 files: the real figures stand in a record of their own
      if (end < 20 || tail.readUInt32LE(end - 20) !== 0x07064b50) return null;
      const big = await part(h, Number(tail.readBigUInt64LE(end - 12)), 56);
      if (!big || big.readUInt32LE(0) !== 0x06064b50) return null;
      length = Number(big.readBigUInt64LE(40));
      at = Number(big.readBigUInt64LE(48));
    }
    if (length > DIRECTORY_MOST || at + length > size) return null;
    const dir = await part(h, at, length);
    if (!dir) return null;
    const out: ZipEntry[] = [];
    let i = 0;
    while (i + 46 <= dir.length && dir.readUInt32LE(i) === TOP) {
      const [nameLong, extraLong, noteLong] = [dir.readUInt16LE(i + 28), dir.readUInt16LE(i + 30), dir.readUInt16LE(i + 32)];
      const e: ZipEntry = { name: dir.toString("utf8", i + 46, i + 46 + nameLong), method: dir.readUInt16LE(i + 10), packed: dir.readUInt32LE(i + 20), size: dir.readUInt32LE(i + 24), crc: dir.readUInt32LE(i + 16), at: dir.readUInt32LE(i + 42) };
      const locked = (dir.readUInt16LE(i + 8) & 1) === 1;
      for (let x = i + 46 + nameLong, stop = x + extraLong; x + 4 <= stop && stop <= dir.length; x += 4 + dir.readUInt16LE(x + 2)) {
        if (dir.readUInt16LE(x) !== 1) continue;
        let y = x + 4;
        const last = Math.min(stop, y + dir.readUInt16LE(x + 2));
        for (const k of ["size", "packed", "at"] as const) {
          if (e[k] !== 0xffffffff || y + 8 > last) continue;
          e[k] = Number(dir.readBigUInt64LE(y));
          y += 8;
        }
      }
      if (!locked && nameLong && !/[\\/]$/.test(e.name)) out.push(e);
      i += 46 + nameLong + extraLong + noteLong;
    }
    return i === dir.length ? out : null; // a list that breaks off says nothing about what stood in the rest of it
  } catch {
    return null; // figures that lead nowhere
  } finally {
    await h.close().catch(() => {});
  }
}

/** The packed bytes of one file, and what unpacks them. */
async function open(file: string, e: ZipEntry) {
  if (e.method !== 0 && e.method !== 8) throw new Error(`${e.name}: packed in a way that can't be read here.`);
  const h = await fs.open(file, "r");
  const head = await part(h, e.at, 30).finally(() => h.close());
  if (!head || head.readUInt32LE(0) !== LOCAL) throw new Error(`${e.name}: the zip is damaged.`);
  const from = e.at + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  const steps = e.method === 8 ? [zlib.createInflateRaw()] : [];
  return { from: e.packed ? createReadStream(file, { start: from, end: from + e.packed - 1 }) : null, steps };
}

/** How a file begins, as text: enough to see what it is, before anything of it is kept. */
export async function zipStart(file: string, e: ZipEntry, most = 65_536): Promise<string> {
  const { from, steps } = await open(file, e);
  if (!from) return "";
  const got: Buffer[] = [];
  let n = 0;
  const last = steps.length ? from.pipe(steps[0]) : from;
  from.on("error", (x) => last.destroy(x));
  try {
    for await (const b of last) {
      got.push(b as Buffer);
      if ((n += (b as Buffer).length) >= most) break;
    }
  } finally {
    from.destroy();
    last.destroy();
  }
  return Buffer.concat(got).subarray(0, most).toString("utf8");
}

/** One file to `out`, whole or not at all. (Into a folder nobody reads yet: a part of it stands there while it is written.) */
export async function zipTake(file: string, e: ZipEntry, out: string): Promise<void> {
  await fs.mkdir(path.dirname(out), { recursive: true });
  const { from, steps } = await open(file, e);
  let n = 0;
  let crc = 0;
  const count = new Transform({
    transform(b: Buffer, _enc, done) {
      n += b.length;
      crc = zlib.crc32(b, crc);
      done(n > e.size ? new Error(`${e.name}: longer than the zip says.`) : null, b);
    },
  });
  try {
    if (!from) await fs.writeFile(out, "");
    else await pipeline([from, ...steps, count, createWriteStream(out)]);
    if (n !== e.size || crc !== e.crc) throw new Error(`${e.name}: the zip is damaged.`);
  } catch (x) {
    await fs.rm(out, { force: true }).catch(() => {});
    throw x;
  }
}
