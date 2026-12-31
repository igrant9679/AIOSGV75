// Rule 299: a question that has to be answered by a certain time. Run: node --experimental-strip-types scripts/test-deadlines.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const D = await import("../lib/deadlineRules.ts");
const { yesNoAsk } = await import("../lib/needsYouRules.ts");
const { pilotItems, pilotLines } = await import("../lib/autopilotViewRules.ts");
const { byNewest, canSnooze, lastCall } = await import("../lib/snoozeRules.ts");
const { roundOrder } = await import("../lib/oneByOneRules.ts");
const { freshToRing, freshWaiting, settledTags, waitingNote } = await import("../lib/inboxRules.ts");
const { untilFooter } = await import("../lib/autopilotRules.ts");

let n = 0;
const test = (name, f) => {
  f();
  n++;
  console.log(`ok ${name}`);
};
const H = 3600e3;
const M = 60e3;
const at = (d, h, m = 0, mo = 11, y = 2026) => new Date(y, mo, d, h, m).getTime();
const T = at(30, 19, 26); // a Wednesday evening
/** a wall clock in New York, whatever zone this runs in */
const ny = (d, h, m = 0) => Date.UTC(2026, 11, d, h + 5, m);

test("the time a question names is read from its words, in its own zone", () => {
  const is = (text, want, said = T) => assert.equal(D.deadlineOf(text, said), want, text);
  is("Before 12:12 PM ET on 31 December, open the newer of the two messages.", ny(31, 12, 12));
  is("Should any of the 9 old bookings come back? I need your answer before 9 AM ET on 31 December; bringing them back sends nothing.", ny(31, 9));
  is("Pay the deposit by 31 December 2026 at 17:00 UTC.", Date.UTC(2026, 11, 31, 17));
  is("The link works until 6 PM PT on Dec 31.", Date.UTC(2027, 0, 1, 2));
  is("I need this before 9 AM.", at(31, 9));
  is("Tell me before 10:30 tomorrow.", at(31, 10, 30));
  is("Which one? By noon on Friday, please.", at(1, 12, 0, 0, 2027));
  is("Sign it by Friday, 1 January at 4 p.m.", at(1, 16, 0, 0, 2027));
  is("It expires on 3 January.", at(4, 0, 0, 0, 2027));
  is("By 2026-12-31, choose the price.", at(1, 0, 0, 0, 2027));
  is("Before Friday, choose the price.", at(1, 0, 0, 0, 2027));
  is("I need it by the end of Friday.", at(2, 0, 0, 0, 2027));
  is("I need it by the end of the day.", at(31, 0));
  is("I need it by close of business tomorrow.", at(31, 17));
  is("Before midnight, press the link.", at(31, 0));
  // the nearest of several, and never one that is over
  is("Choose the shop by 5 January, and the sign before 11 AM tomorrow.", at(31, 11));
  is("It was due by 29 December.", undefined);
});
test("what isn't a time to answer by is left alone", () => {
  for (const text of [
    "May I rewrite the old letters? This is needed before either campaign starts.",
    "Keep going until I stop you, before anything else.",
    "The list is sent every day before 9 AM.",
    "Should the reminder go out before 9 AM?",
    "The report covers everything before 1 December.",
    "The page still says “before 31 December”: shall I change it?",
    "That was held back by today's cap.",
    "It was written by 12 people by May.",
    "They promise an answer within 24 hours.",
    "Send it by 10 AM CEST tomorrow.",
    "Send it before 9 AM Paris time tomorrow.",
    "By next Friday.",
    "Which price should the small box have?",
    "Closed before 5 PM.", // the next one is 22 hours away: that tells of today's
    "By 31 February, choose.",
    "By 14:75 tomorrow night at 25:00",
  ])
    assert.equal(D.deadlineOf(text, T), undefined, text);
});
test("a day that doesn't exist, a summer clock and a far date don't lead it astray", () => {
  assert.equal(D.deadlineOf("Before 3 AM ET on 14 March 2027.", Date.UTC(2027, 2, 13, 12)), Date.UTC(2027, 2, 14, 7), "the night the clocks change");
  assert.equal(D.deadlineOf("Before 9 AM ET on 1 July.", Date.UTC(2026, 5, 30, 12)), Date.UTC(2026, 6, 1, 13));
  assert.equal(D.deadlineOf("By 1 July.", T), undefined, "half a year away is not a time to answer by");
});
test("said in plain words, on the question and in an alert", () => {
  assert.equal(D.dueSay(at(31, 9), T), "Needed before 9:00 AM tomorrow");
  assert.equal(D.dueSay(at(30, 22), T), "Needed before 10:00 PM");
  assert.equal(D.dueSay(at(31, 0), T), "Needed by the end of today");
  assert.equal(D.dueSay(at(1, 12, 0, 0, 2027), T), "Needed before noon on Friday");
  assert.equal(D.dueSay(at(2, 0, 0, 0, 2027), T), "Needed by the end of Friday");
  assert.equal(D.dueSay(at(20, 9, 0, 0, 2027), T), "Needed before 9:00 AM on January 20");
  assert.equal(D.dueSay(at(30, 9), T), "Was needed before 9:00 AM");
  assert.equal(D.dueSay(at(29, 9), T), "Was needed before 9:00 AM yesterday");
});
test("the owner is reminded two hours before, or the evening before when that is too early in the day", () => {
  assert.equal(D.remindAt(at(31, 12, 12)), at(31, 10, 12));
  assert.equal(D.remindAt(at(31, 9)), at(30, 19));
  assert.equal(D.remindAt(at(31, 3)), at(30, 19));
  assert.equal(D.remindAt(at(1, 0, 0, 0, 2027)), at(31, 19), "by the end of the day");
  assert.equal(D.remindAt(at(31, 1)), at(30, 19));
});

