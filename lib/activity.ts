import { sessionsSnapshot, type SessionSummary, type SubscriptionMeter } from "./sessions";
import { launchSurface, type LaunchSurface } from "./launchSurface";
import { mergeRemoteSessions, type RemoteMachine } from "./sessionShare";
import { isRetired, readConfig, readRetired } from "./cluster";
import { listMissions } from "./missions";
import { listOrchestrations, type Orchestration } from "./orchestrator";
import { collectAttention, type AttentionItem } from "./attention";
import { listExchanges } from "./conversations";
import { readMemory } from "./vault";
import { toolLabel } from "./sessionTools";
import { acpAgentInfos } from "./acpAgents";
import type { AcpAgentInfo } from "./acpPresets";
import { isShort } from "./workHoursRules";
import { newestOf } from "./sessionBands";

/**
 * The hub snapshot behind the five "second brain" pages (Command, Timeline,
 * Projects, Fleet, Board). One normalized activity stream across native
 * sessions (Claude Code, Codex) and Mission Control's own work (chats,
 * missions, orchestrations, approvals, memory), plus the live session list,
 * subscription meters and everything currently blocked on the owner.
 *
 * Read-only. Each source fails soft: a broken source drops out of the stream
 * instead of failing the whole page.
 */

export type ActivitySource = "claude" | "codex" | "hermes" | "abacus" | "acp" | "glm" | "pi" | "gemini" | "zcode" | "chat" | "mission" | "orchestration" | "memory";
export type ActivityStatus = "running" | "waiting" | "idle" | "done" | "error";

export interface ActivityItem {
  id: string;
  ts: number;
  source: ActivitySource;
  agent: string;
  title: string;
  detail?: string;
  project?: string;
  host: string;
  status: ActivityStatus;
  href?: string;
  /** Sessions only: where it was started (desktop app, terminal, IDE, background). */
  via?: LaunchSurface;
  /** Sessions only: created / last opened in the desktop app (ts = last changed). */
  startedAt?: number;
  lastOpenedAt?: number;
  /** a short run by a program (rule 336): an email being sorted, a note being written, the self-test */
  own?: boolean;
  /** from a decommissioned machine (Agentic OS/Cluster/retired.json): history, not a machine to filter by */
  retired?: boolean;
}

export interface MemoryFact {
  ts: number;
  source: string;
  text: string;
}

export interface HubSnapshot {
  host: string;
  /** the name the owner gave this machine; the others' stand in `machines` */
  label?: string;
  generatedAt: number;
  items: ActivityItem[];
  sessions: SessionSummary[];
  subscriptions: SubscriptionMeter[];
  attention: AttentionItem[];
  orchestrations: Orchestration[];
  memory: MemoryFact[];
  indexing: { done: number; total: number };
  /** other machines in the group that publish their sessions through the vault */
  machines: RemoteMachine[];
  /** this machine's switched-on ACP agents (names only), for the tool pickers */
  acpAgents?: AcpAgentInfo[];
  /** this machine's Hermes Bots (profiles: names, titles), for the tool pickers */
  hermesBots?: { name: string; title?: string }[];
}

const MEMORY_LINE_RE = /^- \[(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2}) · (?:\[\[(?:[^|\]]*\|)?([^\]]+)\]\]|([^\]]+))\] (.+)$/;

function parseMemory(md: string): MemoryFact[] {
  const out: MemoryFact[] = [];
  for (const line of md.split(/\r?\n/)) {
    const m = line.match(MEMORY_LINE_RE);
    if (!m) continue;
    const [, date, hh, mm, linked, plain, text] = m;
    const ts = new Date(`${date}T${hh}:${mm}:00`).getTime();
    out.push({ ts, source: (linked ?? plain ?? "").trim(), text: text.trim() });
  }
  return out.sort((a, b) => b.ts - a.ts);
}

function exchangeTs(date: string, time: string): number {
  const t = new Date(`${date}T${time || "00:00:00"}`).getTime();
  return Number.isFinite(t) ? t : 0;
}

async function soft<T>(p: Promise<T>, fallback: T): Promise<T> {
  try {
    return await p;
  } catch {
    return fallback;
  }
}

