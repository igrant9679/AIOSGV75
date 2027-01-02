/**
 * Flow: where every request is (pure, client-safe; tested by scripts/test-flow.mjs).
 *
 * "I want to see where a request is in the queue, where it lands, which machine services it, and the result"
 * (2026-12-03). A request travels: asked (Hub, Telegram, LevelUp, Work, a schedule, the Sessions page…) → routed to
 * a machine (and why) → held (your approval) or queued (its place in that machine's line, what it waits for) →
 * running (the session, its live step) → result (the reply or the error, and the thread). Each machine keeps its own
 * job list, Work keeps tasks and LevelUp hand-offs; this joins them into ONE trail per request (a hand-off, its Work
 * task, its job and its session are one row) and lays them out as one lane per machine.
 */

export interface FlowJob {
  id: string;
  /** rule 115: taken back and sent to another machine; the copy there is the request now */
  movedTo?: string;
  mode: string;
  tool?: string;
  host: string;
  hostLabel?: string;
  title?: string;
  prompt?: string;
  status: string;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  waitReason?: string;
  whenFree?: boolean;
  dispatch?: string;
  origin?: string;
  requestedByLabel?: string;
  key?: string;
  liveKey?: string;
  resultKey?: string;
  /** a reply that went into the session's own open window (rule 59) */
  live?: boolean;
  /** what such a session is doing with it (rule 241) */
  step?: string;
  reply?: string;
  error?: string;
  agentLabel?: string;
  model?: string;
  fellBack?: { fromLabel?: string; toLabel?: string };
  /** tool hermes: the Bot (profile) that runs it */
  bot?: string;
  /** one request sent to several machines (rule 73) */
  group?: string;
  groupSize?: number;
  groupTitle?: string;
  /** the machine whose list this copy came from (the one that runs it holds the truest copy) */
  from?: string;
}

export interface FlowTask {
  id: string;
  title: string;
  status: string;
  approval?: string;
  repo?: string;
  area?: string | null;
  source?: { kind?: string; label?: string };
  assignee?: { kind?: string; host?: string; hostLabel?: string; tool?: string };
  history?: { at: number; what: string }[];
  job?: { id: string; via?: string; startedAt?: number };
  result?: { text?: string; at?: number; key?: string; error?: string };
  updatedAt?: number;
  firstSeen?: number;
}

export interface FlowLive {
  key: string;
  host: string;
  status: string;
  step?: string;
  stuck?: string | boolean;
  looping?: string | boolean;
}

export interface FlowMachine {
  host: string;
  label: string;
  online: boolean;
  cpu?: number;
  mem?: number;
}

export type FlowStage = "held" | "queued" | "running" | "done" | "failed";
export type StepState = "done" | "now" | "todo" | "failed";

export interface FlowStep {
  name: "Asked" | "Routed" | "Held" | "Queued" | "Running" | "Result";
  at?: number;
  detail: string;
  state: StepState;
}

export interface FlowRequest {
  /** job:<id> when it became a job, else work:<id> (the Board's own ids) */
  id: string;
  jobId?: string;
  workId?: string;
  title: string;
  /** where it was asked: "LevelUp hand-off", "Hub / Telegram (Talos)", "You (Daedalus)", "Project run"… */
  source: string;
  host?: string;
  machine?: string;
  engine?: string;
  stage: FlowStage;
  /** its place in the machine's line (1 = next) */
  position?: number;
  /** what it waits for, in words (approval, the session being free, the machine…) */
  waitingOn?: string;
  /** why it went to this machine */
  why?: string;
  /** running and the session stopped to ask the owner something */
  needsYou?: boolean;
  /** failed because someone stopped it on purpose */
  stopped?: boolean;
  /** fleet upkeep (an update, a setup change, a check), hidden unless asked for */
  upkeep?: boolean;
  liveStep?: string;
  steps: FlowStep[];
  result?: { text?: string; error?: string; sessionKey?: string };
  /** part of one request sent to several machines: its id and how many machines */
  group?: string;
  groupSize?: number;
  /** the newest of this many that one session finished (rule 369) */
  times?: number;
  /** when it last changed */
  at: number;
}

