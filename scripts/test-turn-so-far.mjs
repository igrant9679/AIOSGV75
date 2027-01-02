import assert from "node:assert/strict";
import fs from "node:fs";
import { commitsOf, commitsSaid, freshSoFar, SO_FAR_WANT, soFar, takeSoFar, writtenSince } from "../lib/turnSoFarRules.ts";

// Rule 292: what a turn that is still running has done so far, from the session's own record.
// Run: node --experimental-strip-types scripts/test-turn-so-far.mjs
let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};
const subjects = (c) => commitsOf(c).map((x) => x.subject);
const T = Date.parse("2027-01-04T15:00:00Z");
const row = (min, type, content, more = {}) => JSON.stringify({ type, timestamp: new Date(T + min * 60_000).toISOString(), isSidechain: false, message: { content }, ...more });
let id = 0;
/** a command and its result, a minute later */
const ran = (min, command, out = "", more = {}) => {
  const k = `toolu_${++id}`;
  return [row(min, "assistant", [{ type: "tool_use", id: k, name: "Bash", input: { command } }]), row(min + 0.5, "user", [{ type: "tool_result", tool_use_id: k, content: out, ...more }])];
};
const told = (min, text) => [row(min, "assistant", [{ type: "text", text }])];
const read = (...lines) => {
  const s = freshSoFar();
  for (const l of lines.flat()) if (SO_FAR_WANT.some((w) => l.includes(w))) takeSoFar(s, l);
  return s;
};
const steps = (s, since = T) => soFar(s, since).steps.map((x) => x.text);

