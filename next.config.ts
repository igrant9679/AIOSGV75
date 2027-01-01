import type { NextConfig } from "next";

// Builds run on every machine during an update (rule 30), with webpack (rule 239, scripts/next-build.mjs): 3 to 5 GB of
// memory where Turbopack took 17 to 48. The two Turbopack settings below count only for a build asked for by name
// (MC_BUILD_BUNDLER=turbopack), where the cache keeps its work between builds (rule 110; MC_BUILD_CACHE=0 switches that
// off), and for `next dev`.

const nextConfig: NextConfig = {
  // An update builds in place while the old server still runs (rule 90). Next names a webpack build's server parts by
  // number only (chunks/7691.js), and a new build uses the same numbers: a part the old server hadn't loaded yet would
  // then come from the NEW version and run inside the old one. With their content in the name the old server doesn't
  // find it and says so, as it did with Turbopack's names, until the restart a few seconds later.
  webpack: (config, { isServer, dev, nextRuntime }) => {
    if (isServer && !dev && nextRuntime !== "edge") config.output.chunkFilename = "[name].[contenthash].js";
    return config;
  },
  // Pin the workspace root to the project dir so Next never mis-infers it from
  // a stray package-lock.json in a parent directory (e.g. Documents\). The app
  // is always started from this folder (npm scripts / server.cmd cd here).
  turbopack: {
    root: process.cwd(),
  },
  // `next start` never reads the file trace (only standalone output does), but tracing the whole project took a
  // third of a cold build: scoped, 24 "whole project was traced" warnings became 1 (2026-12-11)
  outputFileTracingExcludes: { "*": [".next/**", ".git/**", "data/**", "dist/**", "docs/**", "installer/**", "claude-mods/**", "front/**", "scripts/**"] },
  // Rule 343: a session has a page of its own. The addresses it had before stand in alerts on phones, in notes and in the quick search's
  // list of what was opened last. What else the address says (prompt=…) goes along by itself.
  redirects: async () => ["/projects", "/sessions"].map((source) => ({ source, has: [{ type: "query" as const, key: "session", value: "(?<key>.+)" }], destination: "/session?key=:key", permanent: false })),
  experimental: {
    turbopackFileSystemCacheForBuild: process.env.MC_BUILD_CACHE !== "0",
    // turbopackMemoryLimit was a third of memory under 12 GB; measured, it changed nothing (rule 110)
  },
};

export default nextConfig;
