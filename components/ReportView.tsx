"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { ACCENTS, type Accent } from "@/lib/accents";
import type { ReportDef } from "@/lib/reportList";
import type { ReportData } from "@/lib/reports";
import { askFor } from "@/lib/askFor";
import { ofNet } from "@/lib/pageNet";
import Panel from "./ui/Panel";
import GlowTile from "./ui/GlowTile";
import Markdown from "./Markdown";
import { ReportChartView, Sparkline, type ChartKind } from "./ReportCharts";
import { useMission } from "./store";

/** The form a chart takes: its own kind, else read from its title, so the older reports get the richer forms too. */
function kindOf(c: ReportData["charts"][number]): ChartKind {
  if (c.kind) return c.kind;
  const t = c.title.toLowerCase();
  if (/per (day|week)|by (day|date|month|week)|daily|weekly|over time|trend|timeline|last \d+ days/.test(t)) return "trend";
  if (/hour|weekday|day of (the )?week/.test(t)) return "columns";
  if (/\b(mix|split|share)\b/.test(t) && c.bars.length <= 6) return "share";
  return "bars";
}

const PERIODS = [7, 30, 90, 180];
const accentVar = (a: Accent): CSSProperties => ({ "--page-accent": ACCENTS[a].base }) as CSSProperties;
const moment = (t: number) => new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const btn = "small-btn cursor-pointer rounded-md border border-line px-2 py-1 font-mono text-[10px] text-ink-dim transition-colors hover:bg-white/[0.06] disabled:cursor-default disabled:opacity-40";

