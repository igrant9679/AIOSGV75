// node --experimental-strip-types scripts/test-session-bands.mjs : the Sessions page's time bands (lib/sessionBands.ts)
import assert from "node:assert/strict";
const { bandOf, inWindow } = await import("../lib/sessionBands.ts");

const now = 1_800_000_000_000;
const H = 3_600_000;
const s = (agoMs, extra = {}) => ({ updatedAt: now - agoMs, running: false, needsYou: false, ...extra });

assert.equal(bandOf(s(5 * 60_000), now), "h1");
assert.equal(bandOf(s(30 * 60_000), now), "h1");
assert.equal(bandOf(s(2 * H), now), "h4");
assert.equal(bandOf(s(4 * H), now), "h8"); // exactly 4 h is past "1–4 hours"
assert.equal(bandOf(s(9 * H), now), "h12");
assert.equal(bandOf(s(20 * H), now), "h24");
assert.equal(bandOf(s(30 * H), now), "d3");
assert.equal(bandOf(s(5 * 24 * H), now), "d7");
assert.equal(bandOf(s(20 * 24 * H), now), "d30");
assert.equal(bandOf(s(90 * 24 * H), now), "older");
assert.equal(bandOf(s(3 * H, { running: true }), now), "running");
assert.equal(bandOf(s(3 * H, { running: true, needsYou: true }), now), "needs");
assert.equal(bandOf({ updatedAt: 0, running: false, needsYou: false }, now), "older");

assert.equal(inWindow(s(2 * H), 4 * H, now), true);
assert.equal(inWindow(s(5 * H), 4 * H, now), false);
assert.equal(inWindow(s(50 * H, { running: true }), 0, now), true);
assert.equal(inWindow(s(50 * H, { needsYou: true }), H, now), true);
assert.equal(inWindow(s(1), 0, now), false); // "Running" window: only running / needs-you
assert.equal(inWindow(s(400 * 24 * H), Infinity, now), true);
console.log("session bands: all passed");
