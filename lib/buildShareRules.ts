/**
 * Rule 124: a small machine takes the finished build from a big one instead of building it. Pure: scripts/test-build-share.mjs.
 *
 * Every update builds the app on every machine. Raider18 (63 GB) builds in about a minute; Sabine-1 (6 GB) took 30 to 45
 * minutes with its commit charge at 92% even after rule 110, and Idris-2 (16 GB) sat at 100% CPU for 20 minutes and
 * stopped reporting (2026-12-08). The build is the same everywhere: the same commit and the same package-lock give the
 * same output, and it has no machine's name or folder in it (tested: Raider18's build, copied into another folder,
 * started and served every page). So a machine under TAKE_BELOW_GB asks a bigger machine on the LAN that already serves
 * the new commit for its build (116 MB packed), checks it, and builds only when no machine can give it.
 *
 * Rule 240: a big machine takes it too, when another one has it ready. With webpack (rule 239) a build is 14 MB packed
 * and 12 seconds away, against 1 to 3 minutes and 3 to 5 GB for building it again on every machine; WINAI5, its processor
 * full of its owner's work, took 11 minutes. A big machine never waits for one that is still building: it builds.
 */

/** Machines with less memory than this take the build from another machine when they can. */
export const TAKE_BELOW_GB = 24;
/** How long a small machine waits for a bigger one that is still updating to the same commit. */
export const WAIT_FOR_PEER_MS = 12 * 60_000;
/** All the time a big machine spends on taking a build before it makes its own (rule 240): building takes it 1 to 3 minutes. */
export const QUICK_TAKE_MS = 5 * 60_000;
export const QUICK_STALL_MS = 2 * 60_000;
/** What stays out of the pack: the build cache (Turbopack's was 20 GB), the dev server's files, traces and type stubs. */
export const PACK_EXCLUDE = ["cache", "dev", "trace", "diagnostics", "types"];
/** What a machine keeps of its own .next when it puts a taken build in place. */
export const KEEP_ON_SWAP = ["cache", "dev"];

export const FULL_COMMIT_RE = /^[0-9a-f]{40}$/;

export interface TakePlan {
  take: boolean;
  /** a small machine: it waits for one that is still updating, and a build of its own has a time limit (rule 124) */
  waits: boolean;
  why: string;
}

/**
 * Does this machine take builds? MC_PEER_BUILD=0 never, =1 the way a small machine does. A big machine takes one only
 * when it lets the owner's other machines change things here (`fleetMayChange`): a build is code that then runs on it.
 */
export function takesBuilds(memGb: number, env?: string, fleetMayChange = true): TakePlan {
  if (env === "0") return { take: false, waits: false, why: "MC_PEER_BUILD=0: this machine always builds for itself" };
  if (env === "1") return { take: true, waits: true, why: "MC_PEER_BUILD=1" };
  if (memGb < TAKE_BELOW_GB) return { take: true, waits: true, why: `${Math.round(memGb)} GB of memory: building here is slow` };
  if (!fleetMayChange) return { take: false, waits: false, why: "this machine doesn't allow changes from your other machines" };
  return { take: true, waits: false, why: "another machine has it ready" };
}

/** Folders of the repository that never end up in a build. */
const NOT_BUILT = /^(\.claude|\.github|docs|data|dist|front|installer|claude-mods)\//;
/**
 * The local changes that may be IN a build (names only), from its stamp. Such a build is that machine's own: it is never
 * given away and never taken, because it would carry one machine's edits to all of them. A stamp that says "changed"
 * without naming every file counts as changed.
 */
export function ownChanges(stamp: { dirty?: boolean; dirtyFiles?: string[]; dirtyCount?: number } | null | undefined): string[] {
  if (!stamp?.dirty) return [];
  const named = stamp.dirtyFiles ?? [];
  const inBuild = named.filter((f) => !NOT_BUILT.test(f.replace(/\\/g, "/")));
  const unnamed = Math.max(named.length ? 0 : 1, (stamp.dirtyCount ?? 0) - named.length);
  return unnamed ? [...inBuild, `${unnamed} more`] : inBuild;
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
  /** its build holds changes made on that machine (`ownChanges`) */
  changed?: boolean;
  /** win32 / darwin; a machine on an older version doesn't say */
  platform?: string;
}

/**
 * Who can give the build now, and who may soon. Ready: serves exactly this commit, isn't mid-update, answered;
 * biggest first. Coming: a big machine that is updating (probably to the same commit). Small machines never give:
 * they take too, and packing would load them. Never one with changes of its own, nor one on another kind of computer.
 */
export function peerOrder(peers: BuildPeer[], commit: string, platform?: string): { ready: BuildPeer[]; coming: BuildPeer[] } {
  const big = peers.filter((p) => p.online && p.reached && !p.changed && (p.memGb ?? 0) >= TAKE_BELOW_GB && (!platform || !p.platform || p.platform === platform));
  const bySize = (a: BuildPeer, b: BuildPeer) => (b.memGb ?? 0) - (a.memGb ?? 0);
  return {
    ready: big.filter((p) => p.serving === commit && !p.updating).sort(bySize),
    coming: big.filter((p) => p.serving !== commit && p.updating).sort(bySize),
  };
}

/** Is an extracted build the one asked for, and whole? Returns what is wrong, or null. */
export function packProblem(stamp: { commit?: string; dirty?: boolean; dirtyFiles?: string[]; dirtyCount?: number } | null, commit: string, has: { buildId: boolean; server: boolean; static: boolean }): string | null {
  if (!stamp?.commit) return "it has no build stamp";
  if (stamp.commit !== commit) return `it is the build of ${stamp.commit.slice(0, 7)}, not ${commit.slice(0, 7)}`;
  const own = ownChanges(stamp);
  if (own.length) return `it was built with changes made on that machine (${own.slice(0, 3).join(", ")})`;
  if (!has.buildId || !has.server || !has.static) return "parts of it are missing";
  return null;
}

/** The line the update shows while it looks. */
export function lookText(commit: string, plan: TakePlan, from?: string): string {
  const v = commit.slice(0, 7);
  return plan.waits ? `Looking for a machine that has built ${v} (${plan.why})` : `Taking ${v} from ${from ?? "another machine"}, which runs it already`;
}

/** The line the update shows. */
export function tookText(from: string, bytes: number, ms: number): string {
  return `Took the build from ${from} (${Math.round(bytes / 1048576)} MB in ${Math.max(1, Math.round(ms / 1000))} s) instead of building it here`;
}

/** Can this machine give its build of `commit` right now? Returns why not, or null. */
export function giveProblem(s: { running?: string; disk?: string; updating: boolean; changed?: string[] }, commit: string): string | null {
  if (s.updating) return "it is updating itself right now";
  if (s.changed?.length) return `its build holds changes made there (${s.changed.slice(0, 3).join(", ")})`;
  if (s.disk !== commit) return `it has built ${s.disk ? s.disk.slice(0, 7) : "nothing stamped"}, not ${commit.slice(0, 7)}`;
  if (s.running !== commit) return "it hasn't restarted on that build yet";
  return null;
}
