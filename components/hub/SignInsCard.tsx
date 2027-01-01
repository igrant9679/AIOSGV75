"use client";

import { useState } from "react";
import { ACCENTS } from "@/lib/accents";
import type { BoardAction, BoardItem } from "@/lib/board";
import { glyphOf } from "@/lib/glyphRules";
import { groupWords, snoozeAs, type SignInKind } from "@/lib/signInGroupRules";
import { Btn, Card, post } from "../InboxParts";
import Glyph from "../ui/Glyph";
import CardLink from "./CardLink";
import { ago } from "./common";
import { SnoozeButton, type SnoozeMsg } from "./SnoozeButton";

/** `ids`: every item it settles, so the whole card can be put off at once */
type Done = (m: SnoozeMsg, ids: string[]) => void;

/** One machine: how its sign-in stands, its button, and the rest of its own card when it is asked for. */
function Row({ item, canAct, owner, onDone }: { item: BoardItem; canAct: boolean; owner: boolean; onDone: Done }) {
  // with no button there, what to type at that machine is all its card is for
  const [open, setOpen] = useState(!item.hrefLabel);
  const [busy, setBusy] = useState(false);
  const act = async (a: BoardAction) => {
    setBusy(true);
    const r = await post(a.path, a.body, a.method);
    setBusy(false);
    onDone(r.error ? { text: `${a.label}: ${r.error}`, bad: true } : { text: a.said ?? `${item.machine ?? "That machine"}: ${a.label.toLowerCase()}.` }, [item.id]);
  };
  return (
    <li className="border-t border-line py-2.5 first:border-t-0">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="break-words text-[14px] font-medium leading-snug text-ink">{item.machine}</p>
          <p className="mt-0.5 text-[12px] leading-snug text-ink-dim [overflow-wrap:anywhere]">
            {item.signIn?.says}
            {item.back !== undefined && <span className="text-ink-faint"> · back from your snooze</span>}
          </p>
        </div>
        {item.href && item.hrefLabel && (
          <CardLink href={item.href} className="flex min-h-[44px] shrink-0 items-center rounded-xl border px-3 text-[13px] font-medium" style={{ borderColor: ACCENTS.violet.border, background: ACCENTS.violet.soft, color: ACCENTS.violet.base }}>
            {item.hrefLabel}
          </CardLink>
        )}
      </div>
      <button type="button" aria-expanded={open} aria-label={`${open ? "Less" : "More"} about ${item.machine ?? "it"}`} onClick={() => setOpen(!open)} className="min-h-[32px] cursor-pointer text-[12px] text-ink underline">
        {open ? "less" : "more"}
      </button>
      {open && (
        <div className="pb-1">
          {item.detail && <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-ink-dim [overflow-wrap:anywhere]">{item.detail}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {item.href && !item.hrefLabel && (
              <CardLink href={item.href} className="flex min-h-[36px] items-center rounded-xl border border-line px-3 text-[12px] text-ink-dim">
                Open
              </CardLink>
            )}
            {(item.actions ?? []).map((a) => (
              <Btn key={a.label} small kind={a.style} disabled={!canAct || busy} onClick={() => void act(a)}>
                {busy ? "…" : a.label}
              </Btn>
            ))}
            {owner && <SnoozeButton item={item} label="Snooze this one" disabled={busy} onDone={(m) => onDone(m, [item.id])} />}
          </div>
        </div>
      )}
    </li>
  );
}

/** Rule 356: the same sign-in on several machines, as one card: said once, then a row for each machine. */
export function SignInsCard({ kind, items, canAct, owner, onDone }: { kind: SignInKind; items: BoardItem[]; canAct: boolean; owner: boolean; onDone: Done }) {
  const { title, text } = groupWords(kind, items);
  const since = items.map((i) => i.at).filter((t): t is number => t !== undefined);
  return (
    <Card tone="amber">
      <div className="flex items-center gap-2 text-[11px]">
        <Glyph of={glyphOf(items[0])} />
        <span className="rounded-md px-1.5 py-0.5 font-medium" style={{ background: ACCENTS.amber.soft, color: ACCENTS.amber.base }}>
          {items[0].kindLabel}
        </span>
        <span className="min-w-0 flex-1" />
        {since.length > 0 && <span className="shrink-0 text-ink-faint">{ago(Math.max(...since))}</span>}
      </div>
      <p className="mt-2 break-words text-[15px] font-medium leading-snug text-ink">{title}</p>
      <p className="mt-1 break-words text-[13px] leading-relaxed text-ink-dim">{text}</p>
      <ul className="mt-2 border-t border-line">
        {items.map((i) => (
          <Row key={i.id} item={i} canAct={canAct} owner={owner} onDone={onDone} />
        ))}
      </ul>
      {owner && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <SnoozeButton item={snoozeAs(items)} ids={items.map((i) => i.id)} label={items.length === 2 ? "Snooze both" : `Snooze all ${items.length}`} onDone={(m) => onDone(m, items.map((i) => i.id))} />
        </div>
      )}
    </Card>
  );
}
