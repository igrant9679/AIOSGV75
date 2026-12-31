// Rule 310: a session's missed approvals as one card. Run: node --experimental-strip-types scripts/test-missed.mjs
import assert from "node:assert/strict";
import { READS_HINT, forTicked, idsIn, missedCards, missedSaid, pathSaid, reviveWords, MISSED_KEEP_MS } from "../lib/missedRules.ts";
import { freshWaiting, settledTags, waitingNote } from "../lib/inboxRules.ts";

const NOW = Date.UTC(2026, 11, 31, 5);
const MIN = 60_000;
const step = (n, min, x = {}) => ({ id: `s${n}`, host: "PC-1", machine: "Studio", what: `Read src/file-${n}.ts`, folder: "shop", key: "claude:a", session: "Tidy the price list", at: NOW - min * MIN, ...x });

// one step: the card it always had, with the session's name on it
{
  const [c, ...more] = missedCards([step(1, 30)], NOW);
  assert.equal(more.length, 0);
  assert.equal(c.id, "missed:PC-1:s1");
  assert.equal(c.title, "Read src/file-1.ts");
  assert.equal(c.detail, "Asked 30 min ago in shop, by “Tidy the price list”. Nobody answered in time, so it was refused. Approve it and the session is told to carry on.");
  assert.deepEqual(c.target, { host: "PC-1", id: "s1" });
  assert.deepEqual([c.approve, c.dismiss, c.steps], ["Approve and carry on", "Dismiss", undefined]);
  assert.equal(c.stands, NOW - 30 * MIN + MISSED_KEEP_MS);
}

// seven of one session's and one of another's: two cards, the newest first; the steps in the order they were asked
{
  const rows = [step(8, 700, { key: "claude:b", session: undefined }), ...[7, 6, 5, 4, 3, 2, 1].map((n) => step(n, 300 - n * 10))];
  const cards = missedCards(rows, NOW);
  assert.deepEqual(cards.map((c) => [c.id, c.title]), [["missed:PC-1:s1", "7 steps of “Tidy the price list”"], ["missed:PC-1:s8", "Read src/file-8.ts"]]);
  const c = cards[0];
  assert.deepEqual(c.steps.map((s) => s.id), ["s1", "s2", "s3", "s4", "s5", "s6", "s7"]);
  assert.deepEqual(c.target, { host: "PC-1", ids: ["s1", "s2", "s3", "s4", "s5", "s6", "s7"] });
  assert.equal(c.detail, "Asked between 5 h and 4 h ago in shop. Nobody answered in time, so they were refused. Approve them and the session is told once to carry on.");
  assert.deepEqual([c.approve, c.dismiss], ["Approve all 7 and carry on", "Dismiss all"]);
  assert.equal(c.at, NOW - 230 * MIN, "as new as its newest step");
  assert.equal(c.about, "missed:PC-1:claude:a", "a snooze goes along when the steps change");
}

// steps that only look at something: the card says what would answer them (rule 311), never when one of them does more
assert.ok(missedCards([step(1, 5, { looks: true }), step(2, 6, { looks: true })], NOW)[0].detail.endsWith(`to carry on. ${READS_HINT}`));
assert.ok(missedCards([step(1, 5, { looks: true })], NOW)[0].detail.endsWith(READS_HINT));
assert.ok(!missedCards([step(1, 5, { looks: true }), step(2, 6)], NOW)[0].detail.includes(READS_HINT));

// the same session name on two machines is two sessions; a step without a session is a card by itself
{
  const cards = missedCards([step(1, 5), step(2, 6, { host: "PC-2", key: "claude:a" }), step(3, 7, { key: undefined }), step(4, 8, { key: undefined })], NOW);
  assert.equal(cards.length, 4);
  const many = missedCards([step(1, 5, { session: undefined, folder: undefined }), step(2, 6, { session: undefined, folder: undefined })], NOW)[0];
  assert.equal(many.title, "2 steps of one session");
  assert.equal(missedCards(Array.from({ length: 60 }, (_, n) => step(n, 60 - n)), NOW)[0].steps.length, 40, "never more than one answer settles");
}

// the buttons say what they are about
assert.equal(forTicked("Approve all 7 and carry on", 7, 7), "Approve all 7 and carry on");
assert.equal(forTicked("Approve all 7 and carry on", 5, 7), "Approve 5 and carry on");
assert.equal(forTicked("Dismiss all", 5, 7), "Dismiss 5");
assert.deepEqual([forTicked("Approve all 7 and carry on", 0, 7), forTicked("Dismiss all", 0, 7)], ["Approve and carry on", "Dismiss"], "none ticked: both are off");

