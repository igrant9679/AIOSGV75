import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

// Rule 337: a page keeps its look when the browser has to draw it again. Run: node --experimental-transform-types scripts/test-kept-look.mjs
// (Whether a page has to be drawn again on another day is looked at in a browser: scripts/next-day.mjs.)
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const A = await import(pathToFileURL(path.join(root, "lib", "appearance.ts")).href);
const src = (f) => fs.readFileSync(path.join(root, f), "utf8");

// 1. what the boot script puts on <html>, and what puts it back, are the same attributes
{
  const attrs = {};
  const kept = { "mc-theme": "light", "mc-appearance": "{}" };
  const el = { dataset: {}, setAttribute: (k, v) => (attrs[k] = v) };
  const run = new Function("document", "localStorage", "window", A.appearanceBootScript());
  run({ documentElement: el }, { getItem: (k) => kept[k] ?? null, setItem: (k, v) => (kept[k] = v) }, { matchMedia: () => ({ matches: true }) });
  assert.equal(el.dataset.theme, "light");
  assert.deepEqual(Object.keys(attrs).sort(), A.APPEARANCE_OPTIONS.map((o) => `data-${o.attr}`).sort(), "a new setting must be put back as well");
  assert.match(src("components/useAppearance.ts"), /for \(const o of APPEARANCE_OPTIONS\) root\.setAttribute\(`data-\$\{o\.attr\}`, a\[o\.key\]\)/);
  console.log("ok - the same attributes");
}

// 2. the frame of every page does it, before anything is painted
{
  const keep = src("components/useKeptLook.ts");
  assert.match(keep, /useLayoutEffect\(/, "an effect after painting would flash");
  for (const call of ["applyAppearance(readAppearance())", "applyTheme(readThemeChoice())", "applyLook(readLook())"]) assert.ok(keep.includes(call), call);
  assert.match(src("components/Shell.tsx"), /export default function Shell[^\n]*\n\s*useKeptLook\(\);/);
  console.log("ok - in the frame of every page");
}

// 3. the two pages that wrote the day they were built on
{
  assert.doesNotMatch(src("components/ScheduleSection.tsx"), /useState\(\(\) => Date\.now\(\)\)/);
  // both ask for no day before the first answer (Analytics since rule 340, with the plans' rings)
  assert.match(src("components/AnalyticsSection.tsx"), /if \(!entries \|\| !billing\) return null;\s+const now = Date\.now\(\);/);
  assert.match(src("components/hub/PlanRings.tsx"), /useState\(0\)/);
  console.log("ok - Schedule and Analytics");
}
