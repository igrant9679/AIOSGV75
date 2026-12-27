// Which bundler builds Daedalus (scripts/next-build.mjs), and what becomes of the build caches before a build
// (scripts/trim-build-cache.mjs). Pure: scripts/test-bundler.mjs.

/** Rule 239: webpack on every machine. Turbopack only where MC_BUILD_BUNDLER=turbopack asks for it by name. */
export function pickBundler(override) {
  const o = String(override ?? "").trim().toLowerCase();
  if (o === "webpack" || o === "turbopack") return { name: o, why: "MC_BUILD_BUNDLER" };
  return { name: "webpack", why: "about 3 GB of memory; Turbopack takes 17 to 48" };
}

/** The bundlers' caches under .next/cache, and the size in GB past which one is cleared (rules 125 and 239). */
export const CACHE_LIMIT_GB = { webpack: 3, turbopack: 6 };

/**
 * What to do with each cache before a build. `sizes`: bytes by name (missing or 0 = not there). The other bundler's
 * cache is of no use to this build and is cleared whatever its size: Turbopack's held 11 GB on one machine.
 */
export function cachePlan(bundler, sizes, limitGb) {
  const own = Number(limitGb) > 0 ? Number(limitGb) : undefined;
  return Object.entries(CACHE_LIMIT_GB)
    .filter(([name]) => (sizes[name] ?? 0) > 0)
    .map(([name, limit]) => {
      const gb = sizes[name] / 1024 ** 3;
      const max = own ?? limit;
      const size = `${name} build cache ${gb.toFixed(1)} GB`;
      if (name !== bundler) return { name, clear: true, say: `${size}: cleared, this machine builds with ${bundler}` };
      if (gb > max) return { name, clear: true, say: `${size} (over ${max}): cleared, so this build starts fresh` };
      return { name, clear: false, say: `${size} (cleared over ${max})` };
    });
}

// The variables through which Next also picks a bundler. The running Daedalus server sets TURBOPACK in its own
// environment (next/dist/server/next.js: `TURBOPACK ??= '1' | 'auto'`), and the update script it starts inherits it, so
// `next build --webpack` stopped with "Multiple bundler flags set: TURBOPACK=1, --webpack" (Idris-2, 2026-12-11: six
// failed updates). The build is given an environment without any of them; the flag on the command line decides.
export const BUNDLER_VARS = ["TURBOPACK", "IS_TURBOPACK_TEST", "IS_WEBPACK_TEST", "NEXT_RSPACK", "NEXT_TEST_USE_RSPACK"];

export function buildEnv(env) {
  const out = { ...env };
  for (const k of Object.keys(out)) if (BUNDLER_VARS.includes(k.toUpperCase())) delete out[k];
  return out;
}

export function buildArgs(name) {
  return ["build", name === "webpack" ? "--webpack" : "--turbopack"];
}
