// Rule 230: what's new. Run: node --experimental-strip-types scripts/test-whats-new.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { WHATS_NEW, newSince, nowTold, newLine, newestRule, newBetween, byDay } = await import(pathToFileURL(path.join(root, "lib", "whatsNew.ts")).href);

// the list: newest first, one line per rule, each rule written down, each line opening a page of the app
const agents = fs.readFileSync(path.join(root, "AGENTS.md"), "utf8");
for (let i = 0; i < WHATS_NEW.length; i++) {
  const x = WHATS_NEW[i];
  assert.match(x.day, /^\d{4}-\d\d-\d\d$/);
  const above = WHATS_NEW[i - 1];
  if (above) assert.ok(above.day > x.day || (above.day === x.day && above.rule > x.rule), `rule ${x.rule} is out of order`);
  assert.ok(new RegExp(`^${x.rule}\\. `, "m").test(agents), `rule ${x.rule} isn't in AGENTS.md`);
  assert.ok(fs.existsSync(path.join(root, "app", x.href.split(/[?#]/)[0], "page.tsx")), x.href);
  assert.ok(x.title.length <= 60 && !x.title.endsWith("."), x.title);
  assert.ok(x.say.endsWith("."), x.title);
}

const list = [
  { rule: 5, day: "2026-01-03", title: "E" },
  { rule: 4, day: "2026-01-03", title: "D" },
  { rule: 3, day: "2026-01-03", title: "C" },
  { rule: 2, day: "2026-01-03", title: "B" },
  { rule: 1, day: "2026-01-01", title: "A" },
];
assert.equal(new Set(WHATS_NEW.map((x) => x.rule)).size, WHATS_NEW.length, "one line per rule");
assert.deepEqual(newSince({ rule: 3 }, list).map((x) => x.rule), [5, 4]);
assert.deepEqual(newSince({ rule: 5 }, list), []);
{
  // a change that went live after one with a higher number is still told, once
  const late = [{ rule: 6, day: "2026-01-04", title: "F" }, { rule: 4, day: "2026-01-04", title: "D" }, ...list.filter((x) => x.rule !== 4)];
  const before = nowTold(new Date(2026, 0, 3, 23).getTime(), list.filter((x) => x.rule !== 4));
  assert.deepEqual(before.rules, [5, 3, 2, 1]);
  assert.deepEqual(newSince(before, late).map((x) => x.rule), [6, 4]);
  assert.deepEqual(newSince({ rule: before.rule, at: before.at }, late).map((x) => x.rule), [6, 4], "a note from before, with the number only");
  assert.deepEqual(newSince(nowTold(before.at, late), late), []);
}
assert.deepEqual(newSince(null, list).map((x) => x.rule), [5, 4, 3, 2], "never told: the newest day only, not the whole history");
assert.deepEqual(newSince(null, []), []);
assert.equal(newLine([]), "");
assert.equal(newLine(newSince({ rule: 3 }, list)), " New: E; D. Fleet → Versions has the list.");
assert.equal(newLine(newSince(null, list)), " New: E; D; C; and 1 more. Fleet → Versions has the list.");
assert.equal(newestRule(list), 5);
{
  const at = (d, h) => new Date(2026, 0, d, h).getTime();
  const told = [1, 2, 3, 4, 5].map((d) => newBetween(at(d - 1, 8), at(d, 8), list).map((x) => x.rule));
  assert.deepEqual(told, [[], [1], [], [5, 4, 3, 2], []], "every day once, on the morning after it");
  assert.deepEqual(newBetween(at(1, 8), at(4, 8), list).map((x) => x.rule), [5, 4, 3, 2, 1], "after a weekend");
}
assert.deepEqual(byDay(list).map((d) => [d.day, d.things.length]), [["2026-01-03", 4], ["2026-01-01", 1]]);
console.log("whats-new: ok");
