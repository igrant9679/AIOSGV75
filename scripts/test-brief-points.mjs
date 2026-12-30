// Tests for lib/briefPointRules.ts (rule 270): the morning brief's points, what counts as done, when it is looked at
// again and what the check may tick off. Run: node scripts/test-brief-points.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const B = await import(pathToFileURL(path.join(here, "..", "lib", "briefPointRules.ts")).href);
let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};

const MD = [
  "**Today**",
  "1. **Sign in to the tool again on One and Two.** About 13 hours are left.",
  "   It stops when they run out.",
  "2. **Two releases wait on you:**",
  '   - **Shop:** say "push the release now".',
  "   - **Blog:** isn't committed yet.",
  "",
  "**Watch**",
  "- **Three** has been off for 2 hours.",
  "",
  "**Thread**",
  "**Checkout work:** the rules are live.",
  "Still open: the notice.",
].join("\n");
const parts = B.briefParts(MD);
const by = (id) => parts.find((p) => p.id === id);
const yes = (...ids) => Object.fromEntries(ids.map((i) => [i, { done: true, by: "daedalus", at: 1, why: "Released at noon" }]));

t("the brief's points are read with their numbers, what is under them, and what is for today", () => {
  assert.deepEqual(parts.map((p) => p.kind), ["heading", "point", "point", "point", "point", "heading", "point", "heading", "text"]);
  assert.equal(by("p1").text, "**Sign in to the tool again on One and Two.** About 13 hours are left. It stops when they run out.", "a line that goes on belongs to its point");
  assert.deepEqual([by("p1").mark, by("p2").mark, by("p3").mark], ["1.", "2.", "•"]);
  assert.deepEqual([by("p2").holds, by("p3").parent, by("p4").parent], [true, "p2", "p2"]);
  assert.deepEqual([by("p4").today, by("p5").today, by("p5").parent], [true, undefined, undefined]);
  assert.equal(parts.at(-1).text, "**Checkout work:** the rules are live. Still open: the notice.");
  assert.deepEqual(B.leaves(parts).map((p) => p.id), ["p1", "p3", "p4", "p5"], "one that only gathers others isn't asked about");
  // other ways it is written
  assert.deepEqual(B.briefParts("## Today\n* one\n* two\n\nJust words.").map((p) => [p.kind, p.text]), [["heading", "Today"], ["point", "one"], ["point", "two"], ["text", "Just words."]]);
  assert.equal(B.briefParts("- one\n- two").every((p) => p.today), true, "no heading: all of it is today's");
  assert.deepEqual(B.briefParts(""), []);
});

t("a point with others under it is done when they are; the brief is done when today's points are", () => {
  assert.equal(B.pointDone(by("p2"), parts, yes("p3")), false);
  assert.equal(B.pointDone(by("p2"), parts, yes("p3", "p4")), true);
  assert.deepEqual(B.briefState(parts, {}), { today: 2, done: 0, all: false, next: [by("p1").text, by("p2").text] });
  assert.deepEqual(B.briefState(parts, yes("p1")), { today: 2, done: 1, all: false, next: [by("p2").text] });
  assert.equal(B.briefState(parts, yes("p1", "p3", "p4")).all, true, "what is only to be watched doesn't hold it open");
  assert.equal(B.briefState(B.briefParts("Just words."), {}).all, false, "a brief without points never counts as done");
  assert.equal(B.briefState(parts, { p1: { done: false, by: "you", at: 1 } }).done, 0);
});

t("tomorrow's writer is told what is over", () => {
  assert.equal(B.markedText(MD, {}), MD);
  const told = B.markedText(MD, yes("p3"));
  assert.match(told, /  - \*\*Shop:\*\* say "push the release now"\. \[DONE since: Released at noon\]/);
  assert.ok(!/Blog.*DONE/.test(told));
  assert.match(B.markedText(MD, yes("p3", "p4")), /2\. \*\*Two releases wait on you:\*\* \[DONE since\]/);
});

t("what is over is seen against how it was when the brief was written", () => {
  const then = { waiting: [{ id: "a", title: "Sign in again: One", machine: "One" }, { id: "b", title: "Allow a command", machine: "Two" }, { id: "c", title: "Update ready: Shop" }], off: ["Three", "Four"], wrong: ["Two: Free space: 4 GB left", "Two: Backup: 3 days old"] };
  const now = { waiting: [{ id: "b", title: "Allow a command" }, { id: "c2", title: "Update ready: Shop" }], off: ["Four"], wrong: ["Two: Free space: 3 GB left"] };
  assert.deepEqual(B.goneSince(then, now), ["- no longer waiting on the owner: Sign in again: One (One)", "- on again: Three", "- no longer reported: Two: Backup: 3 days old"]);
  assert.deepEqual(B.goneSince(then, then), []);
});

t("it is looked at half an hour apart, later an hour, not at night, and not when all is done", () => {
  const H = 3_600_000;
  const o = { now: 10 * H, hour: 10, briefAt: 8 * H, open: 2, checks: 0 };
  assert.equal(B.checkDue(o), true);
  assert.equal(B.checkDue({ ...o, now: 8 * H + 10 * 60_000 }), false, "just written");
  assert.equal(B.checkDue({ ...o, lastAt: 9.6 * H }), false);
  assert.equal(B.checkDue({ ...o, lastAt: 9.4 * H }), true);
  assert.equal(B.checkDue({ ...o, lastAt: 9.4 * H, checks: 4 }), false);
  assert.equal(B.checkDue({ ...o, open: 0 }), false);
  assert.equal(B.checkDue({ ...o, hour: 22 }), false);
  assert.equal(B.checkDue({ ...o, checks: B.CHECKS_A_DAY }), false);
});

t("the check may only tick what it was asked about, with words that stand in the facts", () => {
  const facts = 'Last said (Wed 12:14 PM): The release is out: **3f2a91c** went live at 12:10 and every machine has it.';
  const open = B.leaves(parts);
  const ask = B.checkPrompt(open, parts, facts);
  assert.match(ask, /p3: Two releases wait on you: \/ Shop: say "push the release now"\./, "a point under another is asked about with it");
  assert.ok(ask.endsWith(`FACTS\n${facts}\nFACTS`));
  const a = (done) => B.readCheck({ done }, open, facts);
  assert.deepEqual(a([{ id: "p3", why: "The release went out at 12:10", seen: "the release is out: 3f2a91c went live at 12:10" }]), [{ id: "p3", why: "The release went out at 12:10" }]);
  assert.deepEqual(a([{ id: "p1", why: "Signed in", seen: "both machines are signed in again" }]), [], "words that aren't there prove nothing");
  assert.deepEqual(a([{ id: "p3", why: "Done", seen: "release" }]), [], "one word proves nothing");
  assert.deepEqual(a([{ id: "p2", why: "x", seen: "went live at 12:10" }, { id: "p99", why: "x", seen: "went live at 12:10" }, { id: "p3", seen: "went live at 12:10" }, null]), []);
  for (const bad of [null, "x", {}, { done: "p3" }]) assert.deepEqual(B.readCheck(bad, open, facts), []);
});

t("the owner's own word on a point stands against the check", () => {
  const you = (done) => ({ done, by: "you", at: 2 });
  assert.deepEqual(B.mergeMarks({ p1: you(false) }, yes("p1", "p3")), { p1: you(false), ...yes("p3") });
  assert.deepEqual(B.mergeMarks(yes("p1"), { p1: you(false) }), { p1: you(false) });
  assert.deepEqual(B.mergeMarks(undefined, { __proto__x: you(true), p1: you(true) }), { p1: you(true) });
});

console.log(`\n${n} tests passed`);
