// Rule 329: where the machines stand in the Hub's picture of the fleet. Run: node --experimental-strip-types scripts/test-fleet-picture.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const { places, inOrder, shortName, greeting, WIDE, HIGH } = await import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "lib", "fleetPictureRules.ts")).href);

// a name as it is drawn: 15 signs of about 6.2, 12 high, beside its place (14 away) or 20 under / over it
const nameBox = (p) => {
  const w = 15 * 6.2, h = 12;
  const x = p.side === "left" ? p.x - 14 - w : p.side === "right" ? p.x + 14 : p.x - w / 2;
  const y = p.side === "over" ? p.y - 26 : p.side === "under" ? p.y + 16 : p.y - h / 2;
  return { x, y, w, h };
};
const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
assert.deepEqual(places(0), []);
assert.deepEqual(places(1).map((p) => [p.x, p.side]), [[WIDE / 2, "over"]], "the one in charge at the top");
for (let n = 1; n <= 16; n++) {
  const l = places(n);
  assert.equal(l.length, n);
  for (const p of l) {
    const b = nameBox(p);
    assert.ok(b.x >= 0 && b.x + b.w <= WIDE && b.y >= 0 && b.y + b.h <= HIGH, `${n}: a name runs out of the picture`);
  }
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) assert.ok(!hit(nameBox(l[i]), nameBox(l[j])), `${n}: the names of ${i} and ${j} lie over each other`);
}
const m = (id, master = false) => ({ id, master });
assert.deepEqual(inOrder([m("a"), m("b", true), m("c")]).map((x) => x.id), ["b", "a", "c"]);
assert.deepEqual(inOrder([m("a"), m("c")]).map((x) => x.id), ["a", "c"], "nobody in charge: as they come");
assert.equal(shortName("Short"), "Short");
assert.equal(shortName("A-very-long-machine-name").length, 15);
assert.deepEqual([0, 4, 5, 11, 12, 17, 18, 23].map(greeting), ["Good night", "Good night", "Good morning", "Good morning", "Good afternoon", "Good afternoon", "Good evening", "Good evening"]);
console.log("fleet picture ok");
