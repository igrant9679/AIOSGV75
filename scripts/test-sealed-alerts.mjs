import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

// Rule 257, end to end with two pretend networks: a question that reached nobody in the managed one is written and
// sealed there, sent by the owner's own network, and read by the owner's (pretend) phone; the owner's network never
// holds its words. Only the web front, Telegram and the push services are stand-ins.
// Run: node --experimental-transform-types scripts/test-sealed-alerts.mjs
const ME = fileURLToPath(import.meta.url);
const LIB = path.join(path.dirname(ME), "..", "lib");
const SIDE = process.env.SEAL_TEST_SIDE ?? "";
const NET_KEY = `mce_acme_${"k".repeat(40)}`;
const stubs = {
  "./webFront": `export const readFront = async () => globalThis.__front; export const frontView = async () => ({ url: globalThis.__front.url }); export const envFetch = (id, p) => globalThis.__envFetch(id, p); export const getLink = () => null;`,
  "./telegram": `export const sendTelegram = async (t) => { globalThis.__tg.push(t); return false; };`,
  "./hermesPush": `export const sendHermes = async () => ({ ok: false, tried: false, detail: "" }); export const hermesPushMachines = async () => [];`,
};
registerHooks({
  resolve: (s, c, next) => (s in stubs ? { url: `stub:${s}`, shortCircuit: true } : next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)),
  load: (u, c, next) => (u.startsWith("stub:") ? { format: "module", source: stubs[u.slice(5)], shortCircuit: true } : next(u, c)),
});
const lib = (f) => import(new URL(`file:///${path.join(LIB, `${f}.ts`).replace(/\\/g, "/")}`).href);
globalThis.__tg = [];
const QUESTION = "The budget page is ready and tested on a phone. Shall I put it live for Acme Fruit?";
const SESSION = "/sessions?session=claude%3A0fb0a1b2-aaaa-4bbb-8ccc-0123456789ab";

