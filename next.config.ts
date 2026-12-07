import os from "node:os";
import type { NextConfig } from "next";

// Builds run on every machine during an update (rule 30). Sabine-1 (6 GB) took 31 to 45 minutes where Raider18
// takes one, because the build pushes a small machine into its page file (2026-12-07, rule 110):
// - the build cache keeps Turbopack's work in .next between builds, so an update rebuilds what changed;
//   MC_BUILD_CACHE=0 in the environment switches it off on a machine;
// - on a machine with under 12 GB, Turbopack is asked to keep its memory to a third of it.
const GB = 1024 ** 3;
const totalMem = os.totalmem();
const smallMachine = totalMem < 12 * GB;

const nextConfig: NextConfig = {
  // Pin the workspace root to the project dir so Next never mis-infers it from
  // a stray package-lock.json in a parent directory (e.g. Documents\). The app
  // is always started from this folder (npm scripts / server.cmd cd here).
  turbopack: {
    root: process.cwd(),
  },
  experimental: {
    turbopackFileSystemCacheForBuild: process.env.MC_BUILD_CACHE !== "0",
    ...(smallMachine ? { turbopackMemoryLimit: Math.round(totalMem / 3) } : {}),
  },
};

export default nextConfig;
