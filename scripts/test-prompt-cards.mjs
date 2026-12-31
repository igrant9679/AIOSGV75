// Rule 312: the cards that float over a page while an AI asks for a yes or a no. Run: node scripts/test-prompt-cards.mjs
import assert from "node:assert/strict";
import { foldedSaid, inTurn, leftSaid, onThisClock, standing } from "../lib/promptCardRules.ts";

const now = 1_000_000;
const p = (id, s) => ({ id, expiresAt: now + s * 1000 });
const ids = (l) => l.map((x) => x.id).join(" ");

// the one that runs out first stands in front
const list = [p("late", 540), p("soon", 45), p("b", 300), p("a", 300)];
assert.equal(ids(inTurn(list)), "soon a b late");

// a PC whose clock is two minutes behind: its question is no older than it says, and stays while that PC lists it
{
  const behind = { id: "x", expiresAt: now - 75_000, leftMs: 45_000 };
  const [here] = onThisClock([behind], now);
  assert.equal(leftSaid(here.expiresAt, now), "45 s");
  assert.equal(ids(inTurn([behind, ...list])), "x soon a b late", "a version that doesn't say what is left: shown all the same");
  assert.deepEqual(onThisClock([p("a", 60), { ...p("b", 60), leftMs: "soon" }], now + 5).map((q) => q.expiresAt), [now + 60_000, now + 60_000], "only a number moves it");
}

// "Not now" folds what stood there; a new one comes up by itself, and the line brings them back
const wait = inTurn(list);
const seen = (aside, opened = false) => Object.values(standing(wait, aside, opened)).map(ids);
assert.deepEqual(seen([]), ["soon a b late", ""]);
assert.deepEqual(seen(["soon", "a"]), ["b late", "soon a"]);
assert.deepEqual(seen(["soon", "a"], true), ["soon a b late", ""]);

assert.deepEqual([leftSaid(now + 45_000, now), leftSaid(now + 89_000, now), leftSaid(now + 540_000, now), leftSaid(now - 5, now)], ["45 s", "89 s", "9 min", "0 s"]);
assert.equal(foldedSaid([p("a", 540)], now), "1 question: allow or deny? 9 min left");
assert.equal(foldedSaid([p("a", 540), p("b", 60)], now), "2 questions: allow or deny? 60 s left");
assert.equal(foldedSaid([], now), "");
console.log("prompt cards: ok");