const pilot = (forMe, x = {}) => ({ id: "ap-shop1", host: "KITCHEN", label: "Kitchen PC", tool: "claude", folder: "C:/shop", title: "Corner shop", goal: "", until: { live: false }, state: "running", turns: 4, maxTurns: 0, maxHours: 0, startedAt: T - 9 * H, did: [], forMe, testsOpen: 0, log: [], ...x });
const asks = [
  { id: "f-aaaa1", text: "Which price should the small box have?", at: T - 2 * H },
  { id: "f-aaaa2", text: "Confirm the address before 12:12 PM on 31 December.", at: T - 2 * H },
  { id: "f-aaaa3", text: "Should any booking come back? I need your answer before 9 AM on 31 December.", at: T - 2 * H },
];
const dressed = (list, now) => D.dueFirst(list.map((q) => ({ ...q, due: D.deadlineOf(q.text, q.at) })), now);
/** as lib/board.ts makes it */
const card = (now, list = asks, x = {}) => {
  const i = pilotItems([pilot(dressed(list, now), x)], now).find((y) => y.state === "waiting");
  const d = D.dueOn(i.pilot.forMe, now, false);
  return d.due ? { ...i, ...d, ends: d.due } : i;
};

test("the nearest time stands first in the card, and the card first in the list", () => {
  assert.deepEqual(dressed(asks, T).map((q) => q.id), ["f-aaaa3", "f-aaaa2", "f-aaaa1"]);
  assert.deepEqual(dressed(asks, at(31, 10)).map((q) => q.id), ["f-aaaa2", "f-aaaa1", "f-aaaa3"], "one whose time has passed is a question like any other");
  const c = card(T);
  assert.equal(c.due, at(31, 9));
  assert.equal(c.soon, true);
  assert.match(c.detail, /^Should any booking/);
  const newer = { id: "needs:1", state: "waiting", at: T };
  const later = { id: "needs:2", state: "waiting", at: T - H, soon: true, due: at(31, 12) };
  assert.deepEqual([newer, later, c].sort(byNewest).map((i) => i.id), [c.id, "needs:2", "needs:1"]);
  assert.deepEqual(roundOrder([{ id: "ok", group: "approvals", at: 1 }, { id: "q", group: "questions", at: 2, due: at(31, 9) }, { id: "x", group: "email", at: 0 }], []), ["q", "ok", "x"]);
  assert.deepEqual(roundOrder([{ id: "ok", group: "approvals", at: 1 }, { id: "q", group: "questions", at: 2, due: at(31, 9) }], ["ok"]), ["ok", "q"], "what the alert was about comes first all the same");
  const far = [{ id: "f-aaaa4", text: "By 8 January, choose the sign.", at: T }];
  assert.equal(card(T, far).soon, undefined, "a week away it keeps its place");
});
test("what an Autopilot run keeps doesn't ring, until its time is near: then once for each time", () => {
  const seen = {};
  const tell = (now, list = asks) => freshWaiting([card(now, list)], seen, now);
  assert.equal(tell(at(30, 18, 50)).length, 0, "it goes on meanwhile: nothing rings");
  const one = tell(at(30, 19, 1));
  assert.equal(one.length, 1);
  assert.deepEqual(waitingNote(one).title, "Before 9:00 AM tomorrow: Corner shop (Kitchen PC)");
  assert.equal(waitingNote(one).body, "Should any booking come back? I need your answer before 9 AM on 31 December.");
  assert.equal(tell(at(30, 19, 2)).length, 0);
  assert.equal(tell(at(31, 7, 1)).length, 0, "not again in the morning");
  assert.equal(tell(at(31, 9, 1)).length, 0, "nor when it has passed");
  const two = tell(at(31, 10, 13));
  assert.equal(waitingNote(two).title, "Before 12:12 PM: Corner shop (Kitchen PC)");
  assert.equal(tell(at(31, 10, 14)).length, 0);
  assert.ok(!settledTags([], seen, at(31, 18)).some((t) => /due/.test(t)));
});
test("a question asked when its time is near already rings at once, also in a card that waits since long", () => {
  const seen = {};
  const old = [asks[0]];
  assert.equal(freshWaiting([card(at(30, 20), old)], seen, at(30, 20)).length, 0);
  const late = [...old, { id: "f-aaaa9", text: "Open the link before 9 AM on 31 December.", at: at(30, 20, 30) }];
  assert.equal(freshWaiting([card(at(30, 20, 31), late)], seen, at(30, 20, 31)).length, 1);
  assert.equal(freshWaiting([card(at(30, 20, 32), late)], seen, at(30, 20, 32)).length, 0);
});
test("two times that are near together ring once, and answering the first doesn't ring for the second", () => {
  const seen = {};
  const both = [
    { id: "f-bbbb1", text: "Open the door before 2 PM on 31 December.", at: T },
    { id: "f-bbbb2", text: "Close the door before 2:30 PM on 31 December.", at: T },
  ];
  assert.equal(freshWaiting([card(at(31, 12, 40), both)], seen, at(31, 12, 40)).length, 1);
  assert.equal(freshWaiting([card(at(31, 12, 50), both.slice(1))], seen, at(31, 12, 50)).length, 0);
});
test("gathered with another alert it isn't lost, and in one with others it is what the phone names", () => {
  const now = at(30, 19, 5);
  const seen = {};
  const g = { ms: 10 * M, ring: { at: now - 2 * M, ids: ["needs:9"] }, held: {}, spared: 0 };
  const other = { id: "needs:9", kind: "session", kindLabel: "Waiting for your answer", title: "Recipe box", state: "waiting", at: now - 3 * M };
  seen["needs:9"] = now - 2 * M;
  const hold = { ms: 0, held: {}, spared: 0 };
  assert.equal(freshToRing([other, card(now)], seen, now, hold, g).length, 0, "the phone rang two minutes ago");
  const later = now + 9 * M;
  const out = freshToRing([other, card(later), { ...other, id: "needs:10", at: later }], seen, later, hold, g);
  assert.equal(out.length, 2);
  const note = waitingNote(out);
  assert.match(note.title, /^Before 9:00 AM tomorrow: Corner shop/);
  assert.match(note.body, /and 1 more thing waits$/);
  assert.equal(freshToRing([other, card(later + M)], seen, later + M, hold, g).length, 0);
});
test("a session's own question rang when it was asked: it is told again an hour later at the earliest", () => {
  const asked = { text: "Shall I book it before 9 AM on 31 December?", at: at(30, 18, 40) };
  asked.due = D.deadlineOf(asked.text, asked.at);
  assert.equal(D.dueOn([asked], at(30, 19, 10), true).remind, undefined);
  assert.equal(D.dueOn([asked], at(30, 19, 41), true).remind.at, at(31, 9));
  assert.deepEqual(D.dueOn([{ text: "Which one?", at: T }], T, true), {});
  // put to somebody who sits at it, and asked again under a new id: the time is one time
  const seen = {};
  const q = (id, now) => ({ id, kind: "session", kindLabel: "Waiting for your answer", title: "Trip", sessionKey: "claude:aaa", state: "waiting", at: asked.at, wroteAt: asked.at - H, detail: asked.text, ...D.dueOn([asked], now, true) });
  assert.equal(freshWaiting([q("needs:1", at(30, 18, 41))], seen, at(30, 18, 41)).length, 1);
  assert.equal(freshWaiting([q("needs:1", at(30, 19, 45))], seen, at(30, 19, 45)).length, 1);
  assert.equal(freshWaiting([q("needs:2", at(30, 19, 50))], seen, at(30, 19, 50)).length, 0);
});
test("a snooze ends before the time does", () => {
  const c = card(T);
  assert.ok(lastCall(c.ends, T) < at(31, 9));
  assert.equal(canSnooze({ ...c }, T), true);
  assert.equal(canSnooze({ ...card(at(31, 8, 15)) }, at(31, 8, 15)), false, "too close to put off");
});
test("the morning brief is told what has a time", () => {
  const [line] = pilotLines([pilot(dressed(asks, T))], T);
  assert.match(line, /It keeps 3 questions for the owner\. Needed by Thu 9:00 AM: "Should any booking/);
  assert.doesNotMatch(pilotLines([pilot(asks)], T)[0], /Needed by/);
});
test("Yes and No stand only where they answer the whole question", () => {
  for (const q of ["May I rename the shop to Oakfield? That is what its sign says.", "Should prices end in .95, as the old shop's do?", "The sign is old. Shall I draw a new one?", "May I correct two lines on the About page that aren't right: “Open on Sunday” and “Free parking”?"]) assert.equal(yesNoAsk(q), true, q);
  for (const q of [
    "Which price should the small box have?",
    "May I write to the supplier or call them?",
    "May I send the letter to the supplier?",
    "Should the old orders be deleted?",
    "May I buy the domain?",
    "Should any of the nine bookings come back? Three are for tomorrow.",
    "Do you want card payments? If so, add the shop's number in Settings.",
    "Should the shop have a mailbox? None is connected. Connect one in Settings.",
    "May I rename it? And may I move it?",
    "Copy the folder from the old PC.",
    "Who can answer the questions about the shop?",
  ])
    assert.equal(yesNoAsk(q), false, q);
});
test("a run is told to name the time itself", () => {
  assert.match(untilFooter({ goal: "", turns: 1, until: { live: false }, forMe: [] }), /certain time\? Say so in it/);
});
console.log(`${n} groups ok`);
