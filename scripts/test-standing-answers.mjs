// Rules 325 and 326: an answer that holds for every question like it, no question that falls off unseen, and a short list of things to try.
// The engine's side of both is in test-autopilot-until.mjs. Run: node --experimental-strip-types scripts/test-standing-answers.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const R = await import("../lib/autopilotRules.ts");
const V = await import("../lib/autopilotViewRules.ts");
const S = (id, n, q, a = "Yes", more = {}) => ({ id: `f-aaaa${id}`, n, q, a, at: 5, ...more });
const foot = (o = {}) => R.untilFooter({ goal: "", turns: 3, until: { live: false }, ...o });

// ── what the session is told of them, in every message
const two = [S(1, 7, "May I press “Write a new one” for the spring page?"), S(2, 9, "May I drop the old lists?", "No")];
assert.match(R.standingText(two), /^My standing answers\. Each holds for every question like it, until I take it back:\n7\. May I press “Write a new one” for the spring page\? I said: Yes\n9\. May I drop the old lists\? I said: No\n/);
assert.match(R.standingText(two), /`STANDING 7: what you did`/);
assert.match(R.standingText(two), /no bigger and no dearer than that one, that reaches nobody and loses nothing that one wouldn't\. In doubt it isn't like it: ask me\./);
assert.equal(R.standingText([]), "");
assert.equal(R.standingText(undefined), "");
assert.match(foot({ standing: two }), /My standing answers\./);
assert.doesNotMatch(foot(), /standing/i);
// with the answer itself, while it works too
const given = [{ q: "May I drop the old lists?", a: "No", all: true }];
assert.match(R.answersText(given), /^My answers to what you kept for me:\n- About "May I drop the old lists\?": No\. That holds for every question like it: see my standing answers\.$/);
assert.match(R.answersText([{ q: "Which?", a: "Blue", ended: true }]), /: Blue\. It holds no more for others like it: ask me about those again\.$/);
assert.match(R.nowText(given, [], two), /while you work ---[\s\S]*My standing answers\./);
assert.doesNotMatch(R.nowText([{ q: "Which?", a: "Blue" }], [], two), /standing/i, "only when there is news of them");

// ── what it says it did by one
assert.deepEqual(R.standingLines("Built.\nSTANDING 7: pressed it for the summer page.\n- **STANDING no. 9:** left the `lists`.\nMy STANDING 7: is prose.\nSTANDING 7: …\nSTANDING: none"), [
  { n: 7, text: "Pressed it for the summer page." },
  { n: 9, text: "Left the lists." },
]);
const used = R.usedStanding(two, [{ n: 7, text: "Pressed it for the summer page." }, { n: 3, text: "Not one of them." }], 4, 100);
assert.deepEqual(used.map((x) => x.uses), [[{ at: 100, turn: 4, text: "Pressed it for the summer page." }], undefined]);
assert.equal(R.usedStanding(used, [{ n: 7, text: "pressed it for the summer page" }], 4, 200)[0].uses.length, 1, "said on the way, and again at the end of the turn");
assert.equal(R.usedStanding(used, [{ n: 7, text: "Pressed it for the summer page." }], 5, 200)[0].uses.length, 2, "another turn: done again");
assert.equal(R.usedStanding(two, [], 4, 1), two);
let many = two;
for (let i = 0; i < 30; i++) many = R.usedStanding(many, [{ n: 7, text: `Page ${i}.` }], i, i);
assert.deepEqual([many[0].uses.length, many[0].uses.at(-1).text], [20, "Page 29."]);
assert.equal(R.withoutLists("Wrote the page.\nSTANDING 7: pressed it.\nTRIED: T1, T2\nOVER: T4\nPERSON T5: a real phone\nTESTS: none"), "Wrote the page.", "none of that is news");
assert.deepEqual(R.harvestForMe("FOR ME:\n- May I move it?\n- STANDING 7: pressed it."), ["May I move it?"]);
// one answer for one question; a new one takes its place
assert.deepEqual(R.withStanding(two, S(2, 9, "May I drop the old lists?", "Yes")).map((x) => [x.n, x.a]), [[7, "Yes"], [9, "Yes"]]);
assert.deepEqual(R.withStanding(two, S(3, 12, "May I drop the old lists?", "Yes")).map((x) => x.n), [7, 12], "asked again in the same words");

