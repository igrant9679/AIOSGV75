// Rule 357: what a skill is for, read from its SKILL.md however YAML wrote it. Run: node scripts/test-skill-text.mjs
import assert from "node:assert/strict";
import { firstSentence, skillDescription } from "../lib/skillText.ts";

let n = 0;
const t = (name, fn) => {
  fn();
  n++;
  console.log(`ok ${name}`);
};
const md = (front, body = "# The skill\n\ndescription: not this one\n") => `---\n${front}\n---\n\n${body}`;

t("on one line, as it stands", () => assert.equal(skillDescription(md("name: seeds\ndescription: Sorts seeds by month: early, late.")), "Sorts seeds by month: early, late."));
t("below the line, folded: the page showed a lone >", () => {
  assert.equal(skillDescription(md("name: seeds\ndescription: >\n  Sorts seeds by month.\n  Use it in\n  spring.\nlicense: MIT")), "Sorts seeds by month. Use it in spring.");
  for (const sign of [">-", "|", "|-", ">+", ">2", "> # folded"]) assert.equal(skillDescription(md(`description: ${sign}\n  Sorts seeds.\n\n  Twice.\nname: seeds`)), "Sorts seeds. Twice.", sign);
});
t("indented below with no sign, and carried on below", () => {
  assert.equal(skillDescription(md("description:\n  Sorts seeds.\nname: x")), "Sorts seeds.");
  assert.equal(skillDescription(md("description: Sorts\n  seeds.\nname: x")), "Sorts seeds.");
});
t("in quotes, with quotes inside, over several lines", () => {
  assert.equal(skillDescription(md('description: "Sorts \\"early\\" seeds: all."\nname: x')), 'Sorts "early" seeds: all.');
  assert.equal(skillDescription(md("description: 'Sorts the gardener''s seeds.'")), "Sorts the gardener's seeds.");
  assert.equal(skillDescription(md('description: "Sorts\n  seeds."\nname: x')), "Sorts seeds.");
});
t("Windows line ends and a mark at the start of the file", () => assert.equal(skillDescription(`\uFEFF${md("description: >\n  Sorts seeds.").replace(/\n/g, "\r\n")}`), "Sorts seeds."));
t("a sign written as its number, in double quotes", () => {
  assert.equal(skillDescription(md('description: "Seeds \\u2014 by month\\u2026"')), "Seeds — by month…");
  assert.equal(skillDescription(md('description: "a \\user"')), "a user");
});
t("none, or only one in the text below the head", () => {
  assert.equal(skillDescription(md("name: seeds")), "");
  assert.equal(skillDescription(""), "");
  assert.equal(skillDescription("description: a file with no head"), "a file with no head");
});
t("a head that is cut off in the middle still says what it has", () => assert.equal(skillDescription("---\nname: x\ndescription: >\n  Sorts seeds by"), "Sorts seeds by"));
t("a long one is cut and says so", () => {
  const s = skillDescription(md(`description: ${"seed ".repeat(200)}`));
  assert.ok(s.length <= 260 && s.endsWith("…"));
});
t("the list shows the first sentence", () => {
  assert.equal(firstSentence("Sorts your seeds by month. Use when somebody says seeds."), "Sorts your seeds by month.");
  assert.equal(firstSentence("Works with seeds.example, and e.g. beans, in one go. Then more."), "Works with seeds.example, and e.g. beans, in one go.");
  assert.equal(firstSentence("Seeds. All of them, in the right order. Use when asked."), "Seeds. All of them, in the right order."); // three letters say nothing
  assert.equal(firstSentence("no full stop at all"), "no full stop at all");
  const long = firstSentence(`Sorts ${"many kinds of ".repeat(30)}seeds`);
  assert.ok(long.length <= 151 && long.endsWith("…") && !/\s…$/.test(long));
});
console.log(`\n${n} passed`);
