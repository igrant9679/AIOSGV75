"use client";

import { useState } from "react";
import { ACCENTS } from "@/lib/accents";
import type { BoardItem } from "@/lib/board";
import { canSnooze, lastCall, LONGEST_MS, snoozeChoices, untilSay, type SnoozeChoice } from "@/lib/snoozeRules";
import { Btn, Card, post } from "../InboxParts";

/**
 * `snoozed`: it was put off or brought back, which settles nothing. `stay`: nor did this; the card keeps its place. `back`: the answer
 * just given to an Autopilot run, to be taken back from the line that says it was sent (rule 307).
 */
export type SnoozeMsg = { text: string; bad?: boolean; snoozed?: boolean; stay?: boolean; back?: { host: string; id: string; item: string } };

/** "2026-12-31T08:00", as the browser's own picker wants it: this device's time */
const local = (t: number) => new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
/** The day and time under a choice; what is today has the time alone. */
const when = (c: SnoozeChoice, now: number) => {
  const s = untilSay(c.at, now);
  if (c.id === "before") return s; // its name says no day
  return s.startsWith("tomorrow") || (c.id === "monday" && s.includes(",") && c.label === "Monday") ? s.replace(/^[^,]+, /, "") : s;
};

/**
 * Rule 275: put this one off until later. The button stands in a card's last row; its choices open under that row, as big as
 * a thumb. The times are this device's. `ids`: everything a card of several stands for, put off together (rule 356); `item`
 * then says what the first of them allows.
 */
export function SnoozeButton({ item, ids, disabled, label = "Snooze", onDone }: { item: BoardItem; ids?: string[]; disabled?: boolean; label?: string; onDone: (m: SnoozeMsg) => void }) {
  /** when it was opened: the choices stay as they were while they are read */
  const [open, setOpen] = useState<number | null>(null);
  const [own, setOwn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!canSnooze(item, Date.now())) return null;
  const put = async (until: number) => {
    setBusy(true);
    setErr(null);
    // one after the other: each is a change of the same list
    for (const id of ids ?? [item.id]) {
      const r = await post("/api/inbox", { action: "snooze", id, until });
      if (!r.error) continue;
      setBusy(false);
      return setErr(r.error);
    }
    setBusy(false);
    setOpen(null);
    onDone({ text: `${ids && ids.length > 1 ? (ids.length === 2 ? "Both snoozed" : `All ${ids.length} snoozed`) : "Snoozed"} until ${untilSay(until, Date.now())}.`, snoozed: true });
  };
  const pick = () => {
    const t = own ? new Date(own).getTime() : NaN;
    if (Number.isFinite(t)) void put(t);
    else setErr("Pick a day and a time.");
  };
  const box = "min-h-[44px] cursor-pointer rounded-xl border px-3 py-1.5 text-left text-[13px] font-medium leading-snug disabled:cursor-default disabled:opacity-40";
  return (
    <>
      <button
        type="button"
        aria-expanded={open !== null}
        disabled={disabled || busy}
        onClick={() => {
          setErr(null);
          setOwn(null);
          setOpen(open === null ? Date.now() : null);
        }}
        className="min-h-[36px] cursor-pointer rounded-xl border px-3 text-[12px] font-medium disabled:cursor-default disabled:opacity-40"
        style={open !== null ? { borderColor: ACCENTS.violet.border, background: ACCENTS.violet.soft, color: ACCENTS.violet.base } : { borderColor: "var(--color-line)", color: "var(--color-ink-dim)" }}
      >
        {label}
      </button>
      {open !== null && (
        <div className="order-last flex basis-full flex-col gap-2" role="group" aria-label="Snooze until">
          <div className="grid grid-cols-2 gap-2">
            {snoozeChoices(new Date(open), item.stands, item.ends).map((c) => (
              <button key={c.id} type="button" disabled={busy} onClick={() => void put(c.id === "hour" || c.id === "three" ? c.at - open + Date.now() : c.at)} className={box} style={{ borderColor: ACCENTS.violet.border, background: ACCENTS.violet.soft, color: ACCENTS.violet.base }}>
                {c.label}
                <span className="block text-[11px] font-normal text-ink-dim">{when(c, open)}</span>
              </button>
            ))}
            <button type="button" aria-expanded={own !== null} disabled={busy} onClick={() => setOwn(own === null ? local(Math.ceil((Date.now() + 2 * 3600_000) / 1800_000) * 1800_000) : null)} className={`${box} border-line text-ink-dim`}>
              Another time
              <span className="block text-[11px] font-normal text-ink-faint">pick a day and time</span>
            </button>
          </div>
          {own !== null && (
            <div className="flex flex-wrap items-center gap-2">
              <input type="datetime-local" aria-label="Snooze until" value={own} min={local(Date.now())} max={local(item.stands ?? lastCall(item.ends, Date.now()) ?? Date.now() + LONGEST_MS)} onChange={(e) => setOwn(e.target.value)} className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-line bg-transparent px-3 text-[16px] text-ink outline-none focus:border-[var(--page-accent)]" />
              <Btn small kind="primary" disabled={busy} onClick={pick}>Snooze until then</Btn>
            </div>
          )}
          {err && <p role="alert" className="text-[12px]" style={{ color: ACCENTS.rose.base }}>{err}</p>}
        </div>
      )}
    </>
  );
}

/** What is put off, the next to come back first: folded, with a way to have one back or give it another time. */
export function SnoozedList({ items, canAct, onDone }: { items: BoardItem[]; canAct: boolean; onDone: (m: SnoozeMsg, id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  if (!items.length) return null;
  const now = Date.now();
  const back = async (i: BoardItem) => {
    setBusy(i.id);
    const r = await post("/api/inbox", { action: "snooze", id: i.id, until: 0 });
    setBusy(null);
    onDone(r.error ? { text: r.error, bad: true } : { text: "Back on the list.", snoozed: true }, i.id);
  };
  return (
    <>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="mt-2 flex min-h-[36px] cursor-pointer items-center gap-2 self-start text-[12px] font-medium text-ink-dim">
        {`Snoozed (${items.length})`}
        <span className="font-normal text-ink-faint">{open ? "hide" : `next one back ${untilSay(items[0].snooze?.until ?? now, now)}`}</span>
      </button>
      {open &&
        items.map((i) => (
          <Card key={i.id}>
            <p className="text-[11px] text-ink-faint">{[i.kindLabel, i.machine].filter(Boolean).join(" · ")}</p>
            <p className="mt-1 break-words text-[14px] text-ink">{i.title}</p>
            <p className="mt-1 text-[12px] text-ink-dim">{`Back ${untilSay(i.snooze?.until ?? now, now)}`}</p>
            {canAct && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Btn small disabled={busy !== null} onClick={() => void back(i)}>{busy === i.id ? "…" : "Bring back now"}</Btn>
                <SnoozeButton item={i} label="Another time" disabled={busy !== null} onDone={(m) => onDone(m, i.id)} />
              </div>
            )}
          </Card>
        ))}
    </>
  );
}
