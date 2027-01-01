import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

// The machine's own end of the web front (lib/webFront.ts), for real: the real front, the real relay, and a small server in
// place of the app. Rule 266: a list leaves the machine packed, and arrives as it was. Run: node --experimental-strip-types scripts/test-front-relay.mjs
const ME = fileURLToPath(import.meta.url);
const ROOT = path.join(path.dirname(ME), "..");
if (!process.env.FRONTRELAY_TEST_DIR) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-frontrelay-"));
  fs.mkdirSync(path.join(dir, "data"));
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", ME], { cwd: dir, stdio: "inherit", env: { ...process.env, FRONTRELAY_TEST_DIR: dir } });
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(r.status ?? 1);
}
const stubs = {
  "./cluster": `export const readConfig = async () => ({ label: "PC-1" }); export const isMasterNow = async () => true; export const heartbeatNow = async () => null;`,
  "./environments": `export const envListForFront = async () => [];`,
  "./netSettings": `export const productName = () => "Test"; export const effectiveNetSettings = () => ({ networkName: "Test" });`,
  "./people": `export const readPeople = () => [];`,
  "./remoteLog": `export const logRemote = async () => {};`,
};
registerHooks({
  resolve: (s, c, next) => (s in stubs ? { url: `stub:${s}`, shortCircuit: true } : next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)),
  load: (u, c, next) => (u.startsWith("stub:") ? { format: "module", source: stubs[u.slice(5)], shortCircuit: true } : next(u, c)),
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// in place of the app
const big = JSON.stringify({ list: Array.from({ length: 9_000 }, (_, i) => ({ id: i, title: `Session ${i} é ✓`, state: "idle" })) });
// rule 366: a clip of 40 MB, handed out in the part that is asked for; `given`: how much of it the relay has taken
const CLIP = 40 * 1024 * 1024;
const clip = crypto.randomBytes(1024 * 1024);
let given = 0;
const app = http.createServer((q, r) => {
  if (q.url === "/api/clip" || q.url === "/api/clip-breaks") {
    const m = /^bytes=(\d+)-(\d*)$/.exec(q.headers.range ?? "");
    const [from, to] = m ? [Number(m[1]), m[2] ? Number(m[2]) : CLIP - 1] : [0, CLIP - 1];
    if (q.headers["if-none-match"] === '"a-1"') return void r.writeHead(304, { "accept-ranges": "bytes", etag: '"a-1"' }).end();
    r.writeHead(m ? 206 : 200, { "content-type": "video/mp4", "accept-ranges": "bytes", etag: '"a-1"', "last-modified": `asked ${q.headers["if-range"] ?? "without"}`, "content-length": to - from + 1, ...(m ? { "content-range": `bytes ${from}-${to}/${CLIP}` } : {}) });
    let at = from;
    const more = () => {
      if (q.url === "/api/clip-breaks" && at > 2_000_000) return void r.destroy();
      if (at > to) return void r.end();
      const part = clip.subarray(at % clip.length, Math.min(clip.length, (at % clip.length) + to - at + 1));
      at += part.length;
      r.write(part, () => ((given += part.length), setImmediate(more)));
    };
    return more();
  }
  if (q.url === "/api/big") return void r.writeHead(200, { "content-type": "application/json" }).end(big);
  if (q.url === "/api/none") return void r.writeHead(500, { "content-type": "application/json" }).end();
  if (q.url === "/api/words") return void r.writeHead(200, { "content-type": "text/plain" }).end("just words");
  if (q.url === "/api/breaks") {
    r.writeHead(200, { "content-type": "application/json" });
    r.write(big.slice(0, 100_000));
    return void setTimeout(() => r.destroy(), 100);
  }
  r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ url: q.url }));
});
await new Promise((r) => app.listen(0, "127.0.0.1", r));
process.env.PORT = String(app.address().port);

const KEY = crypto.randomBytes(24).toString("hex");
const SECRET = crypto.randomBytes(24).toString("hex");
const PORT = 19_000 + Math.floor(Math.random() * 900);
const front = spawn(process.execPath, [path.join(ROOT, "front", "server.mjs")], { env: { ...process.env, MC_RELAY_KEY: KEY, SESSION_SECRET: SECRET, PORT: String(PORT), FRONT_NO_NEXT: "1", PUBLIC_HOST: `127.0.0.1:${PORT}` }, stdio: ["ignore", "pipe", "pipe"] });
let log = "";
front.stdout.on("data", (d) => (log += d));
front.stderr.on("data", (d) => (log += d));
process.on("exit", () => front.kill());
for (let i = 0; i < 80 && !log.includes("listening"); i++) await sleep(100);

