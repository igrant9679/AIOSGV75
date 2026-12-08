/**
 * Rule 115, the server side: a Hub request sent on Auto that its machine hasn't started in STALL_MS is taken back and
 * started on the next-best machine by the machine that SENT it, so it happens with the page closed (the owner's phone).
 * Only the scheduler's instance runs it (rule 1: one mover). The next machine is chosen first, so a request is never
 * taken back with nowhere to go; withdrawJob never takes back one that has started (it asks the machine).
 *
 * Rule 116: `moveJob` is also the Board / Inbox's "Send to another machine" for a request nothing is starting,
 * including one sent to a machine the owner chose (the owner asks for the move, so the limit of tries doesn't apply).
 */
import os from "os";
import { MAX_TRIES, pickNext, stallStep, stallWhy } from "./hubFollowRules";
import type { SessionJob } from "./sessionActions";

let busy = false;

export interface MoveResult {
  moved?: { id: string; host: string; hostLabel?: string };
  reason?: string;
}

/** Take one request back and start it on the best machine not yet tried. Never a running one; never with nowhere to go. */
export async function moveJob(j: SessionJob, o: { now?: number; manual?: boolean } = {}): Promise<MoveResult> {
  const now = o.now ?? Date.now();
  if (j.mode !== "new") return { reason: j.mode === "reply" ? "A reply belongs to its session's machine, so it can't be moved. Stop it, or wait." : "Only a new session can be moved." };
  if (j.status !== "sent" && j.status !== "queued") return { reason: j.status === "running" ? "It has started." : `It is ${j.status}.` };
  if (j.movedTo) return { reason: `It was already moved to ${j.movedToLabel || "another machine"}.` };
  if (j.requestedBy) return { reason: "It was sent by another machine: move it from there." };
  const tried = [...new Set([...(j.autoMove?.tried ?? []), j.host])];
  const { rankMachines } = await import("./dispatch");
  const next = pickNext(await rankMachines({ tool: j.tool, account: j.autoMove?.account, bot: j.bot }).catch(() => []), tried);
  if (!next) return { reason: `No other machine that can run it is free (tried ${tried.length}).` };
  const { withdrawJob, startJob, noteMoved, markNoMove } = await import("./sessionActions");
  const mins = Math.round((now - (j.createdAt ?? now)) / 60_000);
  const why = o.manual ? `Moved to ${next.label} on your request.` : `${stallWhy(j.hostLabel || j.host, j, mins)} Moving it to ${next.label}.`;
  const w = await withdrawJob(j.id, why);
  if (!w.withdrawn) {
    // started after all, or couldn't be confirmed: the mover never asks again for this one
    if (!o.manual) await markNoMove(j.id);
    return { reason: w.reason || "It couldn't be taken back." };
  }
  try {
    const moved = await startJob({
      mode: "new",
      host: next.host,
      folder: next.folder ?? "~",
      tool: j.tool,
      bot: j.bot,
      prompt: j.prompt,
      access: j.access,
      model: j.model,
      web: j.web,
      collect: j.collect,
      origin: j.origin,
      dispatch: o.manual ? `Moved from ${j.hostLabel || j.host} by you: it hadn't started there in ${mins} min` : `Moved from ${j.hostLabel || j.host}: it hadn't started there in ${mins} min`,
      autoMove: { tried: [...tried, next.host].slice(0, MAX_TRIES + 3), account: j.autoMove?.account },
      movedFrom: j.id,
    } as Parameters<typeof startJob>[0]);
    await noteMoved(j.id, moved);
    console.log(`[mission-control] ${o.manual ? "move" : "auto-move"}: ${j.id} from ${j.host} to ${next.host} (${moved.id}) on ${os.hostname()}`);
    return { moved: { id: moved.id, host: moved.host, hostLabel: moved.hostLabel } };
  } catch (e) {
    console.error(`[mission-control] move: ${j.id} taken back but not started on ${next.host}: ${(e as Error).message}`);
    return { reason: `It was taken back but couldn't be started on ${next.label}: ${(e as Error).message}` };
  }
}

export async function autoMoveTick(now = Date.now()): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const { listJobs } = await import("./sessionActions");
    const jobs = (await listJobs()).filter((j) => j.mode === "new" && j.autoMove && !j.movedTo && !j.requestedBy);
    for (const j of jobs) {
      const tried = new Set([...(j.autoMove?.tried ?? []), j.host]).size;
      if (stallStep(j, now, { auto: true, tried, told: false }) !== "move") continue;
      await moveJob(j, { now });
    }
  } finally {
    busy = false;
  }
}