t("a commit's own first line, however the message is given", () => {
  assert.deepEqual(subjects('git commit -m "Add the cart"'), ["Add the cart"]);
  assert.deepEqual(subjects("git add -A && git commit -qam 'Add the cart' && git push"), ["Add the cart"]);
  assert.deepEqual(subjects('git commit --message="Say \\"hello\\" first"'), ['Say "hello" first']);
  assert.deepEqual(subjects("git commit -qF - <<'E'\nThe cart keeps its rows\n\nCo-Authored-By: A\nE\ngit push -q"), ["The cart keeps its rows"]);
  assert.deepEqual(subjects("git commit -m \"$(cat <<'EOF'\nPrices with a comma\n\nMore words.\nEOF\n)\""), ["Prices with a comma"]);
  assert.deepEqual(subjects("git commit -m @'\nThe menu folds\n'@"), ["The menu folds"]);
  assert.deepEqual(subjects('git -C "C:/My shop" -c user.name=x commit -m "From elsewhere"'), ["From elsewhere"]);
  assert.deepEqual(subjects('git commit -m "First" -m "The body of it"'), ["First"]);
  assert.deepEqual(subjects('git commit -m "One" && git commit -m "Two"'), ["One", "Two"]);
});
t("what isn't a commit, or doesn't say what it is", () => {
  for (const c of ["git log --oneline", "git commit-graph write", "echo commit", "git show commit.txt", 'git commit --dry-run -m "No"', "cat git/commit"]) assert.deepEqual(subjects(c), [], c);
  assert.deepEqual(subjects("git commit --amend --no-edit"), [undefined]);
  assert.deepEqual(subjects('git commit -m "$MSG"'), [undefined], "a name the shell fills in");
  assert.deepEqual(subjects("git commit -m \"$(cat msg.txt)\""), [undefined]);
});
t("a commit in a text that a command only writes down is nobody's", () => {
  assert.deepEqual(subjects(`cat > try.mjs <<'E'\nran(2, 'git commit -m "Add the cart"');\ngit commit -m "Prices"\nE\ngit add -A && git commit -q -m "The real one"`), ["The real one"]);
  assert.deepEqual(subjects(`python - <<EOF\nprint("x")\ngit commit -m "No"\nEOF`), []);
  assert.deepEqual(subjects(`grep -n "git commit -m" notes.md; echo 'git commit -m "x"'`), []);
  assert.deepEqual(subjects(`git add -A; git commit -q -F - <<'E'\nAdd the cart\n\ngit commit is how\nE\ngit push`), ["Add the cart"], "what git itself is handed is the message");
  assert.deepEqual(subjects(`cd shop && GIT_EDITOR=true git commit -m "Prices"`), ["Prices"]);
  assert.deepEqual(subjects(`if git diff --quiet; then :; else git commit -am "Menu"; fi`), ["Menu"]);
  assert.deepEqual(subjects(`(cd shop; git -c user.name="A B" commit -m "Footer")`), ["Footer"]);
});
t("git's reply is believed before the command", () => {
  assert.deepEqual(commitsSaid("[main 6a08e02] Add the cart\n 2 files changed\n[task/x (root-commit) 1234567] Start"), ["Add the cart", "Start"]);
  assert.deepEqual(steps(read(ran(1, 'git commit -m "$MSG"', "[main 6a08e02] Add the cart\n 1 file changed"))), ["Add the cart"]);
  assert.deepEqual(steps(read(ran(1, "cat notes.md", "[main 6a08e02] Somebody else's commit, in a text"))), [], "only after a commit command");
  assert.deepEqual(steps(read(ran(1, 'git commit -m "Add the cart"', [{ type: "text", text: "[main 6a08e02] Add the cart" }]))), ["Add the cart"], "a result in parts");
});
t("a quiet commit counts when the command worked, and not when it failed", () => {
  assert.deepEqual(steps(read(ran(1, 'git commit -qm "Quiet one"'))), ["Quiet one"]);
  assert.deepEqual(steps(read(ran(1, 'git commit -qm "Refused"', "hook failed", { is_error: true }))), []);
  assert.deepEqual(steps(read(ran(1, 'git commit -m "Made" && npm test', "[main 6a08e02] Made\ntests failed", { is_error: true }))), ["Made"], "the commit was made before the rest failed");
  const [ask] = ran(1, 'git commit -qm "Still running"');
  assert.deepEqual(steps(read([ask])), [], "no result yet");
});
t("an amended commit takes the place of the last; a WIP and the same words twice are left out", () => {
  assert.deepEqual(steps(read(ran(1, 'git commit -qm "Add a cart"'), ran(3, 'git commit -q --amend -m "Add the cart"'))), ["Add the cart"]);
  assert.deepEqual(steps(read(ran(1, 'git commit -qm "Add the cart"'), ran(3, "git commit -q --amend --no-edit"))), ["Add the cart"]);
  assert.deepEqual(steps(read(ran(1, 'git commit -qm "wip"'), ran(2, 'git commit -qm "A"'), ran(4, 'git commit -qm "A"'))), ["A"]);
});
t("a text handed to another command on the same line isn't the commit's", () => {
  const of = (c) => commitsOf(c).map((x) => x.subject);
  const file = "\nconst fs = require('fs');\nE";
  for (const join of ["; ", " && ", " | tee log; ", " || "]) assert.deepEqual(of(`git commit -qm "Add a cart"${join}cat > "f.mjs" <<'E'${file}`), ["Add a cart"], join);
  assert.deepEqual(of(`git commit -q --amend --no-edit && git log -1; cat > f.mjs <<'E'${file}`), [undefined], "nothing was named: nothing is made up");
  assert.deepEqual(of(`git commit -q -F - <<'E' && git log -1\nAdd a cart; and a till\n\nBy Nina\nE`), ["Add a cart; and a till"]);
  assert.deepEqual(of(`git commit -q -F - 2>&1 <<'E'\nAdd a cart\nE`), ["Add a cart"]);
  assert.deepEqual(of(`git commit -m "$(cat <<'EOF'\nAdd a cart\nEOF\n)"`), ["Add a cart"]);
  assert.deepEqual(of(`git -c user.name="Nina; Otten" commit --author="A & B <a@b.example>" -F - <<E\nAdd a cart\nE`), ["Add a cart"]);
});
t("commits that only keep the books are no step, and take no other one away", () => {
  const all = (...subjects) => steps(read(...subjects.map((x, i) => ran(i + 1, `git commit ${x.startsWith("~") ? "--amend " : ""}-qm "${x.replace("~", "")}"`))));
  assert.deepEqual(all("Changes write-up: 1a2b3c4 is live", "Write-up: the days", "chore: bump", "chore(deps)!: bump", "Merge branch 'shop' into main", "Merge pull request #12 from nina/cart", "Add a cart"), ["Add a cart"]);
  assert.deepEqual(all("Merge the two price lists", "Write-ups can be read on a phone", "Chores have a page", "docs: how to order"), ["Merge the two price lists", "Write-ups can be read on a phone", "Chores have a page", "docs: how to order"]);
  assert.deepEqual(all("Add a cart", "wip", "~Add a till"), ["Add a cart", "Add a till"], "an amended WIP is a step of its own");
  assert.deepEqual(all("Add a cart", "~Add the cart", "~wip", "~Add the cart and a till"), ["Add the cart and a till"]);
});
t("only this turn, only the session itself, the newest twenty", () => {
  const s = read(ran(-9, 'git commit -qm "Before"'), ran(1, 'git commit -qm "Now"'), [row(2, "assistant", [{ type: "text", text: "A helper's words" }], { isSidechain: true })]);
  assert.deepEqual([steps(s), steps(s, T - 3600_000), soFar(s, T).said], [["Now"], ["Before", "Now"], undefined]);
  const many = read(...Array.from({ length: 90 }, (_, i) => ran(i, `git commit -qm "Step ${i}"`)));
  assert.deepEqual([steps(many).length, steps(many).at(-1), many.steps.length], [20, "Step 89", 60]);
});
t("what it wrote last: news before a few words, without marks, at most a paragraph or two", () => {
  const s = read(told(1, "The **cart** keeps its rows now, and [the test](a/b.ts) for it `passes`.\n\nNext I look at the prices."), told(3, "Now the tests."));
  assert.deepEqual(soFar(s, T).said, { at: T + 60_000, text: "The cart keeps its rows now, and the test for it passes. Next I look at the prices." });
  assert.equal(soFar(read(told(1, "Now the tests.")), T).said.text, "Now the tests.");
  assert.ok(soFar(read(told(1, `Long ${"word ".repeat(200)}`)), T).said.text.length <= 300);
  assert.equal(soFar(read(told(1, "```\ncode\n```")), T).said, undefined);
  assert.equal(soFar(read(told(1, "The cart works.\n\nFOR ME:\n- Which price?")), T, (x) => x.split("\n\nFOR ME:")[0]).said.text, "The cart works.");
});
t("its words are kept whole for the questions in them, only from this turn", () => {
  const ask = "Found it.\n\nFOR ME:\n- Which price?\n- Which colour?";
  const s = read(told(-1, "Earlier."), told(1, ask));
  assert.deepEqual(writtenSince(s, T), [{ at: T + 60_000, text: ask }]);
  assert.equal(read(...Array.from({ length: 90 }, (_, i) => told(i, `Note ${i}`))).said.length, 40);
});
t("a line that is no JSON, or half of one, changes nothing", () => {
  const s = freshSoFar();
  for (const l of ['{"type":"assistant","message', "", '{"type":"assistant"}', '{"type":"assistant","timestamp":"x","message":{"content":[]}}']) takeSoFar(s, l);
  assert.deepEqual(soFar(s, 0), { steps: [] });
});
t("no imports", () => assert.doesNotMatch(fs.readFileSync(new URL("../lib/turnSoFarRules.ts", import.meta.url), "utf8"), /^import /m));
console.log(`\n${n} tests passed`);
