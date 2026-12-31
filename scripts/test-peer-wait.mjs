import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

// Rule 265: nobody waits for a machine that doesn't answer. The rules alone, then the real lib/peer.ts and lib/fleetAsk.ts
// against small web servers on this machine that answer, answer late, or never do.
// Run: node --experimental-strip-types scripts/test-peer-wait.mjs
const ME = fileURLToPath(import.meta.url);
const LIB = path.join(path.dirname(ME), "..", "lib");
if (!process.env.PEERWAIT_TEST_DIR) {
  const once = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-peerwait-"));
    fs.mkdirSync(path.join(dir, "vault", "Cluster"), { recursive: true });
    fs.writeFileSync(path.join(dir, "vault", "Cluster", "peer-key.txt"), "k".repeat(48));
    const r = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", ME], { cwd: dir, stdio: "inherit", env: { ...process.env, PEERWAIT_TEST_DIR: dir, MC_NO_PEER: "1" } });
    fs.rmSync(dir, { recursive: true, force: true });
    return r.status ?? 1;
  };
  // It measures tenths of a second, and other tests run beside it: a PC that stood still for a moment fails it once (31 December,
  // twice in some thirty full runs). A real fault fails it again, by itself.
  let status = once();
  if (status) {
    console.log("--- it failed once; once more, in case this computer was only busy ---");
    status = once();
  }
  process.exit(status);
}
const W = (globalThis.__w = { nodes: [], front: null });
const stubs = {
  "./cluster": `const w = globalThis.__w; export const clusterStatus = async () => ({ nodes: w.nodes.map((n) => ({ peerPort: 9, ...n })) }); export const readConfig = async () => ({}); export const frontHeard = () => new Map(w.front ? w.nodes.map((n) => [n.host, 1]) : []);`,
  "./vault": `export const vaultAvailable = async () => true; export const vaultInfo = () => ({ base: ${JSON.stringify(path.join(process.cwd(), "vault"))} });`,
  "./webFront": `const w = globalThis.__w; export const frontLinked = () => Boolean(w.front); export const frontPeerFetch = (h, p, i) => w.front(h, p, i);`,
  "./phoneAccess": `export const handlePhone = async () => {};`,
};
registerHooks({
  resolve: (s, c, next) => (s in stubs ? { url: `stub:${s}`, shortCircuit: true } : next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)),
  load: (u, c, next) => (u.startsWith("stub:") ? { format: "module", source: stubs[u.slice(5)], shortCircuit: true } : next(u, c)),
});
const lib = (f) => import(new URL(`file:///${path.join(LIB, `${f}.ts`).replace(/\\/g, "/")}`).href);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const timed = async (f) => {
  const a = performance.now();
  const r = await f().then((value) => ({ value }), (error) => ({ error }));
  return { ...r, ms: performance.now() - a };
};

// 1. the rules
{
  const { callPlan, thereWait, lastIsGood, THERE_WAIT_MS } = await lib("peerWaitRules");
  assert.equal(callPlan({ force: false, now: 100 }), "call", "nothing known: as always");
  assert.equal(callPlan({ force: false, online: true, now: 100 }), "call");
  assert.equal(callPlan({ force: false, online: false, now: 100 }), "ask", "its heartbeat stopped");
  assert.equal(callPlan({ force: false, quietUntil: 200, online: true, now: 100 }), "skip");
  assert.equal(callPlan({ force: false, quietUntil: 50, online: true, now: 100 }), "ask");
  assert.equal(callPlan({ force: false, quietUntil: 0, online: true, now: 100 }), "ask", "it called us meanwhile");
  assert.equal(callPlan({ force: true, quietUntil: 200, online: false, now: 100 }), "call", "what the owner pressed is really tried");
  assert.equal(thereWait({ quietUntil: 50, online: false }), 0, "known to be off: nobody waits");
  assert.equal(thereWait({ quietUntil: 50, online: true }), THERE_WAIT_MS);
  assert.equal(thereWait({ online: false }), THERE_WAIT_MS, "never asked yet: once");
  assert.ok(lastIsGood(50, 100, 60) && !lastIsGood(50, 200, 60) && !lastIsGood(undefined, 1, 60) && !lastIsGood(200_000, 1, 60), "too old, none, or from the future");
  console.log("ok  when a machine is called, asked first, or left alone");
}

