import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

// Rule 276: Autopilot until the owner stops it. First the rules alone, then the real engine (lib/autopilot.ts) with pretend
// sessions, a pretend window and a clock of its own, in a folder of its own.
// Run: node --experimental-transform-types scripts/test-autopilot-until.mjs
const ME = fileURLToPath(import.meta.url);
const LIB = path.join(path.dirname(ME), "..", "lib");
if (!process.env.PILOT_TEST_DIR) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-pilot-"));
  for (const d of ["data", "vault", "home", "shop"]) fs.mkdirSync(path.join(dir, d), { recursive: true });
  const home = path.join(dir, "home");
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", ME], { cwd: dir, stdio: "inherit", env: { ...process.env, PILOT_TEST_DIR: dir, VAULT_DIR: path.join(dir, "vault"), USERPROFILE: home, HOME: home, APPDATA: home, LOCALAPPDATA: home, PORT: "9" } });
  for (let i = 0; i < 20; i++)
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      break;
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  process.exit(r.status ?? 1);
}
const DIR = process.env.PILOT_TEST_DIR;

/** the pretend machine */
const W = (globalThis.__w = { jobs: [], open: [], events: [], notes: [], out: null, commands: true, paused: false, slow: 0, fail: null, n: 0, files: {}, sessions: [] });
const stubs = {
  "./sessionActions": `const w = globalThis.__w;
    export const newJobId = () => "job-" + ++w.n;
    export const listJobs = async () => w.jobs.map((j) => ({ ...j }));
    export const withdrawJob = async (id, why) => { const j = w.jobs.find((x) => x.id === id); j.status = "error"; j.error = why; j.withdrawn = true; };
    export const startJob = async (b) => { if (b.mode === "stop") { w.jobs.find((x) => x.id === b.jobId).status = "stopped"; return {}; } if (w.slow) await new Promise((r) => setTimeout(r, w.slow)); if (w.fail) throw new Error(w.fail); const j = { status: "running", createdAt: Date.now(), startedAt: Date.now(), ...b, id: b.id ?? newJobId() }; w.jobs.push(j); return j; };`,
  "./sessions": `const w = globalThis.__w; export const sessionsSnapshot = async () => ({ sessions: w.sessions }); export const findSessionFile = async (k) => w.files[k];`,
  "./cluster": `export const readConfig = async () => ({ label: "Kitchen" });`,
  "./sessionLimits": `const w = globalThis.__w; export const readLimits = () => ({ commands: w.commands, autoChecks: false });`,
  "./projectChecks": `export const readChecks = async () => [];`,
  "./fleetPause": `const w = globalThis.__w; export const isPaused = () => w.paused;`,
  "./board": `import { settleHanded } from "./liveReplyRules"; const w = globalThis.__w; export const settledReplies = async (js) => js.map((j) => settleHanded(j, w.events, w.open, Date.now()));`,
  "./standIn": `const w = globalThis.__w; export const claudeOut = () => w.out;`,
  "./sessionEvents": `const w = globalThis.__w; export const recordSessionNote = async (n) => { w.notes.push(n); }; export const eventsOfSession = async (k) => ({ events: w.events.filter((e) => e.key === k) });`,
  "./codeOps": `export const resolveFolder = async (f) => f; export const isRepo = async () => false; export const codeStatus = async () => ({}); export const codeBranch = async () => ({});`,
  "./sessionInbox": `const w = globalThis.__w; export const sessionMovedOn = async () => w.moved === true;`,
};
registerHooks({
  resolve: (s, c, next) => (s in stubs && !(s === "./sessions" && /accountUsage/.test(c.parentURL ?? "")) ? { url: `stub:${s}`, shortCircuit: true } : c.parentURL?.startsWith("stub:") && s === "./liveReplyRules" ? { url: new URL(`file:///${path.join(LIB, "liveReplyRules.ts").replace(/\\/g, "/")}`).href, shortCircuit: true } : next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)),
  load: (u, c, next) => (u.startsWith("stub:") ? { format: "module", source: stubs[u.slice(5)], shortCircuit: true } : next(u, c)),
});
const lib = (f) => import(new URL(`file:///${path.join(LIB, `${f}.ts`).replace(/\\/g, "/")}`).href);
const R = await lib("autopilotRules");
const V = await lib("autopilotViewRules");
const K = await lib("keepGoingRules");
const N = await lib("needsYouRules");
const MIN = 60_000;
let n = 0;
const t = async (name, fn) => {
  await fn();
  n++;
  console.log(`ok ${n} - ${name}`);
};

