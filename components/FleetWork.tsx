"use client";

import { useEffect, useMemo, useState, type CSSProperties, type KeyboardEvent } from "react";
import { untilAnswered } from "@/lib/askFor";
import { counted } from "@/lib/countWords";
import { hourText } from "@/lib/hourWords";
import { againstUsual, axisSteps, change, NO_PROJECT, timeWords, type FleetWork as Work } from "@/lib/workHoursRules";
import Panel from "./ui/Panel";
import PhoneFold from "./ui/PhoneFold";

/**
 * What the fleet did (rule 331): today on a clock of 24 hours, each day by machine, which projects it went to and at
 * which hours of the week. From every machine's session record, so it counts the work of sessions wherever they ran, and
 * a machine that is off counts with what it did before. Stands on Reports, the Overview and Analytics.
 */
type Measure = "minutes" | "prompts";
const PERIODS = [7, 30, 90] as const;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MOST_BARS = 8;
const colour = (i: number) => `var(--m${i + 1})`;
const num = (n: number) => Math.round(n).toLocaleString("en-US");
const sum = (l: number[]) => l.reduce((a, b) => a + b, 0);
const noon = (day: string) => new Date(`${day}T12:00:00`);
const dated = (day: string, o: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }) => noon(day).toLocaleDateString("en-US", o);
const many = (n: number, one: string) => counted(n, one, undefined, num);
const say = (v: number, m: Measure) => (m === "minutes" ? timeWords(v) : many(v, "prompt"));

/** The answer for a period; the last one stands, paler, while another is fetched. */
function useWork(days: number) {
  const [v, setV] = useState<Work | "older" | null>(null);
  const [waits, setWaits] = useState(false);
  useEffect(() => {
    let live = true;
    setWaits(true);
    const ask = async (): Promise<boolean> => {
      const r = await fetch(`/api/session-index?work=${days}`).catch(() => null);
      const j = r?.ok ? ((await r.json().catch(() => null)) as { work?: Work } | null) : null;
      if (!live) return true;
      if (!j) return false;
      setV(j.work ?? "older"); // a network whose machines don't have this yet answers with something else
      setWaits(false);
      return true;
    };
    const stop = untilAnswered(ask);
    const t = setInterval(() => document.visibilityState === "visible" && void ask(), 5 * 60_000);
    return () => {
      live = false;
      stop();
      clearInterval(t);
    };
  }, [days]);
  return { v, waits };
}

export default function FleetWork({ delay = 0 }: { delay?: number }) {
  const [days, setDays] = useState<number>(30);
  const [picked, setM] = useState<Measure | null>(null);
  const { v, waits } = useWork(days);
  // before any machine has counted its hours there are only prompts to show
  const m: Measure = picked ?? (v && v !== "older" && !v.total.minutes && v.total.prompts ? "prompts" : "minutes");
  return (
    <Panel title="What the fleet did" delay={delay}>
      <div className="fleet-work" data-waits={waits && v ? "1" : undefined}>
        <div className="fw-pick">
          <span className="studio-seg" role="group" aria-label="Period">
            {PERIODS.map((d) => (
              <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>
                {d} days
              </button>
            ))}
          </span>
          <span className="studio-seg" role="group" aria-label="What is counted">
            <button type="button" aria-pressed={m === "minutes"} onClick={() => setM("minutes")}>
              Time at work
            </button>
            <button type="button" aria-pressed={m === "prompts"} onClick={() => setM("prompts")}>
              Prompts
            </button>
          </span>
        </div>
        {!v ? (
          <p className="fw-sub fw-wait">Reading every machine&apos;s session record…</p>
        ) : v === "older" ? (
          <p className="fw-sub">These machines can&apos;t say this yet. It comes with their next update.</p>
        ) : !v.machines.length ? (
          <p className="fw-sub">No machine has kept a session yet. The first ones show here a few minutes after they ran.</p>
        ) : (
          <Body v={v} m={m} />
        )}
      </div>
    </Panel>
  );
}