const log = [];
const serve = (name, delay = 0, host = name) =>
  new Promise((ready) => {
    const s = http.createServer((q, r) => {
      const at = s.delay;
      let body = "";
      q.on("data", (c) => (body += c)).on("end", () => {
        log.push(`${name} ${q.method} ${q.url}`);
        if (at === Infinity) return; // never answers
        setTimeout(() => r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(q.url === "/peer/ping" ? { host } : { n: (s.n = (s.n ?? 0) + 1), from: name })), at);
      });
    });
    s.delay = delay;
    s.listen(0, "127.0.0.1", () => ready(Object.assign(s, { address1: `127.0.0.1:${s.address().port}` })));
  });
const { peerFetch, probePeer } = await lib("peer");
const reach = globalThis.__mcPeerReach;
const count = (re) => log.filter((x) => re.test(x)).length;

// 2. a machine that is off costs the first caller its time, and nobody after that
{
  const off = await serve("OFF", Infinity);
  W.nodes = [{ host: "OFF", online: true, lanAddrs: [off.address1] }];
  const first = await timed(() => peerFetch("OFF", "/peer/x", { timeoutMs: 600 }));
  assert.ok(first.error && first.ms >= 550);
  const next = await timed(() => peerFetch("OFF", "/peer/x", { timeoutMs: 600 }));
  assert.ok(next.error && next.ms < 100, `left alone: ${next.ms}`);
  // 20 s later, still off, and its heartbeat has stopped
  reach.bad.set("OFF", Date.now() - 1);
  W.nodes[0].online = false;
  const calls = count(/OFF GET \/peer\/x/);
  const many = await Promise.all(Array.from({ length: 6 }, () => timed(() => peerFetch("OFF", "/peer/x", { timeoutMs: 4_000 }))));
  assert.ok(many.every((m) => m.error && m.ms < 150), `nobody waits: ${many.map((m) => Math.round(m.ms))}`);
  assert.equal(count(/OFF GET \/peer\/x/), calls, "the question itself wasn't sent");
  await wait(100);
  assert.equal(count(/OFF GET \/peer\/ping/), 1, "six callers, one small question");
  // it is on again: found behind the callers, and then called as always
  off.delay = 0;
  await wait(2_700); // the small question from before runs out
  reach.bad.set("OFF", Date.now() - 1);
  W.nodes[0].online = true;
  const back = await timed(() => peerFetch("OFF", "/peer/x", { timeoutMs: 4_000 }));
  assert.equal(back.value?.from, "OFF", "back at the first call after its heartbeat");
  assert.ok(!reach.bad.has("OFF"));
  // the Fleet page's own check of a machine doesn't make the others wait for it again
  off.delay = Infinity;
  reach.bad.set("OFF", Date.now() + 9_000);
  const probe = probePeer("OFF");
  assert.ok((await timed(() => peerFetch("OFF", "/peer/x"))).ms < 100);
  assert.equal((await probe).ok, false);
  off.closeAllConnections();
  off.close();
  console.log("ok  a machine that is off costs nobody a wait, and is found again when it is back");
}