const now = Date.parse("2027-01-04T15:00:00Z");
const none = { expected: false, running: false, failed: [] };
const run = (more = {}) => ({ goal: "", turns: 2, maxTurns: 30, maxHours: 4, startedAt: now - 30 * 3600_000, checkFails: 0, errors: 0, until: { live: false }, idle: 0, ...more });
const said = (reply) => ({ status: "done", reply, finishedAt: now - MIN });
const decide = (f, last, x = {}, checks = none) => R.decide(run(f), last, checks, now, x);

// ─── the rules ───
await t("no turn count and no hours end it; the next step is its own to choose", () => {
  const d = decide({ turns: 400 }, said("Built the filter."), { worked: true });
  assert.equal(d.action, "nudge");
  assert.match(d.prompt, /^(What's next|How could|Look for bugs|Read what)/);
  assert.match(d.prompt, /--- Autopilot \(Daedalus\), turn 401, until I stop you ---/);
  assert.match(d.prompt, /don't push, publish or release anything unless I say so/);
  assert.doesNotMatch(d.prompt, /put each step live/);
});
await t("live too: it may put a step live, one at a time; what it never does alone is the same", () => {
  const live = R.untilFooter({ goal: "", turns: 0, until: { live: true } });
  const pc = R.untilFooter({ goal: "", turns: 0, until: { live: false } });
  assert.match(live, /put each step live once every check has passed: one at a time/);
  for (const f of [live, pc]) assert.match(f, /Never without me: what costs money, reaches other people .*, deletes something or can't be undone, changes a sign-in, a key or a safety setting, or is a choice only I can make/);
});
await t("it starts with the owner's own words", () => {
  assert.match(decide({ say: "Yes", turns: 0 }, null).prompt, /^Yes\n\n--- Autopilot/);
  assert.match(decide({ turns: 0 }, null).prompt, /^Carry on with this work: take the next step\./);
});
await t("a question of its own is given back, one for the owner is set aside, and it goes on", () => {
  assert.match(decide({}, said("x"), { asked: "Shall I use tabs?", own: true }).prompt, /^I'm not here to answer that\. If it has a sensible answer, choose it yourself/);
  assert.match(decide({}, said("x"), { asked: "Pay the invoice?", own: false }).prompt, /^I have that on my list/);
});
await t("nothing left three turns in a row: it asks instead of going round", () => {
  const a = decide({ idle: 0 }, said("AUTOPILOT: DONE"), { worked: true });
  assert.deepEqual([a.action, a.idle], ["nudge", 1]);
  assert.match(a.prompt, /look at the whole again/);
  const c = decide({ idle: 2 }, said("Nothing to do."), { worked: false });
  assert.deepEqual([c.action, c.rest.kind, c.rest.until], ["rest", "you", undefined]);
  assert.equal(decide({ idle: 2 }, said("Built more."), { worked: true }).idle, 0, "work done starts the count again");
});
await t("a plan limit is a rest until its reset, then it carries on", () => {
  const e = { status: "error", error: "Claude usage limit reached. Your limit will reset at 6pm.", finishedAt: now };
  const d = decide({}, e, { resetsAt: now + 3 * 3600_000 });
  assert.deepEqual([d.action, d.rest.kind, d.rest.until], ["rest", "limit", now + 3 * 3600_000 + MIN]);
  assert.equal(decide({}, e).rest.until, now + R.LIMIT_REST_MS, "no time given: it looks again in half an hour");
  assert.equal(R.decide(run({ rest: d.rest }), e, none, now + 3600_000).action, "wait");
  assert.match(R.decide(run({ rest: d.rest }), e, none, now + 4 * 3600_000).prompt, /^Carry on where you stopped\./);
  assert.equal(R.decide(run({ rest: d.rest, go: true }), e, none, now + 60_000).action, "nudge", "Go on doesn't wait for the time");
});
await t("errors: at once, then 5, 15 and 60 minutes, then the owner", () => {
  const e = { status: "error", error: "The service is overloaded.", finishedAt: now };
  assert.equal(decide({ errors: 0 }, e).action, "nudge");
  assert.deepEqual([1, 2, 3].map((k) => (decide({ errors: k }, e).rest.until - now) / MIN), [5, 15, 60]);
  assert.equal(decide({ errors: 4 }, e).rest.kind, "you");
  const cut = decide({ errors: 2 }, { ...e, error: "Stopped after 60 minutes (this machine's limit for one turn)." });
  assert.deepEqual([cut.action, cut.errors], ["nudge", 2], "a turn cut off by the clock is no error");
});
await t("failing checks: told to fix, told to step back at three, the owner at six", () => {
  const bad = { expected: true, running: false, failed: [{ name: "tests", message: "2 tests failed" }] };
  assert.doesNotMatch(decide({ checkFails: 0 }, said("x"), {}, bad).prompt, /Go back to your last commit/);
  assert.match(decide({ checkFails: 2 }, said("x"), {}, bad).prompt, /Go back to your last commit where they passed/);
  assert.equal(decide({ checkFails: 5 }, said("x"), {}, bad).rest.kind, "you");
});
await t("the owner's hand comes first", () => {
  assert.deepEqual([decide({}, said("x"), { owner: { stop: "You told it to stop." } })].map((d) => [d.action, d.state]), [["stop", "stopped"]]);
  assert.equal(decide({}, said("x"), { owner: { wroteAt: now - 5 * MIN, here: true } }).action, "wait");
  assert.equal(decide({}, said("x"), { owner: { wroteAt: now - 11 * MIN, here: true } }).action, "nudge");
  assert.equal(decide({}, said("x"), { owner: { wroteAt: now - 5 * MIN, here: false } }).action, "nudge", "written from the phone: nobody sits there");
  assert.equal(decide({}, said("x"), { busy: true }).action, "wait");
  for (const w of ["stop", "Stop here please", "ok, pause for now", "Stop the autopilot", "that's enough, thanks"]) assert.equal(R.ownerStops(w), true, w);
  for (const w of ["stop using tabs", "hold the door open in the scene", "Pause the video when it ends", "please stop the timer from running twice"]) assert.equal(R.ownerStops(w), false, w);
});
await t("what it keeps for the owner: read from the reply, once each, and not again when they said to leave it", () => {
  const reply = "Built it.\n\nFOR ME:\n- Which price should the small box have?\n- May I write to the supplier?\n\nTESTS:\n- Open the shop\n";
  assert.deepEqual(R.harvestForMe(reply), ["Which price should the small box have?", "May I write to the supplier?"]);
  assert.deepEqual(R.harvestTests(reply), ["Open the shop"]);
  assert.equal(R.withoutLists(reply), "Built it.");
  let i = 0;
  let list = R.mergeForMe([], [{ text: "Which price should the small box have?" }], 1, now, () => `f-aaaa${++i}`);
  list = R.mergeForMe(list, [{ text: "which price should the small box have" }, { text: "Say it", say: ["push it"] }], 2, now, () => `f-aaaa${++i}`);
  assert.deepEqual(list.map((x) => x.say ?? x.text), ["which price should the small box have", ["push it"]]);
  list[0].done = { at: now, how: "left" };
  assert.equal(R.mergeForMe(list, [{ text: "Which price should the small box have?" }], 3, now + MIN, () => "f-new1").filter((x) => !x.done).length, 1, "left alone");
  assert.equal(R.saysWaiting("I need the key.\nAUTOPILOT: WAITING"), true);
  assert.equal(R.saysWaiting("AUTOPILOT: WAITING means that I wait."), false);
});
await t("the owner's answers go in front of the next message", () => {
  const d = decide({}, said("x"), { worked: true, answers: [{ q: "Which price?", a: "12 euro" }, { q: "Say it", a: "push it", say: true }, { q: "", a: "Do the login page first", say: true }] });
  assert.match(d.prompt, /^Do the login page first\nMy answers to what you kept for me:\n- About "Which price\?": 12 euro\n- push it\n\n/);
});
await t("a turn, read from the session's own record", () => {
  const at = (k) => new Date(now + k * 1000).toISOString();
  const u = (k, text, more = {}) => JSON.stringify({ type: "user", timestamp: at(k), message: { content: text }, ...more });
  const a = (k, content, stop) => JSON.stringify({ type: "assistant", timestamp: at(k), message: { content, stop_reason: stop } });
  const msg = `Go on.\n\n${R.untilFooter({ goal: "", turns: 0, until: { live: false } })}`;
  const lines = [a(-60, [{ type: "text", text: "Old." }], "end_turn"), u(0, msg), a(5, [{ type: "text", text: "Looking." }, { type: "tool_use", name: "Read", input: {} }], "tool_use"), u(6, [{ type: "tool_result" }]), a(9, [{ type: "text", text: "Done it." }], "end_turn")];
  const r = R.readTurn(lines, now - 1000);
  assert.deepEqual([r.said, r.ended, r.tools, r.whole, r.owner.length], ["Done it.", true, 1, true, 0], "its own message isn't the owner's");
  assert.equal(R.readTurn(lines.slice(0, 4), now - 1000).ended, false);
  const mine = R.readTurn([...lines, u(20, "What about the menu?"), u(21, "<system-reminder>x</system-reminder>"), u(22, "job done", { origin: { kind: "task-notification" } })], now - 1000);
  assert.deepEqual([mine.owner.map((x) => x.text), mine.ended], [["What about the menu?"], false]);
  assert.ok(R.readTurn([...lines, u(30, "[Request interrupted by user]")], now - 1000).interruptedAt);
  assert.match(R.readTurn([lines[1], JSON.stringify({ type: "assistant", isApiErrorMessage: true, timestamp: at(3), message: { content: [{ type: "text", text: "limit reached" }] } })], now - 1000).error, /limit reached/);
});
await t("the words under each message are folded away and known again", () => {
  const p = `Yes\n\n${R.untilFooter({ goal: "", turns: 0, until: { live: true } })}`;
  assert.ok(K.pilotFoot(p).startsWith(R.FOOT));
  assert.equal(K.shortGoing(p), "Yes");
  assert.equal(K.goingWordsOf(p), K.pilotFoot(p));
  assert.equal(K.shortGoing(`I read "--- Autopilot (Daedalus)" there`), `I read "--- Autopilot (Daedalus)" there`);
  assert.equal(K.goingIn([{ text: p, ts: 1 }]), null, "it isn't the other standing order");
  assert.equal(K.goingLabel("Yes", "live", true), "Yes, and keep going until I stop it");
});

const pilot = (more = {}) => ({ id: "ap-abcd12", host: "PC1", label: "Kitchen", key: "claude:aaaaaaaa", tool: "claude", folder: "C:\\shop", title: "Shop", goal: "", until: { live: false }, state: "running", turns: 3, maxTurns: 30, maxHours: 4, startedAt: now - 2 * 3600_000, forMe: [], testsOpen: 0, log: [], ...more });
await t("on the Board: one line with Stop; what it keeps is a card that rings only when it can't go on", () => {
  const on = V.pilotItems([pilot({ now: "Turn 3 is running" })], now);
  assert.deepEqual(on.map((i) => [i.id, i.state, i.actions.map((a) => a.label)]), [["pilot:PC1:ap-abcd12", "running", ["Stop"]]]);
  assert.match(on[0].detail, /^Turn 3 is running\. Until you stop it, on its PC · turn 3 · on for 2 h/);
  const q = [{ id: "f-abcd1", text: "Which price?", at: now - MIN }];
  const kept = V.pilotItems([pilot({ forMe: q })], now);
  assert.deepEqual(kept.map((i) => [i.state, i.told ?? false]), [["running", false], ["waiting", true]]);
  const stuck = V.pilotItems([pilot({ state: "held", rest: { kind: "you", why: "It can't go on before you answer.", at: now - MIN }, forMe: q })], now);
  assert.deepEqual(stuck.map((i) => [i.state, i.told ?? false, i.actions.map((a) => a.label)]), [["waiting", false, ["Go on", "Stop"]]]);
  assert.notEqual(stuck[0].id, kept[1].id, "it rings again for a new reason");
  assert.equal(V.pilotItems([pilot({ state: "stopped", endedAt: now })], now).length, 0, "the owner stopped it: they know");
  assert.match(V.pilotNow(pilot({ rest: { kind: "limit", why: "The plan is at its limit: resets 11pm", at: now, until: now + 3600_000 } }), now), /resets 11pm\. It goes on at /);
  assert.equal(V.pilotNow(pilot({ rest: { kind: "limit", why: "The plan is at its limit.", at: now, until: now + 3600_000 } }), now).startsWith("The plan is at its limit. It goes on at "), true);
});
await t("another machine's answer: only what is known, under that machine's name", () => {
  const [p] = V.cleanPilots([{ ...pilot({ host: "Evil", label: "Evil" }), secret: 1, forMe: [{ id: "f-abcd1", text: "Q", at: 1, say: ["yes", 4, "x".repeat(99)] }, { id: "../x", text: "no" }] }], "PC2", "Desk");
  assert.deepEqual([p.host, p.label, "secret" in p, p.forMe], ["PC2", "Desk", false, [{ id: "f-abcd1", text: "Q", at: 1, say: ["yes"] }]]);
  assert.deepEqual(V.cleanPilots([{ id: "x" }, null, 4], "a", "b"), []);
  assert.match(V.pilotLines([pilot({ last: { at: now, text: "Built the cart." }, forMe: [{ id: "f-abcd1", text: "Q", at: 1 }] })], now)[0], /^"Shop" on Kitchen: until you stop it.* It said last: Built the cart\. It keeps 1 question for the owner\.$/);
});
await t("the rules stay free of imports", () => {
  for (const f of ["autopilotRules", "autopilotViewRules", "keepGoingRules"]) assert.doesNotMatch(fs.readFileSync(path.join(LIB, `${f}.ts`), "utf8"), /^import /m, f);
  assert.equal(typeof N.cantUndo, "function");
});

// ─── the engine, with a clock of its own ───
const A = await lib("autopilot");
let clock = now;
Date.now = () => clock;
const KEY = "claude:11111111-aaaa";
const FILE = path.join(DIR, "shop", "session.jsonl");
const line = (o) => fs.appendFileSync(FILE, `${JSON.stringify({ timestamp: new Date(clock).toISOString(), ...o })}\n`);
const wrote = (text) => line({ type: "user", message: { content: text }, origin: { kind: "human" } });
const answers = (text, tools = 1) => {
  for (let i = 0; i < tools; i++) line({ type: "assistant", message: { content: [{ type: "tool_use", name: "Edit", input: {} }], stop_reason: "tool_use" } });
  line({ type: "assistant", message: { content: [{ type: "text", text }], stop_reason: "end_turn" } });
};
const fresh = () => {
  fs.writeFileSync(FILE, "");
  fs.rmSync(path.join(DIR, "data"), { recursive: true, force: true });
  fs.mkdirSync(path.join(DIR, "data"));
  Object.assign(W, { jobs: [], open: [], events: [], notes: [], out: null, commands: true, paused: false, slow: 0, fail: null, moved: false, files: { [KEY]: FILE }, sessions: [{ key: KEY, id: "11111111-aaaa", tool: "claude", title: "Shop", cwd: path.join(DIR, "shop") }] });
  clock += 60 * MIN;
  line({ type: "assistant", message: { content: [{ type: "text", text: "Shall I go on?" }], stop_reason: "end_turn" } });
  clock += MIN;
};
const idle = async () => {
  while (globalThis.__mcAutopilot.ticking) await new Promise((r) => setTimeout(r, 2));
};
const pass = async (ms) => {
  await idle(); // Start and Go on look at once by themselves
  clock += ms;
  await A.autopilotTick();
};
const jobs = () => W.jobs.filter((j) => j.origin === "autopilot");
const view = async () => (await A.pilotsHere())[0];
/** the session's window takes the message: the job is settled at once, the turn goes on */
const taken = () => {
  const j = jobs().at(-1);
  Object.assign(j, { status: "done", live: true, reply: "Sent into the open session, as if you had typed it there. It works on it in its own window.", finishedAt: clock });
  wrote(j.prompt);
  W.open = [{ key: KEY, status: "running", since: clock }];
};
const windowEnds = (text, tools = 1) => {
  answers(text, tools);
  W.events.push({ key: KEY, kind: "finished", ts: clock, message: text.slice(0, 80), turnMs: clock - jobs().at(-1).finishedAt, toolCalls: tools });
  W.open = [{ key: KEY, status: "idle" }];
};
const headless = (reply) => {
  answers(reply);
  Object.assign(jobs().at(-1), { status: "done", reply, finishedAt: clock });
};

await t("put on a session with the owner's answer: that is its first message, in the same session", async () => {
  fresh();
  const r = await A.autopilotStart({ key: KEY, until: true, live: false, permitAuto: true, branch: false, say: "Yes", answers: clock - MIN });
  assert.match(r.reply, /^On Autopilot until you stop it\. Nothing goes live\./);
  await pass(0);
  assert.equal(jobs().length, 1);
  const j = jobs()[0];
  assert.deepEqual([j.mode, j.key, j.whenFree, j.same, j.noFallback, j.permit], ["reply", KEY, true, true, true, "auto"]);
  assert.match(j.prompt, /^Yes\n\n--- Autopilot \(Daedalus\), turn 1, until I stop you ---/);
  await assert.rejects(A.autopilotStart({ key: KEY, until: true }), /on Autopilot already/);
  W.moved = true;
  W.sessions.push({ key: "claude:22222222-bbbb", id: "22222222-bbbb", tool: "claude", title: "Other", cwd: DIR });
  await assert.rejects(A.autopilotStart({ key: "claude:22222222-bbbb", until: true, say: "Yes", answers: 5 }), /carried on since it asked/);
});
await t("a session open in its own window: the next message waits for the END of the turn, not for the window to take it", async () => {
  taken();
  for (let i = 0; i < 6; i++) await pass(5 * MIN);
  assert.equal(jobs().length, 1, "half an hour at work: nothing is sent over it");
  assert.match((await view()).now, /window/);
  windowEnds("The cart works.\n\nFOR ME:\n- Which price should the small box have?\n\nTESTS: none");
  await pass(20_000);
  assert.equal(jobs().length, 2);
  const v = await view();
  assert.deepEqual([v.forMe.map((x) => x.text), v.last.text, v.turns], [["Which price should the small box have?"], "The cart works.", 2]);
});
await t("a run with a goal had the same fault: it waits for the window now too", async () => {
  await A.autopilotStop(null, { id: (await view()).id });
  fresh();
  await A.autopilotStart({ folder: path.join(DIR, "shop"), key: KEY, goal: "Add a cart to the shop", branch: false });
  await pass(0);
  taken();
  for (let i = 0; i < 6; i++) await pass(5 * MIN);
  assert.equal(jobs().length, 1);
  windowEnds("Half of it works.");
  await pass(20_000);
  assert.equal(jobs().length, 2);
  await A.autopilotStop(path.join(DIR, "shop"));
});
await t("an answer from the owner goes along with the next message, once", async () => {
  fresh();
  await A.autopilotStart({ key: KEY, until: true, live: true });
  await pass(0);
  headless("Built.\n\nFOR ME:\n- Which price should the small box have?");
  await pass(20_000);
  const v = await view();
  await A.autopilotTell({ id: v.id, what: "answer", item: v.forMe[0].id, text: "12 euro" });
  assert.match((await A.autopilotTell({ id: v.id, what: "answer", item: v.forMe[0].id, text: "12 euro" })).reply, /already has that answer/, "pressed on two pages: it goes once");
  await A.autopilotTell({ id: v.id, what: "leave", item: v.forMe[0].id });
  await assert.rejects(A.autopilotTell({ id: v.id, what: "answer", item: "f-gone", text: "13" }), /no longer on its list/);
  assert.equal((await view()).forMe.length, 0);
  clock += MIN;
  headless("More built.");
  await pass(20_000);
  assert.match(jobs().at(-1).prompt, /^My answers to what you kept for me:\n- About "Which price should the small box have\?": 12 euro/);
  clock += MIN;
  headless("Even more.");
  await pass(20_000);
  assert.doesNotMatch(jobs().at(-1).prompt, /12 euro/);
  assert.equal(jobs().length, 4);
});
await t("words that put things live: with Live too it goes on, on its PC they are kept for the owner as a button", async () => {
  const reply = 'All checks pass. Say "push the release now" and I put it live.';
  headless(reply);
  await pass(20_000);
  assert.equal((await view()).forMe.length, 0, "live too");
  await A.autopilotStop(null, { id: (await view()).id });
  fresh();
  await A.autopilotStart({ key: KEY, until: true, live: false });
  await pass(0);
  headless(reply);
  await pass(20_000);
  assert.deepEqual((await view()).forMe.map((x) => x.say), [["push the release now"]]);
  assert.equal(jobs().length, 2, "and the work goes on");
});
await t("at the plan's limit it rests until the reset and then carries on by itself", async () => {
  Object.assign(jobs().at(-1), { status: "error", error: `Claude AI usage limit reached|${Math.round((clock + 90 * MIN) / 1000)}`, finishedAt: clock });
  await pass(20_000);
  assert.deepEqual([(await view()).state, (await view()).rest.kind], ["held", "limit"]);
  for (let i = 0; i < 4; i++) await pass(20 * MIN);
  assert.equal(jobs().length, 2);
  await pass(15 * MIN);
  assert.equal(jobs().length, 3);
  assert.match(jobs().at(-1).prompt, /^Carry on where you stopped\./);
  assert.equal((await view()).rest, undefined);
});
await t("a sign-in that ran out: it rests, and goes on once that is put right", async () => {
  W.out = "out";
  headless("Fine.");
  await pass(20_000);
  assert.equal((await view()).rest.kind, "sign-in");
  await pass(3 * 60 * MIN);
  assert.equal(jobs().length, 3);
  W.out = null;
  await pass(20_000);
  assert.equal(jobs().length, 4);
});
await t("nothing can go on before the owner: it waits, says why, and starts again with their words", async () => {
  headless("I need the shop's opening hours for this.\n\nFOR ME:\n- What are the opening hours?\n\nAUTOPILOT: WAITING");
  await pass(20_000);
  const v = await view();
  assert.equal(v.rest.kind, "you");
  assert.equal(V.pilotItems([v], clock).filter((i) => i.state === "waiting" && !i.told).length, 1);
  await pass(5 * 60 * MIN);
  assert.equal(jobs().length, 4);
  await A.autopilotTell({ id: v.id, what: "go", text: "Leave the hours out for now." });
  await pass(0);
  assert.equal(jobs().length, 5);
  assert.match(jobs().at(-1).prompt, /^Leave the hours out for now\.\n\nCarry on where you stopped\./);
});
await t("the owner at its window: not talked over, then it goes on; a stop typed there is a stop", async () => {
  headless("Next bit done.");
  clock += 5_000;
  wrote("How does the menu look on a phone?");
  clock += 30_000;
  answers("It folds.", 0);
  await pass(MIN);
  assert.equal(jobs().length, 5, "they are in it");
  await pass(5 * MIN);
  assert.equal(jobs().length, 5);
  await pass(6 * MIN);
  assert.equal(jobs().length, 6);
  // two things kept: writing about something else leaves both, saying the words it waited for settles that one
  headless('And the next.\n\nFOR ME:\n- Which price should the small box have?\n- Say "push it" when the shop may go live.');
  await pass(20_000);
  assert.equal(jobs().length, 7);
  assert.deepEqual((await view()).forMe.slice(-2).map((x) => x.say), [undefined, ["push it"]], "words it names are buttons");
  headless("More.");
  clock += 5_000;
  wrote("The footer is too dark. And push it.");
  clock += 30_000;
  answers("Lighter now, and pushed.", 1);
  await pass(12 * MIN);
  assert.equal(jobs().length, 8);
  assert.deepEqual((await view()).forMe.slice(-2).map((x) => x.text), ["What are the opening hours?", "Which price should the small box have?"]);
  assert.deepEqual([R.saysIt("OK, push it!", "push it"), R.saysIt("push items", "push it")], [true, false]);
  headless("The next one.");
  clock += 5_000;
  wrote("ok stop here");
  await pass(20_000);
  await pass(60 * MIN);
  assert.equal(jobs().length, 8);
  const v = await view();
  assert.deepEqual([v.state, v.why], ["stopped", 'You told it to stop ("ok stop here").']);
  assert.equal(W.notes.length, 0, "the owner stopped it: no alert about that");
});
await t("Stop takes back a message that still waits, and says what was kept", async () => {
  fresh();
  await A.autopilotStart({ key: KEY, until: true });
  await pass(0);
  headless("Built.\n\nFOR ME:\n- Which colour?");
  await pass(20_000);
  jobs().at(-1).status = "queued";
  const r = await A.autopilotStop(null, { id: (await view()).id });
  assert.equal(jobs().at(-1).withdrawn, true);
  assert.match(r.reply, /It had kept this for you: Which colour\?/);
  await pass(60 * MIN);
  assert.equal(jobs().length, 2);
});
await t("two looks at the same moment send one message; a message that couldn't be sent is tried again", async () => {
  fresh();
  W.slow = 30;
  await A.autopilotStart({ key: KEY, until: true, say: "Go" });
  await Promise.all([A.autopilotTick(), A.autopilotTick(), A.autopilotTick()]);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(jobs().length, 1);
  await A.autopilotStop(null, { id: (await view()).id });
  fresh();
  W.slow = 0;
  W.fail = "The disk is full.";
  await A.autopilotStart({ key: KEY, until: true, say: "Go" });
  await pass(0);
  const v = await view();
  assert.deepEqual([v.rest.kind, v.turns, /disk is full/.test(v.rest.why)], ["trouble", 0, true]);
  W.fail = null;
  await pass(6 * MIN);
  assert.match(jobs().at(-1).prompt, /^Go\n\n/);
});
await t("a machine that doesn't let sessions run commands: it goes on with files only, and says so", async () => {
  await A.autopilotStop(null, { id: (await view()).id });
  fresh();
  W.commands = false;
  const r = await A.autopilotStart({ key: KEY, until: true, permitAuto: true });
  assert.match(r.reply, /only edits files/);
  await pass(0);
  assert.equal(jobs()[0].permit, undefined);
  assert.equal(await A.pilotAtWork(), true, "the machine is kept awake for it");
  await A.autopilotStop(null, { id: (await view()).id });
  assert.equal(await A.pilotAtWork(), false);
  assert.equal(await A.piloted(KEY), false);
});
console.log(`\n${n} tests passed`);
