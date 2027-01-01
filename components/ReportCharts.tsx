"use client";

import { useId, useState, type CSSProperties, type ReactNode } from "react";
import { useWidth } from "./ui/useWidth";

/**
 * The report charts (lib/reports.ts ReportChart): one hue per chart (the report's accent, --page-accent), stepped by
 * strength, on the app's own surface and text tokens, so they hold in light and dark. Form follows the data's job:
 *   trend   — values over time: area wash + 2px line, ringed end dot, peak labelled, crosshair tooltip
 *   columns — an ordered cycle (hours, weekdays): rounded-cap columns, the peak in full accent (emphasis)
 *   share   — one whole split into parts: a tall segmented bar with shares printed on it, and a legend
 *   bars    — a ranking: horizontal bars, value at the tip, share of the total on hover
 * Text never takes the data colour; every mark has a hover tooltip; the table view and exports carry every value.
 */

export interface Bar {
  label: string;
  value: number;
}
export type ChartKind = "bars" | "trend" | "columns" | "share";

const ACC = "var(--page-accent, var(--ac-violet))";
const SURFACE = "var(--color-panel, #fff)";
const tint = (pct: number) => `color-mix(in srgb, ${ACC} ${pct}%, transparent)`;

const compact = (v: number, unit?: string) => {
  if (unit === "$") return `$${v.toFixed(2)}`;
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${Math.round(v / 1e3)}K`;
  return (Math.round(v * 10) / 10).toLocaleString("en-US");
};

/** Clean axis ticks: 0 and up to 4 round steps covering the max. */
function ticks(max: number): number[] {
  if (max <= 0) return [0];
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) out.push(Math.round(v * 100) / 100);
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}

function Tip({ left, top, children }: { left: string; top: string; children: ReactNode }) {
  return (
    <div
      className="pointer-events-none absolute z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-line px-2 py-1 text-[11px] shadow-lg"
      style={{ left, top, transform: "translate(-50%, calc(-100% - 10px))", background: SURFACE, color: "var(--color-ink)" }}
    >
      {children}
    </div>
  );
}

/** Values over time. Drawn at the width it has (rule 357): a picture made for 640 px and shrunk had labels of 5 px on a phone. */
export function TrendChart({ bars, unit }: { bars: Bar[]; unit?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const [ref, W] = useWidth<HTMLDivElement>();
  const max = Math.max(...bars.map((b) => b.value), 1);
  const tk = ticks(max);
  const H = Math.round(Math.min(260, Math.max(180, W * 0.28))), R = 16, T = 22, B = 26;
  const L = 10 + 6 * Math.max(3, ...tk.map((t) => compact(t, unit).length));
  const top = tk[tk.length - 1] || 1;
  const n = bars.length;
  const x = (i: number) => L + (n <= 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (n - 1));
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const line = bars.map((b, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(b.value).toFixed(1)}`).join(" ");
  const area = `${line} L${x(n - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`;
  const peak = bars.reduce((p, b, i) => (b.value > bars[p].value ? i : p), 0);
  const last = n - 1;
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.min(12, Math.floor((W - L - R) / 62)))));
  const gid = `g${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <div ref={ref} className="relative w-full" style={{ height: H }} onMouseLeave={() => setHover(null)}>
      {W > 0 && (
        <svg width={W} height={H} className="block" role="img" aria-label={`Trend: ${bars.map((b) => `${b.label} ${b.value}`).join(", ")}`}>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--page-accent, var(--ac-violet))" stopOpacity="0.28" />
              <stop offset="100%" stopColor="var(--page-accent, var(--ac-violet))" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {tk.map((t) => (
            <g key={t}>
              <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--color-line)" strokeWidth={1} />
              <text x={L - 6} y={y(t) + 3} textAnchor="end" fontSize={10} fill="var(--color-ink-faint)" style={{ fontVariantNumeric: "tabular-nums" }}>
                {compact(t, unit)}
              </text>
            </g>
          ))}
          <path d={area} fill={`url(#${gid})`} />
          <path d={line} fill="none" stroke={ACC} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {bars.map((b, i) =>
            i === last || (i % every === 0 && last - i >= every) ? (
              <text key={i} x={x(i)} y={H - 8} textAnchor={i === last && n > 1 ? "end" : i === 0 && n > 1 ? "start" : "middle"} fontSize={10} fill="var(--color-ink-faint)">
                {b.label}
              </text>
            ) : null,
          )}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={y(0)} stroke="var(--color-ink-faint)" strokeWidth={1} />}
          {[peak, last].filter((v, i, a) => a.indexOf(v) === i && bars[v]?.value > 0).map((i, k) => (
            <g key={i}>
              <circle cx={x(i)} cy={y(bars[i].value)} r={5} fill={ACC} stroke={SURFACE} strokeWidth={2} />
              {/* the last one's number only where the peak's leaves room for it */}
              {(k === 0 || x(last) - x(peak) > 76) && (
                <text x={Math.min(x(i), W - R - 4)} y={y(bars[i].value) - 10} textAnchor={x(i) > W - R - 30 ? "end" : "middle"} fontSize={11} fontWeight={600} fill="var(--color-ink)">
                  {compact(bars[i].value, unit)}
                  {i === peak && i !== last ? " peak" : ""}
                </text>
              )}
            </g>
          ))}
          {hover !== null && <circle cx={x(hover)} cy={y(bars[hover].value)} r={5} fill={ACC} stroke={SURFACE} strokeWidth={2} />}
          {bars.map((_, i) => (
            <rect key={i} x={x(i) - (W - L - R) / Math.max(1, n - 1) / 2} y={T} width={(W - L - R) / Math.max(1, n - 1)} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(i)} />
          ))}
        </svg>
      )}
      {hover !== null && W > 0 && (
        <Tip left={`${Math.min(Math.max(x(hover), 64), Math.max(64, W - 64))}px`} top={`${y(bars[hover].value)}px`}>
          <b>{bars[hover].label}</b> · {compact(bars[hover].value, unit)}
        </Tip>
      )}
    </div>
  );
}