/** One ready-made report, on its own (rule 357). */
export default function ReportView({ def, back }: { def: ReportDef; back: () => void }) {
  const { addEvent } = useMission();
  const [report, setReport] = useState<ReportData | null>(null);
  const [days, setDays] = useState(30);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState("");
  const [saving, setSaving] = useState(false);
  const [thinking, setThinking] = useState(false);

  const turn = useRef(0); // of two periods asked for, the last one stays, whichever answers first
  const load = useCallback(async () => {
    const mine = ++turn.current;
    setErr("");
    setSaved("");
    setLoading(true);
    const a = await askFor<{ report?: ReportData }>(`/api/reports?id=${encodeURIComponent(def.id)}&days=${days}`, undefined, 90_000);
    if (mine !== turn.current) return;
    if (a.data?.report) setReport(a.data.report);
    else setErr(a.why ?? "This report couldn't be made just now.");
    setLoading(false);
  }, [def.id, days]);
  useEffect(() => void load(), [load]);

  const send = (action: "insights" | "vault") =>
    askFor<{ insights?: ReportData["insights"]; ok?: boolean; file?: string }>("/api/reports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: def.id, days: report?.days, action }) }, 6 * 60_000);
  const writeInsights = async () => {
    const about = report?.days; // it takes a minute: another period may be open by then
    setThinking(true);
    setErr("");
    const a = await send("insights");
    if (a.data?.insights) setReport((r) => (r && r.days === about ? { ...r, insights: a.data?.insights } : r));
    else setErr(a.why ?? "The insights couldn't be written just now.");
    setThinking(false);
  };
  const saveToVault = async () => {
    setSaving(true);
    setErr("");
    const a = await send("vault");
    if (a.data?.ok) {
      setSaved(`Saved in the vault: ${a.data.file}`);
      addEvent("REPORTS", `Saved to vault: ${a.data.file}`, "lime");
    } else setErr(a.why ?? "It couldn't be saved just now.");
    setSaving(false);
  };
  const file = (format: "md" | "html") => ofNet(`/api/reports/export?id=${def.id}&format=${format}${report?.days ? `&days=${report.days}` : ""}`);

  return (
    <div style={accentVar(def.accent)} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <button id="report-back" type="button" onClick={back} className="talk-back">
          ← <span>All reports</span>
        </button>
        {def.periods && (
          <span className="seg-row">
            <span className="studio-seg" role="group" aria-label="Period">
              {PERIODS.map((d) => (
                <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>
                  {d} days
                </button>
              ))}
            </span>
          </span>
        )}
      </div>
      <Panel>
        <div className="flex flex-col gap-4 p-4" style={loading && report ? { opacity: 0.55 } : undefined}>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="min-w-0 flex-1 text-[12.5px] leading-5 text-ink-dim">
              {def.tagline}
              {report && <span className="text-ink-faint"> · made {moment(report.generatedAt)}</span>}
            </p>
            {report && (
              <span className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={writeInsights} disabled={thinking} title="Claude reads this report and writes what it means, what to watch and what to do next" className={btn} style={{ color: "var(--page-accent, var(--ac-violet))" }}>
                  {thinking ? "Writing insights…" : report.insights ? "✦ Rewrite insights" : "✦ Insights"}
                </button>
                <a href={file("md")} className={btn}>↓ Markdown</a>
                <a href={file("html")} className={btn}>↓ HTML</a>
                <button type="button" onClick={saveToVault} disabled={saving} className={btn}>{saving ? "Saving…" : "Save to vault"}</button>
                <button type="button" onClick={() => void load()} disabled={loading} aria-label="Make it again" title="Make it again" className={btn}>↻</button>
              </span>
            )}
          </div>
          {err && (
            <p role="alert" className="rounded-lg border border-neon-rose/30 bg-neon-rose/10 px-3 py-2 text-[12px] text-neon-rose">
              {err}{" "}
              {!report && (
                <button type="button" onClick={() => void load()} className="cursor-pointer underline">
                  Try again
                </button>
              )}
            </p>
          )}
          {saved && <p role="status" className="text-[12px] text-ink-dim [overflow-wrap:anywhere]">{saved}</p>}
          {loading && !report && <p className="py-6 text-center text-[13px] text-ink-faint">Counting…</p>}
          {thinking && !report?.insights && <p className="text-[12px] text-ink-faint">Claude is reading this report. It takes about a minute.</p>}
          {report && <Told report={report} accent={def.accent} />}
        </div>
      </Panel>
    </div>
  );
}

function Told({ report, accent }: { report: ReportData; accent: Accent }) {
  const empty = report.charts.filter((c) => !c.bars.some((b) => b.value > 0));
  return (
    <>
      {report.insights && (
        <div className="flex flex-col gap-2 rounded-xl border p-3" style={{ borderColor: "color-mix(in srgb, var(--page-accent, var(--ac-violet)) 45%, transparent)" }}>
          <p className="panel-title">
            Insights <span className="font-normal text-ink-faint">· {report.insights.model} · {moment(report.insights.at)}</span>
          </p>
          <p className="text-[14px] font-semibold text-ink">{report.insights.headline}</p>
          <div className="grid gap-3 lg:grid-cols-3">
            {(
              [
                ["What it shows", report.insights.insights],
                ["Watch", report.insights.watch],
                ["Next steps", report.insights.next],
              ] as const
            ).map(([h, items]) =>
              items.length ? (
                <div key={h} className="flex flex-col gap-1">
                  <p className="text-[12px] font-semibold text-ink-dim">{h}</p>
                  {items.map((t, i) => (
                    <p key={i} className="text-[12px] leading-5 text-ink-dim">• {t}</p>
                  ))}
                </div>
              ) : null,
            )}
          </div>
        </div>
      )}

      {report.kpis.length > 0 && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {report.kpis.map((k) => (
            <GlowTile key={k.label} accent={k.accent ?? accent} label={k.label} value={k.value}>
              {k.hint && <span className="truncate text-[11px] text-ink-faint">{k.hint}</span>}
              {k.spark && k.spark.length > 1 && <Sparkline values={k.spark} />}
            </GlowTile>
          ))}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {report.charts
          .filter((c) => c.bars.some((b) => b.value > 0))
          .map((c) => {
            const kind = kindOf(c);
            const total = c.bars.reduce((n, b) => n + b.value, 0);
            return (
              <div key={c.title} className={`min-w-0 rounded-xl border border-line p-4 ${kind === "trend" ? "lg:col-span-2" : ""}`} style={{ background: "radial-gradient(420px 140px at 0% 0%, color-mix(in srgb, var(--page-accent, var(--ac-violet)) 7%, transparent), transparent 70%)" }}>
                <div className="mb-3 flex items-baseline justify-between gap-3">
                  <p className="panel-title">{c.title}</p>
                  {kind !== "columns" && total > 0 && (
                    <span className="font-mono text-[10px] text-ink-faint">
                      {kind === "trend" ? "total" : "sum"} {c.unit === "$" ? `$${total.toFixed(2)}` : Math.round(total).toLocaleString("en-US")}
                    </span>
                  )}
                </div>
                <ReportChartView kind={kind} bars={c.bars} unit={c.unit} />
              </div>
            );
          })}
      </div>

      {/* no chart of nothing (rule 340): named instead */}
      {empty.length > 0 && <p className="text-[12px] leading-5 text-ink-faint">Nothing counted yet for: {empty.map((c) => c.title).join(", ")}.</p>}

      {report.tables
        .filter((t) => t.rows.length)
        .map((t) => (
          <div key={t.title} className="overflow-x-auto rounded-xl border border-line p-3">
            <p className="panel-title mb-2">{t.title}</p>
            <table className="w-full text-left font-mono text-[11px]">
              <thead>
                <tr>
                  {t.columns.map((c) => (
                    <th key={c} className="border-b border-line px-2 py-1.5 text-[9.5px] uppercase tracking-[0.12em] text-ink-faint">{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {t.rows.map((row, ri) => (
                  <tr key={ri} className="hover:bg-white/[0.02]">
                    {row.map((cell, ci) => (
                      <td key={ci} className="border-b border-line/50 px-2 py-1.5 text-ink-dim">{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

      {report.notes.length > 0 && (
        <div className="flex flex-col gap-1.5 rounded-xl border border-line p-3">
          <p className="panel-title mb-1">Notes</p>
          {report.notes.map((n, i) => (
            <div key={i} className="text-[12px] leading-5 text-ink-dim">
              <Markdown>{`- ${n}`}</Markdown>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