export async function hubSnapshot(): Promise<HubSnapshot> {
  const [snap, missions, orchestrations, attention, exchanges, memoryMd] = await Promise.all([
    sessionsSnapshot(),
    soft(listMissions(), []),
    soft(listOrchestrations(), []),
    soft(collectAttention(), []),
    soft(listExchanges(), []),
    soft(readMemory(), ""),
  ]);
  const host = snap.host;
  const items: ActivityItem[] = [];
  const merged = await soft(mergeRemoteSessions(snap.sessions), { sessions: snap.sessions, remote: [] as RemoteMachine[] });

  for (const s of merged.sessions) {
    if (s.indexing) continue;
    items.push({
      id: s.key,
      ts: s.updatedAt,
      source: s.tool,
      agent: toolLabel(s.tool),
      title: s.title,
      detail: `${s.userTurns} prompt${s.userTurns === 1 ? "" : "s"}${s.model ? ` · ${s.model}` : ""}`,
      project: s.project,
      host: s.host,
      status: s.status === "ended" ? "done" : s.status,
      via: launchSurface(s.origin),
      startedAt: s.startedAt,
      lastOpenedAt: s.lastOpenedAt,
      ...(isShort(s) ? { own: true } : {}),
    });
  }

  for (const m of missions) {
    items.push({
      id: `mission:${m.id}`,
      ts: m.finishedAt ?? m.createdAt,
      source: "mission",
      agent: `Mission · ${m.strategy}`,
      title: m.title,
      detail: `${m.agentIds.length} agent${m.agentIds.length === 1 ? "" : "s"}`,
      host,
      status: m.status === "running" ? "running" : m.status === "error" ? "error" : "done",
      href: "/missions",
    });
  }

  for (const o of orchestrations) {
    const reviewing = o.steps.filter((s) => s.status === "review" || s.status === "rework").length;
    items.push({
      id: `orch:${o.id}`,
      ts: o.finishedAt ?? o.createdAt,
      source: "orchestration",
      agent: "Orchestrator",
      title: o.goal.slice(0, 140),
      detail: `${o.steps.length} subtasks${reviewing ? ` · ${reviewing} in review` : ""}`,
      host,
      status: o.status === "done" ? "done" : o.status === "error" ? "error" : "running",
      href: "/board",
    });
  }

  for (const e of exchanges.filter((x) => x.kind === "chat").slice(0, 120)) {
    items.push({
      id: `chat:${e.id}`,
      ts: exchangeTs(e.date, e.time),
      source: "chat",
      agent: e.agent,
      title: e.title.slice(0, 140) || "Chat",
      detail: `${e.turns} turn${e.turns === 1 ? "" : "s"}`,
      host: e.host || host,
      status: "done",
      href: "/conversations",
    });
  }

  const memory = parseMemory(memoryMd);
  for (const f of memory.slice(0, 60)) {
    items.push({
      id: `memory:${f.ts}:${f.text.slice(0, 24)}`,
      ts: f.ts,
      source: "memory",
      agent: f.source || "Memory",
      title: f.text.slice(0, 140),
      detail: "Saved to shared memory",
      host,
      status: "done",
      href: "/memory",
    });
  }

  // Activity recorded by decommissioned machines stays as history, labelled as retired.
  const retired = await soft(readRetired(), {});
  for (const it of items) {
    const r = it.host ? isRetired(retired, it.host) : undefined;
    if (r) {
      it.host = `${r.label} (retired)`;
      it.retired = true;
    }
  }

  items.sort((a, b) => b.ts - a.ts);
  return {
    host,
    label: (await soft(readConfig(), null))?.label || host,
    generatedAt: Date.now(),
    items: newestOf(items, (i) => !!i.own, 500, 100),
    sessions: merged.sessions,
    machines: merged.remote,
    subscriptions: snap.subscriptions,
    attention,
    orchestrations,
    memory: memory.slice(0, 200),
    indexing: snap.indexing,
    acpAgents: await acpAgentInfos().catch(() => []),
    hermesBots: await import("./hermesBots").then((m) => m.hermesBots().map((b) => ({ name: b.name, title: b.title }))).catch(() => []),
  };
}
