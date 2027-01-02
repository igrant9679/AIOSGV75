"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import CardLink from "./hub/CardLink";
import { DueBy } from "./hub/DueBy";
import type { Board, BoardAction, BoardItem, BoardState } from "@/lib/board";
import { TrackRequest } from "./hub/RequestTrail";
import { useParts } from "./hub/useParts";
import { ACCENTS } from "@/lib/accents";
import { glyphOf } from "@/lib/glyphRules";
import FewFirst from "./ui/FewFirst";
import Glyph from "./ui/Glyph";
import { byNeed, byNewest, firstSay, untilSay } from "@/lib/snoozeRules";

/**
 * The Board (/city, rule 49): everything the fleet is doing or waiting on, two ways.
 *   Office — one room per machine; each piece of running work is a little bot at a desk in the room of the
 *            machine it runs on; what waits on you stands at the front desk, what is queued sits in the inbox.
 *            Under it, the first of those that wait, with their buttons (rule 260).
 *   Board  — a column for each state (waiting on you, pending, running, done, failed) with the buttons that settle each.
 */

const STATES: { key: BoardState; label: string; hint: string; color: string }[] = [
  { key: "waiting", label: "Waiting on you", hint: "Your OK, your answer, or a look", color: "var(--ac-amber)" },
  { key: "snoozed", label: "Snoozed", hint: "Put off by you: back by itself", color: "var(--ac-cyan)" },
  { key: "pending", label: "Pending", hint: "In line, not started yet", color: "var(--color-ink-faint)" },
  { key: "running", label: "Running", hint: "Being worked on right now", color: "var(--ac-violet)" },
  { key: "done", label: "Done", hint: "Finished in the last day", color: "var(--ac-lime)" },
  { key: "failed", label: "Failed", hint: "Didn't finish", color: "var(--ac-rose)" },
];
/** Rule 275: a snoozed card says when it is back, and has a button for having it back now. */
const wakes = (i: BoardItem): BoardItem => ({ ...i, kindLabel: `${i.kindLabel} · back ${untilSay(i.snooze?.until ?? 0, Date.now())}`, actions: [{ label: "Bring back now", method: "POST", path: "/api/inbox", body: { action: "snooze", id: i.id, until: 0 }, said: "Back on the list." }, ...(i.actions ?? [])] });
const colorOf = (s: BoardState) => STATES.find((x) => x.key === s)!.color;

/** Rule 241: what stands behind the shorter Done list, when anything does. */
function foldedSay(f: Board["folded"]): string {
  if (!f) return "";
  const parts: string[] = [];
  if (f.updates > f.lines) parts.push(`${f.updates} machine updates are one line here.`);
  if (f.looks) parts.push(`${f.looks} read-only ${f.looks === 1 ? "look is" : "looks are"} left out.`);
  return parts.join(" ");
}

