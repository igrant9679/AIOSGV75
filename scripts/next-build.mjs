// `npm run build` runs this instead of `next build` directly: webpack, on every machine (rule 239).
//
// Turbopack's build takes about 20 GB and up to 48 however it is asked (rule 110: turbopackMemoryLimit, the cache off, fewer
// workers and a scoped trace changed nothing): 17, 18, 41 and 48 GB on four machines in the middle of one release
// (2026-12-26), which put a 63 GB machine at 99% of its commit limit during an ordinary update. Webpack builds the same app in 2.3 to 4.5 GB, and by now it is quicker too: 47 s from
// nothing and 40 s after a release's changes, where that machine's Turbopack builds took 115 to 156 s the same evening.
// MC_BUILD_BUNDLER=webpack | turbopack decides by hand. The output of either runs the same way (`next start`), so a
// build can still be taken from a machine that used the other one (rule 124).
import { spawnSync } from "node:child_process";
import path from "node:path";
import { buildArgs, buildEnv, pickBundler } from "./lib/bundler.mjs";

const bundler = pickBundler(process.env.MC_BUILD_BUNDLER);
console.log(`[mission-control] building with ${bundler.name} (${bundler.why})`);
const next = path.join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
// buildEnv: the server that started an update has TURBOPACK set, which Next counts as a second bundler choice.
const r = spawnSync(process.execPath, [next, ...buildArgs(bundler.name)], { stdio: "inherit", env: buildEnv(process.env) });
process.exit(r.status ?? 1);
