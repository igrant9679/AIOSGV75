import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

// Rule 297: a machine that goes quiet keeps its Autopilot cards in the Inbox, and what the owner answers meanwhile is brought
// there when it is back. The rules, then the real lib/autopilotFleet.ts with pretend machines, in a folder of its own.
// Run: node --experimental-transform-types scripts/test-autopilot-quiet.mjs
const ME = fileURLToPath(import.meta.url);
const LIB = path.join(path.dirname(ME), "..", "lib");
if (!process.env.QUIET_TEST_DIR) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-quiet-"));
  fs.mkdirSync(path.join(dir, "data"));
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", ME], { cwd: dir, stdio: "inherit", env: { ...process.env, QUIET_TEST_DIR: dir, VAULT_DIR: path.join(dir, "vault"), USERPROFILE: dir, HOME: dir, PORT: "9" } });
  for (let i = 0; i < 20; i++)
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      break;
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  process.exit(r.status ?? 1);
}

const W = (globalThis.__w = { nodes: [], up: {}, runs: {}, sent: {}, calls: [], refuse: null, dropped: 0, fail: null });
const stubs = {
  "./cluster": `const w = globalThis.__w; export const clusterStatus = async () => ({ nodes: [{ host: "HERE", self: true, online: true, label: "Desk" }, ...w.nodes] }); export const readRetired = async () => ({});`,
  "./autopilot": `export const pilotsHere = async () => [];`,
  "./boardCache": `export const dropBoard = () => { globalThis.__w.dropped++; };`,
  "./fleetAsk": `const w = globalThis.__w; export const forgetAnswers = () => {}; export const askMachines = async (p, ms) => ms.map((m) => { const who = { host: m.host, label: m.label }; if (w.fail) return { ...who, error: w.fail }; return w.up[m.host] ? { ...who, value: { runs: w.runs[m.host] ?? [], sent: w.sent[m.host] ?? [] } } : { ...who, error: new Error("unreachable") }; });`,
  "./codeApi": `const w = globalThis.__w; export const codeCall = async (host, op, b) => { w.calls.push([host, op, b]); if (host && !w.up[host]) throw Object.assign(new Error("It is off."), { status: 503 }); if (w.refuse) throw new Error(w.refuse); const r = (w.runs[host] ?? []).find((x) => x.id === b.run); if (r && b.item) r.forMe = r.forMe.filter((q) => q.id !== b.item); return { reply: "Sent." }; };`,
};
registerHooks({
  resolve: (s, c, next) => (s in stubs ? { url: `stub:${s}`, shortCircuit: true } : next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)),
  load: (u, c, next) => (u.startsWith("stub:") ? { format: "module", source: stubs[u.slice(5)], shortCircuit: true } : next(u, c)),
});
const lib = (f) => import(new URL(`file:///${path.join(LIB, `${f}.ts`).replace(/\\/g, "/")}`).href);
const V = await lib("autopilotViewRules");
const R = await lib("autopilotRules");
const MIN = 60_000;
let n = 0;
const t = async (name, fn) => {
  await fn();
  console.log(`ok ${++n} - ${name}`);
};
const now = new Date(2027, 0, 4, 20, 0).getTime();
const q = (id, more = {}) => ({ id, text: `Question ${id}`, at: now - 60 * MIN, ...more });
const run = (more = {}) => ({ id: "ap-abcd12", host: "PC2", label: "Kitchen", key: "claude:11111111-aaaa", tool: "claude", folder: "C:/shop", title: "Shop", goal: "", until: { live: false }, state: "running", turns: 3, maxTurns: 0, maxHours: 0, startedAt: now - 120 * MIN, did: [], forMe: [q("f-aaaa1"), q("f-aaaa2")], testsOpen: 0, log: [], ...more });
const states = (p, at = now) => V.pilotItems([p], at).map((i) => [i.state, i.kindLabel]);

