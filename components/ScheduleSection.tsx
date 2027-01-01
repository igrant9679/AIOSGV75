"use client";

import Link from "next/link";
import { timeText } from "@/lib/hourWords";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { counted } from "@/lib/countWords";
import { ACCENTS, type Accent } from "@/lib/accents";
import Panel from "./ui/Panel";
import Nothing from "./ui/Nothing";
import RemoveButton from "./ui/RemoveButton";
import WeekAhead from "./hub/WeekAhead";
import StatusOrb from "./ui/StatusOrb";
import RingGauge from "./ui/RingGauge";
import { nextWords, otherClock, whenWords, type Freq, type ScheduleChange, type Timing } from "@/lib/scheduleChangeRules";
import ScheduleForm from "./hub/ScheduleForm";
import { atWorkText, lastRunFailed, lastRunText, runWaits, shownAgain, shownSchedules, type SchedulesAnswer, type ShownSchedules } from "@/lib/scheduleRules";

const accentVar = (a: Accent): CSSProperties => ({ "--page-accent": ACCENTS[a].base }) as CSSProperties;

const FREQ_MS: Record<"hourly" | "daily" | "weekdays" | "weekly", number> = {
  hourly: 3_600_000,
  daily: 86_400_000,
  // approximate: only used to size the "time until next run" ring
  weekdays: 86_400_000,
  weekly: 604_800_000,
};

/**
 * What runs by itself, and when: the week ahead, then each schedule, changed where it stands (rule 359), and each watcher (new ones: /missions). Shows the schedules that RUN:
 * this machine's when it is the master, otherwise the master's, read from it, and changes go there (rule 91).
 */

interface Schedule {
  id: string;
  title: string;
  prompt: string;
  strategy: string;
  agentIds: string[];
  freq: "hourly" | "daily" | "weekdays" | "weekly";
  time: string;
  weekday?: number;
  deliver: "vault" | "telegram";
  running?: { at: number; slot?: number };
  /** its text is longer than this page was given */
  cut?: boolean;
  owed?: { slot: number };
  enabled: boolean;
  nextRun: number;
  lastRun?: number;
  lastStatus?: string;
}

interface Watcher {
  id: string;
  name: string;
  type: string;
  enabled: boolean;
  lastFired?: number;
}

const FREQ_ACCENT: Record<Schedule["freq"], Accent> = { hourly: "cyan", daily: "lime", weekdays: "amber", weekly: "violet" };
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function rel(ts: number, now: number): string {
  const d = ts - now;
  if (d <= 0) return "due";
  if (d < 3_600_000) return `in ${Math.max(1, Math.round(d / 60_000))}m`;
  if (d < 86_400_000) return `in ${Math.round(d / 3_600_000)}h`;
  return `in ${Math.round(d / 86_400_000)}d`;
}

/** On, or not: green, or no colour at all. Red is for what went wrong (rule 359). */
const OnOff = ({ on }: { on: boolean }) =>
  on ? <StatusOrb accent="lime" pulsing={false} size={7} /> : <span aria-hidden className="inline-flex h-[7px] w-[7px] rounded-full border" style={{ borderColor: "var(--color-ink-faint)" }} />;

const CardButton = ({ says, of, press, disabled, id }: { says: string; of: string; press: () => void; disabled?: boolean; id?: string }) => (
  <button type="button" id={id} onClick={press} disabled={disabled} aria-label={`${says}: ${of}`} className="small-btn cursor-pointer rounded-md border border-line px-2 py-1 font-mono text-[10px] text-ink-dim transition-colors hover:bg-white/[0.06] disabled:cursor-default disabled:opacity-40">
    {says}
  </button>
);

