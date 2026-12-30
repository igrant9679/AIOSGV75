import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

// Rules 259 and 264: whoever sits at a session is asked there; alerts close together ring once; the phone rings when they don't answer. First the rules alone, then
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
  "./netSettings": `export const effectiveNetSettings = () => ({ alertsTo: "phone", alertsWait: globalThis.__wait, alertsGather: globalThis.__gather ?? 0 }); export const productName = () => "Daedalus"; export const ownerName = () => "the user";`,
  // the message as it is, so that it can be read here
  "./pushCrypto": `export const encryptPush = (t) => Buffer.from(t); export const newVapidKeys = () => ({ publicKey: "p", privateJwk: {} }); export const pushEndpointOk = (e) => typeof e === "string"; export const vapidHeader = () => "v";`,
};
registerHooks({
  resolve: (s, c, next) => (s in stubs ? { url: `stub:${s}`, shortCircuit: true } : next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)),
  load: (u, c, next) => (u.startsWith("stub:") ? { format: "module", source: stubs[u.slice(5)], shortCircuit: true } : next(u, c)),
});
const lib = (f) => import(new URL(`file:///${path.join(LIB, `${f}.ts`).replace(/\\/g, "/")}`).href);
const { ALERT_GATHERS, ALERT_WAITS, HERE_MS, alertsDraftsSay, cleanAlertsDrafts, alertsGatherSay, alertsWaitSay, cleanAlertsGather, freshToRing, mayRing, waitingNote, atItsWindow, cleanAlertsWait, freshWaiting, leadsToInbox, settledTags, waitTag, wroteHere } = await lib("inboxRules");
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

// 4. what comes close together rings once (rule 264), minute by minute
{
  const free = (n, at, more = {}) => ({ ...ask(n, at, undefined), sessionKey: `claude:s${n}`, title: `Session ${n}`, ...more });
  const run = (steps, { ms = 10 * MIN, wait = 5 * MIN } = {}) => {
    const seen = {};
    const hold = { ms: wait, held: {}, spared: 0 };
    const g = { ms, ring: null, held: {}, spared: 0 };
    const rang = [];
    for (const [min, items] of steps) {
      const f = freshToRing(items, seen, NOON + min * MIN, hold, g);
      if (f.length) rang.push([min, f.map((i) => i.id.replace(/^needs:ev-|-w$/g, "")).join("+")]);
    }
    return { rang, spared: hold.spared + g.spared, g, seen };
  };
  const mins = (from, to, items) => Array.from({ length: to - from + 1 }, (_, k) => [from + k, items]);
  const [a, b, c] = [free(1, 0), free(2, 3), free(3, 6)];
  const burst = [...mins(0, 2, [a]), ...mins(3, 5, [a, b]), ...mins(6, 30, [a, b, c])];
  assert.deepEqual(run(burst).rang, [[0, "1"], [10, "2+3"]], "the first at once, the others together ten minutes later, and that is all");
  assert.deepEqual(run(burst, { ms: 0 }).rang, [[0, "1"], [3, "2"], [6, "3"]], "switched off: each one");
  assert.deepEqual(run(burst, { ms: 30 * MIN }).rang, [[0, "1"], [30, "2+3"]]);
  assert.deepEqual(run(burst).g.held, {}, "nothing is kept");
  // settled before it rang: never rings, and is counted once
  const gone = run([...mins(0, 2, [a]), ...mins(3, 6, [a, b]), ...mins(7, 20, [a])]);
  assert.deepEqual([gone.rang, gone.spared], [[[0, "1"]], 1]);
  // the last ring's question is answered: the next one rings at once
  assert.deepEqual(run([...mins(0, 2, [a]), [3, []], ...mins(4, 9, [b])]).rang, [[0, "1"], [4, "2"]]);
  assert.deepEqual(run([...mins(0, 2, [a]), ...mins(3, 5, [a, b]), ...mins(6, 9, [b])]).rang, [[0, "1"], [6, "2"]], "also one that was being gathered");
  // what runs out in minutes rings at once and takes the others along
  const perm = { id: "perm:PC-1:7", kind: "permission", kindLabel: "AI asks permission", title: "npm test", state: "waiting", at: NOON + 5 * MIN };
  assert.deepEqual(run([...mins(0, 2, [a]), ...mins(3, 4, [a, b]), ...mins(5, 20, [a, b, perm])]).rang, [[0, "1"], [5, "2+perm:PC-1:7"]]);
  assert.deepEqual(run([[0, [a]], [1, [a, { ...perm, id: "missed:PC-1:7" }]]]).rang, [[0, "1"]], "a missed approval has missed its minutes already");
  // with the minutes of rule 259: first its own five, then the ones to the next ring, never more
  const here = { ...ask(4, 4, 3), sessionKey: "claude:s4" };
  assert.deepEqual(run([...mins(0, 3, [a]), ...mins(4, 30, [a, here])]).rang, [[0, "1"], [10, "4"]]);
  assert.deepEqual(run([...mins(0, 3, [a]), ...mins(4, 9, [a, here]), ...mins(10, 20, [a])], { ms: 30 * MIN }).spared, 1, "answered while it was gathered: counted once");
  // a session that asks again by itself with a new card keeps its place in the queue
  assert.deepEqual(run([...mins(0, 2, [a]), ...mins(3, 7, [a, b]), ...mins(8, 30, [a, { ...b, id: "needs:ev-9-w", at: NOON + 8 * MIN }])]).rang, [[0, "1"], [10, "9"]]);
  // rule 251 still holds after a gathered ring: the same ask with nothing written since stays silent for an hour
  const w = (n, at) => free(n, at, { sessionKey: "claude:s2", wroteAt: NOON - 60 * MIN });
  assert.deepEqual(run([...mins(0, 2, [a]), ...mins(3, 12, [a, w(2, 3)]), ...mins(13, 30, [a, w(5, 13)])]).rang, [[0, "1"], [10, "2"]]);
  // the other network rang in between, again and again: nobody waits longer than the minutes
  const ring = { at: NOON, ids: [] };
  assert.equal(mayRing(ring, NOON + 4 * MIN, 10 * MIN, null), false);
  assert.equal(mayRing({ at: NOON + 9 * MIN, ids: [] }, NOON + 14 * MIN, 10 * MIN, null, [NOON + 4 * MIN]), true);
  assert.equal(mayRing({ at: NOON + 9 * MIN, ids: [] }, NOON + 13 * MIN, 10 * MIN, null, [NOON + 4 * MIN]), false);
  assert.equal(mayRing({ at: NOON + 60 * MIN, ids: [] }, NOON, 10 * MIN, null), true, "a clock that was set back");
  assert.equal(mayRing(null, NOON, 10 * MIN, null), true);
  assert.deepEqual([undefined, "10", 5, 0, 10, 30].map(cleanAlertsGather), [10, 10, 10, 0, 10, 30]);
  assert.deepEqual([...ALERT_GATHERS], [0, 10, 30]);
  assert.match(alertsGatherSay(10), /in the next 10 minutes comes as one alert/);
  assert.match(alertsGatherSay(0), /every single thing/);
  assert.deepEqual([0, 180, 90, undefined, "0"].map(cleanAlertsDrafts), [0, 180, 180, 180, 180]);
  assert.match(alertsDraftsSay(180), /one alert, 3 hours apart/);
  assert.match(alertsDraftsSay(0), /for every update/);
  // the words: what runs out is what the phone says; and how many wait in all
  const one = waitingNote([b, perm, c]);
  assert.deepEqual([one.title, one.tag, one.url], ["AI asks permission: npm test", "wait-perm:PC-1:7", "/inbox?one=perm%3APC-1%3A7,needs%3Aev-2-w,needs%3Aev-3-w"]);
  assert.match(one.body, / · and 2 more things wait$/);
  const two = waitingNote([b, c], 7);
  assert.deepEqual([two.title, two.body, two.tag], ["2 things are waiting on you", "Session 2 · Session 3 · 7 wait in all", "wait-many"]);
  assert.equal(waitingNote([b, c], 2).body, "Session 2 · Session 3");
  assert.match(waitingNote([b, perm, { ...perm, id: "card:8" }]).body, /^npm test · npm test · Session 2$/);
}
console.log("ok - alerts close together ring once, and nothing waits longer than the owner chose");

