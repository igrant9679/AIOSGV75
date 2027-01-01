"use client";

import Link from "next/link";
import { sessionHref } from "@/lib/sessionAddress";
import { useMemo } from "react";
import Panel from "../ui/Panel";
import PartGroup from "../ui/PartGroup";
import GlowTile from "../ui/GlowTile";
import { ACCENTS } from "@/lib/accents";
import { useHub, SourcePill, StatusDot, HubError, IndexingNote, ago } from "./common";
import HealthPanel from "./HealthPanel";
import { FleetPausePanel } from "./FleetPause";
import { LiveSessionsPanel, RunSomewherePanel, useSessionAlerts } from "./LivePanels";
import TeamPanel from "./TeamPanel";
import { ActivityChart } from "./Charts";
import PlanRings, { usePlans } from "./PlanRings";
import { useGotDone } from "./GotDone";
import { useWaiting } from "../useWaiting";
import { fullestPlan, latestSays } from "@/lib/commandSaysRules";
import type { ActivityItem } from "@/lib/activity";

/**
 * Command: is everything well, what is being done, and sending something off. Rule 353: each thing stands here once, and what is only looked at now and
 * then is a line that says how it stands.
 */
export default function CommandSection() {
  const { hub, error } = useHub();
  const alerts = useSessionAlerts();
  // rule 336: what waits on you is what your Inbox says, the same number the menu shows
  const inbox = useWaiting()?.waiting;
  // rule 345: what got done is the Hub's own figure, never counted a second way
  const done = useGotDone();
  const plans = usePlans(hub);
  const plan = plans.all ? fullestPlan(plans.all) : null;

  const view = useMemo(() => {
    if (!hub) return null;
    const live = hub.items.filter((i) => i.status === "running" || i.status === "waiting" || i.status === "idle");
    const sessions = new Set(hub.sessions.map((s) => s.key));
    // sessions the hook reported as waiting already appear as alerts (with the machine and the ask)
    const alerted = new Set(alerts.items.map((a) => a.href));
    const needs: { key: string; label: string; detail: string; ts: number; href: string; accent: "amber" | "rose" | "lime"; eventIds?: string[] }[] = [
      ...alerts.items,
      ...live
        .filter((i) => i.status === "waiting" && !alerted.has(sessionHref(i.id)))
        .map((i) => ({ key: i.id, label: `${i.agent} is waiting for you`, detail: i.title, ts: i.ts, href: sessionHref(i.id), accent: "amber" as const })),
      ...hub.attention.map((a) => ({
        key: `${a.kind}:${a.id}`,
        label: a.label,
        detail: a.detail,
        ts: a.ts,
        href: a.kind === "schedule_failed" ? "/schedule" : a.kind === "approval" ? "/inbox" : "/missions",
        accent: a.kind === "approval" || a.kind === "mission_stalled" ? ("amber" as const) : ("rose" as const),
      })),
    ].sort((a, b) => b.ts - a.ts);
    return { needs, items: hub.items, isSession: (i: ActivityItem) => sessions.has(i.id), running: live.filter((i) => i.status === "running").length, latest: hub.items.filter((i) => !i.own).slice(0, 8) };
  }, [hub, alerts.items]);

  return (
    <div className="flex flex-col gap-4">
      <HubError error={error} />
      <IndexingNote hub={hub} />
      <HealthPanel />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <GlowTile accent={inbox ? "amber" : "lime"} label="Waiting on you" value={inbox ?? "—"} href="/inbox" />
        <GlowTile accent="cyan" label="Running now" value={view ? view.running : "—"} href="#live-sessions" />
        <GlowTile accent="lime" label="Done, last day" value={done ? done.total : "—"} href="/#done" />
        <GlowTile accent={plan?.accent ?? "violet"} label="Fullest plan" value={plan?.value ?? "—"} href="#how-full-your-plans-are" />
      </div>

      {view && view.needs.length > 0 && (
        <Panel title="Needs you" delay={0.05}>
          <div className="grid gap-2 p-4 lg:grid-cols-2">
            {view.needs.slice(0, 10).map((n) => (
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
                    aria-label="Dismiss"
                    className="shrink-0 cursor-pointer rounded-lg px-1.5 font-mono text-[11px] text-ink-faint hover:bg-white/[0.06] hover:text-ink"
                  >
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>
        </Panel>
      )}

      <LiveSessionsPanel items={view?.items} isSession={view?.isSession} />

      <RunSomewherePanel hub={hub} />

      <PartGroup title="Now and then">
        <FleetPausePanel />
        <PlanRings />
        <TeamPanel hub={hub} />
        <ActivityChart hub={hub} />
        <Panel title="Latest across everything" says={view ? latestSays(view.latest) : { text: "Looking…" }}>
          <div className="flex flex-col p-4">
            {view?.latest.map((i) => (
              <div key={i.id} className="flex items-center gap-3 border-b border-line py-2">
                <span className="w-10 shrink-0 font-mono text-[10px] text-ink-faint">{ago(i.ts)}</span>
                <SourcePill source={i.source} />
                {i.href ? (
                  <Link href={i.href} className="min-w-0 flex-1 truncate text-xs text-ink hover:underline">
                    {i.title}
                  </Link>
                ) : (
                  <span className="min-w-0 flex-1 truncate text-xs text-ink">{i.title}</span>
                )}
                <StatusDot status={i.status} />
              </div>
            ))}
            <Link href="/timeline" className="pt-3 text-[12px] text-ink-faint underline hover:text-ink">
              Everything, in the Timeline
            </Link>
          </div>
        </Panel>
      </PartGroup>
    </div>
  );
}
