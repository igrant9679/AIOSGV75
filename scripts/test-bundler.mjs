import assert from "node:assert/strict";
import fs from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildArgs, buildEnv, cachePlan, pickBundler } from "./lib/bundler.mjs";

// Tests scripts/lib/bundler.mjs: what builds Daedalus, and its caches. Run: node scripts/test-bundler.mjs
assert.equal(pickBundler().name, "webpack", "every machine, whatever its memory (rule 239)");
assert.equal(pickBundler("").name, "webpack");
assert.equal(pickBundler("webpack").name, "webpack", "by hand");
assert.equal(pickBundler(" Turbopack ").name, "turbopack", "by hand, any case");
assert.equal(pickBundler("rspack").name, "webpack", "an unknown value is ignored");
console.log("ok - webpack everywhere, unless asked for by name");

// The caches before a build (rules 125 and 239)
const GB = 1024 ** 3;
const plan = (...a) => cachePlan(...a).map((c) => `${c.name}:${c.clear ? "clear" : "keep"}`);
assert.deepEqual(plan("webpack", { webpack: 0.8 * GB, turbopack: 11 * GB }), ["webpack:keep", "turbopack:clear"], "what Turbopack left behind goes");
assert.deepEqual(plan("webpack", { turbopack: 1 }), ["turbopack:clear"], "however small");
assert.deepEqual(plan("webpack", { webpack: 3.1 * GB }), ["webpack:clear"], "over its limit");
assert.deepEqual(plan("webpack", { webpack: 0, turbopack: 0 }), [], "nothing there, nothing said");
assert.deepEqual(plan("turbopack", { webpack: 0.8 * GB, turbopack: 5 * GB }), ["webpack:clear", "turbopack:keep"]);
assert.deepEqual(plan("webpack", { webpack: 2 * GB }, "1"), ["webpack:clear"], "MC_BUILD_CACHE_MAX_GB");
assert.deepEqual(plan("webpack", { webpack: 2 * GB }, "nonsense"), ["webpack:keep"], "a value that is no number is ignored");
assert.match(cachePlan("webpack", { turbopack: 11 * GB })[0].say, /^turbopack build cache 11\.0 GB: cleared, this machine builds with webpack$/);
console.log("ok - the build caches");

// An update started by the running server inherits its TURBOPACK (Idris-2, 2026-12-11).
const env = buildEnv({ PATH: "x", TURBOPACK: "1", turbopack: "auto", IS_WEBPACK_TEST: "1", NEXT_RSPACK: "1", MC_BUILD_BUNDLER: "webpack" });
assert.deepEqual(env, { PATH: "x", MC_BUILD_BUNDLER: "webpack" }, "every bundler variable is left out, nothing else");
assert.deepEqual(buildArgs("webpack"), ["build", "--webpack"]);
assert.deepEqual(buildArgs("turbopack"), ["build", "--turbopack"], "named, not left to Next's default");
const src = { TURBOPACK: "1" }; buildEnv(src); assert.equal(src.TURBOPACK, "1", "the caller's environment is not changed");
console.log("ok - the build's environment and flags");

// In a webpack build `await import("stream")` gave an object without the classes (rule 124, 2026-12-14): a module of
// Node's own is imported at the top of the file. Types (`import("fs").Dirent`, `typeof import("fs")`) are fine.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const own = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));
const found = [];
for (const dir of ["lib", "app", "components"])
  for (const f of fs.readdirSync(path.join(root, dir), { recursive: true }).map(String)) {
    if (!/\.tsx?$/.test(f)) continue;
    fs.readFileSync(path.join(root, dir, f), "utf8").split("\n").forEach((line, i) => {
      if (/^\s*(\/\/|\*)/.test(line)) return;
      for (const m of line.matchAll(/(typeof )?import\("([^"]+)"\)(\.[A-Z])?/g)) if (own.has(m[2]) && !m[1] && !m[3]) found.push(`${dir}/${f.replace(/\\/g, "/")}:${i + 1} ${m[2]}`);
    });
  }
assert.deepEqual(found, [], "import Node's own modules at the top of the file");
console.log("ok - no on-demand import of Node's own modules");
