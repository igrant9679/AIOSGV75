"use client";

import { counted } from "@/lib/countWords";
import { useEffect, useMemo, useState } from "react";
import { ACCENTS, type Accent } from "@/lib/accents";
import type { UsageEntry } from "@/lib/usage";
import FoldPanel from "./ui/FoldPanel";
import Avatar, { type AvatarKind } from "./Avatar";
import { useMission } from "./store";
import FleetWork from "./FleetWork";
import PlanRings from "./hub/PlanRings";

const DAY = 86_400_000;
const dollars = (v: number) => `$${v.toFixed(2)}`;
const dayKey = (ts: number) => `${new Date(ts).getMonth() + 1}/${new Date(ts).getDate()}`;

/** One column a day; every third says which day it is, so the dates never run into each other. */
function Days({ data }: { data: { label: string; value: number }[] }) {
  const max = Math.max(...data.map((d) => d.value), 0.01);
  return (
    <div className="flex h-28 items-end gap-1">
      {data.map((d, i) => (
        <div key={i} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={`${d.label}: ${dollars(d.value)}`}>
          <div className="w-full rounded-t-sm" style={{ height: `${Math.max(2, (d.value / max) * 84)}px`, background: d.value > 0 ? ACCENTS.amber.base : "var(--color-line)" }} />
          <span className="h-4 whitespace-nowrap font-mono text-[10px] text-ink-faint">{i % 3 === 1 ? d.label : ""}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Rule 340: what the fleet did, how full each plan is, and folded below what is charged for each run (an API key). The
 * owner works on plans: the page used to end in four tiles of zeros, two empty charts and where a file lies.
 */
export default function AnalyticsSection() {
  const { registry, agents } = useMission();
  const [entries, setEntries] = useState<UsageEntry[] | null>(null);
  const [billing, setBilling] = useState<Record<string, string> | null>(null);

  useEffect(() => {
    fetch("/api/usage?days=30")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { entries?: UsageEntry[] } | null) => d && setEntries(d.entries ?? []))
      .catch(() => {});
    fetch("/api/billing")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { modes?: Record<string, string> } | null) => d && setBilling(d.modes ?? {}))
      .catch(() => {});
  }, []);

  const accentFor = (id: string): Accent => (id === "claude" ? "violet" : (agents.find((x) => x.id === id)?.accent ?? registry.llms.find((l) => l.id === id)?.accent ?? "cyan"));
  const kindFor = (id: string): AvatarKind | undefined => (id === "claude" || id === "openclaw" || id === "hermes" ? (id as AvatarKind) : undefined);

  // no day before the first answer: the page was drawn on the day it was built (rule 337)
  const v = useMemo(() => {
    if (!entries || !billing) return null;
    const now = Date.now();
    const billed = entries.filter((e) => billing[e.agent] === "api");
    const cost = (l: UsageEntry[]) => l.reduce((n, e) => n + (e.costUsd ?? 0), 0);

    const by = new Map<string, UsageEntry[]>();
    for (const e of entries) by.set(e.agent, [...(by.get(e.agent) ?? []), e]);
    const rows = [...by]
      .map(([agent, l]) => ({ agent, runs: l.length, cost: cost(l), seconds: l.reduce((n, e) => n + e.ms, 0) / l.length / 1000, fails: l.filter((e) => !e.ok).length }))
      .sort((a, b) => b.runs - a.runs);

    const days = Array.from({ length: 14 }, (_, i) => dayKey(now - (13 - i) * DAY)).map((label) => ({ label, value: cost(billed.filter((e) => dayKey(e.ts) === label && e.ts > now - 15 * DAY)) }));

    // what this month comes to: so far, and the last 7 days' pace for the days left. What an API key is charged, nothing
    // else: a plan's cost at list prices is no bill.
    const d = new Date(now);
    const sofar = cost(billed.filter((e) => e.ts >= new Date(d.getFullYear(), d.getMonth(), 1).getTime()));
    const left = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() - d.getDate();
    return { charged: cost(billed), rows, days, month: sofar + (cost(billed.filter((e) => e.ts > now - 7 * DAY)) / 7) * left };
  }, [entries, billing]);

  return (
    <div className="flex flex-col gap-4">
      <FleetWork />
      <PlanRings delay={0.05} />
      {/* opens by itself once something was really charged */}
      <FoldPanel key={v && v.charged > 0 ? "charged" : "nothing"} title="Charged per run" start={!!v && v.charged > 0} always says={v ? `${dollars(v.charged)} in 30 days` : "Looking…"}>
        <div className="flex flex-col gap-4 p-4 text-[13px] text-ink-dim">
          <p className="max-w-3xl leading-relaxed">
            An agent on an <span className="text-ink">API key</span> is charged for each run. On a plan a run costs nothing extra: its figure is what it would have cost at list prices, and what
            runs out is the plan (above). Counted here are the chats and missions started in Daedalus on one machine, not your sessions.
          </p>
          {v && v.charged > 0 && (
            <div>
              <p className="pb-2 font-semibold text-ink">
                Charged per day <span className="font-normal text-ink-dim">this month comes to about {dollars(v.month)} at this pace</span>
              </p>
              <Days data={v.days} />
            </div>
          )}
          {v && !v.rows.length && <p>No chat or mission ran on this machine in the last 30 days.</p>}
          {v?.rows.map((r) => {
            const mode = billing?.[r.agent];
            return (
              <div key={r.agent} className="flex items-center gap-3 border-t border-line pt-3">
                <Avatar kind={kindFor(r.agent)} name={r.agent} accent={accentFor(r.agent)} size={28} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-ink">{r.agent}</p>
                  <p className="text-[12px]">
                    {counted(r.runs, "run")}, {r.seconds < 90 ? `${Math.round(r.seconds)} s` : `${Math.round(r.seconds / 60)} min`}{r.runs > 1 ? " each" : ""}
                    {r.fails > 0 ? `, ${r.fails} didn't finish` : ""}
                  </p>
                </div>
                <p className="shrink-0 text-right text-[12px]">
                  {mode === "api" ? <span className="font-semibold text-ink">{dollars(r.cost)} charged</span> : mode === "local" ? "free, on this machine" : mode === "subscription" ? "on your plan" : "its own sign-in"}
                  {mode === "subscription" && r.cost > 0 && <span className="block text-ink-faint">{dollars(r.cost)} at list prices</span>}
                </p>
              </div>
            );
          })}
        </div>
      </FoldPanel>
    </div>
  );
}