// ── the list of questions: long enough, and it says when it is much
{
  let k = 0;
  const words = ["price", "colour", "logo", "phone", "address", "menu", "photo", "banner", "invoice", "supplier", "parking", "opening", "holiday", "voucher", "delivery", "receipt", "window", "poster", "cashier", "printer", "freezer", "carpet", "ladder", "garden", "kitchen", "cellar", "balcony", "lantern", "curtain", "blanket"];
  const list = R.mergeForMe([], words.map((w) => ({ text: `Which ${w} do you want?` })), 1, 10, () => `f-bbbb${k++}`);
  assert.equal(list.length, 30, "it was cut at 12, and the oldest fell off unsaid");
  assert.match(foot({ forMe: list }), /That is a lot for one person\./);
  assert.doesNotMatch(foot({ forMe: list.slice(0, 5) }), /a lot for one person/);
  // what came of them is asked for a dozen at a time, and only those count as asked
  const told = list.map((x) => ({ ...x, done: { at: 11, how: "answered", text: "Yes", got: 12 } }));
  assert.equal((foot({ forMe: told }).match(/^\d+\. Which /gm) ?? []).length, 12);
  assert.equal(R.askedForOutcome(told).filter((x) => x.done.told).length, 12);
}

// ── things to try: what only a person can do is said by the session
assert.deepEqual(R.needsIn("Scan it with the camera [needs a real phone]."), { text: "Scan it with the camera", needs: "a real phone" });
assert.deepEqual(R.needsIn("The list opens"), { text: "The list opens" });
assert.deepEqual(R.needsIn("[needs a phone]"), { text: "[needs a phone]" }, "nothing to try in it");
let id = 0;
const add = (list, found, turn) => R.mergeTests(list, found, turn, 10, () => `t-${id++}`);
const first = add([], ["The list opens", "Scan it with the camera [needs a real phone]"], 1);
assert.deepEqual(first.map((t) => [t.text, t.status, t.note, t.by]), [["The list opens", "open", undefined, undefined], ["Scan it with the camera", "needs-you", "a real phone", "session"]]);
assert.deepEqual(add(first, ["The list opens [needs a slow connection]"], 2).map((t) => [t.status, t.note]), [["needs-you", "a slow connection"], ["needs-you", "a real phone"]], "named again, now with what it takes");
// too long: what works goes first, then the oldest
{
  const full = Array.from({ length: 200 }, (_, i) => ({ id: `t-${i}`, text: `Thing ${i} opens`, turn: 1, at: 1, status: i >= 100 && i < 103 ? "passed" : "open" }));
  const left = add(full, ["New a", "New b", "New c", "New d"], 9);
  assert.deepEqual([left.length, left.filter((t) => t.status === "passed").length, left[0].text, left.at(-1).text], [200, 0, "Thing 1 opens", "New d"]);
}

// ── the session goes through the old ones once
const old = Array.from({ length: 40 }, (_, i) => ({ id: `t-${i}`, text: `Thing ${i} opens`, turn: 1 + (i % 5), at: 1, status: "open" }));
assert.deepEqual(R.toLookThrough(old.slice(0, 7), 9), [], "a short list is walked through as it is");
const look = R.toLookThrough(old, 9);
assert.deepEqual([look.length, look[0], look.at(-1).no], [25, { id: "t-39", no: 1, text: "Thing 39 opens" }, 25]);
const asked = old.map((t) => ({ ...t, ...((l) => (l ? { no: l.no } : {}))(look.find((l) => l.id === t.id)) }));
assert.deepEqual(R.toLookThrough(asked, 9).map((l) => l.no), Array.from({ length: 15 }, (_, i) => 26 + i), "the rest next time, with numbers of their own");
assert.deepEqual(R.toLookThrough(asked.map((t) => ({ ...t, no: t.no ?? 30 })), 9), [], "each is asked about once");
const says = R.triedLines("Went through them.\nTRIED: T1, T3–T6 and T8\n**OVER:** T2\nPERSON T7: needs a real phone.\nPERSON T9: a card reader\nThe TRIED: T10 in prose.");
assert.deepEqual(says, { tried: [1, 3, 4, 5, 6, 8], over: [2], person: [{ no: 7, needs: "a real phone" }, { no: 9, needs: "a card reader" }] });
assert.deepEqual(R.triedLines("TRIED: most of them\nOVER: none"), { tried: [], over: [], person: [] }, "only numbers count");
const sorted = R.sortTests(asked, says, 50);
const at = (no) => sorted.find((t) => t.no === no);
assert.deepEqual([sorted.length, at(1).status, at(1).by, at(2), at(7).status, at(7).note, at(10).status], [39, "passed", "session", undefined, "needs-you", "a real phone", "open"]);
assert.equal(R.sortTests(asked, R.triedLines("Nothing."), 50), asked);
{
  // somebody said meanwhile that it doesn't work: that stands
  const f = asked.map((t) => (t.no === 1 ? { ...t, status: "failed" } : t));
  assert.equal(R.sortTests(f, says, 50).find((t) => t.no === 1).status, "failed");
}

