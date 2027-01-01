"use client";

import { useEffect, useMemo, useState } from "react";
import Panel from "../ui/Panel";
import EmptyState from "../ui/EmptyState";
import type { SessionSummary } from "@/lib/sessions";
import type { LiveSession } from "@/lib/sessionLive";
import type { EventsView, NeedsItem, SessionEvent } from "@/lib/sessionEvents";
import { ASK_LABEL, type NextStep } from "@/lib/needsYouRules";
import { BANDS, WINDOWS, bandOf, inWindow, tuck, type BandId } from "@/lib/sessionBands";
import { isShort } from "@/lib/workHoursRules";
import { launchSurface } from "@/lib/launchSurface";
import { PREFILL_MAX } from "@/lib/cardRules";
import { useHub, SourcePill, ViaTag, StatusDot, HubError, IndexingNote, ago, fmtTokens, timesTitle } from "./common";
import { SessionDetail, useSessionJobs } from "./SessionPanel";
import { useParts } from "./useParts";
import { FleetSearch, useSessionFilter } from "./ProjectTools";

const WINDOW_KEY = "mc-sessions-window";

interface Row {
  s: SessionSummary;
  live?: LiveSession;
  need?: NeedsItem;
  running: boolean;
  needsYou: boolean;
  band: BandId;
  /** finished, and the reply offered a next step (never a wait) */
  next?: NextStep;
}

/** A session the live feed knows about but the session index hasn't caught up with yet. */
function stubFromLive(l: LiveSession): SessionSummary {
  return {
    key: l.key,
    id: l.key.slice(l.key.indexOf(":") + 1),
    tool: l.tool,
    title: l.title,
    cwd: l.cwd,
    project: l.project,
    host: l.host,
    startedAt: l.since ?? l.lastActivity,
    updatedAt: l.lastActivity,
    userTurns: 0,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    status: l.status,
  };
}

/**
 * Sessions: every conversation on every machine in this network, newest first, in time bands: what needs you, what
 * is running now, then what ran within the last 1, 4, 8, 12 and 24 hours, then days (the owner, 2026-12-02). Click
 * one to open its full thread and reply to it on whichever machine it lives (SessionDetail, as on Projects).
 */