/** An ordered cycle (hours of the day, weekdays): columns, the peak emphasised. */
export function ColumnChart({ bars, unit }: { bars: Bar[]; unit?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(...bars.map((b) => b.value), 1);
  const total = bars.reduce((s, b) => s + b.value, 0) || 1;
  const peak = bars.reduce((p, b, i) => (b.value > bars[p].value ? i : p), 0);
  const every = bars.length > 12 ? 3 : 1;
  return (
    <div className="relative" onMouseLeave={() => setHover(null)}>
      <div className="flex h-44 items-end gap-[2px] pt-5">
        {bars.map((b, i) => {
          const h = b.value ? Math.max(3, (b.value / max) * 100) : 0;
          return (
            <div key={i} className="relative flex h-full flex-1 items-end justify-center" onMouseEnter={() => setHover(i)}>
              {i === peak && b.value > 0 && (
                <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[11px] font-semibold text-ink" style={{ bottom: `calc(${h}% + 3px)` }}>
                  {compact(b.value, unit)}
                </span>
              )}
              <div
                className="w-full max-w-[24px] rounded-t-[4px] transition-[height,background] duration-500"
                style={{ height: `${h}%`, background: i === peak ? ACC : hover === i ? tint(75) : tint(38) }}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex gap-[2px] border-t border-line pt-1">
        {bars.map((b, i) => (
          <span key={i} className="flex-1 text-center font-mono text-[9px] text-ink-faint">
            {i % every === 0 ? b.label.replace(":00", "") : ""}
          </span>
        ))}
      </div>
      {hover !== null && (
        <div className="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2 rounded-md border border-line px-2 py-1 text-[11px] shadow-lg" style={{ background: SURFACE }}>
          <b>{bars[hover].label}</b> · {compact(bars[hover].value, unit)} · {Math.round((bars[hover].value / total) * 100)}%
        </div>
      )}
    </div>
  );
}

/** One whole split into parts: a tall segmented bar (largest first, a tail folded into Other) and a legend. */
export function ShareBar({ bars, unit }: { bars: Bar[]; unit?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const sorted = [...bars].filter((b) => b.value > 0).sort((a, b) => b.value - a.value);
  const parts = sorted.length > 6 ? [...sorted.slice(0, 5), { label: "Other", value: sorted.slice(5).reduce((s, b) => s + b.value, 0) }] : sorted;
  const total = parts.reduce((s, b) => s + b.value, 0) || 1;
  const steps = [100, 72, 52, 38, 27, 18];
  const ink = (i: number): CSSProperties => ({ color: i < 2 ? "#fff" : "var(--color-ink)" });
  return (
    <div className="flex flex-col gap-3">
      <div className="flex h-7 w-full gap-[2px]" onMouseLeave={() => setHover(null)}>
        {parts.map((p, i) => {
          const share = p.value / total;
          return (
            <div
              key={p.label}
              onMouseEnter={() => setHover(i)}
              title={`${p.label}: ${compact(p.value, unit)} (${Math.round(share * 100)}%)`}
              className="flex min-w-[3px] items-center overflow-visible rounded-[4px] px-2 text-[11px] font-semibold transition-opacity"
              style={{ width: `${share * 100}%`, background: tint(steps[i]), opacity: hover === null || hover === i ? 1 : 0.55, ...ink(i) }}
            >
              {share >= 0.09 ? `${Math.round(share * 100)}%` : ""}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        {parts.map((p, i) => (
          <span key={p.label} className="flex items-center gap-1.5 text-[11px] text-ink-dim" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: tint(steps[i]) }} />
            {p.label}
            <span className="text-ink-faint">{compact(p.value, unit)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** A ranking: horizontal bars, largest first as given, value at the tip, share on hover. */
export function RankBars({ bars, unit }: { bars: Bar[]; unit?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(...bars.map((b) => b.value), 1);
  const total = bars.reduce((s, b) => s + b.value, 0) || 1;
  return (
    <div className="flex flex-col gap-[6px]" onMouseLeave={() => setHover(null)}>
      {bars.map((b, i) => (
        <div key={i} className="group flex items-center gap-2" onMouseEnter={() => setHover(i)} title={`${b.label}: ${compact(b.value, unit)} · ${Math.round((b.value / total) * 100)}% of the total`}>
          <span className="w-5 shrink-0 text-right font-mono text-[10px] text-ink-faint">{i + 1}</span>
          <span className="w-28 shrink-0 truncate text-[11px] text-ink-dim sm:w-32" title={b.label}>
            {b.label}
          </span>
          <div className="relative h-[14px] flex-1">
            <div
              className="h-full rounded-r-[4px] transition-[width] duration-700 ease-out"
              style={{ width: `${Math.max(1.5, (b.value / max) * 100)}%`, background: i === 0 || hover === i ? ACC : tint(hover === null ? 62 : 40) }}
            />
          </div>
          <span className="w-14 shrink-0 text-right text-[11px] font-semibold text-ink sm:w-20" style={{ fontVariantNumeric: "tabular-nums" }}>
            {compact(b.value, unit)}
            {hover === i && <span className="ml-1 font-normal text-ink-faint max-sm:hidden">{Math.round((b.value / total) * 100)}%</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

/** A 12-to-30 point sparkline for a stat tile: the de-emphasised line, the last point in the accent. */
export function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const W = 120, H = 28;
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => [(i * (W - 6)) / (values.length - 1) + 3, H - 3 - (v / max) * (H - 6)]);
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-7 w-full" aria-hidden>
      <path d={`${d} L${lx},${H} L3,${H} Z`} fill={tint(12)} />
      <path d={d} fill="none" stroke={tint(70)} strokeWidth={1.5} strokeLinejoin="round" />
      <circle cx={lx} cy={ly} r={3} fill={ACC} stroke={SURFACE} strokeWidth={1.5} />
    </svg>
  );
}

export function ReportChartView({ kind, bars, unit }: { kind?: ChartKind; bars: Bar[]; unit?: string }) {
  if (kind === "trend") return <TrendChart bars={bars} unit={unit} />;
  if (kind === "columns") return <ColumnChart bars={bars} unit={unit} />;
  if (kind === "share") return <ShareBar bars={bars} unit={unit} />;
  return <RankBars bars={bars} unit={unit} />;
}
