/**
 * Flow's data (server side; the rules are lib/flowRules.ts): every machine's job list (this one's, and each other
 * machine's over the LAN through GET /peer/flow), Work tasks and LevelUp hand-offs from the Work home, the live
 * sessions, and the machines.
 */
import os from "node:os";
import { ownerWords } from "./frontDoorRules";
import { shortGoing } from "./keepGoingRules";
import { buildFlow, findRequest, type FlowJob, type FlowLive, type FlowMachine, type FlowRequest, type FlowTask, type FlowView } from "./flowRules";

const DAY = 24 * 3600e3;
const ACTIVE = new Set(["queued", "sent", "running"]);
const HIDDEN = new Set(["stop", "thread", "import", "export", "permission"]);

/** This machine's jobs for Flow: open ones, and ones that ended in the last day, without the bulky parts. */
export async function localFlowJobs(): Promise<FlowJob[]> {
  const { listJobs } = await import("./sessionActions");
  const now = Date.now();
  const me = os.hostname();
  return (await listJobs())
    .filter((j) => !HIDDEN.has(j.mode) && (ACTIVE.has(j.status) || now - (j.finishedAt ?? j.createdAt ?? 0) < DAY))
    .slice(0, 300)
    .map((j) => ({
      id: j.id,
      mode: j.mode,
      tool: j.tool,
      host: j.host,
      hostLabel: j.hostLabel,
      title: j.title?.slice(0, 200),
      prompt: shortGoing(ownerWords(String(j.prompt ?? ""))).slice(0, 300),
      status: j.status,
      createdAt: j.createdAt,
      startedAt: j.startedAt,
      finishedAt: j.finishedAt,
      waitReason: j.waitReason,
      whenFree: j.whenFree,
      dispatch: j.dispatch?.slice(0, 200),
      movedTo: j.movedTo,
      origin: j.origin,
      requestedByLabel: j.requestedByLabel,
      bot: j.bot,
      group: j.group,
      groupSize: j.groupSize,
      groupTitle: j.groupTitle,
      key: j.key,
      liveKey: j.liveKey,
      resultKey: j.resultKey,
      live: j.live,
      reply: j.reply ? String(j.reply).slice(0, 1500) : undefined,
      error: j.error ? String(j.error).slice(0, 400) : undefined,
      agentLabel: j.agentLabel,
      model: j.model,
      fellBack: j.fellBack ? { fromLabel: j.fellBack.fromLabel, toLabel: (j.fellBack as { toLabel?: string }).toLabel } : undefined,
      from: me,
    }));
}

export interface FlowGathered {
  view: FlowView;
  /** machines whose own list couldn't be read (their jobs show only as far as this machine knows them) */
  unread: string[];
}

export async function gatherFlow(opts: { keepAll?: boolean; upkeep?: boolean } = {}): Promise<FlowGathered> {
  const me = os.hostname();
  const [{ clusterStatus }, { peerFetch }, { fleetLive }, { callLocalApi }] = await Promise.all([import("./cluster"), import("./peer"), import("./fleetLive"), import("./talos")]);
  const cluster = (await clusterStatus().catch(() => null)) as { nodes?: { host: string; label?: string; online?: boolean; load?: { cpu?: number; memUsed?: number; commitUsed?: number } }[] } | null;
  const machines: FlowMachine[] = (cluster?.nodes ?? []).map((n) => ({ host: n.host, label: n.label ?? n.host, online: !!n.online, cpu: n.load?.cpu, mem: n.load?.commitUsed ?? n.load?.memUsed }));
  if (!machines.some((m) => m.host === me)) machines.push({ host: me, label: me, online: true });

  const unread: string[] = [];
  const others = machines.filter((m) => m.host !== me && m.online);
  const [mine, theirs, work, live] = await Promise.all([
    localFlowJobs(),
    Promise.all(
      others.map((m) =>
        peerFetch<{ jobs?: FlowJob[] }>(m.host, "/peer/flow", { timeoutMs: 6000 })
          .then((r) => (r.jobs ?? []).map((j) => ({ ...j, from: m.host })))
          .catch(() => {
            unread.push(m.label);
            return [] as FlowJob[];
          }),
      ),
    ),
    (callLocalApi("GET", "/api/work") as Promise<{ tasks?: FlowTask[] }>).catch(() => ({ tasks: [] as FlowTask[] })),
    fleetLive()
      .then((x) => x.live as unknown as FlowLive[])
      .catch(() => [] as FlowLive[]),
  ]);
  // rule 241: a reply that went into an open window shows what the session answered, or that it is still working on it
  const jobs = await import("./board").then((m) => m.settledReplies([...mine, ...theirs.flat()]));
  const view = buildFlow({ jobs, tasks: work.tasks ?? [], live, machines, keepAll: opts.keepAll, upkeep: opts.upkeep });
  return { view, unread };
}

/** One request's trail, by the Board's id (job:<id> or work:<id>). */
export async function trackRequest(id: string): Promise<FlowRequest | null> {
  const { view } = await gatherFlow({ keepAll: true, upkeep: true });
  return findRequest(view, id) ?? null;
}
