/**
 * Rule 218: a network may install releases by itself. Off unless the owner switches it on, per network. Pure and
 * client-safe (Fleet → Versions shows the same words), tested by scripts/test-auto-update.mjs.
 *
 * Every release needed a press of Update all per network. On 2026-12-25 there were eight. With the switch on, the
 * network's master starts that same staged rollout (rule 128) when a RELEASE is on GitHub: the commit that
 * scripts/release.mjs stamped, with nothing but documents after it. A plain commit on main is never installed this way,
 * a release is tried once, and one the owner already started, stopped or saw fail is left to the owner.
 */

/** a release is left alone this long: the web front restarts after it, and it can still be followed by a repair */
export const SETTLE_MS = 5 * 60_000;
/** how often GitHub is asked while the switch is on (otherwise every 30 minutes) */
export const LOOK_MS = 5 * 60_000;
/** said next to the switch, wherever it is */
export const AUTO_HELP = "With \"installs releases by itself\" on, a network installs a release within about 10 minutes of it going out, its biggest machine first and the rest only if that worked. Off, it waits for you to press Update all.";
const RETRY_MS = 30 * 60_000;
const MAX_TRIES = 3;

export interface AutoSettings {
  on: boolean;
  at?: number;
  by?: string;
}
/** What the master did about the newest release. Only the master writes it. */
export interface AutoState {
  commit: string;
  at: number;
  by: string;
  /** why it was left alone; absent = it was started */
  left?: string;
  /** starting it failed this many times (a rollout that started is never started again) */
  tries?: number;
  error?: string;
}

const COMMIT_RE = /^[0-9a-f]{40}$/;
const line = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\r\n<>]/g, " ").trim().slice(0, max) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);

/** Anything but a clear "on" is off. */
export function cleanAutoSettings(v: unknown): AutoSettings {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return { on: o.on === true, at: num(o.at), by: line(o.by, 80) || undefined };
}
export function cleanAutoState(v: unknown): AutoState | null {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  if (typeof o.commit !== "string" || !COMMIT_RE.test(o.commit) || !num(o.at)) return null;
  return { commit: o.commit, at: num(o.at)!, by: line(o.by, 80), ...(line(o.left, 120) ? { left: line(o.left, 120) } : {}), ...(num(o.tries) ? { tries: num(o.tries) } : {}), ...(line(o.error, 300) ? { error: line(o.error, 300) } : {}) };
}

export interface AutoOrigin {
  branch: string;
  commit: string;
  /** the newest commit is a stamped release, or only documents came after it */
  released?: boolean;
  releaseAt?: number;
  error?: string;
}

/** Is there a release to look at at all? Asked before the other machines are, so a quiet day costs one git fetch. */
export function releaseReady(s: AutoSettings, origin: AutoOrigin | null, state: AutoState | null, now: number): boolean {
  if (!s.on || !origin || origin.error || origin.branch !== "main" || !COMMIT_RE.test(origin.commit) || !origin.released) return false;
  if (!origin.releaseAt || now - origin.releaseAt < SETTLE_MS) return false;
  if (state?.commit !== origin.commit) return true;
  return Boolean(state.error) && (state.tries ?? 1) < MAX_TRIES && now - state.at >= RETRY_MS;
}

export interface AutoMachine {
  label: string;
  online: boolean;
  compare?: { behind: number; ahead: number; docsOnly?: boolean } | null;
  job?: { status: string } | null;
  building?: boolean;
}

/**
 * Start it now? "leave" = this release isn't to be started by itself any more (the owner did, stopped it, or it is held);
 * "wait" = look again at the next round.
 */
export function autoStep(origin: AutoOrigin, machines: AutoMachine[], rollout: { state: string; commit: string } | null, paused: boolean): { do: "install" | "wait" | "leave"; why?: string } {
  if (paused) return { do: "wait", why: "the fleet is paused" };
  if (rollout?.commit === origin.commit) return rollout.state === "testing" || rollout.state === "rest" ? { do: "wait", why: "it is being installed" } : { do: "leave", why: "it was started with Update all" };
  if (rollout?.state === "testing" || rollout?.state === "rest") return { do: "wait", why: "an earlier update is still going" };
  if (machines.some((m) => (m.job && ["queued", "sent", "running"].includes(m.job.status) && m.online) || m.building)) return { do: "wait", why: "a machine is updating" };
  // behind for sure: an unknown version is the owner's to look at. One that comes back on later gets the master's
  // version from self-healing (rule 173), so this release needn't be looked at again
  if (!machines.some((m) => m.online && m.compare && m.compare.behind > 0 && !m.compare.docsOnly)) return { do: "leave", why: "no machine that is on was behind it" };
  return { do: "install" };
}

const day = (t: number, now: number) => {
  const d = new Date(t);
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date(now).toDateString() ? `today at ${time}` : `${d.getDate()} ${d.toLocaleDateString("en-US", { month: "short" })} at ${time}`;
};

/** The line under the switch: when it last did something, or what stopped it. */
export function autoLine(s: AutoSettings, state: AutoState | null, now: number): string | null {
  if (!s.on) return null;
  if (!state || (s.at && state.at < s.at)) return "Nothing to install since it was switched on.";
  const v = state.commit.slice(0, 7);
  if (state.error) return (state.tries ?? 1) < MAX_TRIES ? `${v} couldn't be started ${day(state.at, now)}: ${state.error}. It is tried again.` : `${v} couldn't be started by itself: ${state.error}. Press Update all.`;
  return state.left ? `${v} was left alone: ${state.left}.` : `Last: ${v}, started ${day(state.at, now)}.`;
}
