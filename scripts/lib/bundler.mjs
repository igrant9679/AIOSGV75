// Which bundler builds Daedalus on this machine (scripts/next-build.mjs). Pure: scripts/test-bundler.mjs.
export const WEBPACK_BELOW_GB = 24;

export function pickBundler(totalBytes, override) {
  const o = String(override ?? "").trim().toLowerCase();
  if (o === "webpack" || o === "turbopack") return { name: o, why: "MC_BUILD_BUNDLER" };
  const gb = totalBytes / 1024 ** 3;
  if (gb > 0 && gb < WEBPACK_BELOW_GB) return { name: "webpack", why: `${Math.round(gb)} GB: Turbopack's build needs about 20 GB` };
  return { name: "turbopack", why: gb > 0 ? `${Math.round(gb)} GB` : "memory unknown" };
}