function Body({ v, m }: { v: Work; m: Measure }) {
  return (
    <>
      <div className="fw-top">
        <Today v={v} m={m} />
        <Days v={v} m={m} />
      </div>
      <div className="fw-half">
        <Projects v={v} m={m} />
        <When v={v} m={m} />
      </div>
      <details>
        <summary className="fw-sub cursor-pointer">The numbers, and how they are counted</summary>
        <div className="mt-2 flex flex-col gap-3">
          <p className="fw-sub">
            Time at work is how long each session was busy, added up: two sessions side by side for an hour are two hours. A wait for you, and a single step beyond ten minutes, don&apos;t count. Only Claude, Codex and GLM sessions tell their time; of the
            others the prompts are counted. A short run is one question without a project that a program asked, such as sorting your mail or answering in the Hub.
            {v.unmeasured > 0 && ` ${many(v.unmeasured, "session")} of these days ${v.unmeasured === 1 ? "has" : "have"} no time: a machine counts its own once it runs this version and is on.`}
          </p>
          <Numbers v={v} m={m} />
        </div>
      </details>
    </>
  );
}

// ─── today ───

/** Part of a ring: from hour `i`, between two distances from the middle. */
function wedge(i: number, from: number, to: number): string {
  const a = (i * 15 - 90 + 1.2) * (Math.PI / 180);
  const b = ((i + 1) * 15 - 90 - 1.2) * (Math.PI / 180);
  const p = (r: number, t: number) => `${(100 + r * Math.cos(t)).toFixed(2)} ${(100 + r * Math.sin(t)).toFixed(2)}`;
  return `M${p(from, a)} A${from} ${from} 0 0 1 ${p(from, b)} L${p(to, b)} A${to} ${to} 0 0 0 ${p(to, a)} Z`;
}

function Hero({ value, m }: { value: number; m: Measure }) {
  const parts = m === "minutes" ? timeWords(value).split(" ") : [num(value)];
  return (
    <span className="fw-hero">
      {parts.map((p, i) => (i % 2 ? <small key={i}>{p}</small> : <span key={i}>{p}</span>))}
    </span>
  );
}

