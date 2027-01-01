// Rule 366: a clip, a sound, a PDF, a picture or any other file a session made: played, looked at and downloaded, in the parts a browser asks for.
// Run: node --experimental-transform-types scripts/test-clips.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ME = fileURLToPath(import.meta.url);
const ROOT = path.join(path.dirname(ME), "..");
if (!process.env.CLIPS_TEST_DIR) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-clips-"));
  fs.mkdirSync(path.join(dir, "data"));
  fs.mkdirSync(path.join(dir, "home"));
  const env = { ...process.env, CLIPS_TEST_DIR: dir, USERPROFILE: path.join(dir, "home"), HOME: path.join(dir, "home"), VAULT_DIR: path.join(dir, "vault") };
  for (const k of ["HERMES_HOME", "HERMES_CONFIG", "CODEX_HOME"]) delete env[k];
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", ME], { cwd: dir, stdio: "inherit", env });
  for (let i = 0; i < 20; i++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      break;
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    }
  }
  process.exit(r.status ?? 1);
}

// another machine: it answers from the same disk, through the door other machines are given
const lib = (f) => pathToFileURL(path.join(ROOT, "lib", f)).href;
const stubs = {
  "./peer": `
    export class PeerUnavailable extends Error {}
    export const explainUnreachable = async (h, why) => h + " is off (" + why + ")";
    export const peerFetch = async (host, p) => {
      globalThis.__asked.push(p);
      if (host === "OFF") throw new PeerUnavailable("no answer");
      if (host === "OLD") throw Object.assign(new Error("unknown op"), { peerAnswered: true, peerStatus: 400 });
      const q = new URL(p, "http://x").searchParams;
      const api = await import(${JSON.stringify(lib("codeApi.ts"))});
      return JSON.parse(JSON.stringify(await api.codeRead(q.get("op"), { folder: q.get("folder"), path: q.get("path"), from: q.get("from"), length: q.get("length") }, true)));
    };`,
};
registerHooks({
  resolve: (s, c, next) => (s in stubs ? { url: `stub:${s}`, shortCircuit: true } : next(s.startsWith("@/") ? `${pathToFileURL(path.join(ROOT, s.slice(2))).href}.ts` : /^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)),
  load: (u, c, next) => (u.startsWith("stub:") ? { format: "module", source: stubs[u.slice(5)], shortCircuit: true } : next(u, c)),
});
globalThis.__asked = [];
const R = await import(lib("clipRules.ts"));
let n = 0;
const test = async (name, fn) => (await fn(), n++, console.log(`ok ${n} - ${name}`));
const bytes = (...x) => Buffer.concat(x.map((p) => (typeof p === "string" ? Buffer.from(p, "latin1") : Buffer.from(p))));

await test("what a browser can play or show, by how a file begins", () => {
  const kind = (b) => { const m = R.mediaOf(b); return m && `${m.kind} ${m.type}`; };
  for (const [b, is] of [
    [bytes([0, 0, 0, 0x20], "ftypisom", [0, 0, 2, 0]), "video video/mp4"],
    [bytes([0, 0, 0, 0x14], "ftypqt  "), "video video/mp4"],
    [bytes([0, 0, 0, 0x20], "ftypM4A "), "audio audio/mp4"],
    [bytes([0, 0, 0, 0x20], "ftypavif"), "picture image/avif"],
    [bytes([0, 0, 0, 0x20], "ftypheic"), null],
    [bytes([0x1a, 0x45, 0xdf, 0xa3], "....B....webm...."), "video video/webm"],
    [bytes([0x1a, 0x45, 0xdf, 0xa3], "....B....matroska...."), "video video/x-matroska"],
    [bytes("OggS", Buffer.alloc(24), "OpusHead....."), "audio audio/ogg"],
    [bytes("OggS", Buffer.alloc(24), "\x80theora....."), "video video/ogg"],
    [bytes("RIFF", [36, 1, 0, 0], "WAVEfmt "), "audio audio/wav"],
    [bytes("RIFF....WEBPVP8 "), "picture image/webp"],
    [bytes("RIFF....AVI LIST"), null],
    [bytes("fLaC", [0, 0, 0, 34]), "audio audio/flac"],
    // words about a sound are no sound
    [bytes("ID3 tags explained\n"), null],
    [bytes("ID3,name,price\n"), null],
    [bytes("The ftyp box comes first"), null],
    [bytes("OggS is how a page begins"), null],
    [bytes("fLaC, the sign"), null],
    [bytes("ID3", [4, 0, 0]), "audio audio/mpeg"],
    [bytes([0xff, 0xfb, 0x90, 0x64]), "audio audio/mpeg"],
    [bytes([0x89], "PNG\r\n\x1a\n"), "picture image/png"],
    [bytes([0xff, 0xd8, 0xff, 0xe0]), "picture image/jpeg"],
    [bytes("%PDF-1.7\n"), "pdf application/pdf"],
    [bytes("PK\x03\x04"), null],
    [bytes("# Prices\n"), null],
    [bytes("<html>ftyp"), null],
    [bytes([0xff, 0xfe], "P\0r\0"), null],
    [bytes([0xff, 0xfb, 0xf0, 0]), null],
    [bytes("%PD"), null],
    [Buffer.alloc(0), null],
  ]) assert.equal(kind(b), is, b.toString("latin1").slice(0, 24));
});