export default function CitySection() {
  const [board, setBoard] = useState<Board | null>(null);
  const [view, setView] = useState<"office" | "board">("office");
  const [q, setQ] = useState("");
  const [machine, setMachine] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);

  const look = useParts<Board & { error?: string }>("/api/board", "the Board");
  const load = useCallback((fresh?: boolean) => {
    void look(fresh === true ? "?fresh=1" : "").then((b) => (b.items ? setBoard(b) : setMsg({ text: b.error ?? "Couldn't load the board", bad: true })));
  }, [look]);
  useEffect(() => {
    try {
      const v = localStorage.getItem("mc-city-view");
      if (v === "board" || v === "office") setView(v);
      else if (window.innerWidth < 700) setView("board"); // a phone: the list reads better than a small drawing
    } catch {
      /* default */
    }
    const again = () => void (document.visibilityState === "visible" && load());
    again();
    const t = setInterval(again, 6000);
    document.addEventListener("visibilitychange", again);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", again);
    };
  }, [load]);
  const pickView = (v: "office" | "board") => {
    setView(v);
    try {
      localStorage.setItem("mc-city-view", v);
    } catch {
      /* fine */
    }
  };
  const act = async (item: BoardItem, a: BoardAction) => {
    setBusy(item.id + a.label);
    setMsg(null);
    try {
      const r = await (await fetch(a.path, { method: a.method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(a.body) })).json();
      setMsg(r.error ? { text: `${a.label}: ${r.error}`, bad: true } : { text: r.warning ?? (typeof r.said === "string" ? r.said : undefined) ?? a.said ?? `${a.label}: done.`, bad: Boolean(r.warning) });
    } catch (e) {
      setMsg({ text: (e as Error).message, bad: true });
    }
    setBusy(null);
    setTimeout(() => load(true), 600);
  };

  // "Dismiss all" for a column: only what the list shows now (search and machine filter apply), after a second click
  const [askAll, setAskAll] = useState<BoardState | null>(null);
  // a change that still waits for a yes is decided one at a time (rule 249): its Dismiss is a No, not a "seen it"
  const inBulk = (a: BoardAction) => a.label === "Dismiss" && (a.path === "/api/work" || a.path === "/api/board");
  const dismissAll = async (list: BoardItem[]) => {
    const work: string[] = [];
    const board: string[] = [];
    for (const i of list) {
      const a = i.actions?.find(inBulk);
      if (!a) continue;
      if (a.path === "/api/work" && typeof a.body.id === "string") work.push(a.body.id);
      else if (a.path === "/api/board" && Array.isArray(a.body.ids)) board.push(...(a.body.ids as string[]));
    }
    setAskAll(null);
    setBusy("dismiss-all");
    setMsg(null);
    try {
      const post = (path: string, body: object) => fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
      const rs = await Promise.all([work.length ? post("/api/work", { action: "update-many", ids: work, status: "dismissed" }) : null, board.length ? post("/api/board", { action: "dismiss", ids: board }) : null]);
      const err = rs.find((r) => r?.error)?.error;
      setMsg(err ? { text: `Dismiss all: ${err}`, bad: true } : { text: `Dismissed ${work.length + board.length}.${work.length ? " Work tasks come back with Work → show dismissed." : ""}` });
    } catch (e) {
      setMsg({ text: (e as Error).message, bad: true });
    }
    setBusy(null);
    setTimeout(() => load(true), 600);
  };

  const items = useMemo(() => (board?.items ?? []).filter((i) => (!machine || i.machine === machine || i.machines?.includes(machine)) && (!q || `${i.title} ${i.kindLabel} ${i.machine ?? i.machines?.join(" ") ?? ""} ${i.engine ?? ""} ${i.area ?? ""}`.toLowerCase().includes(q.toLowerCase()))), [board, q, machine]);
  const waits = useMemo(() => (board?.items ?? []).filter((i) => i.state === "waiting").sort(byNeed), [board]);
  const selected = board?.items.find((i) => i.id === sel) ?? null;
  // nothing snoozed, pending or failed is the usual case: those columns are there when they hold something
  const cols = STATES.filter((s) => !["snoozed", "pending", "failed"].includes(s.key) || items.some((i) => i.state === s.key));
  // rule 348: a phone shows one of them, first the one that holds something; it stays when its last card is settled
  const [picked, setPicked] = useState<BoardState | null>(null);
  const shown = cols.find((s) => s.key === picked)?.key ?? "waiting";
  useEffect(() => {
    if (board && !picked) setPicked(STATES.find((s) => board.items.some((i) => i.state === s.key))?.key ?? "waiting");
  }, [board, picked]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 basis-64 text-[12px] text-ink-faint">
          {board && board.yours > 0 && (
            <>
              Your own {board.yours} to-dos live in <Link href="/work" className="underline">Work</Link>; this is what the fleet is doing and what it needs from you.
            </>
          )}
          {board && board.notes.length > 0 && ` ${board.notes.join(" · ")}`}
        </p>
        <span className="studio-seg" style={{ display: "inline-flex" }} role="group" aria-label="View">
          <button type="button" aria-pressed={view === "office"} onClick={() => pickView("office")}>Office</button>
          <button type="button" aria-pressed={view === "board"} onClick={() => pickView("board")}>Board</button>
        </span>
      </div>
      {msg && <p className="text-[12px]" style={{ color: msg.bad ? "var(--ac-rose)" : "var(--ac-lime)" }}>{msg.text}</p>}

      {view === "office" ? (
        <>
        <div className="panel overflow-hidden p-3">
          {board ? <div className="office-wrap"><Office board={board} onPick={setSel} sel={sel} /></div> : <p className="p-6 text-[13px] text-ink-faint">Loading the office…</p>}
          {selected && (
            <div className="mx-auto max-w-xl pb-2">
              <Card item={selected} act={act} busy={busy} />
            </div>
          )}
        </div>
        {waits.length > 0 && (
          <section aria-label="Waiting on you">
            <div className="flex items-baseline gap-3 pb-2">
              <h2 className="text-[15px] font-semibold text-ink">Waiting on you</h2>
              {waits.length > 6 && (
                <button type="button" className="hub-more cursor-pointer" onClick={() => pickView("board")}>
                  All {waits.length}
                </button>
              )}
            </div>
            <div className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3">
              {waits.slice(0, 6).map((i) => (
                <Card key={i.id} item={i} act={act} busy={busy} />
              ))}
            </div>
          </section>
        )}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the Board" aria-label="Search the board" className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-transparent px-3 text-[13px] text-ink outline-none" />
            <select value={machine} onChange={(e) => setMachine(e.target.value)} aria-label="Machine" className="h-9 rounded-lg border border-line bg-transparent px-2 text-[13px] text-ink">
              <option value="" style={{ background: "var(--color-panel)" }}>All machines</option>
              {(board?.machines ?? []).map((m) => (
                <option key={m.host} value={m.label} style={{ background: "var(--color-panel)" }}>{m.label}</option>
              ))}
            </select>
          </div>
          <div className="studio-seg board-states" role="group" aria-label="Which cards">
            {cols.map((s) => (
              <button key={s.key} type="button" aria-pressed={shown === s.key} onClick={() => setPicked(s.key)} className="whitespace-nowrap">
                {s.label} {items.filter((i) => i.state === s.key).length}
              </button>
            ))}
          </div>
          <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 15rem), 1fr))" }}>
            {cols.map((s) => {
              const list = items.filter((i) => i.state === s.key).sort(s.key === "waiting" ? byNeed : byNewest);
              const canGo = list.filter((i) => i.actions?.some(inBulk));
              return (
                <div key={s.key} className="panel board-col gap-2 p-3" data-shown={shown === s.key}>
                  <p className="flex items-center gap-2 text-[13px] font-semibold text-ink">
                    <span className="inline-block h-2 w-2 rounded-full" style={{ background: s.color }} /> {s.label} <span className="ml-auto text-ink-faint">{list.length}</span>
                  </p>
                  <p className="text-[11px] text-ink-faint">{(s.key === "waiting" && firstSay(list)) || s.hint}</p>
                  {s.key === "done" && foldedSay(board?.folded) && (
                    <p className="text-[11px] text-ink-faint">
                      {foldedSay(board?.folded)} <Link href="/flow" className="underline">Flow lists every request</Link>
                    </p>
                  )}
                  {canGo.length > 1 &&
                    (askAll === s.key ? (
                      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line p-2 text-[11px] text-ink-dim">
                        Dismiss {canGo.length}{q || machine ? " (the ones shown)" : ""}?
                        <button type="button" className="rounded-md border border-line px-2 py-0.5 text-ink" disabled={busy === "dismiss-all"} onClick={() => void dismissAll(canGo)}>Yes, dismiss</button>
                        <button type="button" className="rounded-md px-2 py-0.5 text-ink-faint" onClick={() => setAskAll(null)}>No</button>
                      </div>
                    ) : (
                      <button type="button" className="self-start rounded-md border border-line px-2 py-0.5 text-[11px] text-ink-dim hover:text-ink" onClick={() => setAskAll(s.key)} title="Search first to dismiss only some">
                        Dismiss all {canGo.length}{q || machine ? " shown" : ""}
                      </button>
                    ))}
                  <FewFirst of={list.slice(0, 60)} few={15} draw={(i) => <Card key={i.id} item={s.key === "snoozed" ? wakes(i) : i} act={act} busy={busy} />} />
                  {!list.length && <p className="py-4 text-center text-[12px] text-ink-faint">Nothing here.</p>}
                  {list.length > 60 && <p className="text-[11px] text-ink-faint">+ {list.length - 60} more</p>}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function Card({ item, act, busy }: { item: BoardItem; act: (i: BoardItem, a: BoardAction) => void; busy: string | null }) {
  // a fleet request (a job, a Work task, a LevelUp hand-off): its trail, from Flow
  // (one line for several machines has no single trail)
  const trackable = /^(?:job|work):/.test(item.id) && !item.machines;
  const [track, setTrack] = useState(false);
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-panel p-2.5" style={item.state === "waiting" ? { borderColor: ACCENTS.amber.border } : undefined}>
      <p className="flex items-center gap-1.5 text-[11px] text-ink-faint">
        <Glyph of={glyphOf(item)} size="sm" />
        <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: colorOf(item.state) }} />
        {item.kindLabel}
        {item.area ? ` · ${item.area}` : ""}
      </p>
      <p className="text-[13px] font-semibold leading-5 text-ink">{item.title}</p>
      <DueBy due={item.due} />
      {item.asked && <p className="line-clamp-2 text-[12px] leading-4 text-ink"><span className="text-ink-faint">You asked: </span>{item.asked}</p>}
      {item.answer ? <p className="line-clamp-4 text-[12px] leading-4 text-ink-dim"><span className="text-ink-faint">Answer: </span>{item.answer}</p> : item.detail && <p className="line-clamp-3 text-[12px] leading-4 text-ink-dim">{item.detail}</p>}
      {item.words && (
        <details className="text-[12px] leading-4 text-ink-dim">
          <summary className="cursor-pointer text-ink underline">{item.words.label === "The message" ? "Read the message" : item.words.label === "What you asked" ? "Read what you asked" : item.kind === "permission" ? "See all of it" : "See exactly what it sends"}</summary>
          <p className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line p-2 text-ink">{item.words.text}</p>
        </details>
      )}
      {!!item.steps?.length && (
        <details className="text-[12px] leading-4 text-ink-dim">
          <summary className="cursor-pointer text-ink underline">See the {item.steps.length} steps</summary>
          <ul className="mt-1 max-h-72 list-disc overflow-auto rounded-lg border border-line p-2 pl-6 text-ink [overflow-wrap:anywhere]">
            {item.steps.map((x) => (
              <li key={x.id} className="whitespace-pre-wrap">{x.full ?? x.what}</li>
            ))}
          </ul>
        </details>
      )}
      {(item.machine || item.engine || item.machines) && <p className="text-[11px] text-ink-faint">{[item.machine ?? (item.kindLabel === "Update" ? undefined : item.machines?.join(", ")), item.engine].filter(Boolean).join(" · ")}</p>}
      <div className="flex flex-wrap items-center gap-1.5">
        {/* the button that settles it is on the page this leads to: it stands first, as a button */}
        {item.href && item.hrefLabel && (
          <CardLink href={item.href} className="rounded-lg px-2.5 py-1 text-[12px] font-semibold text-white" style={{ background: "var(--ac-violet)" }}>
            {item.hrefLabel}
          </CardLink>
        )}
        {(item.actions ?? []).map((a) => (
          <button
            key={a.label}
            type="button"
            disabled={busy === item.id + a.label}
            onClick={() => act(item, a)}
            className="cursor-pointer rounded-lg px-2.5 py-1 text-[12px] font-semibold disabled:opacity-50"
            style={a.style === "primary" ? { border: `1px solid ${ACCENTS.violet.border}`, background: ACCENTS.violet.soft, color: "var(--ac-violet)" } : { border: "1px solid var(--tone-line-bright)", color: a.style === "danger" ? "var(--ac-rose)" : "var(--color-ink-dim)" }}
          >
            {a.label}
          </button>
        ))}
        {trackable && (
          <button type="button" onClick={() => setTrack((x) => !x)} aria-expanded={track} className="ml-auto cursor-pointer text-[11px] text-ink-faint underline hover:text-ink">
            {track ? "Hide trail" : "Track"}
          </button>
        )}
        {item.href && !item.hrefLabel && (
          <CardLink href={item.href} className={`${trackable ? "" : "ml-auto "}text-[11px] text-ink-faint underline`}>
            Open
          </CardLink>
        )}
      </div>
      {track && (
        <div className="border-t border-line pt-2">
          <TrackRequest id={item.id} />
          <Link href={`/flow?track=${encodeURIComponent(item.id)}`} className="mt-1 inline-block text-[11px] text-ink-faint underline">
            See it in Flow
          </Link>
        </div>
      )}
    </div>
  );
}

// ─── the office ───

const U = 34; // one floor tile
// an oblique view: rooms run left to right, depth goes down and to the left (six rooms in a true isometric
// row become one long thin diagonal)
const iso = (x: number, y: number, z = 0): [number, number] => [x * U - y * U * 0.5, y * U * 0.82 - z * U];
const pts = (p: [number, number][]) => p.map((a) => a.join(",")).join(" ");

/**
 * A small bot standing at (x, y). With `from` it WALKS there when it first appears (a task leaving the inbox
 * for a desk), and it walks again whenever its place changes. The move is a CSS transition started by a
 * timer, not an animation frame: frames stop in a hidden tab and the bot would be left at the door (rule 13).
 */
function Bot({ x, y, from, color, label, active, selected, onClick }: { x: number; y: number; from?: [number, number]; color: string; label: string; active?: boolean; selected?: boolean; onClick: () => void }) {
  const [sx, sy] = iso(x, y);
  const [pos, setPos] = useState<[number, number]>(() => (from ? iso(from[0], from[1]) : [sx, sy]));
  useEffect(() => {
    const t = setTimeout(() => setPos([sx, sy]), 40);
    return () => clearTimeout(t);
  }, [sx, sy]);
  const walking = Math.abs(pos[0] - sx) > 0.5 || Math.abs(pos[1] - sy) > 0.5;
  return (
    <g className="city-walker" style={{ transform: `translate(${pos[0]}px, ${pos[1]}px)`, cursor: "pointer" }} data-walking={walking || undefined} onClick={onClick} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && onClick()} aria-label={label}>
      <title>{label}</title>
      <ellipse cx="0" cy="2" rx="9" ry="4" fill="rgba(0,0,0,0.18)" />
      <g className={`city-step${active && !walking ? " city-bob" : ""}`}>
        <rect x="-8" y="-24" width="16" height="22" rx="8" fill="var(--surface-panel)" stroke={color} strokeWidth={selected ? 2.6 : 1.6} />
        <circle cx="-3" cy="-15" r="1.6" fill={color} />
        <circle cx="3" cy="-15" r="1.6" fill={color} />
        {active && <circle cx="0" cy="-30" r="2.4" fill={color} className="city-ping" />}
      </g>
    </g>
  );
}

