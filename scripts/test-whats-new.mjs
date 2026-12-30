// Rule 230: what's new. Run: node --experimental-strip-types scripts/test-whats-new.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { WHATS_NEW, newSince, newLine, newestRule, newBetween, byDay } = await import(pathToFileURL(path.join(root, "lib", "whatsNew.ts")).href);

// the list: newest first, one line per rule, each rule written down, each line opening a page of the app
const agents = fs.readFileSync(path.join(root, "AGENTS.md"), "utf8");
for (let i = 0; i < WHATS_NEW.length; i++) {
  const x = WHATS_NEW[i];
  assert.match(x.day, /^\d{4}-\d\d-\d\d$/);
  if (i) assert.ok(WHATS_NEW[i - 1].rule > x.rule && WHATS_NEW[i - 1].day >= x.day, `rule ${x.rule} is out of order`);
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
assert.deepEqual(newSince(3, list).map((x) => x.rule), [5, 4]);
assert.deepEqual(newSince(5, list), []);
assert.deepEqual(newSince(null, list).map((x) => x.rule), [5, 4, 3, 2], "never told: the newest day only, not the whole history");
assert.deepEqual(newSince(null, []), []);
assert.equal(newLine([]), "");
assert.equal(newLine(newSince(3, list)), " New: E; D. Fleet → Versions has the list.");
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
