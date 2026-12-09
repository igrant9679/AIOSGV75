// Rule 125: runs before every `npm run build` (package.json). Turbopack's build cache (rule 110) only grows: on Raider18 it
// reached 24 GB in a day and a half of updates (7-8 Dec 2026), and by then it made builds SLOWER than none at all
// (compile 2.3 min with it, 70 s from nothing, 5 s on a fresh 1.8 GB cache). Over the limit it is cleared, and that one
// build starts fresh. MC_BUILD_CACHE_MAX_GB sets the limit (default 6).
import fs from "node:fs";
import path from "node:path";

const dir = path.join(process.cwd(), ".next", "cache", "turbopack");
const maxGb = Number(process.env.MC_BUILD_CACHE_MAX_GB) || 6;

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
  if (fs.existsSync(dir)) {
    const gb = sizeOf(dir) / 1024 ** 3;
    if (gb > maxGb) {
      fs.rmSync(dir, { recursive: true, force: true });
      console.log(`[mission-control] build cache was ${gb.toFixed(1)} GB (over ${maxGb}): cleared, so this build starts fresh`);
    } else {
      console.log(`[mission-control] build cache ${gb.toFixed(1)} GB (cleared over ${maxGb})`);
    }
  }
} catch (e) {
  // never stop a build over the cache: at worst it stays as it was
  console.log(`[mission-control] build cache not checked: ${e.message}`);
}