await test("which state of a file somebody has, and the same picture once more", () => {
  const state = R.stateOf({ at: 1_800_000_000_123, size: 4096 });
  assert.match(state, /^"[0-9a-z]+-[0-9a-z]+"$/);
  for (const said of [state, `W/${state}`, `"x", ${state}`]) assert.ok(R.hasState(said, state), said);
  for (const said of [null, undefined, "", '"x"', state.slice(1, -1)]) assert.ok(!R.hasState(said, state), String(said));
  assert.notEqual(state, R.stateOf({ at: 1_800_000_000_123, size: 4097 }));
  assert.notEqual(state, R.stateOf({ at: 1_800_000_000_124, size: 4096 }));
  assert.deepEqual([1, 2, 3].map((n) => R.againAt("/api/code/raw?path=a.png", n)), ["/api/code/raw?path=a.png", "/api/code/raw?path=a.png&n=2", "/api/code/raw?path=a.png&n=3"]);
});

await test("the part a browser asks for", () => {
  const part = (r, size = 1000) => { const p = R.partAsked(r, size); return p && typeof p === "object" ? [p.from, p.to] : p; };
  assert.deepEqual(part("bytes=0-1"), [0, 1], "an iPhone asks this first");
  assert.deepEqual(part("bytes=0-"), [0, 999]);
  assert.deepEqual(part("bytes=500-"), [500, 999]);
  assert.deepEqual(part("bytes=500-99999"), [500, 999]);
  assert.deepEqual(part("bytes=-100"), [900, 999]);
  assert.deepEqual(part("bytes=-5000"), [0, 999]);
  for (const all of [null, undefined, "", "bytes=", "bytes=-", "bytes=9-2", "bytes=0-1,5-9", "lines=1-2", "bytes=a-b"]) assert.equal(part(all), null, String(all));
  for (const gone of ["bytes=1000-", "bytes=5000-6000", "bytes=-0"]) assert.equal(part(gone), "none", gone);
  assert.equal(part("bytes=0-", 0), "none");
});

await test("a name to save it under, and a text written in UTF-16", () => {
  assert.equal(R.savedAs("plan b.zip"), `attachment; filename="plan b.zip"; filename*=UTF-8''plan%20b.zip`);
  assert.equal(R.savedAs("Übersicht (1)'s.pdf"), `attachment; filename="_bersicht (1)'s.pdf"; filename*=UTF-8''%C3%9Cbersicht%20%281%29%27s.pdf`);
  assert.ok(!/[\r\n]/.test(R.savedAs('a"b\r\nSet-Cookie: x.txt')) && !/filename="[^"]*"[^;]/.test(R.savedAs('a"b.txt')));
  const words = "Prices — till é\r\n";
  assert.equal(R.textOf(Buffer.from(words)), words);
  assert.equal(R.textOf(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(words, "utf16le")])), words);
  assert.equal(R.textOf(Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(words, "utf16le").swap16()])), words);
  assert.equal(R.textOf(Buffer.from([0xff, 0xfe, 65, 0, 66])), "A", "cut in the middle of a letter");
  assert.equal(R.textOf(Buffer.from("PK\x03\x04\0\0")), null);
  assert.equal(R.textOf(Buffer.alloc(0)), "");
});

