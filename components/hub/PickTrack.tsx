"use client";

import { useEffect, useMemo, useState } from "react";
import FoldPanel from "../ui/FoldPanel";
import HowItWorks from "@/components/ui/HowItWorks";
import { ACCENTS } from "@/lib/accents";
import { pickStats, pickSummary, type PickOutcome, type PickRecord } from "@/lib/pickTrackRules";
import { Chip, ago } from "./common";

/**
 * Rule 175: how the model picker's choices turned out. Run picks come with /api/runs (the page passes them in); Work's
 * Smart assign picks are read from the Work home (/api/work?picks=1, which another machine forwards there).
 */
const PERIODS = [
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
  { days: 0, label: "All" },
];
const WORD: Record<PickOutcome, string> = { done: "done first try", escalated: "needed another worker", failed: "failed", changed: "you changed it", "not used": "not used", waiting: "waiting", running: "running" };
const ACCENT: Record<PickOutcome, keyof typeof ACCENTS> = { done: "lime", escalated: "amber", failed: "rose", changed: "violet", "not used": "violet", waiting: "cyan", running: "cyan" };
const mins = (ms: number | null | undefined) => (ms == null ? "" : ms < 90_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);

export default function PickTrack({ runPicks }: { runPicks: PickRecord[] }) {
  const [workPicks, setWorkPicks] = useState<PickRecord[]>([]);
  const [workNote, setWorkNote] = useState<string | null>(null);
  const [days, setDays] = useState(30);
  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const r = await fetch("/api/work?picks=1");
        const j = (await r.json()) as { picks?: PickRecord[]; error?: string };
        if (!live) return;
        if (Array.isArray(j.picks)) {
          setWorkPicks(j.picks);
          setWorkNote(null);
        } else setWorkNote(j.error ?? "The Work home runs an older version: its Smart assign picks show after it updates.");
      } catch (e) {
        if (live) setWorkNote((e as Error).message);
      }
    };
    void load();
    const t = setInterval(load, 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);

  const since = days ? Date.now() - days * 86_400_000 : 0;
  const all = useMemo(() => [...runPicks, ...workPicks].sort((a, b) => b.at - a.at), [runPicks, workPicks]);
  const stats = useMemo(() => pickStats(all, since), [all, since]);
  const recent = all.filter((r) => r.at >= since).slice(0, 12);

  return (
    <FoldPanel title="How the picks turned out" says={pickSummary(stats)}>
      <div className="flex flex-col gap-2 p-4 text-[12px]">
        <div className="flex flex-wrap items-center gap-1.5">
          {PERIODS.map((p) => (
            <Chip key={p.days} active={days === p.days} onClick={() => setDays(p.days)}>
              {p.label}
            </Chip>
          ))}
          <span className="pl-2 text-ink-dim">{pickSummary(stats)}</span>
        </div>
        {workNote && <p className="font-mono text-[10.5px] text-ink-faint">Smart assign: {workNote}</p>}
        {stats.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] border-collapse font-mono text-[10.5px]">
              <thead>
                <tr className="text-left text-ink-faint">
                  <th className="py-1 pr-3 font-normal">Picked by</th>
                  <th className="py-1 pr-3 font-normal">Choice</th>
                  <th className="py-1 pr-3 font-normal">First try</th>
                  <th className="py-1 pr-3 font-normal">Done · another · failed</th>
                  <th className="py-1 pr-3 font-normal">Changed · unused · open</th>
                  <th className="py-1 font-normal">Avg time</th>
                </tr>
              </thead>
              <tbody>
                {stats.map((s) => (
                  <tr key={`${s.picker}|${s.choice}`} className="border-t border-line text-ink-dim">
                    <td className="py-1 pr-3">{s.picker}</td>
                    <td className="py-1 pr-3 text-ink">{s.choice}</td>
                    <td className="py-1 pr-3" style={{ color: s.rate == null ? undefined : ACCENTS[s.rate >= 0.7 ? "lime" : s.rate >= 0.4 ? "amber" : "rose"].base }}>
                      {s.rate == null ? "–" : `${Math.round(s.rate * 100)}%`}
                    </td>
                    <td className="py-1 pr-3">{`${s.done} · ${s.escalated} · ${s.failed}`}</td>
                    <td className="py-1 pr-3">{`${s.changed} · ${s.notUsed} · ${s.open}`}</td>
                    <td className="py-1">{mins(s.avgMs) || "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {recent.length > 0 && (
          <div className="flex flex-col gap-1 border-t border-line pt-2">
            <p className="font-semibold text-ink">Latest picks</p>
            {recent.map((r) => (
              <p key={r.id} className="flex flex-wrap items-baseline gap-x-2 text-ink-dim">
                <span className="font-mono text-[10px] text-ink-faint">{ago(r.at)}</span>
                <span className="text-ink">{r.choice}</span>
                <span className="min-w-0 flex-1 truncate">{`${r.source === "run" ? `run "${r.run ?? ""}": ` : "Work: "}${r.title}`}</span>
                <span className="font-mono text-[10px]" style={{ color: ACCENTS[ACCENT[r.outcome]].base }}>
                  {`${WORD[r.outcome]}${r.ms != null ? `, ${mins(r.ms)}` : ""}`}
                </span>
              </p>
            ))}
          </div>
        )}
        <HowItWorks>Each worker and model chosen by Work&apos;s Smart assign or by a run&apos;s picker, and how its own attempt went: done on the first try, needed another worker, or failed. Picks your own routing rules decided aren&apos;t counted; a Work task you gave to someone else counts as changed.</HowItWorks>
      </div>
    </FoldPanel>
  );
}