// what travels between the machine and the front; `most`: how much stood in line to leave, at its longest
let wire = 0;
let most = 0;
let machine = null;
const RealWS = globalThis.WebSocket;
globalThis.WebSocket = class extends RealWS {
  send(x) {
    wire += String(x).length;
    super.send(x);
    machine = this;
    most = Math.max(most, this.bufferedAmount);
  }
};
// the line out of the house: as fast as it goes, or `slow` bytes a second
let slow = 0;
const lineOut = net.createServer((a) => {
  const b = net.connect(PORT, "127.0.0.1");
  for (const [x, y] of [[a, b], [b, a]]) x.setNoDelay(true).on("error", () => y.destroy()).on("close", () => y.destroy());
  b.pipe(a);
  a.on("data", (d) => {
    b.write(d);
    if (slow) a.pause(), setTimeout(() => a.resume(), (d.length / slow) * 1000);
  });
});
await new Promise((r) => lineOut.listen(0, "127.0.0.1", r));
fs.writeFileSync("data/web-front.json", JSON.stringify({ url: `http://127.0.0.1:${lineOut.address().port}`, key: KEY, mode: "full", passkeys: [] }));
const wf = await import(new URL(`file:///${path.join(ROOT, "lib", "webFront.ts").replace(/\\/g, "/")}`).href);
wf.startWebFront();
for (let i = 0; i < 80 && !wf.frontLinked(); i++) await sleep(100);
assert.ok(wf.frontLinked(), log);
await sleep(200);

const body = Buffer.from(JSON.stringify({ exp: Date.now() + 3600e3 })).toString("base64url");
const cookie = `mcf=${body}.${crypto.createHmac("sha256", SECRET).update(body).digest("base64url")}`;
const get = (p, enc) =>
  new Promise((ok) => {
    const from = wire;
    http.get(`http://127.0.0.1:${PORT}${p}`, { headers: { cookie, ...(enc ? { "accept-encoding": enc } : {}) } }, (r) => {
      const parts = [];
      const end = (whole) => ok({ status: r.statusCode, enc: r.headers["content-encoding"] ?? null, body: Buffer.concat(parts), whole, wire: wire - from });
      r.on("data", (d) => parts.push(d)).on("end", () => end(true)).on("error", () => end(false));
    });
  });

const packed = await get("/api/big", "gzip, deflate, br");
assert.deepEqual([packed.status, packed.enc], [200, "gzip"]);
assert.equal(zlib.gunzipSync(packed.body).toString("utf8"), big, "arrives as it was");
const plain = await get("/api/big");
assert.deepEqual([plain.enc, plain.body.toString("utf8") === big], [null, true]);
assert.ok(packed.wire * 6 < plain.wire, `${packed.wire} instead of ${plain.wire} characters left the machine`);
console.log(`ok  a list leaves the machine packed and arrives as it was (${Math.round(packed.wire / 1024)} KB instead of ${Math.round(plain.wire / 1024)})`);

const words = await get("/api/words", "gzip");
assert.deepEqual([words.enc, words.body.toString()], [null, "just words"], "only JSON is packed");
const many = await Promise.all(Array.from({ length: 12 }, (_, i) => get(`/api/x?n=${i}`, "gzip")));
assert.deepEqual(many.map((r) => JSON.parse(zlib.gunzipSync(r.body).toString()).url), Array.from({ length: 12 }, (_, i) => `/api/x?n=${i}`));
const none = await get("/api/none", "gzip");
assert.deepEqual([none.status, none.body.length ? zlib.gunzipSync(none.body).length : 0], [500, 0]);
console.log("ok  small answers, errors, words and twelve at once");

const broke = await Promise.race([get("/api/breaks", "gzip"), sleep(8_000).then(() => null)]);
assert.ok(broke, "an answer that breaks off ends, it doesn't hang");
assert.throws(() => zlib.gunzipSync(broke.body), "and never looks complete");
assert.ok(wf.frontLinked(), "the connection stands");
assert.equal(zlib.gunzipSync((await get("/api/big", "gzip")).body).toString("utf8"), big);
console.log("ok  an answer that breaks off ends there, and the next one is whole");

