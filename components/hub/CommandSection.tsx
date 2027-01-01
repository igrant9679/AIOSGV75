"use client";

import Link from "next/link";
import { useMemo } from "react";
import Panel from "../ui/Panel";
import GlowTile from "../ui/GlowTile";
import EmptyState from "../ui/EmptyState";
import { ACCENTS } from "@/lib/accents";
import { useHub, SourcePill, ViaTag, StatusDot, MeterRow, HubError, IndexingNote, ago } from "./common";
import type { ActivityItem } from "@/lib/activity";
import { useSort } from "./SortControl";
import HealthPanel from "./HealthPanel";
import { FleetPausePanel } from "./FleetPause";
import { ACTIVITY_SORTS } from "./sorts";
import { LiveSessionsPanel, RunSomewherePanel, useSessionAlerts } from "./LivePanels";
import TeamPanel from "./TeamPanel";
import { ActivityChart, MiniBars, perDay } from "./Charts";
import { useWaiting } from "../useWaiting";

/**
 * Command — the status-first home of the second brain: what's running, what's
 * blocked on you, what finished today, and how much each subscription has left.
 */
export default function CommandSection() {
  const { hub, error } = useHub();
  const liveSort = useSort<ActivityItem>("command-live", ACTIVITY_SORTS);
  const alerts = useSessionAlerts();
  // rule 336: what waits on you is what your Inbox says, the same number the menu shows
  const inbox = useWaiting()?.waiting;

  const view = useMemo(() => {
    if (!hub) return null;
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const sod = startOfDay.getTime();
    const live = hub.items.filter((i) => i.status === "running" || i.status === "waiting" || i.status === "idle");
    const waitingSessions = hub.items.filter((i) => i.status === "waiting");
    const doneToday = hub.items.filter((i) => i.status === "done" && i.ts >= sod && i.source !== "memory" && !i.own).length;
    const memToday = hub.memory.filter((m) => m.ts >= sod).length;
    // sessions the hook reported as waiting already appear as alerts (with the machine and the ask)
    const alerted = new Set(alerts.items.map((a) => a.href));
    const needs: { key: string; label: string; detail: string; ts: number; href: string; accent: "amber" | "rose" | "lime"; eventIds?: string[] }[] = [
      ...alerts.items,
      ...waitingSessions
        .filter((i) => !alerted.has(`/projects?session=${encodeURIComponent(i.id)}`))
        .map((i) => ({ key: i.id, label: `${i.agent} is waiting for you`, detail: i.title, ts: i.ts, href: `/projects?session=${encodeURIComponent(i.id)}`, accent: "amber" as const })),
      ...hub.attention.map((a) => ({
        key: `${a.kind}:${a.id}`,
        label: a.label,
        detail: a.detail,
        ts: a.ts,
        href: a.kind === "schedule_failed" ? "/schedule" : a.kind === "approval" ? "/inbox" : "/missions",
        accent: a.kind === "approval" || a.kind === "mission_stalled" ? ("amber" as const) : ("rose" as const),
      })),
    ].sort((a, b) => b.ts - a.ts);
    return { live, needs, doneToday, memToday, running: live.filter((i) => i.status === "running").length };
  }, [hub, alerts.items]);

  return (
    <div className="flex flex-col gap-4">
      <HubError error={error} />
      <IndexingNote hub={hub} />
      <HealthPanel />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <GlowTile accent="cyan" label="Running now" value={view ? view.running : "—"} />
        <GlowTile accent={inbox ? "amber" : "lime"} label="Waiting on you" value={inbox ?? "—"} href="/inbox" />
        <GlowTile accent="lime" label="Done today" value={view ? view.doneToday : "—"}>
          {hub && (
            <MiniBars
              values={perDay(hub.items.filter((i) => i.status === "done" && i.source !== "memory" && !i.own).map((i) => i.ts))}
              color={ACCENTS.lime.base}
              label="Done per day, last 7 days (today on the right)"
            />
          )}
        </GlowTile>
        <GlowTile accent="violet" label="Memories saved today" value={view ? view.memToday : "—"}>
          {hub && <MiniBars values={perDay(hub.memory.map((m) => m.ts))} color={ACCENTS.violet.base} label="Memories saved per day, last 7 days (today on the right)" />}
        </GlowTile>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Panel title="Needs you" delay={0.05}>
          <div className="flex flex-col gap-2 p-4">
            {view && view.needs.length === 0 && inbox === 0 && <EmptyState accent="lime" title="Nothing waits" hint="No questions, approvals or failures, and your Inbox is empty." compact />}
            {!!inbox && (
              <Link href="/inbox" className="flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-xs transition-colors hover:border-line-bright" style={{ borderLeft: `3px solid ${ACCENTS.amber.base}` }}>
                <span className="font-semibold text-ink">{inbox === 1 ? "1 thing waits in your Inbox" : `${inbox} things wait in your Inbox`}</span>
                <span className="shrink-0 font-mono text-[10px] text-ink-faint">Inbox →</span>
              </Link>
            )}
            {view?.needs.slice(0, 10).map((n) => (
              <div key={n.key} className="flex items-stretch gap-1">
                <Link
                  href={n.href}
                  className="block min-w-0 flex-1 rounded-xl border border-line px-3 py-2 transition-colors hover:border-line-bright"
                  style={{ borderLeft: `3px solid ${ACCENTS[n.accent].base}` }}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-ink">{n.label}</span>
                    <span className="shrink-0 font-mono text-[10px] text-ink-faint">{ago(n.ts)}</span>
                  </span>
                  <span className="block truncate pt-0.5 text-[11px] text-ink-faint">{n.detail}</span>
                </Link>
                {n.eventIds && (
                  <button
                    type="button"
                    onClick={() => alerts.dismiss(n.eventIds!)}
                    title="Dismiss"
                    className="shrink-0 cursor-pointer rounded-lg px-1.5 font-mono text-[11px] text-ink-faint hover:bg-white/[0.06] hover:text-ink"
                  >
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>
        </Panel>

        <Panel
          title="Live now"
          delay={0.1}
          right={
            <span className="flex items-center gap-2">
              {(view?.live.length ?? 0) > 1 && liveSort.control}
              <Link href="/timeline" className="font-mono text-[10px] text-ink-faint hover:text-ink">
                Timeline →
              </Link>
            </span>
          }
        >
          <div className="flex flex-col p-4">
            {view && view.live.length === 0 && <EmptyState accent="cyan" title="All quiet" hint="No sessions or missions are open right now." compact />}
            {liveSort.apply(view?.live ?? []).slice(0, 10).map((i) => (
              <div key={i.id} className="flex items-center gap-2 border-b border-line py-2 last:border-b-0">
                <StatusDot status={i.status} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-ink">{i.title}</span>
                  <span className="block truncate font-mono text-[10px] text-ink-faint">
                    {i.project ? `${i.project} · ` : ""}
                    {i.host}
                  </span>
                </span>
                <ViaTag via={i.via} />
                <SourcePill source={i.source} />
              </div>
            ))}
          </div>
        </Panel>

        <Panel title="Subscriptions" delay={0.15}>
          <div className="flex flex-col gap-2 p-4">
            {hub?.subscriptions.map((m) => <MeterRow key={m.id} m={m} />)}
            <p className="px-1 pt-1 text-[10px] leading-4 text-ink-faint">
              Workers run on your Claude, ChatGPT and Kimi subscriptions through their own CLIs — no API keys. Hover a row for where its numbers come from.
            </p>
          </div>
        </Panel>
      </div>

      <ActivityChart hub={hub} />

      <LiveSessionsPanel />

      <RunSomewherePanel hub={hub} />

      <TeamPanel hub={hub} />

      <Panel title="Latest across everything" delay={0.2}>
        <div className="flex flex-col p-4">
          {hub?.items.filter((i) => !i.own).slice(0, 8).map((i) => (
            <div key={i.id} className="flex items-center gap-3 border-b border-line py-2 last:border-b-0">
              <span className="w-10 shrink-0 font-mono text-[10px] text-ink-faint">{ago(i.ts)}</span>
              <SourcePill source={i.source} />
              <span className="min-w-0 flex-1 truncate text-xs text-ink">{i.title}</span>
              <StatusDot status={i.status} />
            </div>
          ))}
        </div>
      </Panel>

      <FleetPausePanel />
    </div>
  );
}
