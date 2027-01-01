// Rule 357: what each folded part of Appearance says. Run: node --experimental-transform-types scripts/test-appearance-says.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { backgroundSays, colorsSay, fleetLookSays, menuSays, optionsSay, savedSay, sizesSay } = await import("../lib/appearanceSaysRules.ts");
const { APPEARANCE_DEFAULTS, APPEARANCE_OPTIONS, APPEARANCE_PRESETS, THEME_DEFAULT, appearanceBootScript } = await import("../lib/appearance.ts");

let n = 0;
const t = (name, fn) => {
  fn();
  n++;
  console.log(`ok ${name}`);
};
const say = (group, p = {}, theme = "dark") => optionsSay(group, APPEARANCE_OPTIONS, { ...APPEARANCE_DEFAULTS, ...p }, APPEARANCE_DEFAULTS, theme).text;
const own = (p) => ({ v: 1, ...p });

t("as it comes", () => {
  assert.equal(say("Look"), "Dark · Studio (violet) · vivid graphics");
  assert.equal(say("Type"), "Inter · 100%");
  assert.equal(say("Layout"), "Menu on the left · comfortable · full width");
  assert.equal(say("Behavior"), "Animations on · opens on Hub");
});
t("changed: what is told says it, the rest is counted", () => {
  assert.equal(say("Look", { palette: "ocean", graphics: "calm", corners: "round", glow: "on" }, "light"), "Light · Ocean · calm graphics · 2 more changed");
  assert.equal(say("Layout", { sidebarSide: "top" }), "Menu at the top · comfortable · full width");
  assert.equal(say("Layout", { sidebarSide: "right", footer: "show" }), "Menu on the right · comfortable · full width · 1 more changed");
  assert.equal(say("Behavior", { motion: "reduced", startPage: "/inbox" }), "Few animations · opens on Inbox");
  assert.equal(say("Behavior", { motion: "none" }), "No animations · opens on Hub");
  assert.match(say("Look", {}, "system"), /^Light or dark as the system is/);
});
t("every choice of every preset makes a whole line", () => {
  for (const p of APPEARANCE_PRESETS)
    for (const group of ["Look", "Type", "Layout", "Behavior"]) {
      const s = say(group, p.values, p.theme);
      assert.ok(s.length > 5 && !/undefined|NaN/.test(s), `${p.id} ${group}: ${s}`);
    }
});
t("no option has two choices of one name: the start page had two Boards", () => {
  for (const o of APPEARANCE_OPTIONS) assert.equal(new Set(o.choices.map((c) => c.label)).size, o.choices.length, o.label);
});
t("the default is what a new browser starts with", () => {
  const boot = appearanceBootScript();
  const kept = new Map();
  const root = { dataset: {}, set: {}, setAttribute(k, v) { this.set[k] = v; } };
  const run = new Function("localStorage", "document", "window", boot);
  run({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) }, { documentElement: root }, { matchMedia: () => ({ matches: false }) });
  assert.equal(root.dataset.theme, THEME_DEFAULT);
  assert.equal(kept.get("mc-theme"), THEME_DEFAULT);
  for (const o of APPEARANCE_OPTIONS) assert.equal(root.set[`data-${o.attr}`], APPEARANCE_DEFAULTS[o.key], o.key);
});
t("your own colors, per theme", () => {
  assert.equal(colorsSay(own()).text, "None of your own");
  assert.equal(colorsSay(own({ colors: { dark: {} } })).text, "None of your own");
  assert.equal(colorsSay(own({ colors: { dark: { cyan: "#111111", rose: "#222222" }, light: { ink: "#333333" } } })).text, "Your own: 2 in the dark theme, 1 in the light theme");
});
t("fonts and sizes", () => {
  assert.equal(sizesSay(own()).text, "As the preset has them");
  assert.equal(sizesSay(own({ fontUi: '"Segoe UI", sans-serif', fontHeading: "Segoe UI", zoom: 110 })).text, "Segoe UI · size 110%");
  assert.equal(sizesSay(own({ radius: 0, panelOpacity: 80, sidebarWidth: 240 })).text, "corners 0px · panels 80% · menu 240px");
});
t("the background, and a kind for each", () => {
  assert.equal(backgroundSays(own()).text, "As the preset has it");
  for (const kind of ["default", "none", "color", "gradient", "image"]) assert.ok(backgroundSays(own({ background: { kind } })).text);
});
t("the menu", () => {
  assert.equal(menuSays(undefined).text, "As it comes");
  assert.equal(menuSays({ hidden: [], labels: {}, order: {} }).text, "As it comes");
  assert.equal(menuSays({ hidden: ["/arena"], labels: { "/work": "Jobs" }, groupLabels: { a: "B" }, order: { a: ["/work"] }, hideSub: true }).text, "1 page hidden · 2 renamed · in your own order · with less on it");
});
t("saved looks, and the fleet's", () => {
  assert.equal(savedSay([]).text, "None yet");
  assert.equal(savedSay(["Spring", "Autumn", "Winter"]).text, "Spring, Autumn and 1 more");
  const now = Date.now();
  assert.equal(fleetLookSays(undefined, true, now).text, "Looking…");
  assert.equal(fleetLookSays(null, true, now).text, "No look is shared: every browser has its own");
  assert.equal(fleetLookSays({ at: now - 3 * 86_400_000, by: "Office PC", name: "Spring" }, true, now).text, "“Spring” from Office PC, 3 days ago");
  assert.equal(fleetLookSays({ at: now - 3 * 86_400_000, by: "Office PC" }, false, now).text, "One look from Office PC, 3 days ago · this browser keeps its own");
});
console.log(`\n${n} passed`);