// 5. the real tick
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
  // rule 264, through the file the two ticks share
  const { readRing, writeRing } = await lib("alertRing");
  globalThis.__gather = 10;
  const s = (n, at) => ({ ...ask(n, at, undefined), title: `Session ${n}`, sessionKey: `claude:s${n}` });
  await writeRing(null);
  const owner = async (min, items) => (await tick(min, items)).filter((x) => x.to === "phone");
  assert.equal((await owner(60, [s(11, 60)])).length, 1);
  assert.deepEqual(await readRing(), { at: NOON + 60 * MIN, ids: ["needs:ev-11-w"] });
  const all = [s(11, 60), s(12, 62), s(13, 65)];
  for (let m = 62; m < 70; m++) assert.deepEqual(await tick(m, all), [], `minute ${m}: neither device rings`);
  const both = await owner(70, all);
  assert.deepEqual([both.length, both[0].title, both[0].body, both[0].tag], [1, "2 things are waiting on you", "Session 12 · Session 13 · 3 wait in all", "wait-many"]);
  assert.deepEqual(await owner(71, all), []);
  // all of it is dealt with: the next question rings at once, and the one notification for several leaves with it
  for (const m of [72, 73, 74]) assert.deepEqual(await tick(m, []), []);
  assert.equal(await readRing(), null, "the other network's alerts may ring too");
  const after = await owner(75, [s(14, 75)]);
  assert.ok(after.length === 1 && after[0].done.includes("wait-many"));
  // a ring that reached nobody keeps nothing waiting
  const ok = globalThis.fetch;
  globalThis.fetch = async () => new Response("", { status: 500 });
  await tick(100, [s(15, 100)]);
  assert.equal(await readRing(), null);
  globalThis.fetch = ok;
  globalThis.__gather = 0;
  clock = NOON + 26 * 60 * MIN;
  assert.equal(await push.sparedToday(), 0, "a new day starts at nothing");
  globalThis.Date = Real;
}
console.log("ok - the tick: held, spared, rung once, and the settled ones named for the devices");
