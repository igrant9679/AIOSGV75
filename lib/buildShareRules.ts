/**
 * Rule 124: a small machine takes the finished build from a big one instead of building it. Pure: scripts/test-build-share.mjs.
 *
 * Every update builds the app on every machine. Raider18 (63 GB) builds in about a minute; Sabine-1 (6 GB) took 30 to 45
 * minutes with its commit charge at 92% even after rule 110, and Idris-2 (16 GB) sat at 100% CPU for 20 minutes and
 * stopped reporting (2026-12-08). The build is the same everywhere: the same commit and the same package-lock give the
 * same output, and it has no machine's name or folder in it (tested: Raider18's build, copied into another folder,
 * started and served every page). So a machine under TAKE_BELOW_GB asks a bigger machine on the LAN that already serves
 * the new commit for its build (116 MB packed), checks it, and builds only when no machine can give it.
 */

/** Machines with less memory than this take the build from another machine when they can. */
export const TAKE_BELOW_GB = 24;
/** How long a small machine waits for a bigger one that is still updating to the same commit. */
export const WAIT_FOR_PEER_MS = 12 * 60_000;
/** What stays out of the pack: the build cache (Turbopack's was 20 GB), the dev server's files, traces and type stubs. */
export const PACK_EXCLUDE = ["cache", "dev", "trace", "diagnostics", "types"];
/** What a machine keeps of its own .next when it puts a taken build in place. */
export const KEEP_ON_SWAP = ["cache", "dev"];

export const FULL_COMMIT_RE = /^[0-9a-f]{40}$/;

/** Does this machine take builds? MC_PEER_BUILD=1 always, =0 never; otherwise by its memory. */
export function takesBuilds(memGb: number, env?: string): { take: boolean; why: string } {
  if (env === "0") return { take: false, why: "MC_PEER_BUILD=0: this machine always builds for itself" };
  if (env === "1") return { take: true, why: "MC_PEER_BUILD=1" };
  if (memGb < TAKE_BELOW_GB) return { take: true, why: `${Math.round(memGb)} GB of memory: building here is slow` };
  return { take: false, why: `${Math.round(memGb)} GB of memory: it builds quickly for itself` };
}

export interface BuildPeer {
  host: string;
  label: string;
  online: boolean;
  memGb?: number;
  /** what that machine serves now (from its answer to /peer/build-has) */
  serving?: string;
  /** an update is at work there */
  updating?: boolean;
  /** it answered on the LAN */
  reached?: boolean;
}

/**
 * Who can give the build now, and who may soon. Ready: serves exactly this commit, isn't mid-update, answered;
 * biggest first. Coming: a big machine that is updating (probably to the same commit). Small machines never give:
 * they take too, and packing would load them.
 */
export function peerOrder(peers: BuildPeer[], commit: string): { ready: BuildPeer[]; coming: BuildPeer[] } {
  const big = peers.filter((p) => p.online && p.reached && (p.memGb ?? 0) >= TAKE_BELOW_GB);
  const bySize = (a: BuildPeer, b: BuildPeer) => (b.memGb ?? 0) - (a.memGb ?? 0);
  return {
    ready: big.filter((p) => p.serving === commit && !p.updating).sort(bySize),
    coming: big.filter((p) => p.serving !== commit && p.updating).sort(bySize),
  };
}

/** Is an extracted build the one asked for, and whole? Returns what is wrong, or null. */
export function packProblem(stamp: { commit?: string } | null, commit: string, has: { buildId: boolean; server: boolean; static: boolean }): string | null {
  if (!stamp?.commit) return "it has no build stamp";
  if (stamp.commit !== commit) return `it is the build of ${stamp.commit.slice(0, 7)}, not ${commit.slice(0, 7)}`;
  if (!has.buildId || !has.server || !has.static) return "parts of it are missing";
  return null;
}

/** The line the update shows. */
export function tookText(from: string, bytes: number, ms: number): string {
  return `Took the build from ${from} (${Math.round(bytes / 1048576)} MB in ${Math.max(1, Math.round(ms / 1000))} s) instead of building it here`;
}

/** Can this machine give its build of `commit` right now? Returns why not, or null. */
export function giveProblem(s: { running?: string; disk?: string; updating: boolean }, commit: string): string | null {
  if (s.updating) return "it is updating itself right now";
  if (s.disk !== commit) return `it has built ${s.disk ? s.disk.slice(0, 7) : "nothing stamped"}, not ${commit.slice(0, 7)}`;
  if (s.running !== commit) return "it hasn't restarted on that build yet";
  return null;
}
