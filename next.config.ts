import type { NextConfig } from "next";

// Builds run on every machine during an update (rule 30). Sabine-1 (6 GB) took 31 to 45 minutes where Raider18
// takes one, because the build pushes a small machine into its page file (2026-12-07, rule 110):
// - the build cache keeps Turbopack's work in .next between builds, so an update rebuilds what changed;
//   MC_BUILD_CACHE=0 in the environment switches it off on a machine;
// - a machine with under 24 GB builds with webpack (scripts/next-build.mjs): Turbopack's build takes ~20 GB.

const nextConfig: NextConfig = {
  // Pin the workspace root to the project dir so Next never mis-infers it from
  // a stray package-lock.json in a parent directory (e.g. Documents\). The app
  // is always started from this folder (npm scripts / server.cmd cd here).
  turbopack: {
    root: process.cwd(),
  },
  // `next start` never reads the file trace (only standalone output does), but tracing the whole project took a
  // third of a cold build: scoped, 24 "whole project was traced" warnings became 1 (2026-12-11)
  outputFileTracingExcludes: { "*": [".next/**", ".git/**", "data/**", "dist/**", "docs/**", "installer/**", "claude-mods/**", "front/**", "scripts/**"] },
  experimental: {
    turbopackFileSystemCacheForBuild: process.env.MC_BUILD_CACHE !== "0",
    // turbopackMemoryLimit was a third of memory under 12 GB; measured, it changed nothing (rule 110), and machines
    // under 24 GB build with webpack now (scripts/next-build.mjs)
  },
};

export default nextConfig;