function Today({ v, m }: { v: Work; m: Measure }) {
  const [on, setOn] = useState<number | null>(null);
  const t = v.today;
  const hours = t.hours[m];
  const most = Math.max(m === "minutes" ? 60 : 1, ...hours);
  const now = new Date().getHours();
  const IN = 60;
  const OUT = 90;
  return (
    <div className="fw-today">
      <div className="fw-clock">
        <svg viewBox="-16 -16 232 232" role="img" aria-label={`Today by the hour: ${hours.map((n, h) => (n ? `${hourText(h)} ${say(n, m)}` : "")).filter(Boolean).join(", ") || "nothing yet"}`} onPointerLeave={() => setOn(null)}>
          {hours.map((n, h) => (
            <g key={h} onPointerEnter={() => setOn(h)} onClick={() => setOn(h)}>
              <path d={wedge(h, IN, OUT)} style={{ fill: h > now ? "color-mix(in srgb, var(--tone-line) 55%, transparent)" : "var(--tone-line)" }} />
              {n > 0 && <path d={wedge(h, IN, IN + Math.max(3, (n / most) * (OUT - IN)))} style={{ fill: on === h ? "var(--color-ink)" : "var(--one)" }} />}
            </g>
          ))}
          <circle cx={100 + 95.5 * Math.cos(((now + 0.5) * 15 - 90) * (Math.PI / 180))} cy={100 + 95.5 * Math.sin(((now + 0.5) * 15 - 90) * (Math.PI / 180))} r={2.4} style={{ fill: "var(--one)" }} />
          {[0, 3, 6, 9, 12, 15, 18, 21].map((h) => {
            const a = (h * 15 - 90) * (Math.PI / 180);
            return (
              <text key={h} x={100 + 105 * Math.cos(a)} y={100 + 105 * Math.sin(a) + 3} textAnchor="middle" fontSize={9} style={{ fill: "var(--color-ink-faint)" }}>
                {h % 12 || 12}
                {h % 12 === 0 && <tspan fontSize={7}>{h ? " PM" : " AM"}</tspan>}
              </text>
            );
          })}
        </svg>
        <div className="fw-clock-in">
          <Hero value={on === null ? t[m] : hours[on]} m={m} />
          <span className="fw-sub">{on === null ? (m === "minutes" ? "at work today" : t.prompts === 1 ? "prompt today" : "prompts today") : hourText(on)}</span>
        </div>
      </div>
      {t.usual && againstUsual(t[m], t.usual[m]) && <p className="fw-sub">{againstUsual(t[m], t.usual[m]).replace(/^./, (c) => c.toUpperCase())}</p>}
      <div className="fw-facts">
        {(
          [
            ...(m === "minutes" ? [[num(t.prompts), t.prompts === 1 ? "prompt" : "prompts"]] : v.total.minutes ? [[timeWords(t.minutes), "at work"]] : []),
            [num(t.sessions), t.sessions === 1 ? "session" : "sessions"],
            [num(t.projects), t.projects === 1 ? "project" : "projects"],
            [num(t.machines), t.machines === 1 ? "machine" : "machines"],
          ] as [string, string][]
        ).map(([n, w]) => (
          <div key={w}>
            <b>{n}</b>
            <span>{w}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── each day ───

function columnName(c: Work["columns"][number], long = false): string {
  if (c.days === 1) return dated(c.from, long ? { weekday: "long", month: "short", day: "numeric" } : undefined);
  const end = noon(c.from);
  end.setDate(end.getDate() + c.days - 1);
  return long ? `${dated(c.from)} to ${end.toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : dated(c.from);
}

function Days({ v, m }: { v: Work; m: Measure }) {
  const [at, setAt] = useState<number | null>(null);
  const [lit, setLit] = useState<number | null>(null);
  const n = v.columns.length;
  const totals = useMemo(() => v.columns.map((_, i) => v.machines.reduce((s, x) => s + x[m][i], 0)), [v, m]);
  const steps = axisSteps(Math.max(...totals), m === "minutes");
  const top = steps[steps.length - 1] || 1;
  const every = n <= 7 ? 1 : Math.ceil(n / 6);
  const span = v.columns[0]?.days === 7 ? `${n} weeks` : `${n} days`;
  const before = v.before ? change(v.total[m], v.before[m]) : "";
  const used = v.machines.map((x, i) => ({ x, i })).filter(({ x }) => sum(x[m]) > 0);
  const keys = (e: KeyboardEvent) => {
    const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!d) return;
    e.preventDefault();
    setAt((a) => Math.min(n - 1, Math.max(0, (a ?? n) + d)));
  };
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div>
        <p className="fw-title">
          {say(v.total[m], m)} in {span}
          {before && `, ${before} the ${span.split(" ")[0]} before`}
        </p>
        <p className="fw-sub">
          {m === "minutes" ? `${many(v.total.prompts, "prompt")} · ` : v.total.minutes ? `${timeWords(v.total.minutes)} at work · ` : ""}
          {many(v.total.sessions, "session")}
          {v.total.short > 0 && ` and ${many(v.total.short, "short run")}`} · {many(v.total.projects, "project")}
          {m === "minutes" && v.unmeasured > 0 && ` · ${many(v.unmeasured, "session")} without a time`}
        </p>
      </div>
      {used.length > 1 && (
        <div className="fw-key" onPointerLeave={() => setLit(null)}>
          {used.map(({ x, i }) => (
            <button key={x.name} type="button" aria-pressed={lit === i} onPointerEnter={() => setLit(i)} onFocus={() => setLit(i)} onBlur={() => setLit(null)}>
              <i style={{ background: colour(i) }} />
              {x.name}
            </button>
          ))}
        </div>
      )}
      <div className="mt-2">
        <div className="fw-plot" tabIndex={0} role="group" aria-label={`${m === "minutes" ? "Time at work" : "Prompts"} per ${v.columns[0]?.days === 7 ? "week" : "day"} and machine. Arrow keys go from one to the next.`} onKeyDown={keys} onBlur={() => setAt(null)} onPointerLeave={() => setAt(null)}>
          {steps.map((s) => (
            <div key={s} className="fw-step" style={{ bottom: `${(s / top) * 100}%` }}>
              <span>{m === "minutes" ? (top < 60 ? `${s} min` : `${num2(s / 60)} h`) : num(s)}</span>
            </div>
          ))}
          <div className="fw-cols">
            {v.columns.map((c, i) => (
              <div key={c.from} className="fw-col" data-lit={at === i ? "1" : undefined} onPointerEnter={() => setAt(i)} onClick={() => setAt(i)}>
                {v.machines.map((x, k) => (x[m][i] > 0 ? <div key={x.name} className="fw-part" data-dim={lit !== null && lit !== k ? "1" : undefined} style={{ height: `${(x[m][i] / top) * 100}%`, background: colour(k), animationDelay: `${Math.min(i, 30) * 12}ms` }} /> : null))}
              </div>
            ))}
          </div>
          {at !== null && v.columns[at] && (
            <div className="fw-tip" role="status" style={at < n / 2 ? { left: `min(calc(${((at + 1) / n) * 100}% + 6px), calc(100% - 11rem))` } : { right: `min(calc(${((n - at) / n) * 100}% + 6px), calc(100% - 11rem))` }}>
              <p className="text-ink-dim">{columnName(v.columns[at], true)}</p>
              <p className="font-semibold text-ink">{totals[at] ? say(totals[at], m) : "Nothing"}</p>
              {v.machines.map((x, k) =>
                x[m][at] > 0 ? (
                  <p key={x.name} className="fw-tip-row">
                    <i style={{ background: colour(k) }} />
                    <b>{m === "minutes" ? timeWords(x[m][at]) : num(x[m][at])}</b>
                    <span>{x.name}</span>
                  </p>
                ) : null,
              )}
            </div>
          )}
        </div>
        <div className="fw-days" aria-hidden>
          {v.columns.map((c, i) =>
            (n - 1 - i) % every === 0 ? (
              <span key={c.from} style={{ left: `${((i + 0.5) / n) * 100}%` }}>
                {c.days === 1 && i === n - 1 ? "Today" : n <= 7 ? dated(c.from, { weekday: "short" }) : columnName(c)}
              </span>
            ) : null,
          )}
        </div>
      </div>
    </div>
  );
}
const num2 = (n: number) => (Math.round(n * 100) / 100).toLocaleString("en-US");

// ─── where it went, and when ───

function Projects({ v, m }: { v: Work; m: Measure }) {
  const all = v.projects.filter((p) => p[m] > 0).sort((a, b) => Number(a.name === NO_PROJECT) - Number(b.name === NO_PROJECT) || b[m] - a[m]);
  const shown = all.slice(0, MOST_BARS);
  const most = Math.max(1, ...all.map((p) => p[m]));
  const rest = all.slice(MOST_BARS);
  return (
    <PhoneFold title="Where it went" says={shown.slice(0, 3).map((p) => `${p.name} ${say(p[m], m)}`).join(", ") || "Nothing counted"} className="min-w-0">
      <div className="flex min-w-0 flex-col gap-3">
        <p className="fw-title max-sm:hidden">Where it went</p>
        {!all.length && <p className="fw-sub">Nothing counted in these days.</p>}
        <div className="fw-bars">
          {shown.map((p) => (
            <div key={p.name} className="line" title={`${p.name}: ${timeWords(p.minutes)} at work, ${many(p.prompts, "prompt")}, ${many(p.sessions, "session")}`}>
              <span className="n">{p.name}</span>
              <span className="t">
                <i style={{ width: `${(p[m] / most) * 100}%`, ...(p.name === NO_PROJECT ? { background: "var(--color-ink-faint)" } : {}) }} />
              </span>
              <span className="v">{m === "minutes" ? timeWords(p[m]) : num(p[m])}</span>
            </div>
          ))}
        </div>
        {rest.length > 0 && (
          <p className="fw-sub">
            And {say(sum(rest.map((p) => p[m])), m)} in {rest.length} more.
          </p>
        )}
      </div>
    </PhoneFold>
  );
}
function When({ v, m }: { v: Work; m: Measure }) {
  const [on, setOn] = useState<[number, number] | null>(null);
  const cells = v.when[m];
  const most = Math.max(1, ...cells.flat());
  const peak = cells.flatMap((r, d) => r.map((n, h) => ({ n, d, h }))).reduce((a, b) => (b.n > a.n ? b : a));
  const spot = on ? { d: on[0], h: on[1], n: cells[on[0]][on[1]] } : peak;
  return (
    <PhoneFold title="When it happened" says={peak.n ? `Busiest: ${WEEKDAYS[peak.d]} at ${hourText(peak.h)}` : "Nothing counted"} className="min-w-0">
      <div className="flex min-w-0 flex-col gap-3">
        <p className="fw-title max-sm:hidden">When it happened</p>
        <div className="fw-when" onPointerLeave={() => setOn(null)} role="img" aria-label={peak.n ? `Busiest: ${WEEKDAYS[peak.d]} at ${hourText(peak.h)}, ${say(peak.n, m)}` : "Nothing counted in these days"}>
          {cells.map((r, d) => (
            <Cells key={d} day={WEEKDAYS[d].slice(0, 3)} row={r} most={most} pick={(h) => setOn([d, h])} />
          ))}
          <span />
          {[0, 6, 12, 18].map((h) => (
            <span key={h} className="h">
              {h === 12 ? "Noon" : hourText(h)}
            </span>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <p className="fw-sub">
            {spot.n ? (
              <>
                {!on && "Busiest: "}
                {WEEKDAYS[spot.d]} at {hourText(spot.h)}, <b className="text-ink">{say(spot.n, m)}</b>
              </>
            ) : on ? (
              `${WEEKDAYS[spot.d]} at ${hourText(spot.h)}, nothing`
            ) : (
              "Nothing counted in these days."
            )}
          </p>
          <span className="fw-scale" aria-hidden>
            less
            {[14, 36, 57, 79, 100].map((p) => (
              <i key={p} style={{ "--v": p } as CSSProperties} />
            ))}
            more
          </span>
        </div>
      </div>
    </PhoneFold>
  );
}
function Cells({ day, row, most, pick }: { day: string; row: number[]; most: number; pick: (h: number) => void }) {
  return (
    <>
      <span>{day}</span>
      {row.map((n, h) => (
        <i key={h} data-on={n > 0 ? "1" : undefined} style={{ "--v": Math.round(14 + (n / most) * 86) } as CSSProperties} onPointerEnter={() => pick(h)} onClick={() => pick(h)} />
      ))}
    </>
  );
}

function Numbers({ v, m }: { v: Work; m: Measure }) {
  const used = v.machines.filter((x) => sum(x[m]) > 0);
  const cell = (n: number) => (n ? (m === "minutes" ? timeWords(n) : num(n)) : "");
  return (
    <div className="overflow-x-auto">
      <table className="fw-table">
        <thead>
          <tr>
            <th>{v.columns[0]?.days === 7 ? "Week from" : "Day"}</th>
            {used.map((x) => (
              <th key={x.name}>{x.name}</th>
            ))}
            <th>Together</th>
          </tr>
        </thead>
        <tbody>
          {v.columns.map((c, i) => ({ c, i })).reverse().map(({ c, i }) => (
            <tr key={c.from}>
              <td>{columnName(c)}</td>
              {used.map((x) => (
                <td key={x.name}>{cell(x[m][i])}</td>
              ))}
              <td className="font-semibold">{cell(sum(used.map((x) => x[m][i])))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
