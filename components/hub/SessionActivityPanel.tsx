"use client";

import { counted } from "@/lib/countWords";
import Link from "next/link";
import { hourText } from "@/lib/hourWords";
import { useEffect, useState } from "react";
import Panel from "../ui/Panel";

/**
 * Analytics: sessions across the whole fleet (rule 66), from every machine's session record: totals for the period, a
 * weekday × hour heat map of when work happens, and the top projects, with links to the Sessions & Work reports.
 */
type Grid = { cells: number[][]; max: number; total: number };
type Kpi = { label: string; value: string; hint?: string };
type View = { days: number; grid: Grid; kpis: Kpi[]; projects: { label: string; value: number }[] };

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function SessionActivityPanel() {
  const [days, setDays] = useState(30);
  const [v, setV] = useState<View | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/session-index?activity=${days}`)
      .then((r) => r.json())
      .then((j: View & { error?: string }) => live && !j.error && setV(j))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [days]);
  return (
    <Panel
      title="Sessions across the fleet"
      right={
        <span className="studio-seg" style={{ display: "inline-flex" }} role="group" aria-label="Period">
          {[7, 30, 90, 180].map((d) => (
            <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>
              {d}d
            </button>
          ))}
        </span>
      }
    >
      <div className="flex flex-col gap-4 p-4">
        {!v ? (
          <p className="text-[12px] text-ink-faint">Reading every machine&apos;s session record…</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {v.kpis.map((k) => (
                <div key={k.label} className="min-w-0 rounded-lg border border-line px-3 py-2">
                  <p className="truncate text-[10px] uppercase tracking-[0.12em] text-ink-faint">{k.label}</p>
                  <p className="truncate text-[18px] font-semibold text-ink">{k.value}</p>
                  {k.hint && <p className="truncate text-[10px] text-ink-faint">{k.hint}</p>}
                </div>
              ))}
            </div>
            <div className="overflow-x-auto">
              <p className="mb-1.5 text-[11px] text-ink-faint">When sessions happen (last activity, your local time) · {counted(v.grid.total, "session")}</p>
              <div className="inline-grid min-w-[560px] gap-[3px]" style={{ gridTemplateColumns: "34px repeat(24, minmax(16px, 1fr))" }}>
                <span />
                {Array.from({ length: 24 }, (_, h) => (
                  <span key={h} className="text-center font-mono text-[9px] text-ink-faint">
                    {h % 3 === 0 ? h : ""}
                  </span>
                ))}
                {v.grid.cells.map((row, d) => (
                  <Row key={d} label={DAYS[d]} row={row} max={v.grid.max} />
                ))}
              </div>
              <div className="mt-2 flex items-center gap-1.5 text-[10px] text-ink-faint">
                <span>fewer</span>
                {[0, 0.25, 0.5, 0.75, 1].map((f) => (
                  <span key={f} className="h-3 w-4 rounded-[3px]" style={{ background: f ? `color-mix(in srgb, var(--ac-violet) ${Math.round(15 + f * 85)}%, transparent)` : "var(--color-line)" }} />
                ))}
                <span>more · busiest slot {v.grid.max} session{v.grid.max === 1 ? "" : "s"}</span>
              </div>
            </div>
            {v.projects.length > 0 && (
              <div>
                <p className="mb-1.5 text-[11px] text-ink-faint">Top projects by prompts</p>
                <div className="flex flex-wrap gap-2">
                  {v.projects.map((p) => (
                    <span key={p.label} className="rounded-full border border-line px-2.5 py-0.5 text-[11px] text-ink-dim">
                      {p.label} · {p.value}
                    </span>
                  ))}
                </div>
              </div>
            )}
            <p className="text-[11px] text-ink-faint">
              More in <Link href="/reports" className="underline">Reports → Sessions &amp; Work</Link>: what got done, open loops, project pulse, topics, with written insights.
            </p>
          </>
        )}
      </div>
    </Panel>
  );
}

function Row({ label, row, max }: { label: string; row: number[]; max: number }) {
  return (
    <>
      <span className="font-mono text-[10px] leading-4 text-ink-faint">{label}</span>
      {row.map((n, h) => (
        <span
          key={h}
          title={`${label} ${hourText(h)} · ${n} session${n === 1 ? "" : "s"}`}
          className="h-4 rounded-[3px]"
          style={{ background: n ? `color-mix(in srgb, var(--ac-violet) ${Math.round(15 + (n / max) * 85)}%, transparent)` : "var(--color-line)" }}
        />
      ))}
    </>
  );
}
