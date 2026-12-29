import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

// Rule 259: whoever sits at a session is asked there; the phone rings when they don't answer. First the rules alone, then
// the real minute-by-minute tick (lib/push.ts) with a pretend Board, clock and phone, in a folder of its own.
// Run: node --experimental-transform-types scripts/test-alert-hold.mjs
const ME = fileURLToPath(import.meta.url);
const LIB = path.join(path.dirname(ME), "..", "lib");
if (!process.env.HOLD_TEST_DIR) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-hold-"));
  for (const d of ["data", "vault", "home"]) fs.mkdirSync(path.join(dir, d), { recursive: true });
  const home = path.join(dir, "home");
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", ME], { cwd: dir, stdio: "inherit", env: { ...process.env, HOLD_TEST_DIR: dir, VAULT_DIR: path.join(dir, "vault"), USERPROFILE: home, HOME: home, APPDATA: home, LOCALAPPDATA: home, PORT: "9" } });
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(r.status ?? 1);
}
const stubs = {
  "./board": `export const boardFor = (b) => ({ ...b, items: b.items.filter((i) => i.kind !== "agent") });`,
  "./boardCache": `export const rebuildBoard = async () => globalThis.__board;`,
  "./people": `export const readPeople = () => [{ id: "ann", name: "Ann", role: "member" }];`,
  "./talosNotify": `export const readTalosSettings = async () => ({ quietFrom: "22:00", quietTo: "07:00", digest: false, digestAt: "08:00" });`,
  "./netAlerts": `export const onlyHomeTells = async () => false;`,
  "./hermesPush": `export const sendHermes = async () => ({ ok: false, tried: false, detail: "" }); export const hermesPushMachines = async () => [];`,
  "./morningOnce": `export const sentToday = async () => true; export const noteSent = async () => {};`,
  "./notifyLog": `export const logNotify = () => {};`,
  "./telegram": `export const sendTelegram = async () => false;`,
  "./webFront": `export const readFront = async () => null; export const frontView = async () => ({ url: null });`,
  "./netSettings": `export const effectiveNetSettings = () => ({ alertsTo: "phone", alertsWait: globalThis.__wait }); export const productName = () => "Daedalus"; export const ownerName = () => "the user";`,
  // the message as it is, so that it can be read here
  "./pushCrypto": `export const encryptPush = (t) => Buffer.from(t); export const newVapidKeys = () => ({ publicKey: "p", privateJwk: {} }); export const pushEndpointOk = (e) => typeof e === "string"; export const vapidHeader = () => "v";`,
};
registerHooks({
  resolve: (s, c, next) => (s in stubs ? { url: `stub:${s}`, shortCircuit: true } : next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)),
  load: (u, c, next) => (u.startsWith("stub:") ? { format: "module", source: stubs[u.slice(5)], shortCircuit: true } : next(u, c)),
});
const lib = (f) => import(new URL(`file:///${path.join(LIB, `${f}.ts`).replace(/\\/g, "/")}`).href);
const { ALERT_WAITS, HERE_MS, alertsWaitSay, atItsWindow, cleanAlertsWait, freshWaiting, leadsToInbox, settledTags, waitTag, wroteHere } = await lib("inboxRules");
const MIN = 60_000;
const NOON = new Date(2026, 11, 29, 12, 0, 0).getTime();
/** a session's question `at` minutes after noon; the owner wrote in its window `wrote` minutes after noon */
const ask = (n, at, wrote, more = {}) => ({ id: `needs:ev-${n}-w`, kind: "session", kindLabel: "Waiting for your answer", title: "Shop", state: "waiting", at: NOON + at * MIN, sessionKey: "claude:shop", ...(wrote === undefined ? {} : { wroteAt: NOON + wrote * MIN, hereAt: NOON + wrote * MIN }), ...more });

// 1. who sits at a session
{
  const e = { key: "claude:shop", ts: NOON, turnMs: 4 * MIN };
  assert.equal(wroteHere(e, []), NOON - 4 * MIN);
  assert.equal(wroteHere({ ...e, turnMs: undefined }, []), undefined, "not known");
  const job = { mode: "reply", key: "claude:shop", createdAt: NOON - 4 * MIN - 5_000 };
  assert.equal(wroteHere(e, [job]), undefined, "their last words went through Daedalus: the phone is put away again");
  assert.equal(wroteHere(e, [{ ...job, createdAt: NOON - 40 * MIN, startedAt: NOON - 4 * MIN }]), undefined, "sent when it was free");
  assert.equal(wroteHere(e, [{ mode: "new", resultKey: "claude:shop", createdAt: NOON - 4 * MIN }]), undefined, "Daedalus started it");
  assert.equal(wroteHere(e, [{ ...job, createdAt: NOON - 30 * MIN }]), NOON - 4 * MIN, "an earlier reply; since then they wrote in the window");
  assert.equal(wroteHere(e, [{ ...job, key: "claude:other" }, { ...job, mode: "update" }, { ...job, createdAt: NOON + MIN }]), NOON - 4 * MIN);
  assert.ok(atItsWindow(ask(1, 0, -15)));
  assert.ok(!atItsWindow(ask(1, 0, -15.1)), "a longer turn: they may have gone");
  assert.ok(!atItsWindow(ask(1, 0, undefined)));
  assert.ok(!atItsWindow(ask(1, 0, -1, { going: { level: "steps", at: 1 } })), "told to keep going without them");
  assert.equal(HERE_MS, 15 * MIN);
  assert.deepEqual([undefined, "5", 7, 0, 5, 10].map(cleanAlertsWait), [5, 5, 5, 0, 5, 10]);
  assert.deepEqual([...ALERT_WAITS], [0, 5, 10]);
}
console.log("ok - who sits at a session, and who doesn't");

