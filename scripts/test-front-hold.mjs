import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Rule 283: what is asked of the web front while its machines are on their way back (each release restarts it, and them)
// waits a moment instead of failing. The real front with pretend machines. Run: node scripts/test-front-hold.mjs
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const RELAY_KEY = crypto.randomBytes(24).toString("hex");
const SESSION_SECRET = crypto.randomBytes(24).toString("hex");
const PORT = 20_000 + Math.floor(Math.random() * 900);
const base = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const shopKey = `mce_shop_${crypto.randomBytes(30).toString("base64url")}`;
const envs = [{ id: "shop", name: "Shop", hash: sha(shopKey) }];
const body = Buffer.from(JSON.stringify({ exp: Date.now() + 3600e3 })).toString("base64url");
const session = `${body}.${crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url")}`;

let front;
async function startFront() {
  front = spawn(process.execPath, [path.join(root, "front", "server.mjs")], { env: { ...process.env, MC_FRONT_HOLD_MS: "6000", MC_RELAY_KEY: RELAY_KEY, SESSION_SECRET, PORT: String(PORT), FRONT_NO_NEXT: "1", PUBLIC_HOST: `127.0.0.1:${PORT}` }, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  front.stdout.on("data", (d) => (log += d));
  front.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 80 && !log.includes("listening"); i++) await sleep(100);
  assert.match(log, /listening/);
}
const stopFront = () => new Promise((r) => (front.once("exit", r), front.kill()));
process.on("exit", () => front?.kill());

/** A pretend machine; `mute`: it takes a request and never answers. */
function machine(hello, mute = false) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/_front/relay`);
  const m = { ws, got: [], up: false };
  ws.onopen = () => ws.send(JSON.stringify({ t: "hello", host: hello.label, mode: "full", passkeys: [], connector: 1, ...hello }));
  ws.onmessage = (ev) => {
    const f = JSON.parse(String(ev.data));
    if (f.t !== "req") return;
    m.got.push(f);
    if (mute) return;
    ws.send(JSON.stringify({ t: "head", id: f.id, status: 200, headers: { "content-type": "application/json" } }));
    ws.send(JSON.stringify({ t: "chunk", id: f.id, data: Buffer.from(JSON.stringify({ machine: hello.label, path: f.path })).toString("base64") }));
    ws.send(JSON.stringify({ t: "end", id: f.id }));
  };
  return m;
}
const home = (label, more = {}, mute = false) => machine({ key: RELAY_KEY, label, master: true, envs, ...more }, mute);
const ask = async (p, { env, ...init } = {}) => {
  const t = Date.now();
  const r = await fetch(base + p, { ...init, headers: { cookie: `mcf=${session}${env ? `; mcenv=${env}` : ""}`, ...(init.headers || {}) } });
  return { status: r.status, ms: Date.now() - t, body: await r.json().catch(() => null) };
};
const post = { method: "POST", headers: { "content-type": "application/json", origin: base }, body: "{}" };

let n = 0;
const t = async (name, fn) => {
  await fn();
  console.log(`ok ${++n} - ${name}`);
};
await startFront();
let one;
await t("just started and nobody connected yet: a page's request waits for the first machine", async () => {
  const r = ask("/api/board");
  const p = ask("/api/board", post);
  await sleep(900);
  one = home("PC-1");
  assert.deepEqual([(await r).status, (await r).body.machine], [200, "PC-1"]);
  assert.equal((await p).status, 200);
  assert.deepEqual(one.got.map((f) => f.method).sort(), ["GET", "POST"], "each once");
});
await t("the answer is quick when a machine is there", async () => {
  assert.ok((await ask("/api/board")).ms < 500);
});
await t("after a restart, a page of another network waits for that network: never answered by this one", async () => {
  one.ws.close();
  await stopFront();
  await startFront();
  // rule 320: which network a page was opened for isn't known yet either, and a wrong word would stay with the page
  const whose = async () => (await ask("/_front/api/state", { env: "shop" })).body.env;
  assert.equal(await whose(), undefined);
  const r = ask("/api/board", { env: "shop" });
  const named = ask("/api/health", { headers: { "x-mc-net": "shop" } });
  await sleep(500);
  one = home("PC-1");
  await sleep(900);
  const shop = machine({ key: shopKey, label: "Shop-1", master: true });
  assert.deepEqual([(await r).body.machine, (await named).body.machine], ["Shop-1", "Shop-1"]);
  assert.equal(one.got.length, 0);
  assert.equal(await whose(), "shop");
  assert.equal((await ask("/_front/api/state")).body.env, "home");
  shop.ws.close();
});
await t("a machine that leaves before it answered: a read is asked again of the next one, a change is not", async () => {
  one.ws.close();
  await sleep(200);
  const silent = home("PC-1", {}, true);
  await sleep(300);
  const read = ask("/api/board");
  const change = ask("/api/board", post);
  await sleep(300);
  assert.equal(silent.got.length, 2);
  silent.ws.close();
  await sleep(500);
  const two = home("PC-2");
  assert.deepEqual([(await read).status, (await read).body.machine], [200, "PC-2"]);
  assert.equal((await change).status, 502);
  assert.match((await change).body.error, /went away before answering/);
  assert.deepEqual(two.got.map((f) => f.method), ["GET"], "the change never reached a second machine");
  one = two;
});
await t("nobody comes: it says so, after the wait and not before", async () => {
  one.ws.close();
  await sleep(200);
  const r = await ask("/api/board");
  assert.equal(r.status, 503);
  assert.match(r.body.error, /None of your machines is connected/);
  assert.ok(r.ms > 5_000 && r.ms < 9_000, `${r.ms} ms`);
});
await stopFront();
console.log(`${n} tests passed`);
process.exit(0);
