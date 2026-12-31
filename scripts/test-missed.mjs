// Rule 310: a session's missed approvals as one card. Run: node --experimental-strip-types scripts/test-missed.mjs
import assert from "node:assert/strict";
import { READS_HINT, askText, askTold, askWhole, firstTicks, forTicked, idsIn, missedCards, missedSaid, pathSaid, reviveWords, ticksOf, trimmed, MISSED_KEEP_MS, grantStands, grantOpen } from "../lib/missedRules.ts";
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

// the ticks: what stood there at first, unless a hand took one away; what joins or is left over starts without
{
  const hand = new Map();
  const first = new Set(["a", "b", "c"]);
  assert.deepEqual(ticksOf(["a", "b", "c"], first, hand), ["a", "b", "c"]);
  assert.deepEqual(ticksOf(["a", "b", "c", "d"], first, hand), ["a", "b", "c"], "one that joined while the card was open");
  hand.set("b", false).set("d", true);
  assert.deepEqual(ticksOf(["a", "b", "c", "d"], first, hand), ["a", "c", "d"]);
  assert.deepEqual(ticksOf(["b", "e"], firstTicks(["b", "e"], hand), hand), [], "the rest comes back on another card, with one that joined meanwhile: nobody has seen that one");
  assert.deepEqual(ticksOf(["e", "f"], firstTicks(["e", "f"], hand), hand), ["e", "f"], "a card with nothing left over is a new one");
}

// only the very same ask is allowed: a line break is not a blank, nothing is ignored behind a length, the sandbox counts
{
  const sh = (command, x = {}) => askText("Bash", { command, ...x });
  assert.equal(sh("npm test", { description: "Run it", timeout: 5000 }), sh("npm test\n", { description: "Run the tests" }));
  assert.equal(sh("a\r\nb"), sh("a\nb"));
  assert.notEqual(sh("echo a rm -r b"), sh("echo a\nrm -r b"));
  assert.notEqual(sh("echo  a"), sh("echo a"));
  assert.notEqual(sh(`echo ${"x".repeat(9000)}`), sh(`echo ${"x".repeat(9000)}; rm b`));
  assert.notEqual(sh("npm test"), sh("npm test", { dangerouslyDisableSandbox: true }));
  // the session is told the file, so how much of it is read is no other ask
  assert.equal(askText("Read", { file_path: "D:\\Notes\\a.md", limit: 100 }), askText("Read", { file_path: "/d/Notes/a.md" }));
  assert.notEqual(askText("Read", { file_path: "D:/Notes/a.md" }), askText("Read", { file_path: "D:/Notes/b.md" }));
  assert.equal(askText("Grep", { pattern: "x", path: "D:\\Notes", output_mode: "content", "-n": true }), askText("Grep", { path: "D:/Notes", pattern: "x" }));
  assert.notEqual(askText("Grep", { pattern: "x", path: "D:/Notes", glob: "*.md" }), askText("Grep", { pattern: "x", path: "D:/Notes" }));
  assert.equal(askText("Edit", { file_path: "a", old_string: "1", new_string: "2" }), askText("Edit", { new_string: "2", old_string: "1", file_path: "a" }));
  assert.notEqual(askText("Edit", { file_path: "a", old_string: "1", new_string: "2" }), askText("Edit", { file_path: "a", old_string: "1", new_string: "3" }));
}

// what the session is told holds everything that counts, or says that something is left out
assert.equal(askTold("Bash", { command: "git log -3", description: "Look" }), "git log -3");
assert.equal(askTold("Bash", { command: "git log -3", dangerouslyDisableSandbox: true }), "git log -3 (outside the sandbox, as you asked)");
assert.equal(askTold("Read", { file_path: "D:/a.md", limit: 5 }), "D:/a.md");
assert.equal(askTold("Glob", { pattern: "**/*.md", path: "D:/Notes" }), '{"pattern":"**/*.md","path":"D:/Notes"}');
assert.match(askTold("Bash", { command: "x".repeat(2000) }), /… \(1400 more characters: exactly as you asked it then\)$/);
assert.equal(askTold("Edit", { file_path: "D:/a.md", old_string: "1", new_string: "2" }), "D:/a.md (exactly the change you asked for then)");