// ─── for real: a project, its files, and the answers a browser gets ───
const shop = path.join(process.cwd(), "work", "shop");
fs.mkdirSync(path.join(shop, "clips"), { recursive: true });
fs.writeFileSync("data/project-folders.json", JSON.stringify({ folders: [{ path: shop, name: "shop", createdAt: 1, kind: "empty" }] }));
const clip = Buffer.concat([bytes([0, 0, 0, 0x20], "ftypisom"), crypto.randomBytes(3 * 1024 * 1024 + 777)]);
const put = (f, b) => fs.writeFileSync(path.join(shop, f), b);
put("clips/opening day.mp4", clip);
put("till.zip", bytes("PK\x03\x04", crypto.randomBytes(5000)));
put("page.html", "<script>alert(1)</script>");
put("empty.bin", "");
put(".env", "KEY=1");
put("server.pem", "-----");
put("build.log", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("Built in 4 s\r\n", "utf16le")]));
put("menu.pdf", "%PDF-1.4\n1 0 obj\n");
put("big.png", Buffer.concat([bytes([0x89], "PNG\r\n\x1a\n"), Buffer.alloc(5 * 1024 * 1024)]));
put("small.png", bytes([0x89], "PNG\r\n\x1a\n...."));
fs.writeFileSync(path.join(process.cwd(), "work", "beside.txt"), "not of the project");
const { rawFile } = await import(lib("rawFile.ts"));
const ops = await import(lib("codeOps.ts"));
const get = async (file, o = {}, host) => {
  const r = await rawFile({ folder: shop, path: file, host }, o);
  return { status: r.status, h: (k) => r.headers.get(k), body: Buffer.from(await r.arrayBuffer()) };
};

await test("what the Workbench is told about a file", async () => {
  const f = async (p) => { const { path: _, size, at, ...x } = await ops.codeFile(shop, p); assert.ok(x.hidden ? at === undefined : Number.isInteger(at), p); return x; };
  assert.deepEqual(await f("clips/opening day.mp4"), { media: { kind: "video", type: "video/mp4" }, binary: true });
  assert.deepEqual(await f("menu.pdf"), { media: { kind: "pdf", type: "application/pdf" }, binary: true }, "a PDF without a zero in it was shown as text");
  assert.deepEqual(await f("till.zip"), { binary: true });
  assert.deepEqual(await f("big.png"), { media: { kind: "picture", type: "image/png" }, binary: true, bigPicture: true });
  assert.match((await f("small.png")).image, /^data:image\/png;base64,/);
  assert.deepEqual(await f("build.log"), { text: "Built in 4 s\r\n" });
  assert.deepEqual(await f("page.html"), { text: "<script>alert(1)</script>" });
  for (const k of [".env", "server.pem"]) assert.match((await f(k)).hidden, /looks like/);
});

for (const host of [undefined, "PC2"]) {
  await test(`${host ? "from another machine" : "from this one"}: all of it, and any part of it, byte for byte`, async () => {
    const all = await get("clips/opening day.mp4", {}, host);
    assert.deepEqual([all.status, all.h("content-type"), all.h("accept-ranges"), all.h("content-length"), all.h("content-range")], [200, "video/mp4", "bytes", String(clip.length), null]);
    assert.ok(all.body.equals(clip), "the whole clip");
    assert.match(all.h("content-disposition"), /^inline; filename="opening day\.mp4"/);
    const size = clip.length;
    for (const [range, from, to] of [["bytes=0-1", 0, 1], ["bytes=0-", 0, size - 1], [`bytes=${size - 10}-`, size - 10, size - 1], ["bytes=-7", size - 7, size - 1], ["bytes=1048575-1048577", 1048575, 1048577], ["bytes=1000-2200000", 1000, 2200000]]) {
      const r = await get("clips/opening day.mp4", { range }, host);
      assert.deepEqual([r.status, r.h("content-range"), r.h("content-length")], [206, `bytes ${from}-${to}/${size}`, String(to - from + 1)], range);
      assert.ok(r.body.equals(clip.subarray(from, to + 1)), range);
    }
    const past = await get("clips/opening day.mp4", { range: `bytes=${size}-` }, host);
    assert.deepEqual([past.status, past.h("content-range"), past.body.length], [416, `bytes */${size}`, 0]);
  });
}

await test("a player that jumps, and a download that goes on, never get the rest of another file", async () => {
  put("clips/short.mp4", bytes([0, 0, 0, 0x20], "ftypisom", "first version"));
  const one = await get("clips/short.mp4", { range: "bytes=0-9" });
  const [state, when] = [one.h("etag"), one.h("last-modified")];
  for (const ifRange of [state, when]) assert.deepEqual([(await get("clips/short.mp4", { range: "bytes=12-", ifRange })).status, (await get("clips/short.mp4", { range: "bytes=12-", ifRange })).body.toString()], [206, "first version"]);
  const kept = await get("clips/short.mp4", { ifNone: state });
  assert.deepEqual([kept.status, kept.body.length, kept.h("etag")], [304, 0, state], "the browser has it already");
  put("clips/short.mp4", bytes([0, 0, 0, 0x20], "ftypisom", "newer version"));
  fs.utimesSync(path.join(shop, "clips/short.mp4"), new Date(), new Date(Date.now() + 5_000));
  for (const ifRange of [state, when]) {
    const r = await get("clips/short.mp4", { range: "bytes=12-", ifRange });
    assert.deepEqual([r.status, r.h("content-range"), r.body.subarray(12).toString()], [200, null, "newer version"], "all of the new one");
  }
  const now = await get("clips/short.mp4", { ifNone: state });
  assert.deepEqual([now.status, now.body.subarray(12).toString()], [200, "newer version"]);
});