export default function SessionsSection() {
  const { hub, error, reload } = useHub(30_000);
  const { jobs, reloadJobs } = useSessionJobs();
  const sf = useSessionFilter(hub);
  const [win, setWin] = useState("24h");
  const [q, setQ] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<BandId>>(new Set());
  /** the bands whose short runs are shown (rule 333) */
  const [shortOpen, setShortOpen] = useState<Set<BandId>>(new Set());
  const [live, setLive] = useState<LiveSession[]>([]);
  const [needs, setNeeds] = useState<NeedsItem[]>([]);
  const [suggestions, setSuggestions] = useState<SessionEvent[]>([]);
  // a "Suggested next" clicked (or ?prompt= from the Board): the reply box starts with it
  const [prefill, setPrefill] = useState<{ key: string; text: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    try {
      const w = localStorage.getItem(WINDOW_KEY);
      if (w && WINDOWS.some((x) => x.id === w)) setWin(w);
    } catch {
      /* private window */
    }
    // /sessions?session=<key>: open that session
    const k = new URLSearchParams(window.location.search).get("session");
    if (k) {
      setOpenKey(k);
      setWin("all");
      const pr = new URLSearchParams(window.location.search).get("prompt");
      if (pr) setPrefill({ key: k, text: pr.slice(0, PREFILL_MAX) });
    }
  }, []);
  const pickWindow = (id: string) => {
    setWin(id);
    try {
      localStorage.setItem(WINDOW_KEY, id);
    } catch {
      /* private window */
    }
  };

  // what every open session is doing (fresh to the second on the LAN) and what waits on you
  const askLive = useParts<{ live?: LiveSession[] }>("/api/hub/live", "live sessions");
  const askEvents = useParts<Partial<EventsView>>("/api/hub/events", "session alerts");
  useEffect(() => {
    let on = true;
    const load = () => {
      askLive()
        .then((v) => on && v.live && setLive(v.live))
        .catch(() => {});
      askEvents()
        // "long" needs are long runs that finished (worth a look), not waits
        .then((v) => {
          if (!on || !v.needs) return;
          setNeeds(v.needs.filter((n) => n.reason === "waiting"));
          setSuggestions(v.suggestions ?? []);
        })
        .catch(() => {});
      setNow(Date.now());
    };
    load();
    const t = setInterval(load, 10_000);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [askLive, askEvents]);

  const label = (host: string) => (host === hub?.host ? "this machine" : (hub?.machines.find((m) => m.host === host)?.label ?? host));

  const rows = useMemo<Row[]>(() => {
    const liveBy = new Map(live.map((l) => [`${l.host}|${l.key}`, l]));
    const needBy = new Map(needs.map((n) => [`${n.host}|${n.key}`, n]));
    const nextBy = new Map(suggestions.map((e) => [`${e.host}|${e.key}`, e]));
    const all = (hub?.sessions ?? []).filter((s) => !s.indexing && !s.hidden);
    const seen = new Set(all.map((s) => `${s.host}|${s.key}`));
    // open sessions the index hasn't picked up yet still belong in "Running now"
    for (const l of live) if (!seen.has(`${l.host}|${l.key}`) && (l.status === "running" || l.status === "waiting")) all.push(stubFromLive(l));
    const needle = q.trim().toLowerCase();
    return sf
      .apply(all)
      .map((s) => {
        const k = `${s.host}|${s.key}`;
        const l = liveBy.get(k);
        const need = needBy.get(k);
        const running = l ? l.status === "running" || l.status === "waiting" : s.status === "running" || s.status === "waiting";
        const needsYou = l?.status === "waiting" || s.status === "waiting" || (!!need && !(l?.status === "running"));
        const updatedAt = Math.max(s.updatedAt, l?.lastActivity ?? 0);
        const sug = nextBy.get(k);
        // only while nothing has happened in the session since that reply
        const next = !needsYou && !running && sug?.suggest && updatedAt <= sug.ts + 120_000 ? sug.suggest : undefined;
        return { s: { ...s, updatedAt }, live: l, need, running, needsYou, next, band: bandOf({ updatedAt, running, needsYou }, now) };
      })
      .filter((r) => !needle || `${r.s.title} ${r.s.project} ${label(r.s.host)} ${r.s.cwd}`.toLowerCase().includes(needle))
      .sort((a, b) => b.s.updatedAt - a.s.updatedAt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hub, live, needs, suggestions, q, sf.filter, now]);

  const windowMs = WINDOWS.find((w) => w.id === win)?.ms ?? 24 * 3_600_000;
  const shown = rows.filter((r) => inWindow({ updatedAt: r.s.updatedAt, running: r.running, needsYou: r.needsYou }, windowMs, now) || r.s.key === openKey);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const w of WINDOWS) c[w.id] = rows.filter((r) => inWindow({ updatedAt: r.s.updatedAt, running: r.running, needsYou: r.needsYou }, w.ms, now)).length;
    return c;
  }, [rows, now]);
  const projectNames = useMemo(() => [...new Set((hub?.sessions ?? []).map((s) => s.project))].filter((n) => n !== "Unsorted").sort(), [hub]);

  // per machine: running now / in this window
  const perMachine = useMemo(() => {
    const m = new Map<string, { running: number; n: number }>();
    for (const r of shown) {
      const x = m.get(r.s.host) ?? { running: 0, n: 0 };
      x.n++;
      if (r.running) x.running++;
      m.set(r.s.host, x);
    }
    return [...m.entries()].sort((a, b) => b[1].running - a[1].running || b[1].n - a[1].n);
  }, [shown]);

  const openSession = (key: string) => {
    if (!(hub?.sessions ?? []).some((s) => s.key === key)) return;
    setOpenKey(key);
    if (!shown.some((r) => r.s.key === key)) pickWindow("all");
    setTimeout(() => document.getElementById("fs-" + key)?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
  };

  const toggleBand = (id: BandId) =>
    setCollapsed((c) => {
      const n = new Set(c);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="flex flex-col gap-4">
      <HubError error={error} />
      <IndexingNote hub={hub} />
      <FleetSearch onOpen={openSession} />

      <div className="panel flex flex-col gap-3 px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="How far back">
          {WINDOWS.map((w) => {
            const on = w.id === win;
            return (
              <button
                key={w.id}
                type="button"
                onClick={() => pickWindow(w.id)}
                aria-pressed={on}
                className="cursor-pointer rounded-full border px-3 py-1 font-mono text-[11px] transition-colors hover:bg-white/[0.06]"
                style={on ? { borderColor: "var(--page-accent)", color: "var(--page-accent)", background: "color-mix(in srgb, var(--page-accent) 12%, transparent)" } : { borderColor: "var(--color-line)", color: "var(--color-ink-dim)" }}
              >
                {w.label} <span className="text-ink-faint">{counts[w.id] ?? 0}</span>
              </button>
            );
          })}
          <span className="flex-1" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter by title, project, machine or folder"
            aria-label="Filter sessions"
            className="min-w-[220px] flex-1 rounded-lg border border-line bg-transparent px-3 py-1.5 text-xs text-ink outline-none placeholder:text-ink-faint focus:border-line-bright sm:max-w-xs"
          />
        </div>
        {sf.bar}
        {perMachine.length > 0 && (
          <p className="font-mono text-[10px] leading-5 text-ink-faint">
            {perMachine.map(([h, x], i) => (
              <span key={h}>
                {i > 0 && " · "}
                <span className="text-ink-dim">{label(h)}</span> {x.running > 0 ? <span style={{ color: "var(--ac-lime)" }}>{x.running} running</span> : null}
                {x.running > 0 ? ", " : ""}
                {x.n} shown
              </span>
            ))}
          </p>
        )}
      </div>

      {hub && shown.length === 0 && (
        <Panel>
          <EmptyState accent="cyan" title={win === "running" ? "Nothing is running" : "No sessions in this window"} hint="Pick a longer window above, or All." />
        </Panel>
      )}
      {!hub && (
        <Panel>
          <EmptyState accent="cyan" title="Loading sessions" />
        </Panel>
      )}

      {BANDS.map((b) => {
        const list = shown.filter((r) => r.band === b.id);
        if (!list.length) return null;
        const closed = collapsed.has(b.id);
        // who looks for something finds it: nothing stands behind a line then
        const { shown: rowsNow, short } = tuck(list, (r) => isShort(r.s), (r) => !!q.trim() || shortOpen.has(b.id) || r.needsYou || r.running || r.s.key === openKey);
        const accent = b.id === "needs" ? "var(--ac-amber)" : b.id === "running" ? "var(--ac-lime)" : undefined;
        return (
          <Panel
            key={b.id}
            title={`${b.label} · ${list.length}`}
            right={
              <button type="button" onClick={() => toggleBand(b.id)} aria-expanded={!closed} className="cursor-pointer rounded-md border border-line px-2 py-0.5 font-mono text-[10px] hover:bg-white/[0.06]" style={{ color: accent ?? "var(--color-ink-faint)" }}>
                {closed ? "Show" : "Hide"}
              </button>
            }
          >
            {!closed && (
              <div className="flex flex-col px-4 py-2">
                {rowsNow.map((r) => {
                  const s = r.s;
                  const open = openKey === s.key;
                  const inIndex = (hub?.sessions ?? []).some((x) => x.key === s.key && x.host === s.host);
                  const status = r.needsYou ? "waiting" : r.running ? "running" : s.status === "ended" ? "done" : s.status;
                  const toggle = () => setOpenKey(open ? null : s.key);
                  return (
                    <div key={`${s.host}|${s.key}`} id={"fs-" + s.key} className="border-b border-line last:border-b-0">
                      <div
                        role="button"
                        tabIndex={0}
                        aria-expanded={open}
                        onClick={toggle}
                        onKeyDown={(e) => {
                          if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) {
                            e.preventDefault();
                            toggle();
                          }
                        }}
                        className="-mx-2 flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 transition-colors hover:bg-white/[0.03]"
                        style={open ? { background: "color-mix(in srgb, var(--page-accent) 8%, transparent)" } : undefined}
                        title={timesTitle(s)}
                      >
                        <span className="w-3 shrink-0 font-mono text-[11px] text-ink-faint">{open ? "▾" : "▸"}</span>
                        <StatusDot status={status} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-semibold text-ink">{s.title}</span>
                          <span className="block truncate font-mono text-[10px] text-ink-faint">
                            <span className="text-ink-dim">{label(s.host)}</span> · {s.project} · {r.running ? (r.live?.since ? `turn started ${ago(r.live.since)} ago` : "running") : `${ago(s.updatedAt)} ago`}
                            {s.userTurns ? ` · ${s.userTurns} ${s.userTurns === 1 ? "prompt" : "prompts"}` : ""}
                            {s.tokensIn + s.tokensOut ? ` · ${fmtTokens(s.tokensIn + s.tokensOut)} tokens` : ""}
                            {jobs.some((j) => j.key === s.key && ["queued", "sent", "running"].includes(j.status)) ? " · reply in progress" : ""}
                          </span>
                          {r.needsYou && (
                            <span className="block truncate font-mono text-[10px] font-semibold" style={{ color: "var(--ac-amber)" }} title={r.need?.message}>
                              ⏳ {r.need?.ask ? ASK_LABEL[r.need.ask] : r.live?.status === "waiting" || s.status === "waiting" ? "Waiting for your permission" : "Waiting for you"}
                              {r.need?.message ? `: ${r.need.message}` : r.live?.step ? `: ${r.live.step}` : ""}
                            </span>
                          )}
                          {!r.needsYou && r.running && (r.live?.step || r.live?.stuck || r.live?.looping) && (
                            <span className="block truncate font-mono text-[10px]" style={{ color: r.live?.stuck || r.live?.looping ? "var(--ac-rose)" : "var(--ac-lime)" }} title={r.live?.call}>
                              {r.live?.stuck ? `⚠ ${r.live.stuck}` : r.live?.looping ? `⚠ ${r.live.looping}` : `▶ ${r.live?.step}`}
                            </span>
                          )}
                          {r.next && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setPrefill({ key: s.key, text: r.next!.prompt });
                                setOpenKey(s.key);
                              }}
                              className="block max-w-full cursor-pointer truncate text-left font-mono text-[10px] text-ink-dim hover:text-ink hover:underline"
                              title={`The reply offered: ${r.next.text}
Click to open the thread with this in the reply box (nothing is sent until you press Send).`}
                            >
                              ↪ Suggested next: {r.next.say ? r.next.text : r.next.prompt}
                            </button>
                          )}
                        </span>
                        {/* a phone's line belongs to the title */}
                        <span className="hidden shrink-0 sm:inline-flex">
                          <ViaTag via={launchSurface(s.origin)} />
                        </span>
                        <SourcePill source={s.tool} />
                      </div>
                      {open &&
                        (inIndex ? (
                          <SessionDetail s={s} hub={hub} jobs={jobs} reloadJobs={reloadJobs} reloadHub={reload} projectNames={projectNames} onOpenSession={openSession} prefill={prefill?.key === s.key ? prefill.text : undefined} />
                        ) : (
                          <p className="px-6 pb-3 font-mono text-[11px] text-ink-faint">This session only just started; its thread opens here within a minute, once {label(s.host)} has indexed it.</p>
                        ))}
                    </div>
                  );
                })}
                {short.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShortOpen((o) => new Set([...o, b.id]))}
                    title="One question without a project, asked by Daedalus or another program: the daily self-test, an email being sorted, a note being written."
                    className="-mx-2 flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-left font-mono text-[10px] text-ink-faint transition-colors hover:bg-white/[0.03]"
                  >
                    <span className="w-3 shrink-0 text-[11px]">▸</span>
                    <span className="min-w-0 flex-1 truncate">{short.length} short runs by programs, like the self-test</span>
                    <span className="shrink-0 text-ink-dim underline">Show</span>
                  </button>
                )}
              </div>
            )}
          </Panel>
        );
      })}
    </div>
  );
}
