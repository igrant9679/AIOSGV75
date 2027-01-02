"use client";

import { useEffect, useMemo, useState } from "react";
import { quietLanes } from "@/lib/flowRules";
import type { FlowGroup, FlowLane, FlowRequest, FlowStage, FlowView } from "@/lib/flowRules";
import { cameOf } from "@/lib/cameOfRules";
import { dayTime } from "@/lib/hourWords";
import { RequestTrail, STAGE_COLOR } from "./RequestTrail";

const STAGES: { id: FlowStage; label: string }[] = [
  { id: "held", label: "Held for you" },
  { id: "queued", label: "Queued" },
  { id: "running", label: "Running" },
  { id: "done", label: "Done (24 h)" },
  { id: "failed", label: "Failed (24 h)" },
];

function Chip({ r, sel, onPick, wide, ended }: { r: FlowRequest; sel: boolean; onPick: (id: string) => void; wide?: boolean; /** among the last results: what came of it and when (rule 384) */ ended?: boolean }) {
  const came = ended ? cameOf(r) : "";
  const color = r.needsYou ? "var(--ac-amber)" : STAGE_COLOR[r.stage];
  const mark = r.stage === "held" ? "!" : r.stage === "queued" ? `#${r.position ?? "?"}` : r.stage === "running" ? (r.needsYou ? "!" : "▶") : r.stage === "done" ? "✓" : r.stopped ? "■" : "✕";
  return (
    <button
      type="button"
      onClick={() => onPick(r.id)}
      aria-pressed={sel}
      title={`${r.title}${r.times ? `\n${r.times} answers in the last 24 hours; this is the newest` : ""}\n${r.source}${r.machine ? ` → ${r.machine}` : ""}${r.waitingOn ? `\nWaiting for ${r.waitingOn}` : ""}${r.liveStep ? `\n${r.liveStep}` : ""}`}
      className={`flex min-w-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-left text-[11px] transition-colors hover:bg-white/[0.05] ${wide || ended ? "w-full" : "max-w-[230px]"}`}
      style={{ borderColor: sel ? "var(--page-accent)" : `color-mix(in srgb, ${color} 40%, transparent)`, background: sel ? "color-mix(in srgb, var(--page-accent) 12%, transparent)" : `color-mix(in srgb, ${color} 8%, transparent)`, outline: sel ? "1px solid var(--page-accent)" : undefined }}
    >
      <span className={`shrink-0 font-mono text-[10px] font-semibold ${came ? "self-start pt-px" : ""}`} style={{ color }}>
        {mark}
      </span>
      <span className="min-w-0 flex-1">
        {/* the name keeps its place: where both don't fit, the time goes under it */}
        <span className={`flex items-baseline gap-x-1.5 ${ended ? "flex-wrap" : ""}`}>
          <span className={`min-w-0 truncate text-ink ${ended ? "flex-[1_1_9rem]" : "flex-1"}`}>{r.title}</span>
          {ended && <span className="shrink-0 text-[10px] text-ink-faint">{r.times ? `×${r.times} · ` : ""}{dayTime(r.at, Date.now())}</span>}
        </span>
        {came && <span className="mt-0.5 line-clamp-2 leading-4" style={{ color: r.stage === "failed" ? "var(--ac-rose)" : "var(--color-ink-dim)" }}>{came}</span>}
        {wide && (r.liveStep || r.waitingOn) && <span className="block truncate font-mono text-[10px]" style={{ color }}>{r.needsYou ? `needs you: ${r.liveStep}` : (r.liveStep ?? `waiting for ${r.waitingOn}`)}</span>}
      </span>
    </button>
  );
}