/** A session that answered 27 times a day filled its machine's line with its name, and the other results fell off the end (rule 369): one of each, its newest. A failure stands for itself. */
export function onePerSession(list: FlowRequest[]): FlowRequest[] {
  const seen = new Map<string, FlowRequest>();
  return list.flatMap((r) => {
    const key = r.stage === "done" && !r.group ? r.result?.sessionKey : undefined;
    const first = key ? seen.get(key) : undefined;
    if (first) {
      first.times = (first.times ?? 1) + 1;
      return [];
    }
    const mine = { ...r };
    if (key) seen.set(key, mine);
    return [mine];
  });
}

/** One request sent to several machines (rule 73): each machine's part, together. */
export interface FlowGroup {
  id: string;
  title: string;
  source: string;
  at: number;
  /** machines asked (may exceed members.length while copies are still arriving) */
  size: number;
  members: FlowRequest[];
  counts: Record<FlowStage, number>;
  /** every machine's part has ended */
  settled: boolean;
}

export interface FlowLane extends FlowMachine {
  queue: FlowRequest[];
  running: FlowRequest[];
  recent: FlowRequest[];
}

/**
 * Rule 333: machines with nothing in their line, nothing running and nothing finished in the last day stand together in one
 * place. Each had a whole block of dashes on a phone, and the ones at work were somewhere between them.
 */
export function quietLanes<T extends Pick<FlowLane, "queue" | "running" | "recent">>(lanes: T[]): { busy: T[]; quiet: T[] } {
  const has = (l: T) => l.queue.length + l.running.length + l.recent.length > 0;
  return { busy: lanes.filter(has), quiet: lanes.filter((l) => !has(l)) };
}

export interface FlowView {
  at: number;
  lanes: FlowLane[];
  /** waiting for approval with no machine yet */
  unrouted: FlowRequest[];
  counts: Record<FlowStage, number>;
  /** where the last day's requests came from, went and ended (the flow summary) */
  summary: { source: string; machine: string; stage: FlowStage; n: number }[];
  /** requests sent to several machines at once, newest first */
  groups: FlowGroup[];
  /** every request (keepAll), for finding one the lanes leave out */
  all?: FlowRequest[];
}

const HIDDEN_MODES = new Set(["stop", "thread", "import", "export", "permission"]);
const DAY = 24 * 3600e3;
const clip = (s: string | undefined, n: number) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
/** The same with its lines kept: what stands on a line of its own (a heading, a point) is known by that, and read without its signs (rule 384). */
const clipLines = (s: string | undefined, n: number) => {
  const t = String(s ?? "").replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const rank = (st: string) => (st === "done" || st === "error" || st === "expired" ? 3 : st === "running" ? 2 : st === "sent" ? 1 : 0);
const engineName = (t?: string, agent?: string, bot?: string) => agent || (t === "claude" ? "Claude Code" : t === "glm" ? "GLM (Claude Code)" : t === "pi" ? "Pi (Qwen 4)" : t === "codex" ? "Codex" : t === "hermes" ? (bot && bot !== "default" ? `Hermes · ${bot}` : "Hermes") : t === "acp" ? "ACP agent" : t === "local" ? "Local model" : t || undefined);

/** "8 min", "1 h 20 min" */
export function dur(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 1) return "under a minute";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return `${h} h${m % 60 ? ` ${m % 60} min` : ""}`;
}

/** The daily self-test's own tasks (rule 167; the same test as isSelfTestJob in lib/selfTestRules.ts: this file imports nothing). */
const selfTestJob = (j: FlowJob): boolean => j.origin === "selftest" || String(j.prompt ?? "").startsWith("Daedalus daily self-test.");