// rule 366: a clip in parts, and no faster than it is watched
const part = (p, range) =>
  new Promise((ok) => http.get(`http://127.0.0.1:${PORT}${p}`, { headers: { cookie, "accept-encoding": "gzip", ...(range ? { range } : {}) } }, (r) => ok(r)));
const taken = async (r) => {
  const parts = [];
  try {
    for await (const d of r) parts.push(d);
    return Buffer.concat(parts);
  } catch {
    return null;
  }
};
const two = await part("/api/clip", "bytes=0-1");
assert.deepEqual([two.statusCode, two.headers["content-range"], two.headers["content-length"], two.headers["accept-ranges"], two.headers["content-encoding"]], [206, `bytes 0-1/${CLIP}`, "2", "bytes", undefined], "what an iPhone asks first");
assert.ok((await taken(two)).equals(clip.subarray(0, 2)));
const mid = await part("/api/clip", "bytes=1048570-3145739");
assert.ok((await taken(mid)).equals(Buffer.concat([clip.subarray(-6), clip, clip, clip.subarray(0, 12)])));
given = 0;
const whole = await part("/api/clip");
assert.deepEqual([whole.statusCode, whole.headers["content-length"]], [200, String(CLIP)]);
await sleep(1_500);
const paused = given;
await sleep(1_500);
assert.ok(given === paused && given < CLIP / 2, `${Math.round(given / 1048576)} of 40 MB left the machine while nobody took any`);
const all = await taken(whole);
assert.equal(all.length, CLIP);
for (let i = 0; i < 40; i++) assert.ok(all.subarray(i * clip.length, (i + 1) * clip.length).equals(clip), `megabyte ${i}`);
given = 0;
const left = await part("/api/clip");
left.destroy();
await sleep(800);
const gone = given;
await sleep(800);
assert.ok(given === gone && given < CLIP / 2, "nobody there any more: nothing more is read");
assert.equal(await taken(await part("/api/clip-breaks")), null, "a clip that breaks off is not taken for a whole one");
assert.ok(wf.frontLinked());
assert.equal((await get("/api/words")).body.toString(), "just words");
console.log(`ok  a clip in parts, whole, paused after ${Math.round(paused / 1048576)} of 40 MB, and broken off`);

// what a player or a download has already, and what it gets when the file is another one
const ask = (headers) => new Promise((ok) => http.get(`http://127.0.0.1:${PORT}/api/clip`, { headers: { cookie, ...headers } }, (r) => ok(r)));
const has = await ask({ "if-none-match": '"a-1"' });
assert.deepEqual([has.statusCode, has.headers.etag, (await taken(has)).length], [304, '"a-1"', 0]);
const on = await ask({ range: "bytes=5-6", "if-range": '"b-2"' });
assert.deepEqual([on.headers.etag, on.headers["last-modified"]], ['"a-1"', 'asked "b-2"'], "the machine hears which one they have");
await taken(on);
console.log("ok  which state of a file somebody has travels both ways");

// let go at once: both words reach a busy machine together, and the front says it only once
given = 0;
for (const t of ["req", "abort"]) machine.onmessage({ data: JSON.stringify({ t, id: "gone-at-once", method: "GET", path: "/api/clip" }) });
await sleep(700);
assert.ok(given < 2_000_000, `${Math.round(given / 1048576)} MB of a clip read for nobody`);

// a clip fills the line it has; everything else still goes out between its pieces
slow = 1_250_000; // 10 Mbit/s
most = 0;
const long = await part("/api/clip");
long.on("error", () => {});
long.resume();
await sleep(2_500);
const waits = [];
for (let i = 0; i < 4; i++) {
  const t = Date.now();
  assert.equal((await get("/api/words")).body.toString(), "just words");
  waits.push(Date.now() - t);
}
assert.ok(most < 300_000, `${most} bytes stood in line to leave this machine`);
assert.ok(Math.min(...waits) < 1_500, `another answer took ${waits.join(", ")} ms beside a clip`);
long.destroy();
slow = 0;
console.log(`ok  let go at once; and beside a clip on a slow line another answer takes ${Math.round(waits.reduce((a, b) => a + b) / waits.length)} ms (${Math.round(most / 1024)} KB in line)`);
console.log("front relay: all tests pass");
process.exit(0);
