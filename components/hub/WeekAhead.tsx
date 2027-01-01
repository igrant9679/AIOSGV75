"use client";

import { ACCENTS, type Accent } from "@/lib/accents";
import { hourText } from "@/lib/hourWords";
import { nextUp, weekAhead, type RunWent, type Timed } from "@/lib/scheduleWeekRules";
import RingGauge from "../ui/RingGauge";

const clock = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const weekday = (ts: number) => new Date(ts).toLocaleDateString(undefined, { weekday: "short" });
const day = (ts: number) => `${weekday(ts)} ${new Date(ts).getDate()}`;
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();
/** the word behind a run whose time has been; green and red aren't told apart by everybody */
const WENT: Record<RunWent, { says: string; color?: string }> = {
  ran: { says: "✓" },
  failed: { says: "didn't work", color: ACCENTS.rose.base },
  running: { says: "at work now", color: ACCENTS.lime.base },
  waits: { says: "waits", color: ACCENTS.amber.base },
};

/** Rule 344: what runs by itself in the next seven days: one lane a day, midnight to midnight, a dot where something runs, its name under it. */
export default function WeekAhead<T extends Timed>({ list, now, accentOf, span, rel }: { list: T[]; now: number; accentOf: (s: T) => Accent; /** how far apart its runs are: what the ring goes round in */ span: (s: T) => number; rel: (ts: number, now: number) => string }) {
  const next = nextUp(list);
  if (!next) return <p className="p-4 text-[13px] text-ink-faint">Nothing is switched on, so nothing runs by itself.</p>;
  const days = weekAhead(list, now);
  const c = ACCENTS[accentOf(next)];
  return (
    <div className="week p-4">
      <div className="flex items-center gap-4">
        <RingGauge value={span(next) - Math.max(0, next.nextRun - now)} total={span(next)} color={c.base} size={64} label={rel(next.nextRun, now).replace("in ", "")} />
        <div className="min-w-0">
          <p className="break-words text-[17px] font-semibold leading-snug text-ink">{next.title}</p>
          <p className="text-[13px] text-ink-dim">
            {next.nextRun <= now ? "Due now" : `Next, ${rel(next.nextRun, now)}`} · {sameDay(next.nextRun, now) ? "today" : weekday(next.nextRun)} at {clock(next.nextRun)}
          </p>
        </div>
      </div>
      <div className="week-days" role="list" aria-label="The next seven days">
        <div className="week-hours" aria-hidden>
          {[0, 6, 12, 18].map((h) => (
            <span key={h} style={{ left: `${(h / 24) * 100}%` }}>{hourText(h)}</span>
          ))}
        </div>
        {days.map((d, i) => (
          <div key={d.start} className="week-row" role="listitem" data-empty={!d.runs.length && !d.hourly.length ? "" : undefined}>
            <span className={`week-day ${i ? "text-ink-faint" : "font-semibold text-ink"}`}>{i ? day(d.start) : "Today"}</span>
            <div className="week-lane" aria-hidden>
              {i === 0 && <span className="week-past" style={{ width: `${((now - d.start) / 86_400_000) * 100}%` }} />}
              {d.hourly.length > 0 && <span className="week-hourly" style={{ background: ACCENTS[accentOf(d.hourly[0])].base }} />}
              {d.runs.map((r) => (
                <span key={`${r.s.id}${r.at}`} className="week-dot" data-went={r.went} data-next={r.s.id === next.id && r.at === next.nextRun ? "" : undefined} title={`${clock(r.at)} · ${r.s.title}${r.went && r.went !== "ran" ? `: ${WENT[r.went].says}` : ""}`} style={{ left: `${r.part * 100}%`, color: (r.went && WENT[r.went].color) ?? ACCENTS[accentOf(r.s)].base }} />
              ))}
            </div>
            {(d.runs.length > 0 || d.hourly.length > 0) && (
              <p className="week-words">
                {d.hourly.map((s) => (
                  <span key={s.id}><b>Every hour</b> {s.title}</span>
                ))}
                {d.runs.map((r) => (
                  <span key={`${r.s.id}${r.at}`}><b>{clock(r.at)}</b> {r.s.title}{r.went && <i style={{ color: WENT[r.went].color }}> {WENT[r.went].says}</i>}</span>
                ))}
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