/** Where a request was asked. */
export function sourceOf(j?: FlowJob, t?: FlowTask): string {
  if (t?.source?.kind === "levelup") return "LevelUp hand-off";
  if (t) return "Work task";
  if (!j) return "Daedalus";
  const o = (j.origin ?? "").toLowerCase();
  if (o === "talos") return "Hub / Telegram (Talos)";
  if (o === "hermes") return j.group ? "Hermes (local door), several machines" : "Hermes (local door)";
  if (o === "run") return "Project run";
  if (o === "team") return "Team";
  if (o === "schedule") return "Schedule";
  const d = j.dispatch ?? "";
  if (/^levelup\b/i.test(d)) return "LevelUp hand-off";
  if (/^work\b/i.test(d)) return "Work task";
  if (/^agent\b/i.test(d)) return "Agent";
  if (/^tool\b/i.test(d)) return "Tools";
  if (/^run\b/i.test(d)) return "Project run";
  if (j.group) return o === "talos" ? "Hub / Telegram, several machines" : "Several machines at once";
  if (j.mode === "update") return "Fleet update";
  if (j.mode === "setup") return "Setup change";
  if (j.mode === "check") return "Check";
  if (o === "you") return "You (Daedalus)";
  return j.requestedByLabel ? `Daedalus on ${j.requestedByLabel}` : "Daedalus";
}

/** Why it went to this machine, in words. */
export function whyOf(j?: FlowJob, t?: FlowTask): string | undefined {
  const parts: string[] = [];
  const proposed = (t?.history ?? []).find((h) => /^proposed to/i.test(h.what));
  // "proposed to the owner: Idris-2-16gb · Claude Code": the machine is shown already, so say how it was chosen
  if (proposed) {
    const tool = proposed.what.split(" · ")[1];
    parts.push(`Daedalus proposed it when it arrived${tool ? ` (${tool.trim()})` : ""}`);
  }
  else if (t?.assignee?.kind === "machine") parts.push("assigned in Work");
  if (j) {
    const d = j.dispatch ?? "";
    if (d && !/^(?:work|levelup|run|agent|tool)\b/i.test(d)) parts.push(clip(d, 160));
    else if (/^agent\b/i.test(d)) parts.push(`${d.replace(/^agent\s*·\s*/i, "")} runs there`);
    else if (j.mode === "reply") parts.push("the session lives there");
    else if (j.mode === "local") parts.push("its local model");
    else if (j.mode === "update" || j.mode === "setup") parts.push("the change is for that machine");
    else if (j.mode === "check") parts.push("the project is there");
    else if (!parts.length) parts.push(j.requestedByLabel ? `chosen on ${j.requestedByLabel}` : "chosen when it was started");
    if (j.fellBack?.toLabel) parts.push(`moved to ${j.fellBack.toLabel}${j.fellBack.fromLabel ? ` when ${j.fellBack.fromLabel} hit its limit` : ""}`);
  }
  return parts.length ? parts.join(" · ") : undefined;
}

function liveFor(j: FlowJob | undefined, live: FlowLive[]): FlowLive | undefined {
  if (!j) return undefined;
  const keys = [j.liveKey, j.resultKey, j.key].filter(Boolean);
  return live.find((l) => keys.includes(l.key) && (!l.host || l.host === j.host));
}

