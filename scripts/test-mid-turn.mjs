import assert from "node:assert/strict";
import fs from "node:fs";
import { asMessage, ENTERED_ID, enteredIds, laterSay, MID_TURN_SINCE, QUEUED_MARK, queuedWords, readsLate, STEP_LATER, STEP_SENT, stepRead, takesMidTurn } from "../lib/midTurnRules.ts";
import { handedOver, settleHanded, unreadOf } from "../lib/liveReplyRules.ts";

// Rule 293: words for a session that is at work, and what the owner typed into one.
// Run: node --experimental-strip-types scripts/test-mid-turn.mjs
let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};
const queued = (prompt, more = {}) => ({ type: "attachment", timestamp: "2027-01-04T15:00:00.000Z", attachment: { type: "queued_command", commandMode: "prompt", prompt, origin: { kind: "human" }, ...more } });

t("only a Claude Code it was tried with, or a newer one", () => {
  for (const v of ["2.1.358", "2.1.359", "2.2.0", "3.0.1", "2.1.1000", "2.1.360-dev.20270104.t101500.sha1a2b3c4"]) assert.equal(takesMidTurn(v), true, v);
  for (const v of ["2.1.332", "2.1.357", "2.0.999", "1.9.400", "0", "", "new", undefined, null]) assert.equal(takesMidTurn(v), false, String(v));
});
t("what a person said while it worked is a message", () => {
  assert.equal(queuedWords(queued("Use the blue one.")), "Use the blue one.");
  assert.equal(queuedWords(queued("Use the blue one.", { origin: undefined })), "Use the blue one.", "older records don't say who");
  const pic = [{ type: "text", text: "Like this" }, { type: "image", source: { type: "base64", data: "x" } }];
  assert.deepEqual(asMessage(queued(pic)), { type: "user", timestamp: "2027-01-04T15:00:00.000Z", message: { content: pic } });
});
t("what Daedalus handed over in the owner's name is one too, but wasn't typed there", () => {
  const o = queued("Yes, delete it.", { origin: { kind: "plugin", name: "daedalus", asUser: true } });
  assert.equal(queuedWords(o), "Yes, delete it.");
  assert.equal(queuedWords(o, true), null);
  assert.equal(queuedWords(queued("x", { origin: { kind: "plugin", name: "other" } })), null, "another plugin's own words");
});
t("a notice, another session's message and any other attachment are not", () => {
  assert.equal(queuedWords(queued("<task-notification>…", { commandMode: "task-notification", origin: { kind: "task-notification" } })), null);
  assert.equal(queuedWords(queued("hello", { origin: { kind: "peer" } })), null);
  assert.equal(queuedWords(queued("hello", { isMeta: true })), null);
  assert.equal(queuedWords(queued("  ")), null);
  assert.equal(queuedWords(queued([])), null);
  assert.equal(queuedWords({ type: "attachment", attachment: { type: "date" } }), null);
  assert.equal(queuedWords({ type: "user" }), null);
  assert.equal(asMessage({ type: "user" }), null);
});
t("a session's record holds the mark that finds them", () => assert.ok(JSON.stringify(queued("x")).includes(QUEUED_MARK)));
t("what a panel says was read: only ids that Daedalus gives out", () => {
  assert.deepEqual(enteredIds("0a1b2c3d4e5f,ap-r-kx1-m2n3,../x,0a1b2c3d4e5f,"), ["0a1b2c3d4e5f", "ap-r-kx1-m2n3"]);
  assert.deepEqual(enteredIds(null), []);
  assert.equal(enteredIds(Array.from({ length: 50 }, (_, i) => `ap-${i}`).join(",")).length, 20);
  assert.equal(ENTERED_ID.test("ap-"), false);
});

