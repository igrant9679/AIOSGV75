// Rule 329: the small picture a card starts with. Run: node --experimental-strip-types scripts/test-glyphs.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const { glyphOf, agentGlyph, hueOf } = await import(pathToFileURL(path.join(root, "lib", "glyphRules.ts")).href);

// every kind of card the Board knows has its own, not the one for "anything"
const kinds = /\n  kind: ((?:"\w+"(?: \| )?)+);/.exec(read("lib/board.ts"))[1].match(/\w+/g);
assert.ok(kinds.length > 8);
const any = JSON.stringify(glyphOf({}));
for (const k of kinds) assert.notEqual(JSON.stringify(glyphOf({ kind: k })), any, `no picture for ${k}`);
// every standing agent too
const agents = [...read("lib/builtinAgents.ts").matchAll(/\n  \{ id: "(\w+)", module:/g)].map((m) => m[1]);
assert.ok(agents.length >= 10);
const robot = JSON.stringify(agentGlyph("somebody new"));
for (const a of agents) assert.notEqual(JSON.stringify(agentGlyph(a)), robot, `no picture for the agent ${a}`);
// what a card says it is stands above its kind
assert.equal(glyphOf({ kind: "agent", kindLabel: "Email waiting" }).icon, "mail");
assert.equal(glyphOf({ kind: "fleet", kindLabel: "Sign in again" }).icon, "key");
assert.equal(glyphOf({ kind: "permission", kindLabel: "Missed approval" }).icon, "shield");
assert.equal(glyphOf({ kind: "agent", kindLabel: "Something nobody thought of" }).icon, "robot");
// every picture and every colour there is can be drawn
const drawn = new Set([...read("components/ui/Glyph.tsx").matchAll(/\b(\w+): Icon\w+/g)].map((m) => m[1]));
for (const [, icon] of read("lib/glyphRules.ts").matchAll(/g\("(\w+)"/g)) assert.ok(drawn.has(icon), `Glyph.tsx can't draw ${icon}`);
const css = read("app/vivid.css");
for (const h of ["violet", "indigo", "blue", "cyan", "pink", "slate"]) assert.ok(css.includes(`[data-tint="${h}"]`), `no colour for ${h}`);
// one name, one colour; and names don't all get the same
assert.equal(hueOf("Garden shop"), hueOf("Garden shop"));
assert.ok(new Set(["a", "b", "c", "Garden", "Quarry", "Harbour", "Lantern"].map(hueOf)).size > 2);
// a page no menu lists still has its own picture and stands with its group (rule 329)
const { MENU_GROUPS, groupOf } = await import(pathToFileURL(path.join(root, "lib", "menuGroups.ts")).href);
const { pageGlyph } = await import(pathToFileURL(path.join(root, "lib", "glyphRules.ts")).href);
const listed = new Set(MENU_GROUPS.flatMap((g) => g.hrefs));
const pages = fs.readdirSync(path.join(root, "app"), { withFileTypes: true }).filter((d) => d.isDirectory() && fs.existsSync(path.join(root, "app", d.name, "page.tsx"))).map((d) => `/${d.name}`);
for (const p of pages) assert.ok(listed.has(p) ? !pageGlyph(p) : pageGlyph(p) && groupOf(p) !== "today", `${p} has no picture or no group`);
// no two looks under one name: pressing one would put on the other
const ids = [...read("lib/appearance.ts").split("APPEARANCE_PRESETS")[1].matchAll(/\bid: "([\w-]+)"/g)].map((m) => m[1]);
assert.ok(ids.length > 6 && new Set(ids).size === ids.length, ids.join());
console.log("glyphs ok");
