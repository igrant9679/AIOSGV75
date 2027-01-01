// The ready-made reports (rule 357): one list for the page, the quick search and the builders. Run: node scripts/test-report-list.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { REPORT_DEFS, REPORT_GROUPS, reportGlyph, reportHref, reportIn } = await import("../lib/reportList.ts");
const root = path.join(import.meta.dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

let n = 0;
const test = (name, f) => (f(), n++, console.log(`ok ${n} ${name}`));

test("every report is there once, in a group, with a line that says what it is", () => {
  assert.equal(new Set(REPORT_DEFS.map((d) => d.id)).size, REPORT_DEFS.length);
  assert.equal(new Set(REPORT_DEFS.map((d) => d.title)).size, REPORT_DEFS.length);
  for (const d of REPORT_DEFS) {
    assert.ok(REPORT_GROUPS.some((g) => g.id === d.category), d.id);
    assert.ok(d.tagline.length > 10, d.id);
  }
  for (const g of REPORT_GROUPS) assert.ok(REPORT_DEFS.some((d) => d.category === g.id), g.label);
});

test("each one can be made: a builder for it, or the session record's", () => {
  const src = read("lib/reports.ts");
  const from = src.slice(src.indexOf("const BUILDERS"), src.indexOf("/** The \"Sessions & Work\" templates"));
  for (const d of REPORT_DEFS.filter((d) => d.category !== "work")) assert.ok(new RegExp(`(?:"${d.id}"|\\b${d.id}): build`).test(from), `no builder for ${d.id}`);
  for (const d of REPORT_DEFS.filter((d) => d.category === "work" && d.id !== "session-insights")) assert.ok(src.includes(`"${d.id}"`), d.id);
});

test("a picture of its own, its group's colour", () => {
  for (const d of REPORT_DEFS) {
    const g = reportGlyph(d);
    assert.equal(g.hue, REPORT_GROUPS.find((x) => x.id === d.category).hue);
    assert.ok(new RegExp(`GlyphName = .*"${g.icon}"`).test(read("lib/glyphRules.ts")), g.icon);
  }
  assert.equal(reportGlyph({ id: "one of a newer version", category: "work" }).icon, "article");
});

test("its address opens it, and one nobody knows opens the list", () => {
  for (const d of REPORT_DEFS) assert.equal(reportIn(reportHref(d.id).split("?")[1]).id, d.id);
  assert.equal(reportIn("show=gone"), null);
  assert.equal(reportIn(""), null);
  assert.equal(reportIn("report=abc"), null, "a project report's link is not a ready-made one");
  assert.equal(reportIn("net=x&show=cost-spend").id, "cost-spend");
});

test("help and guide say how many there are", () => {
  for (const f of ["lib/helpContent.ts", "lib/guideContent.ts"]) {
    const said = [...read(f).matchAll(/(\d+) (?:ready-made|one-click) reports/g)].map((m) => +m[1]);
    assert.ok(said.length, f);
    for (const s of said) assert.equal(s, REPORT_DEFS.length, f);
  }
});
console.log(`${n} tests passed`);