export default function ScheduleSection() {
  const [view, setView] = useState<ShownSchedules<Schedule>>({ list: [], on: null, stored: [], note: null });
  /** looking at the schedules stored on this machine, which don't run while it isn't the master */
  const [storedView, setStoredView] = useState(false);
  const [err, setErr] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [watchers, setWatchers] = useState<Watcher[]>([]);
  const [now, setNow] = useState(0); // 0 until the page is in a browser: it was drawn on the day it was built (rule 337)
  const here = storedView && view.stored.length > 0;
  const schedules = here ? view.stored : view.list;
  const sendTo = here ? undefined : view.on?.host;
  /** whose time the cards and the form give, when it isn't the reader's own */
  const clock = otherClock(here ? view.storedZone : view.zone, now);

  const load = useCallback(async () => {
    try {
      const [s, w] = await Promise.all([fetch("/api/schedules"), fetch("/api/watchers")]);
      if (s.ok) {
        const answer = shownSchedules((await s.json()) as SchedulesAnswer<Schedule>);
        setView((was) => shownAgain(was, answer));
        setLoaded(true);
      }
      if (w.ok) setWatchers(((await w.json()) as { watchers: Watcher[] }).watchers ?? []);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    setNow(Date.now());
    load();
    const t = setInterval(load, 15_000);
    const clock = setInterval(() => setNow(Date.now()), 20_000);
    return () => {
      clearInterval(t);
      clearInterval(clock);
    };
  }, [load]);

  const patch = async (id: string, body: Record<string, unknown>) => {
    setSaved(null); // what it said of the next run may not hold any more
    try {
      const r = await fetch("/api/schedules", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...body, ...(sendTo ? { host: sendTo } : {}) }),
      });
      setErr(r.ok ? "" : (((await r.json().catch(() => ({}))) as { error?: string }).error ?? "That didn't work."));
    } catch (e) {
      setErr((e as Error).message);
    }
    load();
  };

  const remove = async (s: Schedule) => {
    const why = await fetch(`/api/schedules?id=${encodeURIComponent(s.id)}${sendTo ? `&host=${encodeURIComponent(sendTo)}` : ""}`, { method: "DELETE" }).then(
      async (r) => (r.ok ? "" : (((await r.json().catch(() => ({}))) as { error?: string }).error ?? "That didn't work.")),
      (e: Error) => e.message,
    );
    setErr(why);
    load();
  };

  /** rule 359: the one being changed, and how often it ran then: it stays in its place while somebody writes in it, whatever others change; and
   *  what came of the last change, said on its card for a minute */
  const [changing, setChanging] = useState<{ id: string; freq: Freq } | null>(null);
  const [saved, setSaved] = useState<{ id: string; says: string } | null>(null);
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(null), 60_000);
    return () => clearTimeout(t);
  }, [saved]);
  const change = async (s: Schedule, c: ScheduleChange): Promise<string | null> => {
    try {
      const r = await fetch("/api/schedules", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: s.id, change: c, ...(sendTo ? { host: sendTo } : {}) }) });
      const j = (await r.json().catch(() => ({}))) as { error?: string; nextRun?: number } & Partial<Timing>;
      if (!r.ok) return j.error ?? "That didn't work.";
      const timed = c.freq !== undefined || c.time !== undefined || c.weekday !== undefined;
      // as it stands there now, which somebody else may have had a hand in
      const is: Timing = { freq: j.freq ?? c.freq ?? s.freq, time: j.time ?? c.time ?? s.time, weekday: j.weekday ?? c.weekday ?? s.weekday };
      const when = `${whenWords(is)}${clock && is.freq !== "hourly" ? `, ${clock}` : ""}`;
      const next = s.enabled && !here && j.nextRun ? `, next ${nextWords(j.nextRun, Date.now())}${clock ? " in your time" : ""}` : "";
      setSaved({ id: s.id, says: timed ? `Saved. ${when}${next}.` : "Saved." });
      setChanging(null);
      await load();
      backTo(s.id); // it may stand in another group now
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  };

  /** the keyboard goes on where the form was opened */
  const backTo = (id: string) => void requestAnimationFrame(() => document.getElementById(`change-${id}`)?.focus());

  // a link names the one to change (Missions: /schedule#change-<id>); it opens once, when the list is here
  const wanted = loaded ? view.list : null;
  useEffect(() => {
    const id = /^#change-(.+)$/.exec(window.location.hash)?.[1];
    if (!id || !wanted) return;
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    const s = wanted.find((x) => x.id === id);
    if (!s) return;
    setChanging({ id, freq: s.freq });
    requestAnimationFrame(() => document.getElementById(`schedule-${id}`)?.scrollIntoView({ block: "center" }));
  }, [wanted]);

  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const saveRename = async () => {
    if (!renaming) return;
    const t = renaming.title.trim();
    setRenaming(null);
    if (t) await patch(renaming.id, { title: t });
  };

  const groups: { key: Schedule["freq"]; label: string; sub: string }[] = [
    { key: "hourly", label: "Hourly", sub: "every hour on the tick" },
    { key: "daily", label: "Daily · runs every day", sub: "fixed daily automation" },
    { key: "weekdays", label: "Weekdays · Mon–Fri", sub: "skips the weekend" },
    { key: "weekly", label: "Weekly", sub: "one day per week" },
  ];

  return (
    <div className="flex flex-col gap-4">
      {(view.note || err) && (
        <div role="status" className="flex flex-wrap items-start gap-3 rounded-xl border border-line px-4 py-3 text-[12px] leading-relaxed text-ink-dim">
          <span className="mt-1 shrink-0">
            <StatusOrb accent={err || view.error ? "rose" : here ? "amber" : "cyan"} pulsing={false} size={7} />
          </span>
          <span className="min-w-0 flex-1 basis-[80%] sm:basis-0">
            {here ? (
              <>
                {`${view.stored.length === 1 ? "This is the schedule" : `These are the ${view.stored.length} schedules`} stored on this machine. ${view.stored.length === 1 ? "It does" : "They do"} not run while this machine isn't the master${view.on ? ` (${view.on.label} is)` : ""}; `}
                <b className="font-semibold text-ink">Run now</b>
                {" starts one here, once."}
              </>
            ) : (
              view.note
            )}
            {err && <span className="block pt-1 text-neon-rose">{err}</span>}
          </span>
          {view.stored.length > 0 && (
            <button type="button" onClick={() => setStoredView((v) => !v)} className="ml-5 shrink-0 cursor-pointer rounded-md border border-line px-2 py-0.5 font-mono text-[11px] text-ink hover:border-line-bright sm:ml-0">
              {here ? (view.on ? `Back to ${view.on.label}'s list` : "Back") : "Show the ones stored here"}
            </button>
          )}
        </div>
      )}
      {/* rule 344: when something runs next, and the week, instead of four tiles that counted the schedules */}
      {now > 0 && loaded && !here && schedules.length > 0 && (
        <Panel title="The week ahead" right={<span className="font-mono text-[10px] text-ink-faint">{counted(schedules.filter((s) => s.enabled).length, "schedule")} on</span>}>
          <WeekAhead list={schedules} now={now} accentOf={(s) => FREQ_ACCENT[s.freq]} span={(s) => FREQ_MS[s.freq]} rel={rel} />
        </Panel>
      )}
      {clock && schedules.some((s) => s.freq !== "hourly") && (
        <p className="text-[12px] leading-5 text-ink-dim">The times on the cards are {clock}, where these run. The week ahead, and what runs next, are in your own time.</p>
      )}
      {loaded && !schedules.length && !view.note && (
        <Nothing of={{ icon: "clock", hue: "cyan" }} seed="no schedules" className="text-center text-[13px] text-ink-faint">
          Nothing runs by itself yet. Set one up on <Link href="/missions" className="underline">Missions</Link>, with “On a schedule”.
        </Nothing>
      )}

      {groups.map((g, gi) => {
        const list = schedules.filter((s) => (changing?.id === s.id ? changing.freq : s.freq) === g.key);
        if (list.length === 0) return null;
        const gc = ACCENTS[FREQ_ACCENT[g.key]];
        return (
          <div key={g.key} style={accentVar(FREQ_ACCENT[g.key])}>
          <Panel
            title={`${g.label}`}
            right={
              <span className="rounded-full px-2 py-0.5 font-mono text-[10px] font-bold" style={{ background: gc.soft, color: gc.base }}>
                {list.length}
              </span>
            }
            delay={0.14 + gi * 0.05}
          >
            <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
              {list.map((s) => {
                const c = ACCENTS[FREQ_ACCENT[s.freq]];
                const elapsed = FREQ_MS[s.freq] - Math.max(0, s.nextRun - now);
                return (
                  <div
                    key={s.id}
                    id={`schedule-${s.id}`}
                    className={`rounded-xl border border-line p-3 transition-colors hover:border-line-bright ${changing?.id === s.id ? "sm:col-span-full" : ""}`}
                    style={{
                      borderLeft: `3px solid ${c.base}`,
                      background: `radial-gradient(150px 70px at 100% 0%, ${c.soft}, transparent 75%)`,
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[11px]" style={{ color: c.base }}>
                        {s.freq === "hourly" ? "on the hour" : s.freq === "weekly" ? `${WEEKDAYS[s.weekday ?? 0]} ${timeText(s.time)}` : s.freq === "weekdays" ? `M–F ${timeText(s.time)}` : timeText(s.time)}
                      </span>
                      <span className="flex items-center gap-2">
                        {s.enabled && !here && (
                          <RingGauge value={elapsed} total={FREQ_MS[s.freq]} color={c.base} size={22} label="" />
                        )}
                        <OnOff on={s.enabled} />
                      </span>
                    </div>
                    {renaming?.id === s.id ? (
                      <form
                        className="pt-1"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void saveRename();
                        }}
                      >
                        <input
                          autoFocus
                          value={renaming.title}
                          maxLength={120}
                          aria-label="New name"
                          onChange={(e) => setRenaming({ id: s.id, title: e.target.value })}
                          onKeyDown={(e) => e.key === "Escape" && setRenaming(null)}
                          onBlur={() => void saveRename()}
                          className="w-full rounded-md border border-line bg-transparent px-1.5 py-0.5 text-sm font-semibold text-ink outline-none focus:border-ink-faint"
                        />
                      </form>
                    ) : (
                      <p className="group flex items-center gap-1.5 pt-1 text-sm font-semibold text-ink">
                        <span>{s.title}</span>
                        <button
                          onClick={() => setRenaming({ id: s.id, title: s.title })}
                          aria-label={`Rename ${s.title}`}
                          title="Rename"
                          className="cursor-pointer rounded px-1 text-[11px] font-normal text-ink-faint opacity-60 transition-opacity hover:opacity-100 group-hover:opacity-100"
                        >
                          ✎
                        </button>
                      </p>
                    )}
                    {changing?.id !== s.id && <p className="line-clamp-2 pt-0.5 text-[11px] leading-4 text-ink-faint">{s.prompt}</p>}
                    {atWorkText(s, now) ? (
                      <p className="pt-1 font-mono text-[10px] text-neon-lime">{atWorkText(s, now)}</p>
                    ) : runWaits(s) ? (
                      <p className="pt-1 font-mono text-[10px] text-neon-amber">{lastRunText(s, now)}</p>
                    ) : s.lastRun ? (
                      <p className={`pt-1 font-mono text-[10px] ${lastRunFailed(s) ? "text-neon-rose" : "text-ink-faint"}`}>last run: {lastRunText(s, now)}</p>
                    ) : null}
                    <p role="status" className={saved?.id === s.id && changing?.id !== s.id ? "pt-1 text-[12px] text-neon-lime" : "sr-only"}>{saved?.id === s.id && changing?.id !== s.id ? saved.says : ""}</p>
                    {changing?.id === s.id ? (
                      <ScheduleForm
                        s={s}
                        clock={clock}
                        save={(ch) => change(s, ch)}
                        close={() => {
                          setChanging(null);
                          backTo(s.id);
                        }}
                      />
                    ) : (
                      <div className="group flex flex-wrap items-center justify-between gap-2 pt-2">
                        <span className="font-mono text-[10px] text-ink-faint">
                          {s.deliver === "telegram" ? "to Telegram" : "to the vault"} · {!s.enabled ? "off" : here ? "not running here" : rel(s.nextRun, now)}
                        </span>
                        <span className="flex flex-wrap items-center gap-1">
                          <CardButton says="Run now" of={s.title} disabled={!!atWorkText(s, now)} press={() => void patch(s.id, { runNow: true })} />
                          <CardButton
                            id={`change-${s.id}`}
                            says="Change"
                            of={s.title}
                            press={() => {
                              setSaved(null);
                              setChanging({ id: s.id, freq: s.freq });
                            }}
                          />
                          <CardButton says={s.enabled ? "Switch off" : "Switch on"} of={s.title} press={() => void patch(s.id, { enabled: !s.enabled })} />
                          <RemoveButton what={`the schedule ${s.title}`} onRemove={() => remove(s)} />
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </Panel>
          </div>
        );
      })}

      {watchers.length > 0 && (
        <Panel title="Watchers · event-driven" right={<span className="font-mono text-[11px] text-ink-faint">{watchers.length}</span>} delay={0.3}>
          <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
            {watchers.map((w) => (
              <div key={w.id} className="rounded-xl border border-line bg-white/[0.02] p-3" style={{ borderLeft: `3px solid ${ACCENTS.amber.base}` }}>
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] text-neon-amber">{w.type}</span>
                  <OnOff on={w.enabled} />
                </div>
                <p className="pt-1 text-sm font-semibold text-ink">{w.name}</p>
                <p className="pt-2 font-mono text-[10px] text-ink-faint">{w.lastFired ? `last fired ${rel(w.lastFired, now).replace("in ", "")} ago` : "never fired"}</p>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {schedules.length > 0 && (
        <p className="text-[12px] leading-5 text-ink-faint">
          A new schedule is set up on <Link href="/missions" className="underline">Missions</Link>, with “On a schedule”. Watchers are too.
        </p>
      )}
    </div>
  );
}