if (SIDE === "managed") {
  // the managed network's machine: an alert there reaches nobody, then its answers to what the owner's network asks
  globalThis.__front = { url: "https://front.example", key: NET_KEY, mode: "full" };
  globalThis.fetch = async () => assert.fail("a managed network without devices calls nobody");
  const { sendPush } = await lib("push");
  const { ownerAlertsHere, sealedAlerts } = await lib("netAlerts");
  process.on("message", async (m) => {
    if (m.push) {
      await sendPush(m.push);
      await new Promise((r) => setTimeout(r, 150)); // the log is written after the send
      return process.send({ id: m.id });
    }
    const q = new URL(m.path, "http://x").searchParams;
    if (!q.has("seal")) return process.send({ id: m.id, status: 200, json: await ownerAlertsHere(q.get("ask") === "1") });
    const r = await sealedAlerts({ ids: q.get("seal"), box: q.get("to"), name: q.get("n"), total: Number(q.get("c")), last: q.get("last") === "1" });
    process.send({ id: m.id, status: r.status ?? 200, json: r });
  });
  process.send({ id: 0 });
} else {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-seal-"));
  const place = (n) => {
    for (const d of ["data", "vault", "home"]) fs.mkdirSync(path.join(dir, n, d), { recursive: true });
    return { cwd: path.join(dir, n), env: { ...process.env, VAULT_DIR: path.join(dir, n, "vault"), USERPROFILE: path.join(dir, n, "home"), HOME: path.join(dir, n, "home"), APPDATA: path.join(dir, n, "home"), LOCALAPPDATA: path.join(dir, n, "home"), PORT: "9" } };
  };
  if (SIDE !== "home") {
    // this process only starts the owner's side in a folder of its own, so nothing real is ever read or written
    const { cwd, env } = place("home");
    const c = spawn(process.execPath, ["--experimental-transform-types", "--no-warnings", ME], { cwd, env: { ...env, SEAL_TEST_SIDE: "home", SEAL_TEST_DIR: dir }, stdio: "inherit" });
    const code = await new Promise((r) => c.on("exit", r));
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(code ?? 1);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  const root = process.env.SEAL_TEST_DIR;
  const other = path.join(root, "managed");
  for (const d of ["data", "vault", "home"]) fs.mkdirSync(path.join(other, d), { recursive: true });
  const there = spawn(process.execPath, ["--experimental-transform-types", "--no-warnings", ME], {
    cwd: other,
    env: { ...process.env, SEAL_TEST_SIDE: "managed", VAULT_DIR: path.join(other, "vault"), USERPROFILE: path.join(other, "home"), HOME: path.join(other, "home"), APPDATA: path.join(other, "home"), LOCALAPPDATA: path.join(other, "home") },
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
  const waiting = new Map();
  there.on("message", (m) => (waiting.get(m.id)?.(m), waiting.delete(m.id)));
  let n = 0;
  const say = (m) => new Promise((r) => (waiting.set(++n, r), there.send({ ...m, id: n })));
  await new Promise((r) => waiting.set(0, r));

  globalThis.__front = { url: "https://front.example", key: "r".repeat(43), mode: "full" };
  const asked = [];
  let old = false;
  globalThis.__envFetch = async (id, p) => {
    asked.push(p);
    assert.equal(id, "acme");
    assert.ok(p.length <= 400, "the front takes no longer path");
    const r = await say({ path: old ? p.replace(/seal=[^&]*&/, "") : p }); // an older version doesn't know the question
    return { status: r.status, json: r.json };
  };
  // two devices of the owner's, one of an assistant's
  const device = (host) => {
    const ua = crypto.createECDH("prime256v1");
    ua.generateKeys();
    const auth = crypto.randomBytes(16);
    return { endpoint: `https://fcm.googleapis.com/fcm/send/${host}`, ua, auth, keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } };
  };
  const [phone, laptop, helper] = ["phone", "laptop", "helper"].map(device);
  const sent = [];
  globalThis.fetch = async (url, o) => (sent.push({ url: String(url), body: Buffer.from(o.body) }), { status: 201 });
  const hk = (ikm, s, info, len) => Buffer.from(crypto.hkdfSync("sha256", ikm, s, info, len));
  const read = (d, b) => {
    const [salt, pub, ct] = [b.subarray(0, 16), b.subarray(21, 86), b.subarray(86)];
    const ikm = hk(d.ua.computeSecret(pub), d.auth, Buffer.concat([Buffer.from("WebPush: info\0"), d.ua.getPublicKey(), pub]), 32);
    const x = crypto.createDecipheriv("aes-128-gcm", hk(ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16), hk(ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
    x.setAuthTag(ct.subarray(ct.length - 16));
    const plain = Buffer.concat([x.update(ct.subarray(0, ct.length - 16)), x.final()]);
    return JSON.parse(plain.subarray(0, plain.length - 1).toString("utf8"));
  };
  const got = (d) => sent.filter((s) => s.url === d.endpoint).map((s) => read(d, s.body));

  const { subscribePush, sendPush } = await lib("push");
  const base = path.join(process.env.VAULT_DIR, "Agentic OS");
  fs.mkdirSync(path.join(base, "Cluster"), { recursive: true });
  await subscribePush(phone, "iPhone");
  await subscribePush(laptop, "Windows (Edge)");
  await subscribePush(helper, "Android", { id: "sam", name: "Sam" });
  const envs = path.join(base, "Cluster", "environments.json");
  fs.writeFileSync(envs, JSON.stringify({ envs: [{ id: "acme", name: "Acme Group", hash: "0".repeat(64), addedAt: 1 }] }));
  fs.writeFileSync(path.join("data", "talos.json"), JSON.stringify({ quietFrom: "00:00", quietTo: "00:00" })); // no quiet hours, whenever this runs
  const { netAlertsTick } = await lib("netAlerts");
  const mem = () => globalThis.__mcNetAlerts;
  const tick = async () => ((mem().asked = {}), (mem().notBefore = {}), netAlertsTick([{ id: "acme", machines: 1 }]));
  const everything = () => fs.readdirSync(root, { recursive: true }).filter((f) => f.startsWith("home") && fs.statSync(path.join(root, f)).isFile()).map((f) => fs.readFileSync(path.join(root, f), "utf8")).join("\n");
  try {
    await tick(); // the first look: nothing yet
    assert.equal(sent.length, 0);

    // a session there asks something
    await say({ push: { title: "Go-ahead needed: Budget page (PC-2)", body: QUESTION, tag: "wait-needs:ev-1", url: SESSION } });
    await tick();
    for (const d of [phone, laptop]) {
      const [note, ...more] = got(d);
      assert.equal(more.length, 0);
      assert.equal(note.title, "Acme Group: Go-ahead needed");
      assert.equal(note.body, `Budget page (PC-2) · ${QUESTION}`);
      assert.equal(note.front, `/_front/env/acme?to=${encodeURIComponent(SESSION)}`);
      assert.equal(note.away, true);
    }
    assert.equal(got(helper).length, 0, "an assistant's phone gets nothing");
    await new Promise((r) => setTimeout(r, 150));
    const kept = everything();
    assert.doesNotMatch(kept, /budget|Fruit|PC-2/i, "the owner's network never holds the words");
    assert.match(kept, /A session there needs your go-ahead/, "its log says what kind it was");
    assert.match(kept, /in full: the words were sealed there/);
    assert.doesNotMatch(globalThis.__tg.join("\n"), /budget|Fruit|PC-2/i, "nor does Telegram");
    console.log("ok - the owner's devices show the whole question; the network that passed it on never had it");

    // said once; a second question stands next to the first
    sent.length = 0;
    await tick();
    assert.equal(sent.length, 0);
    await say({ push: { title: "Answer needed: Other page (PC-3)", body: "Which year should it show?", tag: "wait-needs:ev-2", url: "/inbox" } });
    await tick();
    assert.equal(sent.length, 0, "rule 264: right after the last ring it is gathered");
    const { readRing, writeRing } = await lib("alertRing");
    const ring = await readRing();
    assert.ok(Date.now() - ring.at < 60_000 && ring.ids.length === 0, "a network's alert counts as a ring");
    await writeRing({ at: Date.now() - 11 * 60_000, ids: [] }); // ten minutes later
    await tick();
    assert.deepEqual(got(phone).map((x) => [x.title, x.body]), [["Acme Group: Answer needed", "Other page (PC-3) · Which year should it show?"]]);
    console.log("ok - each question once, next to the one before");

    // rule 264: one that was answered there while it was gathered is not said any more
    sent.length = 0;
    await say({ push: { title: "Answer needed: Fourth page (PC-3)", body: "Which size?", tag: "wait-needs:ev-4", url: "/inbox" } });
    await tick();
    fs.writeFileSync(path.join(other, "data", "inbox-push.json"), JSON.stringify({ seeded: true, seen: {}, settled: ["wait-needs:ev-4"] }));
    await writeRing(null);
    await tick();
    assert.equal(sent.length, 0);
    // what runs out in minutes rings at once, and takes along what was gathered
    await writeRing({ at: Date.now(), ids: [] });
    await say({ push: { title: "Answer needed: Fifth page (PC-3)", body: "Which font?", tag: "wait-needs:ev-5", url: "/inbox" } });
    await tick();
    assert.equal(sent.length, 0);
    await say({ push: { title: "AI asks permission: npm test (PC-3)", body: "In shop", tag: "wait-perm:PC-3:1", url: "/inbox" } });
    await tick();
    assert.equal(got(phone).length, 1);
    assert.match(got(phone)[0].title + got(phone)[0].body, /npm test[\s\S]*Fifth page|Fifth page[\s\S]*npm test/);
    // and what is about its machines never waits
    sent.length = 0;
    await say({ push: { title: "PC-1 went quiet", body: "Nothing heard from PC-1 since 1:50 PM.", tag: "machine-quiet", url: "/fleet" } });
    await tick();
    assert.equal(got(phone).length, 1);
    await writeRing(null);
    console.log("ok - alerts close together ring once, except what can't wait");

    // a network on an older version: the general sentence, as before
    sent.length = 0;
    old = true;
    await say({ push: { title: "Answer needed: Third page (PC-3)", body: "Which colour?", tag: "wait-needs:ev-3", url: "/inbox" } });
    await tick();
    const [plain] = got(phone);
    assert.deepEqual([plain.title, plain.front, plain.away], ["Acme Group: A session there has a question for you", "/_front/env/acme?to=%2Finbox", true]);
    console.log("ok - an older version there still gets its alert through");

    // the owner's own alerts open their own network, whichever one was looked at last
    sent.length = 0;
    await sendPush({ title: "Answer needed: Ours", body: "b", tag: "wait-needs:ev-9", url: SESSION });
    assert.equal(got(phone)[0].front, `/_front/env/home?to=${encodeURIComponent(SESSION)}`);
    assert.equal(got(phone)[0].away, undefined);
    console.log("ok - an own alert opens the own network");
  } finally {
    there.kill();
  }
  process.exit(0);
}
