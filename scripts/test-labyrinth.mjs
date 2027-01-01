// Rule 329: the drawing on a page's header. Run: node --experimental-strip-types scripts/test-labyrinth.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const { labyrinth } = await import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "lib", "labyrinthRules.ts")).href);

assert.deepEqual(labyrinth("/inbox"), labyrinth("/inbox"), "a page keeps its own");
const pages = ["/", "/inbox", "/mail", "/fleet", "/work", "/agents", "/guide", ""];
assert.equal(new Set(pages.map((p) => labyrinth(p).way)).size, pages.length, "no two pages share one");
for (const p of pages)
  for (const rings of [2, 5, 9]) {
    const l = labyrinth(p, rings);
    assert.equal(l.walls.length, rings * 2 - 1);
    const all = [...l.walls, l.way].join(" ");
    assert.ok(!/NaN|Infinity|undefined/.test(all));
    assert.match(l.way, /L0 0$/, "the way ends in the middle");
    // nothing is drawn outside the outermost ring, but the way that comes in
    for (const w of l.walls) for (const m of w.matchAll(/[ML ](-?[\d.]+) (-?[\d.]+)(?=$|A|L)/g)) assert.ok(Math.hypot(+m[1], +m[2]) <= 16 + (rings - 1) * 12 + 0.2, w);
  }
console.log("labyrinth ok");
