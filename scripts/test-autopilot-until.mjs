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
const W = (globalThis.__w = { jobs: [], open: [], events: [], notes: [], out: null, commands: true, paused: false, slow: 0, fail: null, n: 0, files: {}, sessions: [], plan: [], planAsked: [], planFails: false, killed: [], live: new Map() });
const stubs = {
  "./sessionActions": `const w = globalThis.__w;
    export const newJobId = () => "job-" + ++w.n;
    export const listJobs = async () => { if (w.jobsBusy) throw new Error("EBUSY: data/session-jobs.json"); return w.jobs.map((j) => ({ ...j })); };
    export const killTree = (pid) => { w.killed.push(pid); w.live.clear(); };
    export const lineMoves = async () => { w.moves = (w.moves ?? 0) + 1; };
    export const withdrawJob = async (id, why) => { const j = w.jobs.find((x) => x.id === id); j.status = "error"; j.error = why; j.withdrawn = true; };
    export const startJob = async (b) => { if (b.mode === "stop") { w.jobs.find((x) => x.id === b.jobId).status = "stopped"; return {}; } if (w.slow) await new Promise((r) => setTimeout(r, w.slow)); if (w.fail) throw new Error(w.fail); const j = { status: "running", createdAt: Date.now(), startedAt: Date.now(), ...b, id: b.id ?? newJobId() }; w.jobs.push(j); return j; };`,
  "./sessions": `const w = globalThis.__w; export const sessionsSnapshot = async () => ({ sessions: w.sessions }); export const findSessionFile = async (k) => w.files[k]; export const liveClaudeProcesses = async () => w.live;`,
  "./cluster": `export const readConfig = async () => ({ label: "Kitchen" });`,
  "./sessionLimits": `const w = globalThis.__w; export const readLimits = () => ({ commands: w.commands, autoChecks: false });`,
  "./projectChecks": `export const readChecks = async () => [];`,
  "./fleetPause": `const w = globalThis.__w; export const isPaused = () => w.paused;`,
  "./board": `import { settleHanded } from "./liveReplyRules"; const w = globalThis.__w; export const settledReplies = async (js) => js.map((j) => settleHanded(j, w.events, w.open, Date.now()));`,
  "./standIn": `const w = globalThis.__w; export const claudeOut = () => w.out;`,
  "./sessionEvents": `const w = globalThis.__w; export const recordSessionNote = async (n) => { w.notes.push(n); }; export const eventsOfSession = async (k) => ({ events: w.events.filter((e) => e.key === k) });`,
  "./codeOps": `export const resolveFolder = async (f) => f; export const isRepo = async () => false; export const codeStatus = async () => ({}); export const codeBranch = async () => ({});`,
  "./planUse": `const w = globalThis.__w; export const planOf = async (tool, fresh) => { w.planAsked.push([tool, fresh]); await w.gate; if (w.planFails) throw new Error("no"); return w.plan; };`,
  "./sessionInbox": `const w = globalThis.__w; export const sessionMovedOn = async () => w.moved === true; export const takesNow = async () => w.takesNow === true; export const oldWindow = async () => w.oldWindow === true; export const answersLate = async (key, turn) => { (w.lateAsked ??= []).push([key, turn]); return w.late === true; };`,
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
await t("rule 308: what was tried and doesn't work goes with the next message, whichever it is; only what is in it counts as told", () => {
  const list = (n) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, text: `Thing ${i} opens`, note: i ? undefined : "a blank page" }));
  const with_ = (n, more = {}) => ({ ...none, tried: list(n), ...more });
  const one = decide({ checkFails: 0 }, said("Built it."), {}, with_(1));
  assert.match(one.prompt, /^This was tried and doesn't work:\n- "Thing 0 opens": a blank page\n\nFind the cause/);
  assert.deepEqual([one.why, one.told, one.checkFails, one.idle], ["something it built doesn't work", ["t0"], 0, 0]);
  // it is no failed check: many turns in a row are nothing to go back a commit for, or to stop at
  for (const k of [2, 5]) assert.deepEqual([decide({ checkFails: k }, said("x"), {}, with_(1))].map((d) => [d.action, d.checkFails, /last commit/.test(d.prompt)]), [["nudge", 0, false]]);
  const many = decide({}, said("x"), {}, with_(R.TRIED_MAX + 2));
  assert.deepEqual(many.told, list(R.TRIED_MAX).map((x) => x.id), "the rest goes with the message after it");
  assert.ok(many.told.every((_, i) => many.prompt.includes(`"Thing ${i} opens"`)) && !many.prompt.includes(`"Thing ${R.TRIED_MAX} opens"`));
  // with the project's own checks, after a rest, and after a turn that broke off
  const both = decide({}, said("x"), {}, with_(1, { expected: true, failed: [{ name: "tests", message: "2 tests failed" }] }));
  assert.match(both.prompt, /^The project's checks failed after your last turn:[\s\S]+This was tried and doesn't work:/);
  assert.deepEqual([both.told, both.checkFails], [["t0"], 1]);
  const rest = { kind: "limit", why: "at its limit", at: now - 3600_000, until: now - 1 };
  const on = decide({ rest }, said("x"), {}, with_(1));
  assert.match(on.prompt, /^Carry on where you stopped\.\n\nThis was tried and doesn't work:/);
  assert.deepEqual(on.told, ["t0"]);
  assert.match(decide({}, { status: "error", error: "Overloaded.", finishedAt: now }, {}, with_(1)).prompt, /Thing 0 opens/);
  // it had nothing left to do, and now it has. Not where its turns or checks went wrong again and again
  const you = { kind: "you", why: "It found nothing more worth doing", at: now - 3600_000 };
  assert.equal(decide({ rest: you }, said("x"), {}).action, "wait");
  assert.equal(decide({ rest: you }, said("x"), {}, with_(1)).why, "something it built doesn't work");
  assert.equal(decide({ rest: you, checkFails: 6 }, said("x"), {}, with_(1)).action, "wait");
  assert.equal(decide({}, said("x"), {}).told, undefined);
});
await t("rule 308: what it put right and names again is to be tried anew", () => {
  const list = [{ id: "a", text: "The price shows on a phone.", turn: 1, at: 1, status: "failed", note: "cut off", sentAt: 5 }, { id: "b", text: "The list opens", turn: 1, at: 1, status: "failed" }, { id: "c", text: "The form sends", turn: 1, at: 1, status: "passed" }];
  const got = R.mergeTests(list, ["the price shows on a phone", "The list opens", "The form sends", "A new thing"], 4, 9, (i) => `n${i}`);
  assert.deepEqual(got.map((x) => [x.id, x.status, x.since]), [["a", "open", 9], ["b", "failed", undefined], ["c", "passed", undefined], ["n3", "open", undefined]], "one it hasn't been told of yet stays failed");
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
await t("rule 282: the session sees what is on the owner's list, and takes back what is over", () => {
  let i = 0;
  const id = () => `f-bbbb${++i}`;
  let list = R.mergeForMe([], [{ text: "Connect the shop's mailbox on PC-1: Email, Settings, + Mailbox." }, { text: "Which price should the small box have?" }], 1, now, id);
  assert.deepEqual(list.map((x) => x.n), [1, 2]);
  const foot = R.untilFooter({ goal: "", turns: 1, until: { live: false }, forMe: list });
  assert.match(foot, /On my list from you already[^\n]*\n1\. Connect the shop's mailbox[^\n]*\n2\. Which price[^\n]*\nIf I have done one/);
  assert.doesNotMatch(R.untilFooter({ goal: "", turns: 1, until: { live: false }, forMe: [] }), /On my list/);
  // the same in other words is the same line, with the newest words
  list = R.mergeForMe(list, [{ text: "On PC-1, connect the mailbox of the shop (Email, then Settings, then + Mailbox)." }], 2, now, id);
  assert.deepEqual(list.map((x) => [x.n, x.text.slice(0, 8)]), [[1, "On PC-1,"], [2, "Which pr"]]);
  // two needs that look alike are two
  for (const [a, b] of [
    ["Connect Gmail on PC-1: Email, Mailboxes & settings, + Gmail.", "Connect Apple mail on PC-1: Email, Mailboxes & settings, + Apple."],
    ["Renew the Google sign-in on PC-1 in the Inbox.", "Renew the Google sign-in on PC-2 in the Inbox."],
    ["Which price should the small box have?", "Which price should the large box have?"],
    ["May I write to the supplier?", "May I write to the customer?"],
    ["May I send the spring newsletter to all members of the Oakfield shop on Monday morning?", "May I send the spring newsletter to all members of the Elmfield shop on Monday morning?"],
    ["Should the prices in the shop's list be shown with tax for every customer?", "Should the prices in the shop's list be shown without tax for every customer?"],
    ["May I close the bills of the customers who have paid since Monday morning?", "May I close the bills of the customers who have not paid since Monday morning?"],
    ["May I move the 12 old boxes from the front shelf to the back room today?", "May I move the 40 old boxes from the front shelf to the back room today?"],
  ]) assert.equal(R.sameNeed(a, b), false, `${a} / ${b}`);
  assert.equal(R.sameNeed("Renew the Google sign-in on PC-1 by tonight (Inbox card).", "Tonight at the latest: renew the Google sign-in on PC-1, its card is in the Inbox."), true);
  // settled by its number
  assert.deepEqual(["SETTLED: 2", "**SETTLED:** 1, 3 and 4", "- SETTLED: #7."].map((x) => R.settledNumbers(`Built.\n${x}\nTESTS: none`)), [[2], [1, 3, 4], [7]]);
  for (const x of ["It is settled: 2 prices.", "SETTLED: the price", "like `SETTLED: 1` says", "SETTLED:"]) assert.deepEqual(R.settledNumbers(x), [], x);
  assert.equal(R.withoutLists("Built it.\nSETTLED: 2\n\nFOR ME:\n- Which colour?"), "Built it.");
  const after = R.settleForMe(list, [2, 9], now);
  assert.deepEqual(after.map((x) => x.done?.how), [undefined, "settled"]);
  assert.equal(R.mergeForMe(after, [{ text: "Which price should the small box have?" }], 3, now, id).at(-1).n, 3, "asked again later: a new line with a number of its own");
});
await t("two things that end with the same short words are two, and such words go with their question", () => {
  let i = 0;
  const id = () => `f-cccc${++i}`;
  const two = [{ text: 'Sign in on the supplier\'s page, then say "done".', say: ["done"] }, { text: 'Plug the printer in again, then say "done".', say: ["done"] }];
  assert.equal(R.mergeForMe([], two, 1, now, id).length, 2);
  assert.equal(R.mergeForMe(R.mergeForMe([], two, 1, now, id), two, 2, now, id).length, 2, "the next turn doesn't double them");
  const push = (text) => ({ text, say: ["push it now"] });
  assert.equal(R.mergeForMe([], [push('Say "push it now" for the menu.'), push('Say "push it now" for the sign.')], 1, now, id).length, 2, "two lines of one reply");
  assert.deepEqual(R.mergeForMe(R.mergeForMe([], [push('Say "push it now" for the menu.')], 1, now, id), [push('Menu and sign wait: say "push it now".')], 2, now, id).map((x) => x.text), ['Menu and sign wait: say "push it now".'], "the newest wording says what they are for");
  assert.deepEqual(["done", "Yes.", "ok", "push it now", "release the shop"].map(R.standsAlone), [false, false, false, true, true]);
});
await t("a long question goes to the session whole", () => {
  const q = `${"The list came in two versions, and the second one has the new prices. ".repeat(6)}May I use the second list and delete the first one for good?`;
  assert.ok(q.length > 400 && q.length < 600);
  assert.match(R.answersText([{ q, a: "Yes, go ahead" }]), /delete the first one for good\?": Yes, go ahead$/);
});
await t("the question as a card showed it, and the one that is asked now", () => {
  for (const [kept, shown] of [["May I rename it? I'd say yes: it helps.", "May I rename it?"], ["Which colour? [blue | red] Answer by Friday.", "Which colour? Answer by Friday."], ["May I  rename it", "May I rename it?"]]) assert.equal(R.sameWording(kept, shown), true, kept);
  for (const [kept, shown] of [["May I rename the Elmfield shop?", "May I rename the Oakfield shop?"], ["May I rename it? It costs 50 euros.", "May I rename it?"]]) assert.equal(R.sameWording(kept, shown), false, kept);
});
await t("the owner's answers go in front of the next message", () => {
  const d = decide({}, said("x"), { worked: true, answers: [{ q: "Which price?", a: "12 euro" }, { q: "Say it", a: "push it", say: true }, { q: "", a: "Do the login page first", say: true }] });
  assert.match(d.prompt, /^Do the login page first\nMy answers to what you kept for me:\n- About "Which price\?": 12 euro\n- push it\n\n/);
});
await t("answers for a session in the middle of its turn", () => {
  const p = R.nowText([{ q: "Which price?", a: "12 euro" }, { q: "", a: "Do the login page first", say: true }]);
  assert.match(p, /^Do the login page first\nMy answers to what you kept for me:\n- About "Which price\?": 12 euro\n\n--- Autopilot \(Daedalus\), while you work ---\n/);
  assert.equal(K.shortGoing(p), 'Do the login page first\nMy answers to what you kept for me:\n- About "Which price?": 12 euro');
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
  // rule 293: what is typed while it works is the owner's; what Daedalus puts in for them isn't the owner at its window
  const q = (k, prompt, origin) => JSON.stringify({ type: "attachment", timestamp: at(k), attachment: { type: "queued_command", commandMode: "prompt", prompt, origin } });
  const from = { kind: "plugin", name: "daedalus", asUser: true };
  const typed = R.readTurn([...lines.slice(0, 4), q(7, "Use the blue one", { kind: "human" }), q(8, "And the menu", from), q(8, R.nowText([{ q: "", a: "stop" }]), from), q(8, "Tests are done.", { kind: "task-notification" })], now - 1000);
  assert.deepEqual([typed.owner.map((x) => [x.text, x.via === true]), typed.ended], [[["Use the blue one", false], ["And the menu", true]], false]);
  // "stop" sent from the phone is the owner's too; Autopilot's own message starts a turn and is nobody's word
  const row = (k, text) => JSON.stringify({ type: "user", timestamp: at(k), origin: from, message: { content: text } });
  assert.deepEqual(R.readTurn([...lines, row(30, "stop")], now - 1000).owner.at(-1).text, "stop");
  const begun = R.readTurn([...lines, row(30, `Go on.\n\n${R.FOOT}, turn 3, until I stop you ---`)], now - 1000);
  assert.deepEqual([begun.ended, begun.owner.some((x) => x.text.startsWith("Go on"))], [false, false]);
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

const pilot = (more = {}) => ({ id: "ap-abcd12", host: "PC1", label: "Kitchen", key: "claude:aaaaaaaa", tool: "claude", folder: "C:\\shop", title: "Shop", goal: "", until: { live: false }, state: "running", turns: 3, maxTurns: 30, maxHours: 4, startedAt: now - 2 * 3600_000, did: [], forMe: [], testsOpen: 0, log: [], ...more });

// ─── rule 278: part of the plan stays the owner's ───
const HOUR = 3600_000;
const used = (n, words = "this week's plan", resetsAt = now + 50 * HOUR) => ({ used: n, words, resetsAt });
await t("rule 278: it rests when only the owner's part of the plan is left, and only before a message", () => {
  const keep = { until: { live: false, keep: 20 } };
  const d = decide(keep, said("Built."), { worked: true, spent: used(81) });
  assert.deepEqual([d.action, d.rest.kind, d.rest.why, d.rest.until], ["rest", "plan", "81% of this week's plan is used, and it leaves you the last 20%.", now + 50 * HOUR + MIN]);
  assert.equal(decide(keep, said("Built."), { worked: true, spent: null }).action, "nudge");
  assert.equal(decide(keep, said("Built."), { worked: true }).action, "nudge", "a plan that doesn't tell holds nothing up");
  assert.equal(decide({}, said("Built."), { worked: true, spent: used(99) }).action, "nudge", "a run told to use all of it");
  assert.equal(decide(keep, { status: "running" }, { spent: used(99) }).action, "wait", "a turn is never cut off for it");
  assert.equal(decide({ ...keep, turns: 0 }, null, { spent: used(90) }).rest.kind, "plan", "also before the first message");
  assert.equal(decide(keep, said("AUTOPILOT: WAITING"), { spent: used(90) }).rest.kind, "you", "what waits for the owner comes first");
  assert.equal(decide({ ...keep, free: now + HOUR }, said("x"), { worked: true, spent: used(90) }).action, "nudge", "they said to use the rest");
  assert.equal(decide({ ...keep, free: now - 1 }, said("x"), { worked: true, spent: used(90) }).action, "rest", "for that week only");
});
await t("rule 278: out of that rest: at the reset, on their word, or when the plan started again early; what the last turn left is still done", () => {
  const rest = { kind: "plan", why: "81% used", at: now - HOUR, until: now + 5 * HOUR };
  const f = (more = {}) => ({ until: { live: false, keep: 20 }, rest, ...more });
  assert.equal(decide(f(), said("x"), {}).action, "wait");
  assert.equal(decide(f(), said("x"), { answers: [{ q: "a", a: "b" }] }).action, "wait", "an answer is no leave to use their part");
  assert.equal(decide(f(), said("x"), { owner: { wroteAt: now - 30 * MIN, here: false } }).action, "wait");
  assert.equal(decide(f(), said("x"), { spent: used(84) }).action, "wait");
  assert.equal(decide(f({ go: true }), said("x"), { spent: used(84) }).action, "nudge");
  assert.equal(decide(f(), said("x"), { spent: null, worked: true }).action, "nudge");
  const bad = { expected: true, running: false, failed: [{ name: "tests", message: "2 tests failed" }] };
  const on = R.decide(run(f({ rest: { ...rest, until: now - 1 } })), said("x"), bad, now, {});
  assert.match(on.prompt, /^The project's checks failed after your last turn:/, "not just: carry on");
  assert.equal(R.decide(run(f({ rest: { ...rest, until: now - 1 } })), said("x"), none, now, { spent: used(88, "this week's plan", now + 9 * HOUR) }).rest.until, now + 9 * HOUR + MIN, "still too full: it rests again");
});
await t("rule 278: on the pages: how much it leaves, when it goes on, and a card only for a rest longer than a night", () => {
  const p = (until, more = {}) => pilot({ until: { live: false, keep: 20 }, state: "held", rest: { kind: "plan", why: "81% of this week's plan is used, and it leaves you the last 20%.", at: now, until, ...more } });
  assert.match(V.pilotHow(p(now + HOUR), now), /^until you stop it, on its PC, leaves you 20% of the plan · /);
  assert.match(V.pilotNow(p(now + 50 * HOUR), now), /the last 20%\. It goes on (Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d/);
  assert.match(V.pilotNow(p(now + 6.5 * 24 * HOUR), now), /It goes on Jan \d+ /, "a week ahead a weekday could be today's");
  assert.deepEqual(V.pilotItems([p(now + 4 * HOUR)], now).map((i) => i.state), ["running"]);
  const [card, ...more] = V.pilotItems([p(now + 50 * HOUR)], now);
  assert.deepEqual([card.state, card.told ?? false, card.kindLabel, card.actions.map((a) => a.label), more.length], ["waiting", false, "Autopilot is resting", ["Go on, use the rest", "Let it rest"], 0]);
  assert.deepEqual(V.pilotItems([p(now + 50 * HOUR, { fine: true })], now).map((i) => i.state), ["running"], "they let it rest");
  const [c] = V.cleanPilots([p(now + 50 * HOUR, { fine: true })], "PC2", "Desk");
  assert.deepEqual([c.until, c.rest.fine], [{ live: false, keep: 20 }, true]);
  assert.deepEqual([undefined, "20", 20, 150, -4, 19.6].map(R.cleanKeep), [undefined, undefined, 20, 90, 0, 20]);
});

// ─── rule 279: what it got done ───
await t("rule 279: a turn's own first line says what it got done", () => {
  const f = R.untilFooter({ goal: "", turns: 0, until: { live: false } });
  for (const x of [f, R.rulesFooter({ goal: "g", turns: 0, maxTurns: 3 })]) assert.match(x, /Begin your reply with one line that says in plain words what this turn got done\./);
  assert.equal(R.didLine("**Added a search box to the shop**, with tests.\n\nMore about it."), "Added a search box to the shop, with tests.");
  assert.equal(R.didLine("## Done\n\n- Fixed the menu on [phones](http://x)\n- Other"), "Fixed the menu on phones");
  assert.equal(R.didLine("Menu:\nit folds on phones now."), "Menu: it folds on phones now.");
  assert.equal(R.didLine("---\n```\n\nThe cart remembers what was in it."), "The cart remembers what was in it.");
  assert.equal(R.didLine(""), undefined);
  assert.equal(R.didLine("Done."), "Done.");
  const long = R.didLine(`Built ${"a very long thing ".repeat(30)}`);
  assert.ok(long.length <= 220 && long.endsWith("…"));
  let l = R.addDid([], { turn: 1, at: 1, text: "A cart." });
  l = R.addDid(l, { turn: 2, at: 2, text: "a cart" });
  l = R.addDid(l, { turn: 3, at: 3, text: "A menu." });
  l = R.addDid(l, { turn: 3, at: 4, text: "A folding menu." });
  assert.deepEqual(l.map((x) => [x.turn, x.text]), [[1, "A cart."], [3, "A folding menu."]]);
  for (let i = 4; i < 90; i++) l = R.addDid(l, { turn: i, at: i, text: `Thing ${i}` });
  assert.equal(l.length, R.DID_KEEP);
});
await t("rule 279: the list on the pages, and the last day of it in the morning brief", () => {
  const d = (turn, h, text) => ({ turn, at: now - h * HOUR, text });
  const p = pilot({ did: [d(1, 40, "Old thing."), ...[9, 8, 7, 6, 5, 4, 3].map((h, i) => d(i + 2, h, `Step ${i + 2}.`))], log: [{ at: now - 3 * HOUR, text: "Turn 8: the next step." }, { at: now - 2 * HOUR, text: "You answered: 12 euro" }], last: { at: now, text: "x" } });
  assert.deepEqual(V.pilotStory(p).slice(0, 3).map((x) => [x.text, x.done]), [["You answered: 12 euro", false], ["Step 8.", true], ["Step 7.", true]]);
  assert.deepEqual(V.pilotStory(pilot({ log: [{ at: 1, text: "Started." }, { at: 2, text: "Turn 1: first turn." }] })).map((x) => x.text), ["Turn 1: first turn.", "Started."], "a run from before");
  assert.deepEqual(V.pilotStory(pilot({ log: [{ at: 1, text: "Started." }] })), [], "nothing to tell yet");
  const why = "81% is used.";
  assert.deepEqual(V.pilotStory({ ...p, rest: { kind: "plan", why, at: now }, log: [{ at: now - 90 * HOUR, text: `Rests: ${why}` }, { at: now, text: `Rests: ${why}` }] }).filter((x) => !x.done).map((x) => x.at), [now - 90 * HOUR], "why it rests now stands beside it");
  assert.match(V.pilotLines([p], now)[0], /In the last day it got done: Step 3; Step 4; Step 5; Step 6; Step 7; Step 8; and 1 step before that\.$/);
  assert.deepEqual(V.cleanPilots([{ ...pilot(), did: [{ turn: 1, at: 2, text: "A", x: 1 }, null, { turn: 2 }] }], "a", "b")[0].did, [{ turn: 1, at: 2, text: "A" }]);
});

await t("rule 305: a run that stands still is a card of its own that rings, with the way out", () => {
  const stuck = { since: now - MIN, why: "It can't go on: the session is open in a window on Kitchen PC.", shut: true };
  const [i, ...more] = V.pilotItems([pilot({ stuck, now: "Waits for the session to close (it is open now)" })], now);
  assert.equal(more.length, 0);
  assert.deepEqual([i.state, i.told, i.kindLabel, i.detail, i.at, i.actions.map((a) => a.label)], ["waiting", undefined, "Autopilot stands still", stuck.why, stuck.since, ["Close that window", "Stop"]]);
  assert.deepEqual(V.pilotItems([pilot({ stuck: { ...stuck, shut: undefined } })], now)[0].actions.map((a) => a.label), ["Stop"], "something is asked there");
  assert.equal(V.pilotNow(pilot({ stuck }), now), stuck.why);
  for (const x of [{ state: "held" }, { state: "done", endedAt: now }, { rest: { kind: "limit", why: "x", at: now } }, { sent: { what: "stop", at: now } }]) assert.equal(V.isStuck(pilot({ stuck, ...x })), false);
  // one at a time: its questions stay cards of their own beside it
  const q = [{ id: "f-abcd1", text: "Which price?", at: now - 5 * MIN }];
  const cards = V.askByAsk(V.pilotItems([pilot({ stuck, forMe: q })], now), now, 1);
  assert.deepEqual(cards.map((c) => [Boolean(c.part), c.pilot.forMe.length]), [[false, 0], [true, 1]]);
  assert.match(V.pilotLines([pilot({ stuck })], now)[0], /It can't go on/);
  // from another machine: only what this knows
  assert.deepEqual(V.cleanPilots([{ ...pilot(), stuck: { ...stuck, x: 1 } }], "PC1", "Kitchen")[0].stuck, stuck);
  for (const bad of [{ since: "1", why: "x" }, { since: 1 }, "x"]) assert.equal(V.cleanPilots([{ ...pilot(), stuck: bad }], "PC1", "Kitchen")[0].stuck, undefined);
});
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
await t("rule 292: a turn that runs tells what it has done so far; a turn that is over keeps what it committed", () => {
  const p = pilot({ now: "Run the tests", did: [{ turn: 1, at: now - 90 * MIN, text: "The cart works.", steps: ["Add the cart", "Test the cart"] }, { turn: 2, at: now - 60 * MIN, text: "Prices.", steps: ["Prices"] }], sofar: { said: { at: now - 4 * MIN, text: "The menu folds on a phone." }, steps: [{ at: now - 20 * MIN, text: "Fold the menu" }, { at: now - 5 * MIN, text: "Darker footer" }] }, log: [{ at: 1, text: "Started: x." }, { at: 2, text: "Turn 1: first turn." }] });
  assert.equal(V.pilotDone(p), 5, "what each turn committed, running or over (rule 345): 2 + 1 + 2");
  assert.deepEqual(V.pilotStory(p).map((x) => [x.text, x.steps]), [["Darker footer", undefined], ["Fold the menu", undefined], ["Prices.", undefined], ["The cart works.", ["Add the cart", "Test the cart"]], ["Started: x.", undefined]]);
  assert.equal(V.pilotSaid(p, now), "It wrote 4 min ago: The menu folds on a phone.");
  assert.equal(V.pilotSaid({ ...p, state: "stopped" }, now), "");
  assert.equal(V.pilotSaid({ ...p, sofar: { said: { at: now, text: "Hi." }, steps: [] } }, now), "It wrote just now: Hi.");
  assert.match(V.pilotLines([p], now)[0], /got done: The cart works; Prices; Fold the menu; Darker footer\./);
  const [c] = V.cleanPilots([{ ...p, sofar: { said: { at: 5, text: 7 }, steps: [{ at: 1, text: "x".repeat(300) }, null, { text: 4 }], more: 1 }, did: [{ turn: 1, at: 2, text: "A", steps: ["b", 4, null] }] }], "PC2", "Desk");
  assert.deepEqual([c.sofar, c.did], [{ steps: [{ at: 1, text: "x".repeat(160) }] }, [{ turn: 1, at: 2, text: "A", steps: ["b"] }]]);
  assert.equal("sofar" in V.cleanPilots([pilot()], "a", "b")[0], false);
});
await t("rule 292: a question already answered isn't kept again when the session repeats it before it has the answer", () => {
  const q = { text: "Which price should the small box have?" };
  const had = [{ id: "f-1", n: 1, turn: 1, at: 1, ...q, done: { at: now, how: "answered", text: "12" } }];
  assert.equal(R.mergeForMe(had, [q], 1, now, () => "f-2").filter((x) => !x.done).length, 1);
  assert.equal(R.mergeForMe(had, [q], 1, now, () => "f-2", [{ q: q.text }]).filter((x) => !x.done).length, 0);
  assert.match(R.untilFooter({ goal: "", turns: 0, until: { live: false } }), /In a long turn, write that as soon as you know it, in a message between two steps: I see it at once, and my answer can reach you while you still work\./);
});
await t("rule 373: a session that hears nothing while it works is told to take one step a turn", () => {
  const late = R.untilFooter({ goal: "", turns: 3, until: { live: true } }, true);
  assert.match(late, /I see it at once\. But what I answer or write reaches you only when your turn is over\. So take one step a turn: end it when that step is done, and after about an hour at the latest/);
  assert.doesNotMatch(late, /my answer can reach you while you still work/);
  assert.match(late, /then I'm reminded in time\. In a long turn/);
  assert.match(decide({}, said("Built the filter."), { worked: true, late: true }).prompt, /So take one step a turn/);
  assert.doesNotMatch(decide({}, said("Built the filter."), { worked: true }).prompt, /So take one step a turn/);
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
  Object.assign(W, { jobs: [], open: [], events: [], notes: [], out: null, commands: true, paused: false, slow: 0, fail: null, moved: false, plan: [], planAsked: [], planFails: false, files: { [KEY]: FILE }, sessions: [{ key: KEY, id: "11111111-aaaa", tool: "claude", title: "Shop", cwd: path.join(DIR, "shop") }] });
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
  // the message that just went shows it the line it kept in the turn before; the next turn finds it settled
  assert.match(jobs().at(-1).prompt, /On my list from you already[^\n]*\n1\. Which price should the small box have\?/);
  taken();
  await pass(5 * MIN);
  windowEnds("The price stands on the old page: 4 euros.\n\nSETTLED: 1\n\nFOR ME:\n- Which colour?\n\nTESTS: none");
  await pass(20_000);
  const w = await view();
  assert.deepEqual([w.forMe.map((x) => x.text), w.last.text], [["Which colour?"], "The price stands on the old page: 4 euros."]);
  assert.ok(w.log.some((l) => /It says this is settled: Which price/.test(l.text)));
  assert.match(jobs().at(-1).prompt, /already[^\n]*\n2\. Which colour\?\nIf I have/);
  // rule 306: it was asked with that message what it would choose, and says so, while it works or at the end of its turn
  assert.match(jobs().at(-1).prompt, /choose for 2\. .*`ADVICE 2: /);
  taken();
  await pass(5 * MIN);
  windowEnds("The colours are in one place now.\n\nADVICE 2: I'd say blue, because the old page has it.\n\nFOR ME:\n- May I drop the old page? I'd say yes: nobody opened it this year.\n\nTESTS: none");
  await pass(20_000);
  const x = await view();
  assert.deepEqual([x.forMe.map((q) => q.text), x.last.text], [["Which colour? I'd say blue, because the old page has it.", "May I drop the old page? I'd say yes: nobody opened it this year."], "The colours are in one place now."]);
  assert.doesNotMatch(jobs().at(-1).prompt, /ADVICE/, "asked for once");
  assert.match(jobs().at(-1).prompt, /\n2\. Which colour\?\n3\. May I drop the old page\?\n/);
  taken();
  line({ type: "assistant", message: { content: [{ type: "text", text: "ADVICE 3: no, a link to it turned up" }, { type: "tool_use", id: "e", name: "Edit", input: {} }], stop_reason: "tool_use" } });
  await pass(MIN);
  assert.equal((await view()).forMe[1].text, "May I drop the old page? I'd say no, a link to it turned up.");
});
await t("rule 292 in the engine: a long turn in its window shows its commits and its words, and its questions come at once, once", async () => {
  await A.autopilotStop(null, { id: (await view()).id });
  fresh();
  await A.autopilotStart({ key: KEY, until: true, live: true });
  await pass(0);
  line({ type: "assistant", message: { content: [{ type: "tool_use", id: "t0", name: "Bash", input: { command: 'git commit -qm "Before this turn"' } }], stop_reason: "tool_use" } });
  line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t0", content: "" }] } });
  clock += MIN;
  taken();
  assert.equal((await view()).sofar, undefined, "nothing yet");
  const commit = (id, text) => {
    line({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: `git commit -qm "${text}"` } }], stop_reason: "tool_use" } });
    clock += 5_000;
    line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: "" }] } });
  };
  const tells = (text) => line({ type: "assistant", message: { content: [{ type: "text", text }, { type: "tool_use", id: "e", name: "Edit", input: {} }], stop_reason: "tool_use" } });
  clock += 9 * MIN;
  commit("t1", "Add the cart");
  tells("The cart works. On to the prices.\n\nFOR ME:\n- Which price should the small box have?");
  await pass(MIN);
  const v = await view();
  assert.deepEqual([v.sofar.steps.map((x) => x.text), v.forMe.map((x) => x.text), v.turns, jobs().length], [["Add the cart"], ["Which price should the small box have?"], 1, 1]);
  assert.equal(v.sofar.said.text, "The cart works. On to the prices.", "the question stands on the list, not here too");
  // answered while it still works: the same lines in its record don't bring it back, nor does the end of the turn
  assert.match((await A.autopilotTell({ id: v.id, what: "answer", item: v.forMe[0].id, text: "12 euro" })).reply, /^Kept\. It gets your answer when this turn is over; it has been at it for 1\d min\.$/);
  await pass(5 * MIN);
  assert.equal((await view()).forMe.length, 0);
  commit("t2", "Round the prices");
  tells("Prices are rounded.\n\nFOR ME:\n- Which colour?");
  await pass(5 * MIN);
  assert.deepEqual((await view()).forMe.map((x) => x.text), ["Which colour?"]);
  windowEnds("The cart and its prices work.\n\nFOR ME:\n- Which price should the small box have?\n- Which colour?");
  await pass(20_000);
  const w = await view();
  assert.deepEqual([w.did.map((x) => [x.text, x.steps]), w.forMe.map((x) => x.text), w.sofar], [[["The cart and its prices work.", ["Add the cart", "Round the prices"]]], ["Which colour?"], undefined]);
  assert.match(jobs().at(-1).prompt, /^My answers to what you kept for me:\n- About "Which price should the small box have\?": 12 euro/);
  taken();
  const colour = (await view()).forMe[0];
  tells("SETTLED: 2");
  await pass(MIN);
  assert.equal((await view()).forMe.length, 0, "settled in the middle of a turn");
  await assert.rejects(A.autopilotTell({ id: v.id, what: "answer", item: colour.id, text: "Red", asked: colour.text }), (e) => e.status === 409 && V.isGone(e.message), "a page that still showed it is told why its answer went nowhere");
});
await t("rule 293 in the engine: an answer reaches a session while it works, once, and the question isn't asked again", async () => {
  await A.autopilotStop(null, { id: (await view()).id });
  fresh();
  W.takesNow = true;
  await A.autopilotStart({ key: KEY, until: true });
  await pass(0);
  const sid = KEY.slice("claude:".length);
  assert.deepEqual(await A.answersNow(sid), [], "nothing said yet");
  taken();
  const tells = (text) => line({ type: "assistant", message: { content: [{ type: "text", text }, { type: "tool_use", id: "e", name: "Edit", input: {} }], stop_reason: "tool_use" } });
  tells("On to the prices.\n\nFOR ME:\n- Which price should the small box have?\n- Which colour?");
  await pass(MIN);
  const v = await view();
  const ask = (k) => A.autopilotTell({ id: v.id, what: "answer", item: v.forMe[k].id, text: k ? "Blue" : "12 euro" });
  assert.equal((await ask(0)).reply, "Sent. It reads your answer at its next step.");
  assert.deepEqual(await A.answersNow("11111111-other"), [], "only that session");
  const [got, ...more] = await A.answersNow(sid);
  assert.deepEqual([more.length, got.now], [0, true]);
  assert.match(got.text, /^My answers to what you kept for me:\n- About "Which price should the small box have\?": 12 euro\n\n--- Autopilot \(Daedalus\), while you work ---/);
  assert.deepEqual(await A.answersNow(sid), [], "handed over once");
  await A.answersRead(sid, "ap-something-else");
  await A.answersRead(sid, got.id);
  assert.ok((await view()).log.some((l) => l.text === "It has read your answer while it works."));
  // it writes the line down again before the end: it was told already
  tells("Prices are in.\n\nFOR ME:\n- Which price should the small box have?\n- Which colour?");
  await pass(MIN);
  assert.deepEqual((await view()).forMe.map((x) => x.text), ["Which colour?"]);
  // the second one is on its way when the turn ends: a moment for the panel to say it was read, then it goes with the next message
  await ask(1);
  assert.equal((await A.answersNow(sid)).length, 1);
  windowEnds("The prices work.");
  await pass(5_000);
  assert.equal(jobs().length, 1, "it waits a moment");
  await pass(60_000);
  assert.equal(jobs().length, 2);
  assert.match(jobs().at(-1).prompt, /^My answers to what you kept for me:\n- About "Which colour\?": Blue\n/);
  assert.doesNotMatch(jobs().at(-1).prompt, /12 euro/, "what it has read isn't told twice");
  assert.deepEqual(await A.answersNow(sid), []);
  W.takesNow = false;
  // "stop", sent from the phone into the open session while it works
  taken();
  line({ type: "user", origin: { kind: "plugin", name: "daedalus", asUser: true }, message: { content: "stop" } });
  clock += 5_000;
  windowEnds("Stopped.");
  await pass(20_000);
  assert.equal(jobs().length, 2, "nothing more is sent");
  assert.equal((await view()).state, "stopped");
});
await t("rule 332 in the engine: what Daedalus saw on the machine reaches the session it is about, and isn't called the owner's words", async () => {
  fresh();
  W.takesNow = true;
  await A.autopilotStart({ key: KEY, until: true });
  await pass(0);
  const sid = KEY.slice("claude:".length);
  const tell = (x) => A.tellPilot({ folder: path.join(DIR, "elsewhere", "x"), text: "(This is from Daedalus, not from me.) This PC is short of memory.", note: "Told about the memory.", ...x });
  taken();
  assert.equal(await tell({ id: "11111111-other" }), false, "another session's server");
  assert.equal(await tell({}), false, "nobody works in that folder");
  assert.equal(await tell({ id: sid }), true);
  const [got] = await A.answersNow(sid);
  assert.match(got.text, /^\(This is from Daedalus, not from me\.\) This PC is short of memory\.\n\n--- Autopilot \(Daedalus\), while you work ---/);
  await A.answersRead(sid, got.id);
  const log = (await view()).log.map((l) => l.text);
  assert.ok(log.includes("Told about the memory.") && log.includes("It has read about the memory."));
  assert.ok(!log.some((l) => /you wrote/.test(l)));
  // its turn ends before it could read it: it goes with the next message
  assert.equal(await tell({ id: sid }), true);
  windowEnds("The shelves are in.");
  await pass(60_000);
  assert.match(jobs().at(-1).prompt, /^\(This is from Daedalus, not from me\.\)/);
  // one that waits for the owner isn't started again for this
  taken();
  clock += MIN;
  windowEnds("I can't go on.\n\nAUTOPILOT: WAITING");
  await pass(60_000);
  assert.equal((await view()).state, "held");
  assert.equal(await tell({ id: sid }), false);
  W.takesNow = false;
  await A.autopilotStop(null, { id: (await view()).id });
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
  await assert.rejects(A.autopilotTell({ id: v.id, what: "answer", item: v.forMe[0].id, text: "12 euro", asked: "Which price should the large box have?" }), (e) => e.status === 409 && /in other words now, so nothing was sent/.test(e.message));
  // (rule 373: how long it has been at it can't be read at this moment: the answer is kept all the same)
  W.jobsBusy = true;
  const kept = await A.autopilotTell({ id: v.id, what: "answer", item: v.forMe[0].id, text: "12 euro", asked: v.forMe[0].text }).then((r) => r.reply, (e) => `LOST: ${e.message}`);
  W.jobsBusy = false;
  assert.match(kept, /^Kept\./);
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
await t("rule 307: an answer taken back or changed while the next message is being worked out isn't sent as it was", async () => {
  await A.autopilotStop(null, { id: (await view()).id });
  fresh();
  await A.autopilotStart({ key: KEY, until: true, keep: 20 });
  await pass(0);
  headless("Built.\n\nFOR ME:\n- May I delete the old shop?\n\nAUTOPILOT: WAITING");
  await pass(20_000);
  const { id, forMe } = await view();
  const before = jobs().length;
  const tell = (what, text) => ((clock += 1000), A.autopilotTell({ id, what, item: forMe[0].id, text }));
  // Claude is asked how much of the plan is used, and takes its time
  const slowly = async (meanwhile) => {
    let done;
    W.gate = new Promise((r) => (done = r));
    const asked = W.planAsked.length;
    await tell("answer", "Yes");
    while (W.planAsked.length === asked) await new Promise((r) => setTimeout(r, 2));
    await meanwhile();
    done();
    W.gate = null;
    await idle();
  };
  await slowly(async () => assert.match((await tell("back")).reply, /^Taken back\. The question is on the list again\./));
  await pass(20_000);
  assert.deepEqual([jobs().length - before, (await view()).forMe.length, (await view()).rest?.kind], [0, 1, "you"], "it goes on waiting");
  clock += 60 * MIN; // the plan has to be read again
  await slowly(() => tell("answer", "No"));
  await pass(20_000);
  assert.equal(jobs().length - before, 1);
  assert.match(jobs().at(-1).prompt, /^- About "May I delete the old shop\?": No\r?$/m);
  assert.doesNotMatch(jobs().at(-1).prompt, /: Yes/);
});
await t("rule 308 in the engine: what didn't work is told once, in the message that names it, after a rest too; and where it is tried", async () => {
  await A.autopilotStop(null, { id: (await view()).id });
  fresh();
  await A.autopilotStart({ key: KEY, until: true });
  await pass(0);
  headless("Built.\n\nTESTS:\n- The list opens\n- The price shows\n- The form sends");
  await pass(20_000);
  const { id } = await view();
  const list = async () => (await A.autopilotTests(id)).tests;
  const told = async () => (await list()).filter((x) => x.sentAt).map((x) => x.text);
  const tried = async (text, status, note) => A.autopilotTest(path.join(DIR, "shop"), { run: id, id: (await list()).find((x) => x.text === text).id, status, note });
  assert.match((await A.autopilotTell({ id, what: "app", text: "shop.example.net" })).reply, /^The tester opens shop\.example\.net when Autopilot stops: until then the work stays on its PC\. It only looks there/);
  assert.deepEqual((await view()).tests.app, { url: "https://shop.example.net/", live: true, after: true });
  await tried("The price shows", "failed", "It is cut off.");
  // the plan is at its limit: a rest, and the message after it names what doesn't work
  Object.assign(jobs().at(-1), { status: "error", error: "Claude usage limit reached.", finishedAt: clock });
  await pass(20_000);
  assert.deepEqual([(await view()).rest.kind, await told()], ["limit", []]);
  await pass(31 * MIN);
  assert.match(jobs().at(-1).prompt, /^Carry on where you stopped\.\n\nThis was tried and doesn't work:\n- "The price shows": It is cut off\.\n/);
  assert.deepEqual(await told(), ["The price shows"]);
  headless("Put right.\n\nTESTS:\n- The price shows\n\nAUTOPILOT: WAITING");
  await pass(20_000);
  assert.deepEqual([(await view()).rest.kind, await told(), (await list()).map((x) => x.status)], ["you", [], ["open", "open", "open"]], "named again: to be tried anew");
  // it waits for the owner, and then there is something to do.
  const n = jobs().length;
  await tried("The list opens", "failed");
  await pass(20_000);
  assert.deepEqual([jobs().length - n, (await view()).rest, await told()], [1, undefined, ["The list opens"]]);
  assert.match(jobs().at(-1).prompt, /^This was tried and doesn't work:\n- "The list opens"\n\nFind the cause/);
});
await t("rule 307: an answer is taken back before the session has it, changed after, and says what came of it", async () => {
  await A.autopilotStop(null, { id: (await view()).id });
  fresh();
  await A.autopilotStart({ key: KEY, until: true });
  await pass(0);
  headless("Built.\n\nFOR ME:\n- May I rename the shop? I'd say yes: its sign says so.\n- Which colour?");
  await pass(20_000);
  const { id, forMe } = await view();
  const tell = (what, text, k = 0) => ((clock += 1000), A.autopilotTell({ id, what, item: forMe[k].id, text }));
  const mine = async () => (await view()).answered.map((x) => [x.a ?? x.how, x.got ?? false, x.became]);
  const asks = async () => (await view()).forMe.map((x) => x.text.slice(0, 5));
  assert.deepEqual(await mine(), []);
  // a slip of the finger, while the turn runs
  await tell("answer", "No");
  assert.deepEqual([await mine(), await asks()], [[["No", false, undefined]], ["Which"]]);
  assert.match((await tell("back")).reply, /^Taken back\. The question is on the list again\./);
  assert.deepEqual([await mine(), await asks()], [[], ["May I", "Which"]]);
  await tell("leave");
  assert.deepEqual(await mine(), [["left", false, undefined]]);
  assert.match((await tell("back")).reply, /^Taken back/);
  await tell("answer", "Yes");
  assert.match((await tell("leave")).reply, /^You answered that already/, "from a page that didn't know: the answer stands");
  assert.deepEqual(await mine(), [["Yes", false, undefined]]);
  // said twice before it was read: only the last word goes
  await tell("answer", "No");
  await tell("answer", "Yes");
  await tell("answer", "Blue", 1);
  clock += MIN;
  headless("More built.");
  await pass(20_000);
  const one = jobs().at(-1).prompt;
  assert.match(one, /^My answers to what you kept for me:\n- About "May I rename the shop\?": Yes\n- About "Which colour\?": Blue\n\n/);
  assert.match(one, /You have my answer to these\.[^\n]*\n1\. May I rename the shop\?\n2\. Which colour\?\nLike `OUTCOME 1: …`/);
  assert.deepEqual(await mine(), [["Blue", true, undefined], ["Yes", true, undefined]]);
  await assert.rejects(tell("back"), /has that answer already/);
  // it says so in the middle of its turn
  clock += MIN;
  headless("Painted.\nOUTCOME 2: the sign and the bags are blue.");
  await pass(20_000);
  assert.deepEqual(await mine(), [["Blue", true, "The sign and the bags are blue."], ["Yes", true, undefined]]);
  assert.equal((await view()).did.at(-1).text, "Painted.");
  assert.match(jobs().at(-1).prompt, /You have my answer to these\.[^\n]*\n1\. May I rename the shop\?\nLike/);
  // changed after it had the first one; changed back before it heard of it; changed again
  await tell("answer", "No");
  assert.deepEqual(await mine(), [["No", false, undefined], ["Blue", true, "The sign and the bags are blue."]]);
  assert.match((await tell("answer", "Yes")).reply, /already has that answer/);
  assert.deepEqual((await mine())[0], ["Yes", true, undefined]);
  await tell("answer", "No");
  assert.match((await tell("back")).reply, /^Taken back\. Your first answer stands: “Yes”\./);
  assert.deepEqual((await mine())[0], ["Yes", true, undefined]);
  await tell("answer", "No");
  clock += MIN;
  headless("More.");
  await pass(20_000);
  assert.match(jobs().at(-1).prompt, /^My answers to what you kept for me:\n- About "May I rename the shop\?" I changed my mind: No\. Before, I said "Yes"\./);
  assert.deepEqual((await mine())[0], ["No", true, undefined]);
  // the next message can't be sent: it hasn't heard it after all
  clock += MIN;
  await tell("answer", "Yes, but later");
  W.fail = "no room";
  headless("Even more.");
  await pass(20_000);
  assert.deepEqual((await mine())[0], ["Yes, but later", false, undefined]);
  W.fail = null;
  await pass(6 * MIN);
  assert.match(jobs().at(-1).prompt, /I changed my mind: Yes, but later\. Before, I said "No"/);
  await A.autopilotStop(null, { id });
  await assert.rejects(tell("back"), /has stopped there/);
  fresh();
  await A.autopilotStart({ key: KEY, until: true, live: true });
  await pass(0);
});
await t("rule 325 in the engine: an answer for every question like it, what it did by it, and the end of it", async () => {
  await A.autopilotStop(null, { id: (await view()).id });
  fresh();
  await A.autopilotStart({ key: KEY, until: true });
  await pass(0);
  assert.deepEqual((await view()).standing, [], "said even when there is none: this version can hold one");
  headless("Built.\n\nFOR ME:\n- May I press “Write a new one” for the spring page?\n- May I drop the old lists?\n- Which colour?");
  await pass(20_000);
  const { id, forMe } = await view();
  const tell = (what, k, text, more = {}) => ((clock += 1000), A.autopilotTell({ id, what, item: forMe[k].id, text, ...more }));
  const holds = async () => (await view()).standing.map((x) => [x.a, x.uses?.length ?? 0]);
  const next = async (reply) => {
    clock += MIN;
    headless(reply);
    await pass(20_000);
    return jobs().at(-1).prompt;
  };
  await tell("answer", 0, "Yes", { all: true });
  assert.deepEqual(await holds(), [["Yes", 0]]);
  // a slip of the finger: taken back before it heard of it
  await tell("back", 0);
  assert.deepEqual([await holds(), (await view()).forMe.length], [[], 3]);
  await tell("answer", 0, "Yes", { all: true });
  await tell("answer", 1, "No");
  let p = await next("More built.");
  assert.match(p, /- About "May I press “Write a new one” for the spring page\?": Yes\. That holds for every question like it: see my standing answers\.\n- About "May I drop the old lists\?": No\n/);
  assert.match(p, /My standing answers\.[^\n]*\n1\. May I press “Write a new one” for the spring page\? I said: Yes\n/);
  // it says what it did by it, and the next message still names it
  p = await next("Wrote the summer page.\nSTANDING 1: pressed it for the summer page.");
  assert.deepEqual((await view()).standing[0].uses.map((x) => x.text), ["Pressed it for the summer page."]);
  assert.equal((await view()).did.at(-1).text, "Wrote the summer page.");
  assert.match(p, /My standing answers\./);
  assert.doesNotMatch(p, /My answers to what you kept/);
  // the same answer, now for all like it, isn't a change of mind
  await tell("answer", 1, "No", { all: true });
  assert.deepEqual(await holds(), [["Yes", 1], ["No", 0]]);
  p = await next("On it.");
  assert.match(p, /- About "May I drop the old lists\?": No\. That holds for every question like it/);
  assert.doesNotMatch(p, /changed my mind/);
  assert.match((await tell("answer", 1, "No", { all: true })).reply, /already has that answer/);
  // other words for that question only: the one for all ends
  await tell("answer", 1, "Yes");
  assert.deepEqual(await holds(), [["Yes", 1]]);
  await tell("back", 1);
  assert.deepEqual(await holds(), [["Yes", 1], ["No", 0]], "taken back: it holds as before");
  await tell("answer", 1, "Yes");
  p = await next("Fine.");
  assert.match(p, /I changed my mind: Yes\. Before, I said "No"\.[^\n]* It holds no more for others like it: ask me about those again\./);
  // ended by hand: it is told, and what was done stays
  assert.match((await tell("ask-again", 0)).reply, /^It asks you about each of those again\./);
  assert.deepEqual(await holds(), []);
  assert.match((await tell("ask-again", 0)).reply, /isn't one of your standing answers/);
  p = await next("Good.");
  assert.match(p, /^Ask me again before each step like this one: “May I press “Write a new one” for the spring page\?” What I said about it \(“Yes”\) holds no more/);
  assert.doesNotMatch(p, /My standing answers\./);
  // given and ended before the session heard of it: it hears the plain answer only
  await tell("answer", 2, "Blue", { all: true });
  await tell("ask-again", 2);
  p = await next("Painted.");
  assert.match(p, /- About "Which colour\?": Blue\n/);
  assert.doesNotMatch(p, /every question like it|Ask me again/);
  // more questions than fit: the run says which one fell off
  const words = Array.from({ length: 44 }, (_, i) => `Which word${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))} goes on sign${i}x?`);
  const asks = (list) => next(`Asked.\n\nFOR ME:\n${list.map((w) => `- ${w}`).join("\n")}`);
  await asks(words.slice(0, 30));
  await asks(words.slice(30));
  const v = await view();
  assert.equal(v.forMe.length, 40);
  assert.ok(v.log.some((l) => /^Your list was full, so its oldest question fell off: Which word/.test(l.text)));
});
await t("rule 326 in the engine: a long list of things to try is gone through once, and what only a person can do is said", async () => {
  await A.autopilotStop(null, { id: (await view()).id });
  fresh();
  await A.autopilotStart({ key: KEY, until: true });
  await pass(0);
  const next = async (reply) => {
    clock += MIN;
    headless(reply);
    await pass(20_000);
    return jobs().at(-1).prompt;
  };
  const things = ["The list opens", "The price shows", "The form sends", "The basket keeps two", "The search finds shoes", "The sale ends at noon", "The photo turns", "The map loads", "The menu folds"];
  let p = await next(`Built.\n\nTESTS:\n${things.map((x) => `- ${x}`).join("\n")}\n- Scan the code [needs a real phone]`);
  assert.doesNotMatch(p, /Nobody has tried these/, "it has just built them");
  assert.match(p, /only what you couldn't try/);
  p = await next("Built the filter.\n\nTESTS: none");
  assert.match(p, /Nobody has tried these yet[^\n]*\nT1\. The menu folds\nT2\. The map loads\n/);
  const id = (await view()).id;
  p = await next("Went through them.\nTRIED: T1–T5, T7\nOVER: T6\nPERSON T8: a card reader\nTESTS: none");
  assert.doesNotMatch(p, /Nobody has tried these/, "once");
  const { tests } = await A.autopilotTests(id);
  const n = (s) => tests.filter((x) => x.status === s).map((x) => x.text);
  assert.deepEqual([n("passed").length, n("open"), n("needs-you").sort(), tests.length], [6, ["The list opens"], ["Scan the code", "The price shows"], 9]);
  assert.ok((await view()).log.some((l) => l.text === "It says 1 thing to try is out of date."));
  assert.deepEqual([(await view()).tests.person, (await view()).tests.open], [2, 1]);
  // where a tester goes through them while it works, it is asked for something else, and not to go through them itself
  await A.autopilotStop(null, { id });
  fresh();
  await A.autopilotStart({ key: KEY, until: true, live: true });
  await pass(0);
  await A.autopilotTell({ id: (await view()).id, what: "app", text: "shop.example.net", live: true });
  await next(`Built.\n\nTESTS:\n${things.map((x) => `- ${x}`).join("\n")}`);
  p = await next("Built more.\n\nTESTS: none");
  assert.doesNotMatch(p, /Nobody has tried these/);
  assert.match(p, /what a tester should try in a browser/);
  await A.autopilotStop(null, { id: (await view()).id });
  fresh();
  await A.autopilotStart({ key: KEY, until: true, live: true });
  await pass(0);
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
await t("rule 278 in the engine: it asks how full the plan is before a message, rests, and goes on by itself after the reset", async () => {
  await A.autopilotStop(null, { id: (await view()).id });
  fresh();
  const week = clock + 60 * HOUR;
  W.plan = [{ label: "weekly", used: 62, resetsAt: week, at: clock }];
  await A.autopilotStart({ key: KEY, until: true, keep: 20 });
  await pass(0);
  assert.equal(jobs().length, 1);
  assert.deepEqual(W.planAsked.at(-1), ["claude", 30 * MIN], "no older than half an hour");
  const asked = W.planAsked.length;
  await pass(MIN);
  assert.equal(W.planAsked.length, asked, "not while a turn runs");
  headless("Added the cart.\n\nFOR ME:\n- Which colour?");
  W.plan = [{ label: "weekly", used: 81, resetsAt: week, at: clock }];
  await pass(20_000);
  let v = await view();
  assert.deepEqual([jobs().length, v.state, v.rest.kind, v.rest.until, v.did.map((x) => x.text)], [1, "held", "plan", week + MIN, ["Added the cart."]]);
  assert.equal(await A.pilotAtWork(), true);
  // an answer waits with it, and is still there when it goes on
  assert.match((await A.autopilotTell({ id: v.id, what: "answer", item: v.forMe[0].id, text: "Green" })).reply, /^Kept\. It gets your answer when it goes on\./);
  const looks = W.planAsked.length;
  for (let i = 0; i < 12; i++) await pass(MIN);
  assert.equal(jobs().length, 1);
  assert.deepEqual([W.planAsked.length - looks <= 3, W.planAsked.at(-1)], [true, ["claude", undefined]], "it only looks at what is known, every few minutes");
  assert.match((await A.autopilotTell({ id: v.id, what: "rest" })).reply, /^It rests\./);
  assert.equal((await view()).rest.fine, true);
  clock = week + 2 * MIN;
  W.plan = [];
  await pass(0);
  assert.equal(jobs().length, 2);
  assert.match(jobs().at(-1).prompt, /^My answers to what you kept for me:\n- About "Which colour\?": Green\n\n/);
  await assert.rejects(A.autopilotTell({ id: v.id, what: "rest" }), /isn't resting any more/);
});
await t("rule 278 in the engine: use the rest, for this week; a plan that starts again early; and a figure that can't be had", async () => {
  const week = clock + 100 * HOUR;
  W.plan = [{ label: "weekly", used: 85, resetsAt: week, at: clock }];
  headless("Added a menu.");
  await pass(20_000);
  assert.equal((await view()).rest.kind, "plan");
  assert.match((await A.autopilotTell({ id: (await view()).id, what: "go" })).reply, /uses the rest of your plan\. When the plan resets, it leaves you 20% as before\./);
  await pass(0);
  assert.equal(jobs().length, 3);
  headless("Added a footer.");
  await pass(20_000);
  assert.equal(jobs().length, 4, "the week's plan is still full, and it goes on");
  clock = week + HOUR;
  W.plan = [{ label: "weekly", used: 83, resetsAt: week + 168 * HOUR, at: clock }];
  headless("Added a banner.");
  await pass(20_000);
  assert.equal((await view()).rest.kind, "plan", "the next week it leaves them their part again");
  W.plan = [{ label: "weekly", used: 2, resetsAt: week + 168 * HOUR, at: clock }];
  await pass(6 * MIN);
  assert.equal(jobs().length, 5, "started again early: seen within minutes");
  W.planFails = true;
  headless("Added a map.");
  await pass(20_000);
  assert.equal(jobs().length, 6, "not known: it goes on");
  assert.deepEqual((await view()).did.map((x) => x.text), ["Added the cart.", "Added a menu.", "Added a footer.", "Added a banner.", "Added a map."]);
  W.planFails = false;
  await A.autopilotStop(null, { id: (await view()).id });
  fresh();
  await A.autopilotStart({ key: KEY, until: true, keep: 0 });
  await pass(0);
  assert.deepEqual([jobs().length, W.planAsked.length, (await view()).until], [1, 0, { live: false }], "all of it: nobody is asked");
});
await t("rule 279 in the engine: a turn that did nothing has no line, and a run with a goal has them too", async () => {
  headless("Built the shelf.");
  await pass(20_000);
  answers("There was nothing to change.", 0);
  clock += 1000;
  Object.assign(jobs().at(-1), { status: "done", reply: "There was nothing to change.", finishedAt: clock });
  await pass(20_000);
  assert.deepEqual((await view()).did.map((x) => x.text), ["Built the shelf."]);
  await A.autopilotStop(null, { id: (await view()).id });
  fresh();
  await A.autopilotStart({ folder: path.join(DIR, "shop"), key: KEY, goal: "Add a cart to the shop", branch: false });
  await pass(0);
  headless("Half a cart is there.");
  await pass(20_000);
  assert.deepEqual((await view()).did.map((x) => x.text), ["Half a cart is there."]);
});
await t("rule 305 in the engine: its message waits for a window; the owner closes it from here, and only when nothing happens in it", async () => {
  await A.autopilotStop(null, { id: (await view()).id });
  fresh();
  await A.autopilotStart({ key: KEY, until: true, permitAuto: true });
  await pass(0);
  const id = (await view()).id;
  const j = jobs().at(-1);
  Object.assign(j, { status: "queued", waitReason: "the session to close (it is open now)" });
  const sid = KEY.slice("claude:".length);
  const opened = (status, updatedAt) => (W.live = new Map([[sid, { pid: 4711, status, updatedAt }]]));
  opened("idle", clock);
  assert.equal((await view()).stuck, undefined, "not at once");
  await assert.rejects(A.autopilotTell({ id, what: "shut" }), /stays open/);
  clock += 11 * MIN;
  assert.equal((await view()).stuck.shut, true);
  // somebody works in it again
  opened("busy", clock);
  await assert.rejects(A.autopilotTell({ id, what: "shut" }), /stays open/);
  opened("idle", clock - MIN);
  await assert.rejects(A.autopilotTell({ id, what: "shut" }), /stays open/);
  assert.deepEqual(W.killed, []);
  opened("idle", clock - 11 * MIN);
  assert.match((await A.autopilotTell({ id, what: "shut" })).reply, /^That window is closed\. It goes on now/);
  assert.deepEqual([W.killed, W.moves], [[4711], 1]);
  assert.match((await A.autopilotTell({ id, what: "shut" })).reply, /closed already/);
  assert.deepEqual(W.killed, [4711]);
  Object.assign(j, { status: "running", waitReason: undefined });
  assert.equal((await view()).stuck, undefined);
  headless("Built the shelf.");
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
