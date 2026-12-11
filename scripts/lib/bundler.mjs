// Which bundler builds Daedalus on this machine (scripts/next-build.mjs). Pure: scripts/test-bundler.mjs.
export const WEBPACK_BELOW_GB = 24;

export function pickBundler(totalBytes, override) {
  const o = String(override ?? "").trim().toLowerCase();
  if (o === "webpack" || o === "turbopack") return { name: o, why: "MC_BUILD_BUNDLER" };
  const gb = totalBytes / 1024 ** 3;
  if (gb > 0 && gb < WEBPACK_BELOW_GB) return { name: "webpack", why: `${Math.round(gb)} GB: Turbopack's build needs about 20 GB` };
  return { name: "turbopack", why: gb > 0 ? `${Math.round(gb)} GB` : "memory unknown" };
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
