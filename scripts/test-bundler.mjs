import assert from "node:assert/strict";
import { buildArgs, buildEnv, pickBundler } from "./lib/bundler.mjs";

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

// An update started by the running server inherits its TURBOPACK (Idris-2, 2026-12-11).
const env = buildEnv({ PATH: "x", TURBOPACK: "1", turbopack: "auto", IS_WEBPACK_TEST: "1", NEXT_RSPACK: "1", MC_BUILD_BUNDLER: "webpack" });
assert.deepEqual(env, { PATH: "x", MC_BUILD_BUNDLER: "webpack" }, "every bundler variable is left out, nothing else");
assert.deepEqual(buildArgs("webpack"), ["build", "--webpack"]);
assert.deepEqual(buildArgs("turbopack"), ["build", "--turbopack"], "named, not left to Next's default");
const src = { TURBOPACK: "1" }; buildEnv(src); assert.equal(src.TURBOPACK, "1", "the caller's environment is not changed");
console.log("ok - the build's environment and flags");