/** One request from a job and/or its Work task. */
export function toRequest(j: FlowJob | undefined, t: FlowTask | undefined, live: FlowLive[], labels: Map<string, string>, now: number): FlowRequest | null {
  if (!j && !t) return null;
  const host = j?.host ?? t?.assignee?.host ?? [...labels.entries()].find(([, l]) => l === t?.assignee?.hostLabel)?.[0];
  const machine = (host && labels.get(host)) || j?.hostLabel || t?.assignee?.hostLabel;
  const source = sourceOf(j, t);
  const why = whyOf(j, t);
  const l = liveFor(j, live);
  const askedAt = t?.firstSeen ?? t?.history?.[0]?.at ?? j?.createdAt;
  const title = clip(t?.title ?? (j?.title || j?.prompt || j?.mode), 140) || "Request";

  let stage: FlowStage;
  let waitingOn: string | undefined;
  let stopped = false;
  if (j) {
    if (j.status === "queued" || j.status === "sent") {
      stage = "queued";
      waitingOn = j.waitReason || (j.whenFree ? "the session to be free" : j.status === "sent" ? `${machine ?? "the machine"} to pick it up` : undefined);
    } else if (j.status === "running") stage = "running";
    else if (j.status === "done") stage = "done";
    else {
      stage = "failed";
      stopped = /^stopped\b/i.test(j.error ?? "");
    }
  } else {
    // a task that never became a job
    const tk = t as FlowTask;
    if (tk.approval === "waiting" && !["done", "dismissed"].includes(tk.status)) {
      stage = "held";
      waitingOn = "your approval (Work, or LevelUp's Fleet panel)";
    } else if (tk.status === "done") stage = "done";
    else if (tk.status === "dismissed") {
      stage = "failed";
      stopped = true;
    } else {
      stage = "queued";
      waitingOn = "Start in Work (assigned, not started)";
    }
  }

  const needsYou = stage === "running" && l?.status === "waiting";
  const liveStep = l ? clip(typeof l.stuck === "string" ? `stuck: ${l.stuck}` : typeof l.looping === "string" ? `looping: ${l.looping}` : l.step, 160) || undefined : j?.step;

  const neverRan = !j && t?.status === "done";
  const resText = clipLines(t?.result?.text ?? j?.reply, 1500) || undefined;
  const error = t?.result?.error ?? (stage === "failed" ? j?.error : undefined);
  const sessionKey = t?.result?.key ?? j?.resultKey ?? j?.liveKey ?? (j?.mode === "reply" ? j.key : undefined);

  const steps: FlowStep[] = [];
  steps.push({ name: "Asked", at: askedAt, detail: source, state: "done" });
  const proposedAt = (t?.history ?? []).find((h) => /^proposed to/i.test(h.what))?.at;
  steps.push({ name: "Routed", at: proposedAt ?? j?.createdAt, detail: machine ? `${machine}${why ? ` · ${why}` : ""}` : "no machine yet", state: machine ? "done" : "now" });
  if (t?.approval === "waiting" || (t && (t.history ?? []).some((h) => /approv/i.test(h.what)))) {
    const approvedAt = (t.history ?? []).find((h) => /approved/i.test(h.what))?.at;
    steps.push({ name: "Held", at: approvedAt, detail: stage === "held" ? "waits for your approval" : neverRan ? "closed before it was approved" : approvedAt ? "approved" : "approval", state: stage === "held" ? "now" : "done" });
  }
  const startedAt = j?.startedAt;
  steps.push({
    name: "Queued",
    at: j?.createdAt,
    detail: stage === "queued" ? (waitingOn ? `waiting for ${waitingOn}` : "in line") : startedAt && j ? `waited ${dur(startedAt - j.createdAt)}` : neverRan ? "never queued" : "",
    state: stage === "queued" ? "now" : stage === "held" || neverRan ? "todo" : "done",
  });
  steps.push({
    name: "Running",
    at: startedAt,
    detail: stage === "running" ? (needsYou ? `needs you: ${liveStep ?? "it asked you something"}` : (liveStep ?? `working for ${dur(now - (startedAt ?? now))}`)) : startedAt && j?.finishedAt ? `ran ${dur(j.finishedAt - startedAt)}` : neverRan ? "never ran" : "",
    state: stage === "running" ? "now" : stage === "done" || stage === "failed" ? (startedAt || !neverRan ? "done" : "todo") : "todo",
  });
  steps.push({
    name: "Result",
    at: j?.finishedAt ?? (neverRan || t?.result ? (t?.result?.at ?? t?.updatedAt) : undefined),
    detail: stage === "done" ? (neverRan ? "marked done without running: no output" : clip(resText, 120) || "done") : stage === "failed" ? (stopped ? (t && !j ? "dismissed" : "stopped") : clip(error, 140) || "failed") : "",
    state: stage === "done" ? "done" : stage === "failed" ? (stopped ? "done" : "failed") : "todo",
  });

  const at = Math.max(j?.finishedAt ?? 0, j?.startedAt ?? 0, j?.createdAt ?? 0, t?.updatedAt ?? 0, askedAt ?? 0);
  return {
    id: j ? `job:${j.id}` : `work:${(t as FlowTask).id}`,
    jobId: j?.id,
    workId: t?.id,
    title,
    source,
    host,
    machine,
    engine: j && ["update", "setup", "check"].includes(j.mode) ? undefined : engineName(j?.tool ?? t?.assignee?.tool, j?.agentLabel, j?.bot),
    stage,
    waitingOn,
    why,
    needsYou: needsYou || undefined,
    stopped: stopped || undefined,
    upkeep: j && (j.mode === "update" || j.mode === "setup" || j.mode === "check" || selfTestJob(j)) ? true : undefined,
    liveStep,
    steps,
    result: resText || error || sessionKey ? { text: neverRan ? undefined : resText, error, sessionKey } : undefined,
    ...(j?.group ? { group: j.group, groupSize: j.groupSize } : {}),
    at,
  };
}

