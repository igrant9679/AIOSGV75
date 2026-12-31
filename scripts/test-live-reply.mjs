/** A reply handed to an open session shows what the session answered (rule 241; lib/liveReplyRules.ts). node --experimental-strip-types scripts/test-live-reply.mjs */
import assert from "node:assert/strict";
const { answeredAlready, handedOver, movedOn, settleHanded } = await import("../lib/liveReplyRules.ts");

let n = 0;
const ok = (name, fn) => {
  fn();
  n++;
  console.log(`ok ${name}`);
};
const T = 1_800_000_000_000;
const min = 60_000;
const key = "claude:abc";
const SENT = "Sent into the open session, as if you had typed it there. It answers in that window, and the answer appears in this thread as it is written.";
const job = { id: "j1", mode: "reply", status: "done", key, resultKey: key, live: true, reply: SENT, createdAt: T - 4_000, finishedAt: T };
const turn = (from, to, x = {}) => ({ key, kind: "finished", ts: T + to, turnMs: to - from, toolCalls: 3, message: "The header is fixed.", ...x });

ok("which jobs went into a window: here by the mark, from another machine by the words", () => {
  assert.equal(handedOver(job), true);
  assert.equal(handedOver({ ...job, live: undefined }), true);
  assert.equal(handedOver({ ...job, live: undefined, reply: "The header is fixed." }), false);
  assert.equal(handedOver({ ...job, status: "queued", live: undefined, reply: undefined }), false);
  assert.equal(handedOver({ ...job, mode: "new" }), false);
  const other = { ...job, live: undefined, reply: "Done." };
  assert.equal(settleHanded(other, [turn(1000, min)], [], T + min), other);
});
ok("the turn that began after it is the answer, and when it ended is when it was done", () => {
  const r = settleHanded(job, [turn(3_000, 8 * min)], [], T + 9 * min);
  assert.equal(r.status, "done");
  assert.equal(r.reply, "The header is fixed.");
  assert.equal(r.finishedAt, T + 8 * min);
  assert.equal(r.handed, true);
});
ok("a turn already going when it came is not the answer; the next one is", () => {
  const before = turn(-10 * min, 2 * min, { message: "Something older." });
  assert.equal(settleHanded(job, [before], [{ key, status: "running", since: T + 2 * min }], T + 3 * min).status, "running");
  assert.equal(settleHanded(job, [before, turn(2 * min + 2_000, 5 * min)], [], T + 6 * min).reply, "The header is fixed.");
  // a turn whose start isn't known counts only once another one ended before it
  assert.match(settleHanded(job, [turn(0, 2 * min, { turnMs: undefined, message: "Something older." })], [], T + 9 * min).reply, /^Handed to its open window\. The answer is in its thread\.$/);
  assert.equal(settleHanded(job, [before, turn(0, 5 * min, { turnMs: undefined })], [], T + 9 * min).reply, "The header is fixed.");
  // Autopilot only ever writes to a session that has finished: the first turn that ends is its answer, not the one after it
  const pilot = { ...job, origin: "autopilot" };
  const open = [{ key, status: "running" }];
  assert.equal(settleHanded(pilot, [turn(0, 5 * min, { turnMs: undefined, message: "Its own." }), turn(0, 8 * min, { turnMs: undefined, message: "The next one's." })], open, T + 9 * min).reply, "Its own.");
});
ok("only the first answer counts, and only this session's", () => {
  const evs = [turn(20 * min, 30 * min, { message: "A later question." }), turn(1_000, 2 * min), { ...turn(500, min), key: "claude:other", message: "Another session." }];
  assert.equal(settleHanded(job, evs, [], T + 40 * min).reply, "The header is fixed.");
});
ok("a turn that ends by asking shows how it began and what it asks", () => {
  const asks = turn(1_000, 3 * min, { kind: "waiting", message: "Shall I publish it?", said: "The page is ready to look at." });
  assert.equal(settleHanded(job, [asks], [], T + 4 * min).reply, "The page is ready to look at. It asks: Shall I publish it?");
  assert.equal(settleHanded(job, [{ ...asks, said: undefined }], [], T + 4 * min).reply, "It asks: Shall I publish it?");
});
ok("a card in the middle of the turn, a failed check or a note of Daedalus's own is not the answer", () => {
  const card = { key, kind: "waiting", ts: T + min, message: "Permission", windowOnly: true };
  const check = { key, kind: "waiting", ts: T + min, message: 'The "test" check failed' };
  for (const e of [card, check]) assert.equal(settleHanded(job, [e], [{ key, status: "running", since: T + 1_000 }], T + 2 * min).status, "running");
});
ok("while the session works on it, it is running, with its step", () => {
  const r = settleHanded(job, [], [{ key, status: "running", since: T + 2_000, step: "Editing header.tsx" }], T + 5 * min);
  assert.equal(r.status, "running");
  assert.equal(r.reply, undefined);
  assert.equal(r.step, "In its open window: Editing header.tsx");
  assert.match(settleHanded(job, [], [{ key, status: "running", since: T - 20 * min }], T + 5 * min).step, /^In line in its open window/);
  // the first moments, before anything is reported
  assert.equal(settleHanded(job, [], [], T + 10_000).status, "running");
});
ok("no word from it: say where to look, never the note about being sent", () => {
  assert.equal(settleHanded(job, [], [], T + 10 * min).reply, "Handed to its open window. The answer is in its thread.");
  assert.equal(settleHanded(job, [], [{ key, status: "idle", since: T + 2_000 }], T + 10 * min).status, "done");
  // a session busy half a day later is on something else
  assert.equal(settleHanded(job, [], [{ key, status: "running", since: T + 10 * min }], T + 13 * 60 * min).status, "done");
  assert.match(settleHanded(job, [{ key, kind: "ended", ts: T + min }], [], T + 5 * min).reply, /closed before it answered/);
  assert.match(settleHanded(job, [turn(1_000, min, { message: "" })], [], T + 5 * min).reply, /^It finished without a word/);
});
const line = (type, at, x = {}) => JSON.stringify({ type, timestamp: new Date(T + at).toISOString(), message: { content: [{ type: "text", text: "x" }] }, ...x });
ok("has the session gone on since it asked? (rule 242)", () => {
  const asked = [line("user", -5 * min), line("assistant", -1_000)];
  assert.equal(movedOn(asked, T), false, "its question is the last thing in it");
  assert.equal(movedOn([...asked, line("user", 20_000)], T), true, "answered in its own window");
  assert.equal(movedOn([...asked, line("user", 20_000), line("assistant", min)], T), true);
  assert.equal(movedOn([...asked, line("user", 1_000, { isMeta: true }), line("assistant", 1_000, { isSidechain: true })], T), false, "notes and helpers are not the conversation");
  assert.equal(movedOn([...asked, line("user", 1_000, { message: { content: "<command-name>/cost</command-name>" } })], T), false, "a local command");
  assert.equal(movedOn([...asked, JSON.stringify({ type: "system", timestamp: new Date(T + min).toISOString() })], T), false);
  assert.equal(movedOn(['56789"}}', ...asked], T), false, "a first line cut in half");
  assert.equal(movedOn(['"type":"user" half a line'], T), null, "nothing dated: read more");
  assert.equal(movedOn([], T), null);
});
ok("one question takes one answer (rule 242)", () => {
  const first = { id: "a", mode: "reply", key, answers: T, status: "queued" };
  const tap = { id: "b", key, answers: T };
  for (const status of ["queued", "sent", "running", "done"]) assert.equal(answeredAlready([{ ...first, status }], tap), true, status);
  for (const status of ["error", "expired"]) assert.equal(answeredAlready([{ ...first, status }], tap), false, `${status}: it may be tried again`);
  assert.equal(answeredAlready([first], { ...tap, answers: T + min }), false, "its next question");
  assert.equal(answeredAlready([first], { ...tap, key: "claude:other" }), false);
  assert.equal(answeredAlready([first], { id: "b", key }), false, "an ordinary reply is never held back");
  assert.equal(answeredAlready([first], { ...tap, id: "a" }), false, "the same request arriving twice is one job");
});
console.log(`${n} passed`);
