import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";

// Rule 389: nothing goes to another program of this computer in a piece that Windows may lose. Real connections, no network.
// Run: node --experimental-strip-types scripts/test-small-pieces.mjs
const { inPieces, isHere, PIECE, startSmallPieces } = await import(new URL("../lib/smallPieces.ts", import.meta.url).href);

// one piece with its address lines stays well below the 64 KB from which on they get lost
assert.ok(PIECE <= 32 * 1024);
for (const a of ["127.0.0.1", "127.8.9.1", "::1", "::ffff:127.0.0.1", "::FFFF:127.0.0.1"]) assert.equal(isHere(a), true, a);
for (const a of [undefined, "", "192.168.1.7", "::ffff:192.168.1.127", "10.127.0.1", "fe80::1", "1270.0.0.1"]) assert.equal(isHere(a), false, String(a));

/** a stand-in socket: notes what reaches the network, says "out" at once or a moment later */
function stand({ address = "127.0.0.1", late = false, failAt = 0, many = true } = {}) {
  const out = [];
  const say = (done) => {
    const e = failAt && out.length === failAt ? new Error("gone") : undefined;
    if (late) setImmediate(done, e);
    else done(e);
  };
  const s = { remoteAddress: address, _write: (d, e, done) => (out.push(Buffer.from(d, e === "buffer" ? undefined : e)), say(done)) };
  if (many) s._writev = (l, done) => (out.push(Buffer.concat(l.map((x) => Buffer.from(x.chunk, x.encoding)))), say(done));
  return { s, out };
}
const put = (s, ...a) => new Promise((ok) => { let n = 0; s._write(...a, (e) => (assert.equal(++n, 1, "said once"), setImmediate(ok, e))); });
const putAll = (s, l) => new Promise((ok) => s._writev(l, (e) => ok(e)));
const big = crypto.randomBytes(5 * PIECE + 77);

for (const late of [false, true]) {
  const { s, out } = stand({ late }); inPieces(s);
  assert.equal(await put(s, big, "buffer"), undefined);
  assert.equal(out.length, 6); assert.ok(out.every((p) => p.length <= PIECE)); assert.ok(Buffer.concat(out).equals(big));
  // a small one goes as it came; text keeps its signs, also where a piece ends inside one
  out.length = 0; await put(s, "grün", "utf8"); assert.equal(Buffer.concat(out).toString(), "grün"); assert.equal(out.length, 1);
  const text = "a" + "ü€".repeat(20_000);
  out.length = 0; await put(s, text, "utf8"); assert.ok(out.length > 2); assert.equal(Buffer.concat(out).toString("utf8"), text);
  // what Node gathered goes in pieces too, in its order; a few small ones stay together
  out.length = 0; await putAll(s, [{ chunk: "HTTP/1.1 200 OK\r\n\r\n", encoding: "latin1" }, { chunk: big }, { chunk: "end", encoding: "utf8" }]);
  assert.ok(out.every((p) => p.length <= PIECE)); assert.ok(Buffer.concat(out).equals(Buffer.concat([Buffer.from("HTTP/1.1 200 OK\r\n\r\n"), big, Buffer.from("end")])));
  out.length = 0; await putAll(s, [{ chunk: "a", encoding: "utf8" }, { chunk: "b", encoding: "utf8" }]); assert.equal(out.length, 1);
}
{ // an error ends it, with no piece after it
  const { s, out } = stand({ failAt: 3 }); inPieces(s);
  assert.equal((await put(s, big, "buffer")).message, "gone"); assert.equal(out.length, 3);
}
{ // another computer: untouched, in one go
  const { s, out } = stand({ address: "192.168.1.7" }); inPieces(s);
  await put(s, big, "buffer"); await putAll(s, [{ chunk: big }, { chunk: big }]); assert.deepEqual(out.map((p) => p.length), [big.length, 2 * big.length]);
}
{ // not connected yet: nobody knows whose the other end is; the first piece waits in Node, then it shows
  for (const [address, pieces] of [["192.168.1.7", 2], ["127.0.0.1", 6]]) {
    const { s, out } = stand({ address: undefined, late: true }); s.remoteAddress = undefined; inPieces(s);
    const done = put(s, big, "buffer"); s.remoteAddress = address; await done;
    assert.equal(out.length, pieces); assert.ok(Buffer.concat(out).equals(big));
  }
}
{ // 200 MB to an end that says "out" at once: no pile of calls
  const s = { remoteAddress: "::1", n: 0, _write(d, e, done) { this.n += d.length; done(); } }; inPieces(s);
  const film = Buffer.alloc(200 * 1024 * 1024); assert.equal(await put(s, film, "buffer"), undefined); assert.equal(s.n, film.length);
}

// the real thing: every server and every call of this process, without either of them knowing
let largest = 0;
for (const k of ["_write", "_writev"]) {
  const was = net.Socket.prototype[k];
  net.Socket.prototype[k] = function (a, ...rest) { const n = k === "_write" ? Buffer.byteLength(a) : a.reduce((m, x) => m + Buffer.byteLength(x.chunk), 0); largest = Math.max(largest, n); return was.call(this, a, ...rest); };
}
const answer = crypto.randomBytes(400_000).toString("hex");
const server = http.createServer((q, r) => {
  const h = crypto.createHash("sha256"); q.on("data", (d) => h.update(d));
  q.on("end", () => { r.setHeader("x-got", h.digest("hex")); r.end(answer); });
});
const base = await new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${server.address().port}`)));
startSmallPieces(); startSmallPieces(); // twice does no harm
const body = crypto.randomBytes(300_000).toString("hex"), sum = crypto.createHash("sha256").update(body).digest("hex");
for (let i = 0; i < 60; i++) {
  const r = await fetch(base, { method: "POST", body, signal: AbortSignal.timeout(15_000) });
  assert.equal(r.headers.get("x-got"), sum); assert.equal(await r.text(), answer);
}
assert.ok(largest > 1000 && largest <= PIECE, `the largest piece that reached the network: ${largest}`);
server.close(); server.closeAllConnections();

// it is on before the first connection, also on a server without the background jobs
const start = fs.readFileSync(new URL("../instrumentation.ts", import.meta.url), "utf8");
assert.ok(start.indexOf("startSmallPieces()") > 0 && start.indexOf("startSmallPieces()") < start.indexOf('MC_NO_BACKGROUND === "1") {'), "switched on in instrumentation.ts, before everything else");
console.log(`ok: pieces of at most ${PIECE} bytes inside this computer (${os.platform()})`);