/** Every machine's copy of the jobs → one per id: the copy from the machine that runs it, else the furthest along. */
export function dedupeJobs(jobs: FlowJob[]): FlowJob[] {
  const by = new Map<string, FlowJob>();
  // moved (rule 115): the sender's copy says so; the target's copy only says it was cancelled, so drop the id everywhere
  const moved = new Set(jobs.filter((j) => j?.movedTo).map((j) => j.id));
  for (const j of jobs) {
    if (!j?.id || HIDDEN_MODES.has(j.mode) || moved.has(j.id)) continue;
    const had = by.get(j.id);
    if (!had) by.set(j.id, j);
    else {
      const own = (x: FlowJob) => (x.from && x.from === x.host ? 1 : 0);
      const keep = own(j) > own(had) || (own(j) === own(had) && rank(j.status) > rank(had.status)) ? j : had;
      const other = keep === j ? had : j;
      // the machine that asked knows the group even when the target's (older) copy dropped it
      by.set(j.id, keep.group || !other.group ? keep : { ...keep, group: other.group, groupSize: other.groupSize, groupTitle: other.groupTitle });
    }
  }
  return [...by.values()];
}

export function buildFlow(input: { jobs: FlowJob[]; tasks: FlowTask[]; live: FlowLive[]; machines: FlowMachine[]; now?: number; recentMs?: number; recentPerLane?: number; keepAll?: boolean; /** include fleet updates, setup changes and checks */ upkeep?: boolean }): FlowView {
  const now = input.now ?? Date.now();
  const recentMs = input.recentMs ?? DAY;
  const perLane = input.recentPerLane ?? 8;
  const labels = new Map(input.machines.map((m) => [m.host, m.label]));
  for (const j of input.jobs) if (j.host && !labels.has(j.host)) labels.set(j.host, j.hostLabel || j.host);

  const jobs = dedupeJobs(input.jobs);
  const taskByJob = new Map<string, FlowTask>();
  for (const t of input.tasks) if (t.job?.id) taskByJob.set(t.job.id, t);
  const jobIds = new Set(jobs.map((j) => j.id));

  const reqs: FlowRequest[] = [];
  for (const j of jobs) {
    const r = toRequest(j, taskByJob.get(j.id), input.live, labels, now);
    if (r) reqs.push(r);
  }
  // Work tasks and hand-offs that aren't (or are no longer) a job this view holds
  for (const t of input.tasks) {
    if (t.job?.id && jobIds.has(t.job.id)) continue;
    if (t.assignee && t.assignee.kind !== "machine") continue; // yours or a teammate's: not the fleet's
    const open = t.approval === "waiting" || ["todo", "inbox", "doing", "review"].includes(t.status);
    const recent = now - (t.updatedAt ?? 0) < recentMs;
    if (!open && !recent) continue;
    if (t.status === "inbox" && !t.assignee) continue;
    const r = toRequest(undefined, t, input.live, labels, now);
    if (r) reqs.push(r);
  }

  const visible = reqs.filter((r) => (input.upkeep || !r.upkeep) && (r.stage === "held" || r.stage === "queued" || r.stage === "running" || now - r.at < recentMs));
  const counts: Record<FlowStage, number> = { held: 0, queued: 0, running: 0, done: 0, failed: 0 };
  for (const r of visible) counts[r.stage]++;

  const hosts = [...new Set([...input.machines.map((m) => m.host), ...visible.map((r) => r.host).filter((h): h is string => !!h)])];
  const lanes: FlowLane[] = hosts.map((h) => {
    const m = input.machines.find((x) => x.host === h) ?? { host: h, label: labels.get(h) ?? h, online: false };
    const mine = visible.filter((r) => r.host === h);
    const queued = mine.filter((r) => r.stage === "queued").sort((a, b) => (a.steps.find((s) => s.name === "Queued")?.at ?? a.at) - (b.steps.find((s) => s.name === "Queued")?.at ?? b.at));
    queued.forEach((r, i) => {
      r.position = i + 1;
      const q = r.steps.find((s) => s.name === "Queued");
      if (q) q.detail = `#${i + 1} in ${m.label}'s line${q.detail && q.detail !== "in line" ? ` · ${q.detail}` : ""}`;
    });
    return {
      ...m,
      queue: [...queued, ...mine.filter((r) => r.stage === "held")],
      running: mine.filter((r) => r.stage === "running").sort((a, b) => b.at - a.at),
      recent: onePerSession(mine.filter((r) => r.stage === "done" || r.stage === "failed").sort((a, b) => b.at - a.at)).slice(0, perLane),
    };
  });
  // busiest first, then by name; machines with nothing at all go last
  const load = (l: FlowLane) => l.running.length * 3 + l.queue.length * 2 + (l.recent.length ? 1 : 0);
  lanes.sort((a, b) => load(b) - load(a) || a.label.localeCompare(b.label));

  const sum = new Map<string, { source: string; machine: string; stage: FlowStage; n: number }>();
  for (const r of visible) {
    const k = `${r.source}|${r.machine ?? "no machine"}|${r.stage}`;
    const e = sum.get(k) ?? { source: r.source, machine: r.machine ?? "no machine", stage: r.stage, n: 0 };
    e.n++;
    sum.set(k, e);
  }

  // one request on several machines: its parts side by side (each still sits in its own machine's lane)
  const titles = new Map(jobs.filter((j) => j.group).map((j) => [j.group as string, j.groupTitle]));
  const byGroup = new Map<string, FlowRequest[]>();
  for (const r of visible) if (r.group) byGroup.set(r.group, [...(byGroup.get(r.group) ?? []), r]);
  const groups: FlowGroup[] = [...byGroup.entries()]
    .map(([id, members]) => {
      const gc: Record<FlowStage, number> = { held: 0, queued: 0, running: 0, done: 0, failed: 0 };
      for (const r of members) gc[r.stage]++;
      const size = Math.max(members.length, ...members.map((r) => r.groupSize ?? 0));
      return {
        id,
        title: clip(titles.get(id) || members[0].title, 140),
        source: members[0].source,
        at: Math.max(...members.map((r) => r.at)),
        size,
        members: [...members].sort((a, b) => (a.machine ?? "").localeCompare(b.machine ?? "")),
        counts: gc,
        settled: members.length >= size && members.every((r) => r.stage === "done" || r.stage === "failed"),
      };
    })
    .sort((a, b) => b.at - a.at);

  return { at: now, lanes, unrouted: visible.filter((r) => !r.host), counts, summary: [...sum.values()].sort((a, b) => b.n - a.n), groups, ...(input.keepAll ? { all: visible } : {}) };
}

/** A request by the Board's id (job:<id> or work:<id>), wherever it sits. */
export function findRequest(v: FlowView, id: string): FlowRequest | undefined {
  const all = v.all ?? [...v.lanes.flatMap((l) => [...l.queue, ...l.running, ...l.recent]), ...v.unrouted];
  const [kind, raw] = [id.split(":")[0], id.slice(id.indexOf(":") + 1)];
  return all.find((r) => r.id === id || (kind === "job" && r.jobId === raw) || (kind === "work" && r.workId === raw));
}