// what a request may name
assert.deepEqual(idsIn({ id: "a-1" }), ["a-1"]);
assert.deepEqual(idsIn({ ids: ["a", "b", "a", 3, "", "x y"] }), ["a", "b"]);
assert.deepEqual(idsIn({}), []);
assert.deepEqual(idsIn({ ids: [] }), []);

assert.deepEqual(missedSaid("revive", 1, []), {});
assert.deepEqual(missedSaid("revive", 7, []), { said: "Approved 7 steps. The session is told to carry on." });
assert.deepEqual(missedSaid("forget", 2, []), { said: "Dismissed 2 steps." });
assert.deepEqual(missedSaid("revive", 5, ["Already approved.", "Already approved."]), { warning: "Approved 5 steps. The session is told to carry on. 2 steps couldn't be: Already approved." });

// the session hears it once, with each step as it asked for it
{
  const one = reviveWords([{ tool: "Bash", ask: "npm test", at: NOW - 12 * MIN }], NOW);
  assert.match(one, /^About 12 minutes ago you asked permission for this step/);
  assert.match(one, /\nBash: npm test\n/);
  const two = reviveWords([{ tool: "Read", ask: "D:/a.md", at: NOW - 300 * MIN }, { tool: "Bash", ask: "git log -3", at: NOW - 240 * MIN }], NOW);
  assert.match(two, /^Starting about 5 hours ago you asked permission for these 2 steps/);
  assert.match(two, /1\. Read: D:\/a\.md\n2\. Bash: git log -3/);
}

// the file is named so that a person sees why it asks
assert.equal(pathSaid("C:\\Work\\shop\\src\\page.tsx", "C:\\Work\\shop"), "src/page.tsx");
assert.equal(pathSaid("c:/work/shop/src/page.tsx", "C:\\Work\\shop\\"), "src/page.tsx");
assert.equal(pathSaid("/c/Work/shop/a.ts", "C:\\Work\\shop"), "a.ts");
assert.equal(pathSaid("D:\\Notes\\plan.md", "C:\\Work\\shop"), "D:/Notes/plan.md");
assert.equal(pathSaid("C:\\Work\\shop-old\\a.ts", "C:\\Work\\shop"), "C:/Work/shop-old/a.ts", "a neighbour with a longer name is not inside");
assert.equal(pathSaid("a.ts", undefined), "a.ts");
assert.equal([...pathSaid(`C:/${"x".repeat(300)}/end.ts`, "")].length, 120);
assert.match(pathSaid(`C:/${"x".repeat(300)}/end.ts`, ""), /^….*\/end\.ts$/);

// the phone: one alert for the card, none when a step joins it, leaves it, or was told on a card of its own before
{
  const item = (rows) => missedCards(rows, NOW).map((c) => ({ id: c.id, kind: "permission", kindLabel: "Missed approval", title: c.title, detail: c.detail, machine: c.machine, at: c.at, state: "waiting", sessionKey: c.key, same: c.same }));
  const seen = {};
  const [a, b, c, d] = [step(1, 60), step(2, 50), step(3, 40), step(4, 1)];
  const look = (rows, min) => freshWaiting(item(rows), seen, NOW + min * MIN).map((i) => i.id);
  assert.deepEqual(look([a], 0), ["missed:PC-1:s1"]);
  assert.deepEqual(look([a, b, c], 10), [], "two more joined it");
  assert.deepEqual(look([b, c], 20), [], "the first was approved: the card has another id, and is the same news");
  assert.deepEqual(settledTags(item([b, c]), seen, NOW + 25 * MIN), ["wait-missed:PC-1:s1"], "the old notification goes; the steps themselves had none");
  assert.deepEqual(look([], 30), []);
  assert.deepEqual(look([d], 200), ["missed:PC-1:s4"], "a new one after all that were settled is news");
  assert.deepEqual(freshWaiting(item([a, b]), { "missed:PC-1:s1": NOW - MIN, "missed:PC-1:s2": NOW - MIN }, NOW), [], "told by the version before this one");
  const note = waitingNote(item([a, b, c]));
  assert.equal(note.title, "Missed approval: 3 steps of “Tidy the price list” (Studio)");
}
console.log("missed approvals: ok");
