import assert from "node:assert/strict";
import fs from "node:fs";
import { MENU_GROUPS, countSay, groupOf, menuCount, menuNow } from "../lib/menuGroups.ts";
import { CORE_PAGES } from "../lib/coreMenu.ts";
import { WORK_PAGES } from "../lib/peopleRules.ts";

// Rule 260: the menu's groups. Every page stands in one of them, and a menu the owner arranged before they changed keeps
// its order, names and hidden pages. Run: node --experimental-strip-types scripts/test-menu-groups.mjs
const all = MENU_GROUPS.flatMap((g) => g.hrefs);
const group = (id) => MENU_GROUPS.find((g) => g.id === id);

// ── every page the menu can list stands in exactly one group, and no group names a page there isn't
{
  assert.equal(new Set(all).size, all.length, "a page stands in one group only");
  const menu = fs.readFileSync(new URL("../components/Sidebar.tsx", import.meta.url), "utf8");
  const pages = [...menu.slice(menu.indexOf("const PAGES"), menu.indexOf("\n];", menu.indexOf("const PAGES"))).matchAll(/href: "([^"]+)"/g)].map((m) => m[1]);
  assert.ok(pages.length > 40, `the menu's pages were read (${pages.length})`);
  assert.deepEqual(pages.filter((p) => !all.includes(p)), [], "no page is left out of the groups: it could never be listed");
  assert.deepEqual(all.filter((h) => !pages.includes(h)), [], "no group names a page the menu doesn't have");
  assert.deepEqual(CORE_PAGES.filter((h) => !all.includes(h)), [], "the short menu's pages all have a group");
  assert.deepEqual(WORK_PAGES.filter((h) => !all.includes(h) && groupOf(h) === "today"), [], "an assistant's pages all have a group");
}
// ── the short menu: no group over seven pages, none that is empty but the older tools
{
  const short = MENU_GROUPS.map((g) => [g.id, g.hrefs.filter((h) => CORE_PAGES.includes(h)).length]);
  for (const [id, n] of short) assert.ok(id === "workspace" ? n === 0 : n >= 2 && n <= 7, `${id}: ${n}`);
  assert.deepEqual(group("today").hrefs, ["/", "/inbox", "/city"]);
}
// ── a menu arranged before the groups changed
{
  assert.equal(menuNow(undefined), undefined);
  const plain = { hidden: ["/flow"], labels: { "/work": "To do" } };
  assert.equal(menuNow(plain), plain, "nothing about the old group: as it was");

  const old = { order: { brain: ["/work", "/fleet", "/inbox", "/", "/agents"], workspace: ["/graph"], agents: ["/claude"] }, hidden: ["/flow"], groupOrder: ["agents", "brain", "workspace"], groupLabels: { brain: "Mine", workspace: "Tools" } };
  const before = JSON.stringify(old);
  const now = menuNow(old);
  assert.equal(JSON.stringify(old), before, "what is saved is not touched");
  assert.deepEqual(now.order.today, ["/inbox", "/"], "their order, in the new group");
  assert.deepEqual(now.order.work, ["/work"]);
  assert.deepEqual(now.order.fleet, ["/fleet"]);
  assert.deepEqual(now.order.agents, ["/agents", "/claude"], "what came from the old group stands first, what they had stays");
  assert.deepEqual(now.order.workspace, ["/graph"]);
  assert.equal(now.order.brain, undefined);
  assert.deepEqual(now.groupOrder, ["agents", "today", "work", "fleet", "workspace"]);
  assert.deepEqual(now.groupLabels, { today: "Mine", workspace: "Tools" });
  assert.deepEqual(now.hidden, ["/flow"], "what they hid stays hidden");
  assert.deepEqual(menuNow(now), now, "converted once, it stays");
  assert.deepEqual(menuNow({ groupOrder: ["brain", "agents", "workspace"] }).groupOrder, ["today", "work", "agents", "fleet", "workspace"], "the usual order comes out as the new usual order");
}
// ── the number beside the Inbox
assert.equal(menuCount("/inbox", 14), 14);
assert.equal(menuCount("/inbox", 0), 0);
assert.equal(menuCount("/inbox", undefined), 0, "not read yet: no number");
assert.equal(menuCount("/city", 14), 0, "said once, beside the Inbox");
assert.equal(countSay(99), "99");
assert.equal(countSay(100), "99+");
console.log("ok menu groups");