// 2. the rules, minute by minute
{
  const run = (steps, ms = 5 * MIN) => {
    const seen = {};
    const hold = { ms, held: {}, spared: 0 };
    const rang = [];
    for (const [min, items] of steps) for (const i of freshWaiting(items, seen, NOON + min * MIN, hold)) rang.push([min, i.id]);
    return { rang, spared: hold.spared, held: hold.held, seen };
  };
  const mins = (from, to, items) => Array.from({ length: to - from + 1 }, (_, k) => [from + k, items]);
  const q1 = ask(1, 0, -3);
  assert.deepEqual(run([...mins(0, 3, [q1]), ...mins(4, 8, [])]).rang, [], "answered there: silent");
  assert.equal(run([...mins(0, 3, [q1]), ...mins(4, 8, [])]).spared, 1);
  assert.deepEqual(run(mins(0, 9, [q1])).rang, [[5, q1.id]], "not answered: it rings when the minutes are over, once");
  assert.equal(run(mins(0, 9, [q1])).spared, 0);
  assert.deepEqual(run(mins(0, 12, [q1]), 10 * MIN).rang, [[10, q1.id]]);
  assert.deepEqual(run(mins(0, 3, [q1]), 0).rang, [[0, q1.id]], "switched off: at once");
  assert.deepEqual(run(mins(0, 3, [ask(1, 0, -40)])).rang, [[0, "needs:ev-1-w"]], "nobody there: at once");
  assert.deepEqual(run(mins(0, 3, [{ id: "mail:1", kind: "agent", kindLabel: "Update", title: "x", state: "waiting", at: NOON }])).rang, [[0, "mail:1"]], "only a session's question waits");
  // it asks again by itself: the minutes run on from the first time
  const again = run([...mins(0, 3, [q1]), ...mins(4, 9, [ask(2, 4, -3)])]);
  assert.deepEqual(again.rang, [[5, "needs:ev-2-w"]]);
  assert.equal(again.spared, 0, "nobody answered");
  // answered within the minute, and it asks the next thing: a new question with minutes of its own
  const next = run([...mins(0, 1, [q1]), ...mins(2, 9, [ask(2, 2, 1.5)])]);
  assert.deepEqual(next.rang, [[7, "needs:ev-2-w"]]);
  assert.equal(next.spared, 1);
  // answered from the phone: the next question rings at once
  const viaPhone = run([...mins(0, 5, [q1]), ...mins(6, 8, [ask(2, 6, undefined)])]);
  assert.deepEqual(viaPhone.rang, [[5, q1.id], [6, "needs:ev-2-w"]]);
  // a machine whose clock is ten minutes ahead doesn't make it wait longer
  assert.deepEqual(run(mins(0, 9, [ask(1, 10, 7)])).rang, [[5, "needs:ev-1-w"]]);
  assert.deepEqual(run(mins(0, 9, [q1])).held, {}, "nothing is kept");
  // two sessions are held apart
  const other = { ...ask(3, 1, 0), sessionKey: "claude:blog" };
  assert.deepEqual(run([[0, [q1]], [1, [q1, other]], [2, [other]], ...mins(3, 9, [other])]).rang, [[6, other.id]]);
}
console.log("ok - silent when it is answered there, one ring when it isn't");

