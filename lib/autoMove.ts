/**
 * Rule 115, the server side: a Hub request sent on Auto that its machine hasn't started in STALL_MS is taken back and
 * started on the next-best machine by the machine that SENT it, so it happens with the page closed (the owner's phone).
 * Only the scheduler's instance runs it (rule 1: one mover). The next machine is chosen first, so a request is never
 * taken back with nowhere to go; withdrawJob never takes back one that has started (it asks the machine).
 */
import os from "os";
import { MAX_TRIES, pickNext, stallStep, stallWhy } from "./hubFollowRules";

let busy = false;

export async function autoMoveTick(now = Date.now()): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const { listJobs, withdrawJob, startJob, noteMoved } = await import("./sessionActions");
    const jobs = (await listJobs()).filter((j) => j.mode === "new" && j.autoMove && !j.movedTo && !j.requestedBy);
    for (const j of jobs) {
      const tried = [...new Set([...(j.autoMove?.tried ?? []), j.host])];
      if (stallStep(j, now, { auto: true, tried: tried.length, told: false }) !== "move") continue;
      const { rankMachines } = await import("./dispatch");
      const next = pickNext(await rankMachines({ tool: j.tool, account: j.autoMove?.account, bot: j.bot }).catch(() => []), tried);
      if (!next) continue; // nowhere better: it stays (the Hub says why it waits)
      const why = stallWhy(j.hostLabel || j.host, j, Math.round((now - (j.createdAt ?? now)) / 60_000));
      const w = await withdrawJob(j.id, `${why} Moving it to ${next.label}.`);
      if (!w.withdrawn) {
        // started after all, or couldn't be confirmed: never ask again for this one
        const { markNoMove } = await import("./sessionActions");
        await markNoMove(j.id);
        continue;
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
          dispatch: `Moved from ${j.hostLabel || j.host}: it hadn't started there in ${Math.round((now - (j.createdAt ?? now)) / 60_000)} min`,
          autoMove: { tried: [...tried, next.host].slice(0, MAX_TRIES + 1), account: j.autoMove?.account },
          movedFrom: j.id,
        });
        await noteMoved(j.id, moved);
        console.log(`[mission-control] auto-move: ${j.id} from ${j.host} to ${next.host} (${moved.id}) on ${os.hostname()}`);
      } catch (e) {
        console.error(`[mission-control] auto-move: ${j.id} taken back but not started on ${next.host}: ${(e as Error).message}`);
      }
    }
  } finally {
    busy = false;
  }
}