await test("anything else is only saved, never run as a page of Daedalus", async () => {
  for (const f of ["page.html", "till.zip"]) {
    const r = await get(f);
    assert.deepEqual([r.status, r.h("content-type"), r.h("x-content-type-options")], [200, "application/octet-stream", "nosniff"], f);
    assert.match(r.h("content-disposition"), /^attachment; /, f);
  }
  const saved = await get("menu.pdf", { save: true });
  assert.match(saved.h("content-disposition"), /^attachment; filename="menu\.pdf"/);
  const none = await get("empty.bin", { save: true });
  assert.deepEqual([none.status, none.h("content-length"), none.body.length], [200, "0", 0]);
  const now = (await ops.codeFile(shop, "menu.pdf")).at;
  assert.match((await get("menu.pdf", { v: String(now) })).h("cache-control"), /max-age=86400/);
  assert.match((await get("menu.pdf", { v: "1" })).h("cache-control"), /no-cache/, "an older address is never kept for the newer file");
});

await test("never a key file, nor anything beside the project", async () => {
  for (const host of [undefined, "PC2"]) {
    for (const f of [".env", "server.pem"]) await assert.rejects(get(f, { save: true }, host), /looks like/, f);
    await assert.rejects(get("../beside.txt", {}, host), /outside the project/);
    await assert.rejects(get("clips", {}, host), /isn't in the project/);
    await assert.rejects(get("gone.mp4", {}, host), /isn't in the project/);
  }
  await assert.rejects(rawFile({ folder: path.join(process.cwd(), "work"), path: "beside.txt" }), /isn't one this machine's sessions use|sessions use/);
  await assert.rejects(get("menu.pdf", {}, "OLD"), /older version/);
  await assert.rejects(get("menu.pdf", {}, "OFF"), /OFF is off/);
});

await test("a picture in a session's words: shown from its own project, never fetched from the web by itself", async () => {
  for (const f of ["docs/door.png", "C:/work/shop/Door.JPG", "a b.webp", "x.avif", "x.jpeg", "x.gif"]) assert.ok(R.namesPicture(f), f);
  for (const f of ["door.svg", "clip.mp4", "png", "door.png.exe", "docs/"]) assert.ok(!R.namesPicture(f), f);
  assert.equal(R.rawHref({ folder: "C:\\work", path: "a b.png" }), "/api/code/raw?folder=C%3A%5Cwork&path=a+b.png", "how old it is isn't known there: the browser asks each time");
  assert.match((await get("menu.pdf")).h("cache-control"), /no-cache/);
  // an address in somebody else's words can carry out what stands in it: only the owner's own article loads pictures from the web
  const pages = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? pages(path.join(d, e.name)) : /\.tsx$/.test(e.name) ? [path.join(d, e.name)] : []));
  const loads = [...pages(path.join(ROOT, "components")), ...pages(path.join(ROOT, "app"))].filter((f) => /<Markdown[^>]*\bwebPictures/.test(fs.readFileSync(f, "utf8"))).map((f) => path.basename(f));
  assert.deepEqual(loads, ["ContentSection.tsx"]);
  const own = [...pages(path.join(ROOT, "components")), ...pages(path.join(ROOT, "app"))].filter((f) => /from "react-markdown"/.test(fs.readFileSync(f, "utf8"))).map((f) => path.basename(f));
  assert.deepEqual(own, ["Markdown.tsx"], "every page's Markdown goes through the one that keeps to this");
});

await test("read only as fast as it is taken, and no further once nobody takes it", async () => {
  globalThis.__asked.length = 0;
  const r = await rawFile({ folder: shop, path: "clips/opening day.mp4", host: "PC2" });
  const reader = r.body.getReader();
  await reader.read();
  await new Promise((ok) => setTimeout(ok, 60));
  const before = globalThis.__asked.length;
  assert.ok(before <= 2, `${before} pieces asked for, one taken`);
  await reader.cancel();
  await new Promise((ok) => setTimeout(ok, 60));
  assert.equal(globalThis.__asked.length, before);
});

await test("a file that changes while it is read breaks off: never half the old one and half the new", async () => {
  const r = await rawFile({ folder: shop, path: "clips/opening day.mp4" });
  const reader = r.body.getReader();
  await reader.read();
  put("clips/opening day.mp4", Buffer.concat([clip, Buffer.from("more")]));
  await assert.rejects((async () => { while (!(await reader.read()).done); })(), /changed while/);
});
console.log(`clips: all ${n} tests pass`);
process.exit(0);