// 3. what is settled, and which notifications an open Inbox takes away
{
  const q1 = ask(1, 0, -30);
  const seen = { [q1.id]: NOON, "agent:2": NOON - 5 * MIN, "told:claude:shop|x": NOON - 5 * MIN, "old:1": NOON - 49 * 60 * MIN, "blip:1": NOON - MIN };
  assert.deepEqual(settledTags([q1], seen, NOON), [waitTag("agent:2")], "not what waits, not what a machine that missed one look had, nothing old");
  const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`agent:${i}`, NOON - (5 + i) * MIN]));
  assert.deepEqual(settledTags([], many, NOON).slice(0, 2), [waitTag("agent:0"), waitTag("agent:1")]);
  assert.equal(settledTags([], many, NOON).length, 20);
  const front = (net, page) => `/_front/env/${net}?to=${encodeURIComponent(page)}`;
  for (const [url, net, want] of [["/inbox?open=needs%3A1", "home", true], ["/inbox", "home", true], ["/inbox", "acme", false], [front("home", "/inbox?open=needs%3A1&session=claude%3Aa"), "home", true], [front("acme", "/inbox"), "home", false], [front("acme", "/inbox"), "acme", true], [front("acme", "/fleet"), "acme", false], ["/inboxes", "home", false], ["/api/web-front/open?to=x", "home", false], [undefined, "home", false], ["/_front/env/home?to=%2Finbox%", "home", false]]) assert.equal(leadsToInbox(url, net), want, `${url} on ${net}`);
  assert.match(alertsWaitSay(5, 12), /waits 5 minutes\. .*Today 12 questions were settled/);
  assert.match(alertsWaitSay(10, 1), /Today 1 question was settled/);
  assert.doesNotMatch(alertsWaitSay(5, 0), /Today/);
  assert.match(alertsWaitSay(0, 3), /at once/);
}
console.log("ok - settled things are known, and an Inbox takes away its own notifications only");

// 4. the real tick
{
  const push = await lib("push");
  const box = (host) => ({ endpoint: `https://fcm.googleapis.com/${host}`, keys: { p256dh: crypto.randomBytes(65).toString("base64url"), auth: crypto.randomBytes(16).toString("base64url") } });
  await push.subscribePush(box("phone"), "iPhone");
  await push.subscribePush(box("ann"), "Android", { id: "ann", name: "Ann" });
  let got = [];
  globalThis.fetch = async (u, o) => (got.push({ to: String(u).split("/").pop(), ...JSON.parse(Buffer.from(o.body).toString()) }), new Response("", { status: 201 }));
  const Real = Date;
  let clock = NOON;
  globalThis.Date = class extends Real {
    constructor(...a) {
      super(...(a.length ? a : [clock]));
    }
    static now() {
      return clock;
    }
  };
  globalThis.__wait = 5;
  const tick = async (min, items) => {
    clock = NOON + min * MIN;
    globalThis.__board = { items, machines: [], yours: 0 };
    got = [];
    await push.inboxPushTick();
    return got;
  };
  const mail = { id: "agent:mail", kind: "agent", kindLabel: "Email agent", title: "3 emails", state: "waiting", at: NOON - MIN };
  assert.deepEqual(await tick(-1, [mail]), [], "what already waited isn't news");
  const q1 = ask(1, 0, -3);
  for (let m = 0; m < 3; m++) assert.deepEqual(await tick(m, [mail, q1]), [], `minute ${m}`);
  for (let m = 3; m < 7; m++) assert.deepEqual(await tick(m, [mail]), [], "answered in its window: neither device rang");
  assert.equal(await push.sparedToday(), 1);
  const q2 = ask(2, 10, 9);
  for (let m = 10; m < 15; m++) assert.deepEqual(await tick(m, [mail, q2]), []);
  const rang = await tick(15, [mail, q2]);
  assert.deepEqual(rang.map((x) => x.to).sort(), ["ann", "phone"], "not answered: both ring, once");
  assert.match(rang[0].title, /^Answer needed: Shop/);
  assert.deepEqual(await tick(16, [mail, q2]), []);
  // the emails were settled meanwhile and the question answered: both leave the devices with the next alert
  for (const m of [17, 18, 19]) assert.deepEqual(await tick(m, []), []);
  const third = await tick(20, [{ ...ask(3, 20, undefined), title: "Blog", sessionKey: "claude:blog" }]);
  const phone = third.find((x) => x.to === "phone");
  assert.equal(phone.tag, "wait-needs:ev-3-w");
  assert.deepEqual([...phone.done].sort(), ["wait-agent:mail", "wait-needs:ev-2-w"]);
  assert.equal(await push.sparedToday(), 1, "what rang isn't counted as spared");
  // another alert, sent by some other part of Daedalus, carries the list too
  got = [];
  await push.sendPush({ title: "Update finished", body: "b", tag: "update", url: "/fleet" });
  assert.deepEqual([got.length, got[0].done.length], [1, 2]);
  assert.deepEqual((await push.settledHere()).length, 2);
  globalThis.__wait = 0;
  assert.equal((await tick(30, [ask(4, 30, 29)])).length, 2, "switched off: at once");
  clock = NOON + 26 * 60 * MIN;
  assert.equal(await push.sparedToday(), 0, "a new day starts at nothing");
  globalThis.Date = Real;
}
console.log("ok - the tick: held, spared, rung once, and the settled ones named for the devices");
