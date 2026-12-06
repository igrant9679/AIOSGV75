import type { BuildPoint, Where } from "./versionWatchRules";

/**
 * In the browser: ask whoever serves this page which build it is running (rule 90). A page at a machine asks that
 * machine (GET /api/build); a page on the web front asks the FRONT (GET /_front/api/build), never a machine through
 * it: the machine that answers there is not where the page came from. Shared by the watcher in the Shell
 * (components/VersionWatch.tsx) and by the error screens (components/CrashRecover.tsx), which must work when the
 * Shell is what crashed.
 */

const isPoint = (j: unknown): j is BuildPoint => !!j && typeof j === "object" && "running" in (j as object);

export interface BuildAnswer {
  /** who answered, once that is known */
  where: Where | null;
  /** null = no answer */
  now: BuildPoint | null;
  /** the web front says the sign-in ran out: not a front that is down */
  signedOut: boolean;
}

/** `known`: who to ask, when already known. Never throws. */
export async function askBuild(known: Where | null): Promise<BuildAnswer> {
  let where = known;
  // FrontFlag has usually found out by now which of the two serves this page
  const told = document.documentElement.dataset.where;
  if (!where && (told === "front" || told === "machine")) where = told;
  let now: BuildPoint | null = null;
  try {
    if (where !== "machine") {
      // only the web front answers under /_front: a machine has no such page
      const r = await fetch("/_front/api/build", { cache: "no-store" });
      if (r.status === 401) return { where: "front", now: null, signedOut: true };
      if (r.ok) {
        const j: unknown = await r.json();
        if (isPoint(j)) {
          where = "front";
          now = j;
        }
      } else if (r.status === 404 && !where) where = "machine";
    }
    if (where === "machine") {
      const r = await fetch("/api/build", { cache: "no-store" });
      if (r.ok) {
        const j: unknown = await r.json();
        if (isPoint(j)) now = j;
      }
    }
  } catch {
    /* no answer */
  }
  return { where, now, signedOut: false };
}

/** What the watcher learned when the page loaded, kept where an error screen can read it after the Shell is gone. */
export interface PageBuild {
  where: Where;
  first: BuildPoint;
}
declare global {
  interface Window {
    __mcBuild?: PageBuild;
  }
}
export const rememberPageBuild = (b: PageBuild): void => {
  window.__mcBuild = b;
};
export const pageBuild = (): PageBuild | null => (typeof window !== "undefined" && window.__mcBuild ? window.__mcBuild : null);
