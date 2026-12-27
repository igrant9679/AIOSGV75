// Runs before every `npm run build` (package.json). Rule 125: a build cache only grows. Turbopack's reached 24 GB in a day
// and a half of updates (7-8 Dec 2026), and by then it made builds SLOWER than none at all (compile 2.3 min with it, 70 s
// from nothing). Over its limit it is cleared, and that one build starts fresh. Rule 239: machines build with webpack,
// so the cache Turbopack left behind goes too. MC_BUILD_CACHE_MAX_GB sets the limit by hand (scripts/lib/bundler.mjs).
import fs from "node:fs";
import path from "node:path";
import { CACHE_LIMIT_GB, cachePlan, pickBundler } from "./lib/bundler.mjs";

const cache = path.join(process.cwd(), ".next", "cache");

function sizeOf(d) {
  let total = 0;
  for (const e of fs.readdirSync(d, { withFileTypes: true, recursive: true })) {
    if (!e.isFile()) continue;
    try {
      total += fs.statSync(path.join(e.parentPath ?? e.path, e.name)).size;
    } catch {
      /* gone meanwhile */
    }
  }
  return total;
}

try {
  const sizes = Object.fromEntries(Object.keys(CACHE_LIMIT_GB).map((n) => [n, fs.existsSync(path.join(cache, n)) ? sizeOf(path.join(cache, n)) : 0]));
  for (const c of cachePlan(pickBundler(process.env.MC_BUILD_BUNDLER).name, sizes, process.env.MC_BUILD_CACHE_MAX_GB)) {
    if (c.clear) fs.rmSync(path.join(cache, c.name), { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
    console.log(`[mission-control] ${c.say}`);
  }
} catch (e) {
  // never stop a build over the cache: at worst it stays as it was
  console.log(`[mission-control] build cache not checked: ${e.message}`);
}
