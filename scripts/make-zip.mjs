import zlib from "node:zlib";

// For tests: a zip made byte by byte. Windows' own program crashes on some names that Google's zips hold.
/** `files`: [name, text, 0 = as it is | 8 = deflated]; `big`: with the figures where more than 4 GB would put them */
export function makeZip(files, { big = false, note = "", flags = 0x800 } = {}) {
  const parts = [];
  const dirs = [];
  let at = 0;
  for (const [name, text, method = 8] of files) {
    const raw = Buffer.from(text);
    const data = method === 8 ? zlib.deflateRawSync(raw) : raw;
    const nm = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(nm.length, 26);
    local.writeUInt16LE(4, 28); // an extra field the directory doesn't have
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(flags, 8);
    c.writeUInt16LE(method, 10);
    c.writeUInt32LE(zlib.crc32(raw), 16);
    c.writeUInt16LE(nm.length, 28);
    const x = Buffer.alloc(big ? 28 : 0);
    if (big) {
      x.writeUInt16LE(1, 0);
      x.writeUInt16LE(24, 2);
      x.writeBigUInt64LE(BigInt(raw.length), 4);
      x.writeBigUInt64LE(BigInt(data.length), 12);
      x.writeBigUInt64LE(BigInt(at), 20);
    }
    c.writeUInt32LE(big ? 0xffffffff : data.length, 20);
    c.writeUInt32LE(big ? 0xffffffff : raw.length, 24);
    c.writeUInt16LE(x.length, 30);
    c.writeUInt32LE(big ? 0xffffffff : at, 42);
    parts.push(local, nm, Buffer.from([9, 9, 0, 0]), data);
    at += 30 + nm.length + 4 + data.length;
    dirs.push(Buffer.concat([c, nm, x]));
  }
  const d = Buffer.concat(dirs);
  const tail = [];
  if (big) {
    const r = Buffer.alloc(56);
    r.writeUInt32LE(0x06064b50, 0);
    r.writeBigUInt64LE(BigInt(d.length), 40);
    r.writeBigUInt64LE(BigInt(at), 48);
    const l = Buffer.alloc(20);
    l.writeUInt32LE(0x07064b50, 0);
    l.writeBigUInt64LE(BigInt(at + d.length), 8);
    tail.push(r, l);
  }
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0);
  e.writeUInt16LE(big ? 0xffff : files.length, 10);
  e.writeUInt32LE(big ? 0xffffffff : d.length, 12);
  e.writeUInt32LE(big ? 0xffffffff : at, 16);
  e.writeUInt16LE(Buffer.byteLength(note), 20);
  return Buffer.concat([...parts, d, ...tail, e, Buffer.from(note)]);
}