// the whole of it for whoever says yes, only when the line leaves something out
assert.equal(askWhole("Bash", { command: "npm test" }, "$ npm test"), undefined);
assert.equal(askWhole("Bash", { command: "npm test", description: "Run the tests" }, "$ npm test"), "What it says this is for: Run the tests\nnpm test");
assert.equal(askWhole("Bash", { command: "a\nb" }, "$ a b"), "a\nb", "two commands that look like one on the line");
assert.equal(askWhole("Bash", { command: `echo ${"x".repeat(300)}; rm b` }, `$ echo ${"x".repeat(130)}…`).endsWith("; rm b"), true);
assert.match(askWhole("Bash", { command: "y".repeat(9000) }, "$ yy…"), /\n… \(3000 more characters aren't shown here; the session has them all\)$/);
assert.equal(askWhole("Read", { file_path: "D:/a.md" }, "Read D:/a.md"), undefined);
assert.equal(askWhole("Read", { file_path: `D:/${"x".repeat(200)}/a.md` }, "Read …/a.md"), `file_path: D:/${"x".repeat(200)}/a.md`);
assert.equal(askWhole("Grep", { pattern: "x", path: "D:\\Notes" }, "Grep x in D:/Notes"), undefined, "the line says it all");
assert.equal(askWhole("mcp__files__delete_file", { path: "D:/Notes/plan.md" }, "files: delete_file"), "path: D:/Notes/plan.md", "a line that names no file says nothing of which one");
assert.equal(askWhole("mcp__files__read", { file_path: "D:/Notes/plan.md" }, "files: read"), "file_path: D:/Notes/plan.md");
assert.equal(askWhole("Grep", { pattern: "x", path: "D:\\Notes", glob: "*.md" }, "Grep x in D:/Notes"), "pattern: x\npath: D:\\Notes\nglob: *.md");
assert.equal(askWhole("Edit", { file_path: "a.ts", old_string: "1", new_string: "2" }, "Edit a.ts"), "file_path: a.ts\nold_string: 1\nnew_string: 2");
{
  const [c] = missedCards([step(1, 5, { full: "a\nb" })], NOW);
  assert.equal(c.full, "a\nb");
  assert.deepEqual(missedCards([step(1, 5, { full: "a\nb" }), step(2, 6)], NOW)[0].steps.map((s) => s.full), [undefined, "a\nb"]);
}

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

// the hour of a yes counts from the turn that was told of it: the message may have waited all day for the session to be free
{
  const HOUR = 60 * MIN;
  const g = { revivedAt: NOW, grantUntil: NOW + HOUR };
  const turn = (startedAt, more = {}) => ({ prompt: reviveWords([{ tool: "Read", ask: "D:/a.md", at: NOW - HOUR }], NOW), createdAt: NOW + 2000, startedAt, ...more });
  assert.equal(grantStands(g, undefined, NOW + 30 * MIN), true);
  assert.equal(grantStands(g, undefined, NOW + 61 * MIN), false);
  assert.equal(grantStands(g, turn(NOW + 5 * HOUR), NOW + 5 * HOUR + 10 * MIN), true, "it began five hours later");
  assert.equal(grantStands(g, turn(NOW + 5 * HOUR), NOW + 6 * HOUR + MIN), false, "an hour into that turn it is over");
  assert.equal(grantStands({ revivedAt: NOW }, turn(NOW + 5 * HOUR), NOW + 5 * HOUR + MIN), false, "used once, or taken back");
  assert.equal(grantStands(g, turn(NOW + 5 * HOUR, { prompt: "Carry on, please." }), NOW + 5 * HOUR + MIN), false, "another turn of that session");
  assert.equal(grantStands(g, turn(NOW + 5 * HOUR, { createdAt: NOW + 3 * HOUR }), NOW + 5 * HOUR + MIN), false, "the message of another yes");
  assert.equal(grantStands(g, { ...turn(0), startedAt: undefined }, NOW + 5 * HOUR), false);
  assert.deepEqual([1, 24, 26].map((h) => grantOpen(g, NOW + h * HOUR)), [true, true, false], "it stays on the list while its message may wait");
  assert.equal(grantOpen({ revivedAt: NOW }, NOW + HOUR), false);
  const two = reviveWords([{ tool: "Read", ask: "D:/a.md", at: NOW - HOUR }, { tool: "Read", ask: "D:/b.md", at: NOW - HOUR }], NOW);
  assert.equal(grantStands(g, turn(NOW + 5 * HOUR, { prompt: two }), NOW + 5 * HOUR + MIN), true);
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
// the list is kept short: steps a setting answered go before those the owner still has to see, whatever their age
{
  const rows = [..."wsswsssw"].map((k, i) => `${k}${i}`);
  const wanted = (r) => r.startsWith("w");
  assert.deepEqual(trimmed(rows, 5, wanted), ["w0", "w3", "s5", "s6", "w7"]);
  assert.deepEqual(trimmed(rows, 3, wanted), ["w0", "w3", "w7"]);
  assert.deepEqual(trimmed(rows, 2, wanted), ["w3", "w7"], "more of them than there is room for");
  assert.equal(trimmed(rows, 8, wanted), rows);
}
console.log("missed approvals: ok");