function Office({ board, onPick, sel }: { board: Board; onPick: (id: string | null) => void; sel: string | null }) {
  const machines = board.machines;
  const W = 5, D = 4, GAP = 1; // room size in tiles
  const roomX = (i: number) => i * (W + GAP);
  const span = machines.length * (W + GAP);
  const by = (m: string, s: BoardState) => board.items.filter((i) => i.machine === m && i.state === s);
  const waiting = board.items.filter((i) => i.state === "waiting");
  const pending = board.items.filter((i) => i.state === "pending");
  // bounds of the drawing
  const corners = [iso(-0.6, -0.6, 3.2), iso(span, -0.6, 3.2), iso(span, D + 5.6), iso(-0.6, D + 5.6)];
  const minX = Math.min(...corners.map((p) => p[0])) - 14, maxX = Math.max(...corners.map((p) => p[0])) + 14;
  const minY = Math.min(...corners.map((p) => p[1])) - 8, maxY = Math.max(...corners.map((p) => p[1])) + 46;
  const tag = (x: number, y: number, z: number, title: string, sub: string, color: string) => {
    const [sx, sy] = iso(x, y, z);
    const w = Math.max(title.length * 6.6 + 22, sub.length * 5.4 + 22);
    return (
      <g transform={`translate(${sx - w / 2},${sy - 30})`}>
        <rect width={w} height="30" rx="8" fill="var(--surface-panel)" stroke="var(--tone-line-bright)" />
        <circle cx="10" cy="11" r="3" fill={color} />
        <text x="18" y="14.5" fontSize="11" fontWeight="700" fill="var(--tone-ink)">{title}</text>
        <text x="18" y="25" fontSize="9" fill="var(--tone-ink-faint)">{sub}</text>
      </g>
    );
  };
  return (
    <svg viewBox={`${minX} ${minY} ${maxX - minX} ${maxY - minY}`} className="office-svg w-full" style={{ maxHeight: "66vh" }} role="img" aria-label="The office: one room per machine">
      <style>{`.city-walker{transition:transform 1.8s cubic-bezier(.45,.05,.3,1)}.city-walker[data-walking] .city-step{animation:cityStep .32s linear infinite}@keyframes cityStep{50%{transform:translateY(-2px) rotate(-3deg)}}.city-bob{animation:cityBob 1.6s ease-in-out infinite}.city-ping{animation:cityPing 1.2s ease-in-out infinite}@keyframes cityBob{50%{transform:translateY(-3px)}}@keyframes cityPing{50%{opacity:.25}}@media (prefers-reduced-motion: reduce){.city-bob,.city-ping,.city-step{animation:none!important}.city-walker{transition:none}}`}</style>
      {/* the floor slab */}
      <polygon points={pts([iso(-0.6, -0.6), iso(span - GAP + 0.6, -0.6), iso(span - GAP + 0.6, D + 5.6), iso(-0.6, D + 5.6)])} fill="var(--surface-abyss)" stroke="var(--tone-line)" />
      {machines.map((m, i) => {
        const x0 = roomX(i);
        const run = by(m.label, "running");
        const done = by(m.label, "done").length;
        const failed = by(m.label, "failed").length;
        const tint = m.online ? "var(--ac-violet)" : "var(--tone-ink-faint)";
        return (
          <g key={m.host} opacity={m.online ? 1 : 0.45}>
            {/* floor, back wall, side wall */}
            <polygon points={pts([iso(x0, 0), iso(x0 + W, 0), iso(x0 + W, D), iso(x0, D)])} fill={`color-mix(in srgb, ${tint} ${run.length ? 14 : 6}%, var(--surface-panel))`} stroke="var(--tone-line-bright)" />
            <polygon points={pts([iso(x0, 0), iso(x0 + W, 0), iso(x0 + W, 0, 1.3), iso(x0, 0, 1.3)])} fill="var(--surface-panel)" stroke="var(--tone-line)" />
            <polygon points={pts([iso(x0, 0), iso(x0, D), iso(x0, D, 1.3), iso(x0, 0, 1.3)])} fill="var(--surface-panel-2)" stroke="var(--tone-line)" />
            {/* desks: 2 rows of 3 */}
            {[0, 1, 2, 3, 4, 5].map((d) => {
              const dx = x0 + 0.9 + (d % 3) * 1.45, dy = 0.9 + Math.floor(d / 3) * 1.6;
              return (
                <g key={d}>
                  <polygon points={pts([iso(dx, dy, 0.45), iso(dx + 0.9, dy, 0.45), iso(dx + 0.9, dy + 0.5, 0.45), iso(dx, dy + 0.5, 0.45)])} fill="var(--surface-panel)" stroke="var(--tone-line-bright)" />
                  <polygon points={pts([iso(dx + 0.25, dy + 0.1, 0.45), iso(dx + 0.65, dy + 0.1, 0.45), iso(dx + 0.65, dy + 0.1, 0.85), iso(dx + 0.25, dy + 0.1, 0.85)])} fill={run[d] ? tint : "var(--tone-line-bright)"} opacity={run[d] ? 0.9 : 0.6} />
                </g>
              );
            })}
            {run.slice(0, 6).map((it, d) => (
              <Bot key={it.id} x={x0 + 1.35 + (d % 3) * 1.45} y={1.75 + Math.floor(d / 3) * 1.6} from={[1.4, D + 2.4]} color="var(--ac-violet)" label={`${it.title} (${it.kindLabel}${it.engine ? `, ${it.engine}` : ""})`} active selected={sel === it.id} onClick={() => onPick(sel === it.id ? null : it.id)} />
            ))}
            {tag(x0 + W / 2, 0, 2.1, `${m.label}${m.master ? " ★" : ""}`, m.noSync ? "OneDrive not syncing" : !m.online ? "off" : run.length ? `${run.length} running${run.length > 6 ? " (6 shown)" : ""}` : `quiet${done ? ` · ${done} done today` : ""}${failed ? ` · ${failed} failed` : ""}`, !m.online ? "var(--ac-rose)" : run.length ? "var(--ac-violet)" : "var(--ac-lime)")}
          </g>
        );
      })}
      {/* front desk: what waits on you */}
      <polygon points={pts([iso(span * 0.3, D + 2.2), iso(span * 0.3 + 8, D + 2.2), iso(span * 0.3 + 8, D + 3.2), iso(span * 0.3, D + 3.2)])} fill="color-mix(in srgb, var(--ac-amber) 14%, var(--surface-panel))" stroke="var(--ac-amber)" />
      {waiting.slice(0, 10).map((it, i) => (
        <Bot key={it.id} x={span * 0.3 + 0.5 + i * 0.75} y={D + 2.9} color="var(--ac-amber)" label={`Waiting on you: ${it.title} (${it.kindLabel})`} selected={sel === it.id} onClick={() => onPick(sel === it.id ? null : it.id)} />
      ))}
      {tag(span * 0.3 + 4, D + 3.4, -0.6, "Waiting on you", waiting.length ? `${waiting.length}: click one to settle it` : "nothing", "var(--ac-amber)")}
      {/* inbox: what is queued */}
      <polygon points={pts([iso(0.4, D + 1.8), iso(2.6, D + 1.8), iso(2.6, D + 3), iso(0.4, D + 3)])} fill="var(--surface-panel)" stroke="var(--tone-line-bright)" />
      {pending.slice(0, 4).map((it, i) => (
        <Bot key={it.id} x={0.8 + i * 0.55} y={D + 2.7} color="var(--tone-ink-faint)" label={`Pending: ${it.title} (${it.kindLabel})`} selected={sel === it.id} onClick={() => onPick(sel === it.id ? null : it.id)} />
      ))}
      {tag(1.5, D + 3.2, -0.6, "Inbox", `${pending.length} pending`, "var(--tone-ink-faint)")}
      {/* done shelf */}
      <polygon points={pts([iso(span - GAP - 2.4, D + 1.8), iso(span - GAP - 0.4, D + 1.8), iso(span - GAP - 0.4, D + 1.8, 1), iso(span - GAP - 2.4, D + 1.8, 1)])} fill="color-mix(in srgb, var(--ac-lime) 16%, var(--surface-panel))" stroke="var(--tone-line-bright)" />
      {tag(span - GAP - 1.4, D + 3.2, -0.6, "Done shelf", `${board.counts.done} today${board.counts.failed ? ` · ${board.counts.failed} failed` : ""}`, "var(--ac-lime)")}
    </svg>
  );
}