function Lane({ l, sel, onPick }: { l: FlowLane; sel: string | null; onPick: (id: string) => void }) {
  const all = [...l.queue, ...l.running, ...l.recent];
  const open = all.find((r) => r.id === sel);
  const empty = <span className="font-mono text-[10px] text-ink-faint">—</span>;
  return (
    <div className="border-b border-line py-2.5 last:border-b-0">
      <div className="grid grid-cols-1 gap-2 lg:grid-cols-[130px_minmax(0,0.8fr)_minmax(0,1.2fr)_minmax(0,1.5fr)] lg:items-start">
        <div>
          <p className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
            <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: l.online ? "var(--ac-lime)" : "var(--color-ink-faint)" }} title={l.online ? "online" : "off or unreachable"} />
            {l.label}
          </p>
          <p className="font-mono text-[10px] text-ink-faint">
            {machineState(l)}
          </p>
        </div>
        {/* on a phone a part with nothing in it isn't named at all */}
        <div className={`flex-wrap gap-1 ${l.queue.length ? "flex" : "hidden lg:flex"}`}>
          <span className="w-full font-mono text-[9px] uppercase tracking-wider text-ink-faint lg:hidden">Line</span>
          {l.queue.length ? l.queue.map((r) => <Chip key={r.id} r={r} sel={sel === r.id} onPick={onPick} />) : empty}
        </div>
        <div className={`flex-col gap-1 ${l.running.length ? "flex" : "hidden lg:flex"}`}>
          <span className="font-mono text-[9px] uppercase tracking-wider text-ink-faint lg:hidden">Running</span>
          {l.running.length ? l.running.map((r) => <Chip key={r.id} r={r} sel={sel === r.id} onPick={onPick} wide />) : <span className="font-mono text-[10px] text-ink-faint">idle</span>}
        </div>
        <div className={`flex-wrap gap-1 ${l.recent.length ? "flex" : "hidden lg:flex"}`}>
          <span className="w-full font-mono text-[9px] uppercase tracking-wider text-ink-faint lg:hidden">Results</span>
          {l.recent.length ? l.recent.map((r) => <Chip key={r.id} r={r} sel={sel === r.id} onPick={onPick} ended />) : empty}
        </div>
      </div>
      {open && (
        <div className="mt-2.5 rounded-xl border border-line p-3" style={{ background: "color-mix(in srgb, var(--page-accent) 4%, transparent)" }}>
          <RequestTrail r={open} />
        </div>
      )}
    </div>
  );
}

const machineState = (l: FlowLane): string => `${l.online ? (typeof l.cpu === "number" ? `CPU ${Math.round(l.cpu)}%` : "online") : "off"}${typeof l.mem === "number" ? ` · mem ${Math.round(l.mem)}%` : ""}`;

/** The machines that have nothing to show, together (rule 333). */
function Quiet({ lanes, all }: { lanes: FlowLane[]; all: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-2.5">
      <span className="basis-full font-mono text-[10px] text-ink-faint">{all ? "Nothing waits or runs on any machine, and nothing finished in the last 24 hours." : "Nothing waiting, running or finished in the last 24 hours on:"}</span>
      {lanes.map((l) => (
        <span key={l.host} className="flex items-center gap-1.5 text-[12px] text-ink-dim">
          <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: l.online ? "var(--ac-lime)" : "var(--color-ink-faint)" }} />
          {l.label} <span className="font-mono text-[10px] text-ink-faint">{machineState(l)}</span>
        </span>
      ))}
    </div>
  );
}