// 3. several addresses: asked together; a request that changes something is never sent twice
{
  const dead = await serve("DEAD", Infinity, "TWO");
  const live = await serve("LIVE", 0, "TWO");
  const other = await serve("OTHER", 0, "RENAMED");
  W.nodes = [{ host: "TWO", online: true, lanAddrs: [dead.address1, other.address1, live.address1] }];
  const r = await timed(() => peerFetch("TWO", "/peer/x", { timeoutMs: 5_000 }));
  assert.equal(r.value?.from, "LIVE");
  assert.ok(r.ms < 500, `didn't wait for the dead address: ${r.ms}`);
  assert.equal(count(/OTHER GET \/peer\/x/), 0, "a machine with another name at that address isn't it");
  // the address that worked stops working (a new one was given): the request goes to the new one
  live.delay = Infinity;
  dead.delay = 0;
  const moved = await timed(() => peerFetch("TWO", "/peer/do", { body: { a: 1 }, timeoutMs: 400 }));
  assert.equal(moved.value?.from, "DEAD");
  // it is only slow: the request is not sent to its other address as well
  const slow = await serve("SLOW", 0, "BOTH");
  const twin = await serve("TWIN", 0, "BOTH");
  W.nodes = [{ host: "BOTH", online: true, lanAddrs: [slow.address1, twin.address1] }];
  reach.good.set("BOTH", slow.address1);
  const realServer = slow.listeners("request")[0];
  slow.removeAllListeners("request");
  slow.on("request", (q, s) => (q.url === "/peer/ping" ? realServer(q, s) : log.push("SLOW took it")));
  const e = await timed(() => peerFetch("BOTH", "/peer/do", { body: { a: 1 }, timeoutMs: 400 }));
  assert.ok(e.error);
  assert.equal(count(/^SLOW took it/), 1);
  assert.equal(count(/TWIN POST \/peer\/do/), 0, "never twice");
  for (const s of [dead, live, other, slow, twin]) s.closeAllConnections(), s.close();
  console.log("ok  several addresses are asked together, and nothing is sent twice");
}

// 4. one question to all: the slow one is shown with its last answer, and the new one is there at the next look
{
  const { askMachines, forgetAnswers } = await lib("fleetAsk");
  const A = await serve("A");
  const B = await serve("B");
  W.nodes = [A, B].map((s, i) => ({ host: "AB"[i], online: true, lanAddrs: [s.address1] }));
  const who = [{ host: "A", label: "Machine A" }, { host: "B" }];
  const o = { waitMs: 200, timeoutMs: 3_000, keepMs: 60_000 };
  let r = await askMachines("/peer/q", who, o);
  assert.deepEqual(r.map((x) => [x.label, x.value.n, x.old]), [["Machine A", 1, undefined], ["B", 1, undefined]]);
  B.delay = 700;
  let t = await timed(() => askMachines("/peer/q", who, o));
  assert.ok(t.ms < 500, `waited ${t.ms}`);
  assert.deepEqual(t.value.map((x) => x.value.n), [2, 1], "B's last answer");
  assert.ok(t.value[1].old >= 0 && !t.value[0].old);
  const asked = count(/^B GET \/peer\/q/);
  await askMachines("/peer/q", who, o);
  assert.equal(count(/^B GET \/peer\/q/), asked, "not asked again while it is still answering");
  await wait(700);
  B.delay = Infinity;
  t = await timed(() => askMachines("/peer/q", who, o));
  assert.equal(t.value[1].value.n, 2, "the answer that came late is there now");
  // something was pressed there: neither its last answer nor the one on its way (from before it) is shown
  forgetAnswers("B");
  B.delay = 300;
  r = await askMachines("/peer/q", who, o);
  assert.deepEqual([r[1].late, r[1].value], [true, undefined]);
  forgetAnswers("B"); // while that one is on its way
  await wait(400);
  B.delay = Infinity;
  r = await askMachines("/peer/q", who, o);
  assert.equal(r[1].value, undefined, "an answer from before the change isn't kept");
  // too old to be true
  forgetAnswers("B");
  B.delay = 0;
  await askMachines("/peer/q", who, o);
  B.delay = Infinity;
  await wait(60);
  r = await askMachines("/peer/q", who, { ...o, keepMs: 20 });
  assert.equal(r[1].late, true);
  // a machine that only the web front reaches takes its 8 seconds there, not here
  W.nodes = [{ host: "FAR", online: true, lanAddrs: [] }];
  W.front = () => new Promise((ok) => setTimeout(() => ok({ n: 7 }), 500));
  t = await timed(() => askMachines("/peer/q", [{ host: "FAR" }], o));
  assert.ok(t.ms < 400 && t.value[0].late);
  await wait(400);
  assert.equal((await askMachines("/peer/q", [{ host: "FAR" }], o))[0].value.n, 7);
  for (const s of [A, B]) s.closeAllConnections(), s.close();
  console.log("ok  a slow machine is shown with its last answer, and an answer from before a change never is");
}
console.log("peer wait: all tests pass");
process.exit(0);