// ── what it is asked for after a turn: little, and for a tester only where there is one
assert.match(foot(), /only what you couldn't try[^\n]*three at most/);
assert.match(foot({ tester: true }), /what a tester should try in a browser[^\n]*five at most/);
assert.match(foot(), /\[needs a real phone\]/);
{
  const run = (o = {}) => ({ goal: "", turns: 9, maxTurns: 30, maxHours: 4, startedAt: 0, checkFails: 0, errors: 0, until: { live: false }, idle: 0, tests: old, ...o });
  const now = 1e9;
  const done = { status: "done", reply: "Built the filter.", finishedAt: now - 60_000 };
  const none = { expected: false, running: false, failed: [] };
  const next = (o, checks = none) => R.decide(run(o), done, checks, now, { worked: true });
  const d = next();
  assert.match(d.prompt, /Nobody has tried these yet[^\n]*\nT1\. Thing 39 opens\nT2\. /);
  assert.deepEqual([d.looked.length, d.looked[0]], [25, { id: "t-39", no: 1 }]);
  assert.equal(next({ tester: true }).looked, undefined, "the tester does it");
  assert.equal(next({}, { expected: true, running: false, failed: [{ message: "The check test failed." }] }).looked, undefined, "first what is broken");
  assert.equal(next({ tests: old.slice(0, 5) }).looked, undefined);
}

// ── as the pages show it
const raw = { id: "ap-abcd1", state: "running", until: { live: false }, forMe: Array.from({ length: 45 }, (_, i) => ({ id: `f-abcd${i}`, text: `May I do ${i}?`, at: 1, say: ["Yes", "No"] })), standing: [{ id: "f-abcd1", q: "May I press it?", a: "Yes", at: 5, evil: 1, uses: [{ at: 6, text: "Pressed it.", evil: 1 }, null] }, { id: "../x", q: "no", a: "no" }, { id: "f-abcd2", q: "", a: "x" }] };
const [p] = V.cleanPilots([raw], "PC2", "Kitchen PC");
assert.equal(p.forMe.length, 40);
assert.deepEqual(p.standing, [{ id: "f-abcd1", q: "May I press it?", a: "Yes", at: 5, uses: [{ at: 6, text: "Pressed it." }] }]);
assert.equal("standing" in V.cleanPilots([{ ...raw, standing: undefined }], "PC2", "Kitchen PC")[0], false, "an older version: it would take the answer and lose that it holds for all");
const can = (say, o = {}) => V.canStand({ ...p, ...o }, { say });
assert.deepEqual([can(["Yes", "No"]), can(["Yes, go ahead", "No"]), can(["It’s done", "Leave it"]), can(["Blue", "Green"]), can([]), can(undefined)], [true, true, false, false, false, false]);
assert.deepEqual([can(["Yes", "No"], { standing: undefined }), can(["Yes", "No"], { until: undefined })], [false, false]);
const row = { host: "PC2", id: "ap-abcd1", item: "f-abcd1", what: "answer", text: "Yes", at: Date.now(), all: true };
assert.equal(V.cleanSent([row])[0].all, true);
assert.equal("all" in V.cleanSent([{ ...row, all: "yes" }])[0], false);
assert.equal("all" in V.cleanSent([{ ...row, what: "leave" }])[0], false);
assert.match(V.sentSay(V.withSent([p], [row])[0].forMe[1].sent, "Kitchen PC", Date.now()), /^You answered “Yes”, also for every question like it, at /);
assert.equal(V.trySay({ open: 60, worked: 2, failed: 1, person: 3 }), "3 need a person · 1 didn't work · 60 open · 2 worked");
console.log("ok - standing answers and the list of things to try");