const T = Date.parse("2027-01-04T15:00:00Z");
const min = 60_000;
const key = "claude:s-1";
const job = { mode: "reply", status: "done", key, live: true, nextStep: true, createdAt: T, finishedAt: T + 1_000, reply: STEP_SENT };
const end = (at, x = {}) => ({ key, kind: "finished", ts: T + at, turnMs: 40 * min, toolCalls: 9, message: "The box is blue now.", ...x });
t("a reply for its next step is known as one that went into the session, on every machine", () => {
  for (const reply of [STEP_SENT, stepRead("3:01 PM"), STEP_LATER]) assert.equal(handedOver({ mode: "reply", status: "done", reply }), true);
});
t("while the turn runs: at its next step, then read, then what it is doing", () => {
  const open = [{ key, status: "running", since: T - 30 * min, step: "Editing the shop page" }];
  assert.equal(settleHanded(job, [], open, T + 20_000).step, "It reads this at its next step");
  const got = settleHanded({ ...job, readAt: T + 30_000 }, [], open, T + 40_000);
  assert.deepEqual([got.status, got.step], ["running", "It has read this. Now: Editing the shop page"]);
  assert.equal(settleHanded(job, [], open, T + 10 * min).step, "It reads this at its next step", "one long step");
  assert.equal(settleHanded({ ...job, live: undefined }, [], open, T + 10 * min).step, "Now: Editing the shop page", "a machine that only asked for it isn't told when it was read");
});
t("until it was read, its page keeps the message in sight", () => {
  const mine = { ...job, prompt: "Use the blue one" };
  const shown = (j, typed = [], working = true, at = 5 * min) => unreadOf([j], key, typed, working, T + at).length;
  assert.equal(shown(mine), 1);
  assert.equal(shown({ ...mine, readAt: T + min }), 0);
  assert.equal(shown(mine, [{ ts: T + min, text: "Use the  blue one" }]), 0, "it stands in the thread");
  assert.equal(shown(mine, [{ ts: T - 10 * min, text: "Use the blue one" }]), 1, "the same words from before don't count");
  assert.equal(shown({ ...mine, nextStep: undefined }), 1, "one that waits for the end of the turn too");
  assert.equal(shown(mine, [], false, 20_000), 1);
  assert.equal(shown(mine, [], false), 0, "an idle session has read it long ago");
  assert.equal(shown({ ...mine, prompt: "/review the shop" }), 0, "a skill stands there in other words");
  const since = (from) => unreadOf([mine], key, [], true, T + 5 * min, from).length;
  assert.deepEqual([since(0), since(T - min), since(T + 2 * min)], [1, 1, 0], "older than everything the page has: where it was read can't be seen (rule 343)");
  for (const x of [{ key: "claude:s-2" }, { origin: "autopilot" }, { status: "error" }, { live: undefined, reply: "The box is blue." }]) assert.equal(shown({ ...mine, ...x }), 0, JSON.stringify(x));
});
t("the end of that same turn is what came of it", () => {
  const got = settleHanded({ ...job, readAt: T + 30_000 }, [end(9 * min)], [], T + 10 * min);
  assert.deepEqual([got.status, got.reply], ["done", "The box is blue now."]);
  assert.equal(settleHanded({ ...job, readAt: T + 5 * min }, [end(4 * min, { message: "Too early." }), end(9 * min)], [], T + 10 * min).reply, "The box is blue now.", "a turn that ended before it was read is not its answer");
});
t("one that couldn't be read then is judged as before: the next turn answers it", () => {
  const later = { ...job, nextStep: false, reply: STEP_LATER };
  assert.equal(settleHanded(later, [end(5 * min, { message: "The old work." })], [{ key, status: "running", since: T + 5 * min }], T + 6 * min).status, "running");
  assert.equal(settleHanded(later, [end(5 * min, { message: "The old work." }), end(8 * min, { turnMs: 2 * min })], [], T + 9 * min).reply, "The box is blue now.");
});
t("rule 373: does a session hear the owner only when its turn is over? By the marks its panel left", () => {
  const at = (x) => readsLate({ claude: true, steps: 0, listen: 0, turn: T - 60 * min, now: T, fresh: 40_000, ...x });
  assert.equal(at({ steps: T - 5_000, listen: T - 5_000 }), false, "its window reads while it works");
  assert.equal(at({ listen: T - 5_000 }), true, "its window is open, on an older panel");
  assert.equal(at({ listen: T - 5_000, steps: T - 30 * min }), true, "another window had it then");
  assert.equal(at({ steps: T - 2 * min }), false, "unattended: its last turn could");
  assert.equal(at({}), true, "unattended, and its last turn left no mark: no panel there");
  assert.equal(at({ steps: T - 90 * min }), true, "the turn before that one could, the last one couldn't");
  assert.equal(at({ turn: 0 }), false, "its first turn: nothing is known against it");
  assert.equal(at({ claude: false, steps: T, turn: 0 }), true, "no other program takes words while it works");
});
t("rule 373: an answer that has to wait says for what, for how long, and how the next one needn't", () => {
  assert.equal(laterSay("your answer", "", false), "Kept. It gets your answer when this turn is over.");
  assert.equal(laterSay("this", "5 h", true), `Kept. It gets this when this turn is over; it has been at it for 5 h. Opened anew after that (Claude Code ${MID_TURN_SINCE} or newer), this session reads what you write while it works.`);
});
t("no imports", () => assert.doesNotMatch(fs.readFileSync(new URL("../lib/midTurnRules.ts", import.meta.url), "utf8"), /^import /m));
console.log(`\n${n} tests passed`);