await t("a machine that doesn't answer keeps its cards, as it last said them; one taken out of the group doesn't", () => {
  const first = V.keepPilots({}, [{ host: "PC2", label: "Kitchen", runs: [run()], at: now }], [], now);
  assert.equal(first.list[0].quiet, undefined);
  const later = V.keepPilots(first.kept, [{ host: "PC2", label: "Kitchen PC" }], ["PC9"], now + 14 * MIN);
  assert.deepEqual([later.list.length, later.list[0].quiet, later.list[0].label, later.list[0].forMe.length], [1, now, "Kitchen PC", 2]);
  assert.equal(V.keepPilots(first.kept, [], ["PC2"], now + MIN).list.length, 0, "taken out of the group");
  assert.equal(V.keepPilots(first.kept, [], [], now + MIN).list.length, 1, "only missing from the list: nothing is forgotten");
  assert.equal(V.keepPilots(first.kept, [{ host: "PC2", label: "K" }], [], now + 8 * 24 * 60 * MIN).list.length, 0, "a week");
  assert.equal(V.keepPilots(first.kept, [{ host: "PC2", label: "K", runs: [] }], [], now + MIN).list.length, 0, "it answers, and has none now");
  assert.deepEqual(V.keepPilots(first.kept, [{ host: "PC2-NEW", label: "Kitchen", runs: [run({ host: "PC2-NEW" })], at: now + MIN }], [], now + MIN).list.map((p) => p.host), ["PC2-NEW"], "the PC has another name now");
  assert.deepEqual(V.cleanKept(JSON.parse(JSON.stringify(first.kept))).PC2.runs[0].forMe.map((x) => x.id), ["f-aaaa1", "f-aaaa2"]);
  assert.deepEqual(V.cleanKept({ "../x": { at: 1, runs: [] }, PC3: null, PC4: { runs: [] } }), {});
});
await t("it says since when, not for the minute an update takes; and doesn't claim that it runs", () => {
  assert.equal(V.quietSay(run({ quiet: now - MIN }), now), "");
  assert.equal(V.quietSay(run({ quiet: now - 14 * MIN }), now), "Kitchen hasn't answered since 7:46 PM. What you see here is from then.");
  assert.match(V.quietSay(run({ quiet: now - 26 * 60 * MIN }), now), /since Sun 6:00 PM\./);
  assert.deepEqual(states(run({ quiet: now - MIN })), [["running", "On Autopilot"], ["waiting", "Kept for you, it goes on meanwhile"]]);
  assert.deepEqual(states(run({ quiet: now - 14 * MIN })), [["pending", "On Autopilot"], ["waiting", "Kept for you"]]);
  const ids = (p) => V.pilotItems([p], now).map((i) => i.id);
  assert.deepEqual(ids(run({ quiet: now - 14 * MIN })), ids(run()), "the same cards: the phone doesn't ring again when it is back");
  assert.match(V.pilotItems([run({ quiet: now - 14 * MIN })], now)[0].detail, /^Kitchen hasn't answered since 7:46 PM\. What you see here is from then\. /);
  assert.match(V.pilotLines([run({ quiet: now - 14 * MIN })], now)[0], /Kitchen hasn't answered since 7:46 PM\. .*It keeps 2 questions for the owner\.$/);
});
await t("rule 343: several questions are one line on the session's own page, one question or a run that waits for its answer isn't", () => {
  assert.equal(V.asksFolded(run()), true);
  assert.equal(V.asksFolded(run({ forMe: [q("f-aaaa1")] })), false);
  assert.equal(V.asksFolded(run({ state: "held", rest: { kind: "you", why: "It can't go on before you answer.", at: now } })), false);
});
await t("what was answered meanwhile is off the list and says so; what wasn't taken there comes back with the reason", () => {
  const row = (more) => ({ host: "PC2", id: "ap-abcd12", item: "f-aaaa1", what: "answer", text: "12 euros", at: now - 8 * MIN, ...more });
  const [p] = V.withSent([run({ quiet: now - 14 * MIN })], [row({ here: true })]);
  assert.deepEqual(V.openAsks(p).map((x) => x.id), ["f-aaaa2"]);
  assert.equal(V.pilotItems([p], now)[1].detail, "Question f-aaaa2");
  assert.equal(V.sentSay(p.forMe[0].sent, p.label, now), "You answered “12 euros” at 7:52 PM. Kitchen gets that as soon as it answers again.");
  const [both] = V.withSent([run({ quiet: now - 14 * MIN })], [row(), row({ item: "f-aaaa2", what: "leave", text: undefined })]);
  assert.deepEqual(states(both), [["pending", "On Autopilot"]], "nothing is left to answer");
  const [no] = V.withSent([run()], [row({ why: "It no longer takes this" })]);
  assert.equal(V.openAsks(no).length, 2);
  assert.equal(V.sentSay(no.forMe[0].sent, "Kitchen", now), "Your answer “12 euros” didn't get through on Kitchen: It no longer takes this.");
});
await t("a run that waited for the owner: their answer or Go on takes its card away, a Stop everything of it", () => {
  const rest = { kind: "you", why: "It can't go on before you answer.", at: now - 30 * MIN };
  const p = run({ state: "held", rest, quiet: now - 14 * MIN, forMe: [q("f-aaaa1")] });
  assert.deepEqual(states(p), [["waiting", "Autopilot waits for you"]]);
  const say = (what, more = {}) => V.withSent([p], [{ host: "PC2", id: "ap-abcd12", what, at: now - MIN, ...more }])[0];
  assert.deepEqual(states(say("answer", { item: "f-aaaa1", text: "Yes" })), [["pending", "On Autopilot"]]);
  assert.deepEqual(states(say("go")), [["pending", "On Autopilot"], ["waiting", "Kept for you"]]);
  const stopped = V.pilotItems([say("stop")], now);
  assert.deepEqual(stopped.map((i) => [i.state, i.actions.length]), [["pending", 0]]);
  assert.match(stopped[0].detail, /You stopped it at 7:59 PM\. It stops as soon as Kitchen answers again\./);
  assert.match(V.sentSay({ what: "go", at: now, text: "Do the menu first" }, "Kitchen", now), /^You said go on, with “Do the menu first” at 8:00 PM\./);
});
await t("the newest word about a thing counts, a Stop stands for all; only what is known is read back", () => {
  const a = { host: "PC2", id: "ap-abcd12", item: "f-aaaa1", what: "answer", text: "1", at: 1 };
  let rows = V.addSent(V.addSent([], a), { ...a, text: "2", at: 2 });
  assert.deepEqual(rows.map((r) => r.text), ["2"]);
  rows = V.addSent(V.addSent(rows, { host: "PC2", id: "ap-other1", what: "go", at: 3 }), { host: "PC2", id: "ap-abcd12", what: "stop", at: 4 });
  assert.deepEqual(rows.map((r) => [r.id, r.what]), [["ap-other1", "go"], ["ap-abcd12", "stop"]]);
  assert.deepEqual(V.cleanSent([a, { ...a, item: "../x" }, { ...a, text: " " }, { ...a, what: "delete" }, { ...a, host: "a b" }, { host: "PC2", id: "ap-abcd12", what: "stop", item: "f-aaaa1", at: 1 }, null, { ...a, secret: 1 }]), [a, a]);
  assert.equal(V.cleanSent("x").length, 0);
  assert.deepEqual(V.freshSent([{ ...a, at: now - 26 * 60 * MIN }, { ...a, at: now - 26 * 60 * MIN, why: "no" }, { ...a, at: 5 }], now).length, 1);
});
await t("an answer given while it still answered doesn't come back from what was kept", () => {
  const kept = V.keepPilots({}, [{ host: "PC2", label: "Kitchen", runs: [run({ rest: { kind: "you", why: "x", at: 1 } })], at: now }], [], now).kept;
  const after = V.settleKept(kept, { host: "PC2", id: "ap-abcd12", item: "f-aaaa1", what: "answer" }).PC2.runs[0];
  assert.deepEqual([after.forMe.map((x) => x.id), after.rest], [["f-aaaa2"], undefined]);
  assert.equal(V.settleKept(kept, { host: "PC2", id: "ap-abcd12", what: "stop" }).PC2.runs.length, 0);
  assert.equal(V.settleKept(kept, { host: "PC9", id: "ap-abcd12", what: "stop" }), kept);
});
await t("a list that is empty in words is empty; a line that only begins like one is an item", () => {
  const list = (...lines) => R.harvestForMe(`Done.\n\nFOR ME:\n${lines.map((l) => `- ${l}`).join("\n")}`);
  for (const x of ["Nothing new.", "Nothing", "None.", "None for now", "n/a", "Nothing right now.", "There is nothing new for you.", "Nothing more from you this turn", "Nothing needed", "No."]) assert.deepEqual(list(x), [], x);
  assert.deepEqual(list("Nothing works on a phone: may I drop the old menu?", "Nothing new.", "No sign-in yet: sign in at the shop"), ["Nothing works on a phone: may I drop the old menu?", "No sign-in yet: sign in at the shop"]);
  assert.deepEqual(R.harvestForMe("FOR ME: nothing new\n\nTESTS: none"), []);
});

// ─── the fleet's side, with pretend machines and a clock of its own ───
const host = os.hostname();
let clock = Date.now();
const real = Date.now;
Date.now = () => clock;
const F = await lib("autopilotFleet");
const forget = () => {
  delete globalThis.__mcPilots;
  delete globalThis.__mcPilotsKept;
};
const look = async (ms = 10_000) => {
  clock += ms;
  return F.pilotsFleet();
};
/** an answer that is kept makes a try of its own at once */
const tick = async () => {
  while (globalThis.__mcPilotsSent.busy) await new Promise((r) => setTimeout(r, 2));
  await F.pilotAnswersTick();
};
const box = () => JSON.parse(fs.readFileSync("data/pilot-answers.json", "utf8")).rows;
await t("a machine that goes quiet, a restart in between: its cards are still there, and what is answered waits for it", async () => {
  W.nodes = [{ host: "PC2", label: "Kitchen", online: true }];
  W.up.PC2 = true;
  W.runs.PC2 = [run({ startedAt: clock })];
  assert.equal((await look())[0].quiet, undefined);
  W.up.PC2 = false;
  W.nodes[0].online = false;
  forget(); // Daedalus restarted here
  let [p] = await look(5 * MIN);
  assert.ok(p.quiet && p.forMe.length === 2);
  W.calls.length = 0;
  const r = await F.tellPilot({ host: "PC2", id: p.id, item: "f-aaaa1", what: "answer", text: "12 euros" });
  assert.deepEqual([r.kept, r.said, W.calls.length], [true, "Kept. Kitchen isn't answering. It gets this as soon as it answers again.", 0]);
  [p] = await look();
  assert.deepEqual([p.forMe[0].sent.text, p.forMe[0].sent.here, V.openAsks(p).length], ["12 euros", true, 1]);
  await tick();
  assert.equal(W.calls.length, 0, "it is still silent");
  await F.tellPilot({ host: "PC2", id: p.id, item: "f-aaaa2", what: "leave" });
  assert.equal((await F.untellPilot({ host: "PC2", id: p.id, item: "f-aaaa2" })).said, "Taken back. It isn't told that.");
  await assert.rejects(F.untellPilot({ host: "PC2", id: p.id, item: "f-aaaa2" }), /gone there already/);
  assert.equal(box().length, 1);
  // back
  W.up.PC2 = true;
  W.nodes[0].online = true;
  const before = W.dropped;
  clock += MIN;
  await tick();
  assert.deepEqual(W.calls, [["PC2", "autopilot-tell", { run: p.id, what: "answer", item: "f-aaaa1", text: "12 euros" }]]);
  assert.deepEqual([box().length, W.dropped - before], [0, 1]);
  [p] = await look();
  assert.deepEqual([p.quiet, p.forMe.map((x) => [x.id, x.sent])], [undefined, [["f-aaaa2", undefined]]]);
  await tick();
  assert.equal(W.calls.length, 1, "once");
});
await t("it fell silent a moment ago: tried first, then kept; a refusal there is said on the question", async () => {
  await look();
  W.up.PC2 = false;
  const r = await F.tellPilot({ host: "PC2", id: "ap-abcd12", item: "f-aaaa2", what: "answer", text: "Blue" });
  assert.equal(r.kept, true);
  W.up.PC2 = true;
  W.refuse = "This machine doesn't take changes from other machines.";
  clock += MIN;
  await tick();
  const [p] = await look();
  assert.equal(V.openAsks(p).length, 1);
  assert.match(V.sentSay(p.forMe[0].sent, p.label, clock), /didn't get through on Kitchen: This machine doesn't take changes/);
  await assert.rejects(F.tellPilot({ host: "PC2", id: "ap-abcd12", item: "f-aaaa2", what: "answer", text: "Blue" }), /doesn't take changes/, "it answers: the refusal is said at once, nothing is kept");
  W.refuse = null;
  await F.tellPilot({ host: "PC2", id: "ap-abcd12", item: "f-aaaa2", what: "answer", text: "Blue" });
  assert.equal(box().length, 0, "it went through: the old refusal is gone too");
});
await t("settled there meanwhile, or the run is over: the old word isn't sent after it", async () => {
  W.runs.PC2 = [run({ startedAt: clock, forMe: [q("f-bbbb1")] })];
  await look();
  W.up.PC2 = false;
  for (const x of [{ item: "f-bbbb1", what: "answer", text: "A" }, { what: "go" }]) await F.tellPilot({ host: "PC2", id: "ap-abcd12", ...x });
  W.runs.PC2 = [run({ startedAt: clock, forMe: [] })];
  W.up.PC2 = true;
  W.calls.length = 0;
  clock += MIN;
  await tick();
  assert.deepEqual([W.calls.length, box().length], [0, 0]);
});
await t("what another machine keeps for a run shows here too, without taking it back; an unknown machine keeps nothing", async () => {
  W.nodes = [{ host: "PC2", label: "Kitchen", online: true }, { host: "PC3", label: "Office", online: true }];
  W.up = { PC2: false, PC3: true };
  W.sent.PC3 = [{ host: "PC2", id: "ap-abcd12", what: "stop", at: clock, here: true, why: "" }];
  W.runs.PC2 = [run({ startedAt: clock })];
  W.up.PC2 = true;
  await look();
  W.up.PC2 = false;
  const p = (await look(5 * MIN)).find((x) => x.host === "PC2");
  assert.deepEqual([p.sent.what, p.sent.here], ["stop", undefined]);
  await assert.rejects(F.tellPilot({ host: "PC7", id: "ap-abcd12", what: "stop" }), /It is off/);
  assert.equal(box().length, 0);
  // an older version answers "unknown peer endpoint": nothing to show, and nothing kept of it
  W.fail = Object.assign(new Error("unknown peer endpoint"), { peerAnswered: true, peerStatus: 404 });
  assert.equal((await look()).length, 0);
  W.fail = Object.assign(new Error("half-way through an update"), { peerAnswered: true, peerStatus: 503, updating: true });
  assert.equal((await look()).length, 0);
  W.fail = null;
});
await t("a Stop here, on this machine's own run, goes straight to it", async () => {
  W.calls.length = 0;
  assert.equal((await F.tellPilot({ host, id: "ap-mine01", what: "stop", now: true })).said, "Sent.");
  assert.deepEqual(W.calls, [[undefined, "autopilot-stop", { run: "ap-mine01", now: true }]]);
});
Date.now = real;
console.log(`${n} tests passed`);
