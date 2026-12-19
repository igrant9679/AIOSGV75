import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/coreMenu.ts: the short menu (rule 165). Run: node scripts/test-core-menu.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const { CORE_PAGES, inShortMenu, menuLists, leftOut, readMenuAll } = await import(pathToFileURL(path.join(root, "lib", "coreMenu.ts")).href);

let n = 0;
const test = (name, fn) => { fn(); n++; console.log("ok -", name); };

// every href the menu knows, read from the menu's own source (it is a client component and can't be imported here)
const sidebar = fs.readFileSync(path.join(root, "components", "Sidebar.tsx"), "utf8");
const menuHrefs = [...sidebar.matchAll(/\{ href: "([^"]+)", label: "/g)].map((m) => m[1]);

test("the menu's pages were found", () => {
  assert.ok(menuHrefs.length > 40, `only ${menuHrefs.length} pages read from Sidebar.tsx`);
  assert.equal(new Set(menuHrefs).size, menuHrefs.length, "a page is in the menu twice");
});

test("every short-menu page is a page the menu has, and exists", () => {
  for (const href of CORE_PAGES) {
    assert.ok(menuHrefs.includes(href), `${href} is in the short menu but not in the menu`);
    const dir = href === "/" ? path.join(root, "app", "page.tsx") : path.join(root, "app", href.slice(1), "page.tsx");
    assert.ok(fs.existsSync(dir), `${href} has no page`);
  }
  assert.equal(new Set(CORE_PAGES).size, CORE_PAGES.length, "a page is listed twice");
});

test("the fleet layer stays in the short menu", () => {
  for (const href of ["/", "/city", "/inbox", "/sessions", "/flow", "/work", "/fleet", "/reports", "/agents", "/environments"]) assert.ok(inShortMenu(href), href);
});

test("the way back is never hidden", () => {
  // Appearance is where the menu is arranged, Settings and the Guide are where it is explained
  for (const href of ["/appearance", "/settings", "/guide"]) assert.ok(inShortMenu(href), href);
});

test("the rest leaves the menu, and comes back with the switch", () => {
  for (const href of ["/arena", "/studio", "/jarvis", "/missions", "/journal", "/hermes-lab", "/claude", "/agent/some-model"]) {
    assert.equal(menuLists(href, false), false, `${href} should be left out`);
    assert.equal(menuLists(href, true), true, `${href} should be back`);
  }
});

test("the open page is always listed", () => {
  assert.equal(menuLists("/arena", false, "/arena"), true);
  assert.equal(menuLists("/arena", false, "/studio"), false);
  assert.equal(menuLists("/arena", false, null), false);
});

test("the short menu is short", () => {
  const kept = menuHrefs.filter((h) => menuLists(h, false));
  assert.ok(kept.length <= 18, `${kept.length} pages kept`);
  assert.equal(leftOut(menuHrefs), menuHrefs.length - kept.length);
  assert.equal(leftOut(menuHrefs, "/arena"), menuHrefs.length - kept.length - 1);
});

test("the stored choice", () => {
  assert.equal(readMenuAll("1"), true);
  assert.equal(readMenuAll("true"), true);
  for (const v of [null, undefined, "", "0", "false", "yes"]) assert.equal(readMenuAll(v), false);
});

test("an agent's own page is not what keeps it running", () => {
  // The standing agents open from their cards on /agents, which the short menu keeps; Email and Community are also in
  // the menu at the owner's word (2026-12-19). Their duties are switched by Modules, never by the menu.
  assert.ok(inShortMenu("/agents"));
  for (const href of ["/mail", "/feedback"]) assert.ok(menuHrefs.includes(href) && inShortMenu(href), href);
  const lib = fs.readFileSync(path.join(root, "lib", "coreMenu.ts"), "utf8");
  assert.ok(!/from\s+["']/.test(lib), "coreMenu.ts must import nothing: it only decides what the menu lists");
});

console.log(`${n} tests passed`);
