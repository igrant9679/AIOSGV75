import assert from "node:assert/strict";
import { pickBundler } from "./lib/bundler.mjs";

// Tests scripts/lib/bundler.mjs: which bundler builds Daedalus on a machine. Run: node scripts/test-bundler.mjs
const GB = 1024 ** 3;
assert.equal(pickBundler(16 * GB).name, "webpack", "Idris-2");
assert.equal(pickBundler(6 * GB).name, "webpack");
assert.equal(pickBundler(23.9 * GB).name, "webpack");
assert.equal(pickBundler(24 * GB).name, "turbopack");
assert.equal(pickBundler(46 * GB).name, "turbopack", "WINAI5");
assert.equal(pickBundler(0).name, "turbopack", "unknown memory: as before");
assert.equal(pickBundler(64 * GB, "webpack").name, "webpack", "by hand");
assert.equal(pickBundler(16 * GB, " Turbopack ").name, "turbopack", "by hand, any case");
assert.equal(pickBundler(16 * GB, "rspack").name, "webpack", "an unknown value is ignored");
console.log("ok - the bundler for each machine");