/** One request sent to several machines: a row per request, a chip per machine (rule 73). */
function Groups({ groups, sel, onPick }: { groups: FlowGroup[]; sel: string | null; onPick: (id: string) => void }) {
  return (
    <div className="panel px-4 py-3">
      <p className="mb-2 text-[12px] font-semibold text-ink">Sent to several machines</p>
      <div className="flex flex-col gap-2.5">
        {groups.map((g) => {
          const open = g.members.find((r) => r.id === sel);
          const ended = g.counts.done + g.counts.failed;
          return (
            <div key={g.id} className="border-b border-line pb-2.5 last:border-b-0 last:pb-0">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="text-[13px] text-ink">{g.title}</span>
                <span className="font-mono text-[10px] text-ink-faint">
                  {g.source} · {g.size} machine{g.size === 1 ? "" : "s"} · {g.settled ? `finished: ${g.counts.done} done${g.counts.failed ? `, ${g.counts.failed} failed` : ""}` : `${ended} of ${g.size} finished${g.counts.running ? `, ${g.counts.running} running` : ""}${g.counts.queued ? `, ${g.counts.queued} waiting` : ""}`}
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {g.members.map((r) => (
                  <Chip key={r.id} r={{ ...r, title: `${r.machine ?? "?"}${cameOf(r) ? `: ${cameOf(r)}` : r.stage === "failed" && !r.stopped ? ": failed" : ""}` }} sel={sel === r.id} onPick={onPick} />
                ))}
                {g.members.length < g.size && <span className="self-center font-mono text-[10px] text-ink-faint">+{g.size - g.members.length} not heard from yet</span>}
              </div>
              {open && (
                <div className="mt-2.5 rounded-xl border border-line p-3">
                  <RequestTrail r={open} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Flow: every request in the fleet, one lane per machine: its line (queued in order, #1 next; held for your
 * approval), what it runs now (live step; amber when the session waits on you), and its last results. Click any
 * request for its trail: asked → routed (and why that machine) → held / queued → running → result.
 */
export default function FlowSection() {
  const [data, setData] = useState<{ view: FlowView; unread: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [showSummary, setShowSummary] = useState(false);
  const [upkeep, setUpkeep] = useState(false);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("track");
    if (t) setSel(t);
  }, []);

  useEffect(() => {
    let on = true;
    const load = () =>
      fetch(`/api/flow${upkeep ? "?upkeep=1" : ""}`)
        .then((r) => r.json())
        .then((j) => {
          if (!on) return;
          if (j.error) setError(j.error);
          else {
            setError(null);
            setData(j);
          }
        })
        .catch((e) => on && setError(String(e)));
    load();
    const t = setInterval(load, 10_000);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [upkeep]);

  const v = data?.view;
  const pick = (id: string) => setSel((s) => (s === id ? null : id));
  // ?track=work:<id> for a task that became a job: select the job's chip. One that has no chip here (a newer answer of its session stands
  // for it, or it is older than what the lanes hold) is asked for by itself, and so is one whose chip goes while it is open
  const [followed, setFollowed] = useState<FlowRequest | null>(null);
  const [unknown, setUnknown] = useState<string | null>(null);
  const over = !!sel && (unknown === sel || (followed?.id === sel && (followed.stage === "done" || followed.stage === "failed")));
  useEffect(() => {
    if (!v || !sel) return;
    const all = [...v.lanes.flatMap((l) => [...l.queue, ...l.running, ...l.recent]), ...v.unrouted, ...(v.groups ?? []).flatMap((g) => g.members)];
    const raw = sel.slice(sel.indexOf(":") + 1);
    const hit = all.find((r) => r.id === sel) ?? all.find((r) => r.jobId === raw || r.workId === raw);
    if (hit) {
      setFollowed(null);
      setUnknown(null);
      if (hit.id !== sel) setSel(hit.id);
      return;
    }
    if (over) return; // nothing about it changes any more
    let on = true;
    fetch(`/api/flow?track=${encodeURIComponent(sel)}`)
      .then((r) => r.json())
      .then((j: { request?: FlowRequest | null }) => {
        if (!on) return;
        if (j.request === null) setUnknown(sel);
        if (!j.request) return;
        setFollowed(j.request);
        setSel(j.request.id);
      })
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [v, sel, over]);

  const bySource = useMemo(() => {
    const m = new Map<string, { total: number; stages: Record<FlowStage, number>; machines: Map<string, number> }>();
    for (const s of v?.summary ?? []) {
      const e = m.get(s.source) ?? { total: 0, stages: { held: 0, queued: 0, running: 0, done: 0, failed: 0 }, machines: new Map() };
      e.total += s.n;
      e.stages[s.stage] += s.n;
      e.machines.set(s.machine, (e.machines.get(s.machine) ?? 0) + s.n);
      m.set(s.source, e);
    }
    return [...m.entries()].sort((a, b) => b[1].total - a[1].total);
  }, [v]);
  const maxSource = Math.max(1, ...bySource.map(([, e]) => e.total));
  const { busy, quiet } = quietLanes(v?.lanes ?? []);
  const unroutedOpen = v?.unrouted.find((r) => r.id === sel);

  return (
    <div className="flex flex-col gap-4">
      {error && <p className="panel px-4 py-3 text-[12px]" style={{ color: "var(--ac-rose)" }}>Couldn&apos;t load the flow: {error}</p>}

      <div className="panel flex flex-col gap-3 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {STAGES.map((s) => (
            <span key={s.id} className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1 font-mono text-[11px] text-ink-dim">
              <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: STAGE_COLOR[s.id] }} />
              {s.label} <b className="text-ink">{v?.counts[s.id] ?? "…"}</b>
            </span>
          ))}
          <span className="flex-1" />
          <label className="flex cursor-pointer items-center gap-1.5 font-mono text-[11px] text-ink-dim" title="Fleet updates, setup changes and checks">
            <input type="checkbox" checked={upkeep} onChange={(e) => setUpkeep(e.target.checked)} />
            Show fleet upkeep
          </label>
          <button type="button" onClick={() => setShowSummary((x) => !x)} aria-expanded={showSummary} className="cursor-pointer rounded-md border border-line px-2.5 py-1 font-mono text-[11px] text-ink-dim hover:bg-white/[0.06]">
            {showSummary ? "Hide" : "Show"} where they came from
          </button>
        </div>
        <p className="font-mono text-[10px] leading-4 text-ink-faint">
          # = place in that machine&apos;s line (#1 goes next) · ! = held for you · ▶ = running · ✓ done · ✕ failed · ■ stopped · ×3 = one session&apos;s three answers, the newest shown. Click any request for its trail.
          {data?.unread.length ? ` Couldn't read ${data.unread.join(", ")} directly: their requests show as far as this machine knows them.` : ""}
        </p>
        {showSummary && (
          <div className="flex flex-col gap-1.5 border-t border-line pt-3">
            {bySource.length === 0 && <p className="text-[12px] text-ink-faint">Nothing in the last day.</p>}
            {bySource.map(([src, e]) => (
              <div key={src} className="grid grid-cols-[150px_minmax(0,1fr)] items-center gap-3 text-[11px]">
                <span className="truncate text-ink">
                  {src} <span className="text-ink-faint">{e.total}</span>
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex h-2 overflow-hidden rounded-full" style={{ width: `${Math.max(6, (e.total / maxSource) * 100)}%` }}>
                    {STAGES.map((s) => (e.stages[s.id] ? <span key={s.id} style={{ flex: e.stages[s.id], background: STAGE_COLOR[s.id] }} title={`${s.label}: ${e.stages[s.id]}`} /> : null))}
                  </span>
                  <span className="truncate font-mono text-[10px] text-ink-faint">
                    → {[...e.machines.entries()].sort((a, b) => b[1] - a[1]).map(([m, n]) => `${m} ${n}`).join(", ")}
                  </span>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {sel && unknown === sel && followed?.id !== sel && (
        <p className="panel px-4 py-3 text-[12px] text-ink-dim">
          The request you opened isn&apos;t listed any more: it is old, was removed, or ran on a machine that can&apos;t be asked right now.
        </p>
      )}

      {followed && followed.id === sel && (
        <div className="panel px-4 py-3">
          <div className="mb-2 flex items-baseline gap-3">
            <p className="text-[12px] font-semibold text-ink">The request you opened</p>
            <button type="button" onClick={() => setSel(null)} className="ml-auto cursor-pointer text-[12px] text-ink-dim underline hover:text-ink">
              Close
            </button>
          </div>
          <RequestTrail r={followed} />
        </div>
      )}

      {v && v.groups?.length > 0 && <Groups groups={v.groups} sel={sel} onPick={pick} />}

      {v && v.unrouted.length > 0 && (
        <div className="panel px-4 py-3">
          <p className="mb-2 text-[12px] font-semibold text-ink">Not on a machine yet</p>
          <div className="flex flex-wrap gap-1">
            {v.unrouted.map((r) => (
              <Chip key={r.id} r={r} sel={sel === r.id} onPick={pick} />
            ))}
          </div>
          {unroutedOpen && (
            <div className="mt-2.5 rounded-xl border border-line p-3">
              <RequestTrail r={unroutedOpen} />
            </div>
          )}
        </div>
      )}

      <div className="panel px-4 py-2">
        <div className={`hidden grid-cols-[130px_minmax(0,0.8fr)_minmax(0,1.2fr)_minmax(0,1.5fr)] gap-2 border-b border-line pb-1.5 font-mono text-[10px] uppercase tracking-wider text-ink-faint ${busy.length ? "lg:grid" : ""}`}>
          <span>Machine</span>
          <span>Line (in order)</span>
          <span>Running now</span>
          <span>Last results (24 h)</span>
        </div>
        {!v && !error && <p className="py-4 font-mono text-[11px] text-ink-faint">Asking every machine for its line…</p>}
        {busy.map((l) => (
          <Lane key={l.host} l={l} sel={sel} onPick={pick} />
        ))}
        {quiet.length > 0 && <Quiet lanes={quiet} all={!busy.length} />}
      </div>
    </div>
  );
}
