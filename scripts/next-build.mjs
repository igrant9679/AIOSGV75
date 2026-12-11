// `npm run build` runs this instead of `next build` directly: it picks the bundler for this machine.
//
// Turbopack's build takes about 20 GB however it is asked (measured on Raider18, 2026-12-11: 19.4-20.3 GB with
// turbopackMemoryLimit at 6 GB or unset, the build cache on or off, TOKIO_WORKER_THREADS=4, the file trace scoped);
// almost all of it inside the `next build` process while it compiles. On Idris-2 (16 GB) that meant 100+ minutes in
// the page file and a rollout held up. Webpack builds the same app in 2.6 GB (92 s against 80 s on Raider18).
// So a machine with under 24 GB builds with webpack; MC_BUILD_BUNDLER=webpack | turbopack decides by hand.
// The output of either runs the same way (`next start`), so a build can still be taken from a machine that used
// the other one (rule 124).
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { buildArgs, buildEnv, pickBundler } from "./lib/bundler.mjs";

const bundler = pickBundler(os.totalmem(), process.env.MC_BUILD_BUNDLER);
console.log(`[mission-control] building with ${bundler.name} (${bundler.why})`);
const next = path.join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
// buildEnv: the server that started an update has TURBOPACK set, which Next counts as a second bundler choice.
const r = spawnSync(process.execPath, [next, ...buildArgs(bundler.name)], { stdio: "inherit", env: buildEnv(process.env) });
process.exit(r.status ?? 1);
