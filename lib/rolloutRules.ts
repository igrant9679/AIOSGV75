/**
 * Rule 128: "Update all" is a staged rollout. Pure: scripts/test-rollout.mjs.
 *
 * On 2026-12-09 version c4581d0 went to every machine at once; its build failed (rule 126) on Area51, WINAI5 and
 * Legion7 together, and the rollback failed too. Now one machine goes first (the test machine: the biggest that is
 * behind, so it builds in a minute and small machines can take its build, rule 124), and the rest are sent the update
 * only once it SERVES the new commit. When it fails, the rest keep the version they have and the owner is told why.
 *
 * Rule 240: the others take that machine's build, so everything waits on it: one whose processor is full goes first only
 * when every big machine's is, and one too small to give its build only when there is no other.
 */
import { TAKE_BELOW_GB } from "./buildShareRules";
import { BUSY_AT } from "./cpuRules";

export interface RolloutMachine {
  host: string;
  label: string;
  self: boolean;
  online: boolean;
  selfUpdate?: number;
  acceptsReplies?: string;
  updatesAllowed?: boolean;
  commit?: string;
  compare?: { behind: number; ahead: number; docsOnly?: boolean } | null;
  memGb?: number;
  /** % of its processor in use, from its last heartbeat */
  cpu?: number;
  /** an update for it is under way already */
  updating?: boolean;
}

export interface Rollout {
  id: string;
  /** GitHub's commit when it began: what "updated" means */
  commit: string;
  by: string;
  /** rule 218: started by the network itself */
  auto?: boolean;
  /** rule 280: Autopilot's own release, and it went well: no message was sent */
  quiet?: boolean;
  startedAt: number;
  state: "testing" | "rest" | "held" | "done" | "cancelled";
  test?: { host: string; label: string; jobId?: string };
  /** `unsent`: its update couldn't be sent (why); it is left as an update wait (rule 88) so it is sent later */
  rest: { host: string; label: string; jobId?: string; off?: boolean; unsent?: string }[];
  note?: string;
  /** when the owner was told that it finished or got stuck (rule 217) */
  told?: number;
  tells?: number;
  at: number;
}

/** The update requests a rollout sent: how they ended is told once, when the rollout ends or gets stuck (rule 217). */
export const rolloutJobs = (r: Pick<Rollout, "test" | "rest"> | null | undefined): string[] => [r?.test, ...(r?.rest ?? [])].flatMap((m) => (m?.jobId ? [m.jobId] : []));

/** Can an update be sent to it at all (the same rules as the Versions panel's button)? */
export function updatable(m: RolloutMachine): boolean {
  if (!m.self && !m.selfUpdate) return false;
  if (!m.self && m.acceptsReplies === "off") return false;
  if (!m.self && m.updatesAllowed === false) return false;
  if (m.compare && m.compare.ahead > 0) return false; // commits of its own: by hand, so nothing is lost
  return true;
}

/** Has it something to install? (unknown version counts: an update tells) */
export const behind = (m: RolloutMachine) => !m.compare || (m.compare.behind > 0 && !m.compare.docsOnly);

/**
 * Plan a rollout: the test machine and the rest (on, then off: those get "update when back on"). This machine goes
 * last, because updating it restarts the server that runs the rollout. Null when there is nothing to do.
 */
export function planRollout(machines: RolloutMachine[]): { test: RolloutMachine; rest: RolloutMachine[] } | { all: RolloutMachine[] } | null {
  const todo = machines.filter((m) => updatable(m) && behind(m) && !m.updating && (m.online || !m.self));
  const on = todo.filter((m) => m.online);
  if (!on.length) return todo.length ? { all: todo } : null; // only machines that are off: they wait for themselves
  if (todo.length === 1) return { all: todo };
  const rank = (m: RolloutMachine) => ((m.memGb ?? 0) < TAKE_BELOW_GB ? 2 : (m.cpu ?? 0) >= BUSY_AT ? 1 : 0);
  const test = [...on].sort((a, b) => rank(a) - rank(b) || (b.memGb ?? 0) - (a.memGb ?? 0) || Number(a.self) - Number(b.self))[0];
  const rest = todo
    .filter((m) => m !== test)
    .sort((a, b) => Number(b.online) - Number(a.online) || Number(a.self) - Number(b.self) || (b.memGb ?? 0) - (a.memGb ?? 0));
  return { test, rest };
}

export interface JobSeen {
  status: string;
  error?: string;
}

/**
 * What to do next. `testJob` is the test machine's update job, `testServes` what it serves now.
 * "send-rest" sends the others; "hold" stops with why; "done" when every sent job ended.
 */
export function rolloutStep(
  r: Rollout,
  s: { testJob?: JobSeen | null; testServes?: string; restJobs: (JobSeen | null)[]; now: number },
): { do: "wait" | "send-rest" | "hold" | "done"; why?: string } {
  if (r.state === "testing") {
    if (s.testServes && s.testServes === r.commit) return { do: "send-rest" };
    const j = s.testJob;
    if (j && j.status === "done") return { do: "send-rest" }; // settled done = serving it (or already was)
    if (j && (j.status === "error" || j.status === "expired")) {
      return { do: "hold", why: `${r.test?.label ?? "The test machine"} couldn't update to ${r.commit.slice(0, 7)}: ${(j.error ?? "no reason given").slice(0, 300)}` };
    }
    if (!j && s.now - r.startedAt > 10 * 60_000) return { do: "hold", why: `The update for ${r.test?.label ?? "the test machine"} was lost.` };
    return { do: "wait" };
  }
  if (r.state === "rest") {
    const live = s.restJobs.some((j) => j && ["queued", "sent", "running"].includes(j.status));
    return live ? { do: "wait" } : { do: "done" };
  }
  return { do: "wait" };
}

/**
 * Does a rollout stop a new Update all? Only while its test machine is being tried: in "rest" it waits only for updates
 * already sent, each of which carries on by itself, and the new plan leaves machines with an update under way out.
 * (2026-12-10: Idris-2 built 48af85c for two hours, and Update all was refused all that time.)
 */
export function blocksNewRollout(r: Rollout | null): boolean {
  return !!r && r.state === "testing";
}

/** One line for Fleet → Versions. */
export function rolloutText(r: Rollout | null, failed: string[] = []): string | null {
  if (!r || r.state === "cancelled") return null;
  const v = r.commit.slice(0, 7);
  if (r.state === "testing") return `Updating ${r.test?.label} to ${v} first; the other ${r.rest.length} follow once it is running it.`;
  if (r.state === "held") return `Held: ${r.note ?? "the test machine didn't update"} The other ${r.rest.length} keep the version they have.`;
  if (!r.test && r.state === "rest") return `Updating ${r.rest[0]?.label ?? "a machine"} to ${v}.`;
  if (r.state === "rest") return `${r.test?.label} runs ${v}: sent to the other ${r.rest.length}.`;
  return failed.length ? `Rollout of ${v} finished; didn't update: ${failed.join(", ")}.` : `Rollout of ${v} finished.`;
}
