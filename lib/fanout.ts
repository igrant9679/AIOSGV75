import { rankMachines } from "./dispatch";
import { startJob, type JobAccess, type SessionJob } from "./sessionActions";
import type { SessionTool } from "./sessions";

/**
 * One request, several machines (rule 73): "install the addon on Legion7, Area51 and Sabine", "on all machines:
 * clear the temp folder". Each machine gets an ordinary new-session job (its own access setting, logging and
 * limits apply there, exactly as for one machine); the jobs share a group id, so Flow shows them as one request
 * with a result per machine. "All" means every machine of this fleet that can take it now: the rest are listed
 * as skipped with the reason, never silently missed. At most MAX machines at once.
 */
export const FANOUT_MAX = 16;

export interface FanoutInput {
  hosts?: string[];
  all?: boolean;
  tool: SessionTool;
  prompt: string;
  access: JobAccess;
  bot?: string;
  model?: string;
  origin?: string;
  collect?: boolean;
  /** each machine's job starts without the owner's MCP servers and never falls back (the daily self-test, rule 167) */
  isolated?: boolean;
  /** what Flow calls the request, when not the prompt's first words */
  title?: string;
}

export interface FanoutResult {
  group: string;
  title: string;
  started: { host: string; label: string; job: SessionJob }[];
  skipped: { host: string; label: string; why: string }[];
}

const newGroupId = () => `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

export async function startFanout(input: FanoutInput): Promise<FanoutResult> {
  const prompt = (input.prompt ?? "").trim();
  if (!prompt) throw new Error("Write what each machine should do first.");
  if (!input.all && !input.hosts?.length) throw new Error("Name the machines (or ask all of them).");
  const cands = await rankMachines({ tool: input.tool, bot: input.bot });
  const skipped: FanoutResult["skipped"] = [];
  let picked = input.all ? cands : (input.hosts ?? []).map((h) => cands.find((c) => c.host === h || c.host.toLowerCase() === String(h).toLowerCase() || (c.label ?? "").toLowerCase() === String(h).toLowerCase()) ?? { host: h, label: h, ok: false, blocked: "isn't a machine in this fleet", folder: "~" });
  // keep the order named; drop repeats
  picked = picked.filter((c, i, a) => a.findIndex((x) => x.host === c.host) === i);
  const ok = picked.filter((c) => {
    if (c.ok) return true;
    skipped.push({ host: c.host, label: c.label, why: c.blocked ?? "can't take it now" });
    return false;
  });
  if (ok.length > FANOUT_MAX) {
    for (const c of ok.splice(FANOUT_MAX)) skipped.push({ host: c.host, label: c.label, why: `more than ${FANOUT_MAX} machines at once` });
  }
  const group = newGroupId();
  const title = (input.title || prompt).replace(/\s+/g, " ").slice(0, 100);
  const started: FanoutResult["started"] = [];
  for (const c of ok) {
    try {
      const job = await startJob({
        mode: "new",
        host: c.host,
        folder: c.folder ?? "~",
        tool: input.tool,
        prompt,
        access: input.access,
        bot: input.bot,
        model: input.model,
        origin: input.origin,
        collect: input.collect,
        isolated: input.isolated,
        group,
        groupSize: ok.length,
        groupTitle: title,
        dispatch: `one of ${ok.length} machines asked at once`,
      });
      if (job.status === "error") skipped.push({ host: c.host, label: c.label, why: job.error ?? "it couldn't be started" });
      else started.push({ host: c.host, label: c.label, job });
    } catch (e) {
      skipped.push({ host: c.host, label: c.label, why: (e as Error).message });
    }
  }
  return { group, title, started, skipped };
}
