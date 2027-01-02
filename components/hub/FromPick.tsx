"use client";

import Link from "next/link";
import { CONNECT_AT, LOST_MAILBOX, mailboxSay, NO_MAILBOX, type FromView } from "@/lib/senderRules";

/** Rule 391: who an email comes from, beside who it goes to; a choice where several mailboxes are connected, and the way to connect one where none is. */
export default function FromPick({ from, id, onPick, disabled, look = "text-[13px]" }: { from?: FromView; /** picked just now */ id?: string; onPick?: (id: string) => void; disabled?: boolean; look?: string }) {
  if (!from) return null; // an older machine doesn't say it
  if (!from.list.length)
    return (
      <p className={`${look} break-words`} style={{ color: "var(--ac-amber)" }}>
        {NO_MAILBOX} <Link href={CONNECT_AT} className="inline-block min-h-[28px] underline">Connect one</Link>
      </p>
    );
  const at = id && from.list.some((m) => m.id === id) ? id : from.id;
  const now = from.list.find((m) => m.id === at) ?? from.list[0];
  return (
    <div className={`${look} flex min-w-0 flex-col gap-1 text-ink-dim`}>
      {from.lost && from.fixed ? (
        <p className="break-words" style={{ color: "var(--ac-amber)" }}>{LOST_MAILBOX} <Link href={CONNECT_AT} className="inline-block min-h-[28px] underline">Your mailboxes</Link></p>
      ) : from.list.length === 1 || from.fixed || !onPick ? (
        <p className="break-words">From <span className="font-medium text-ink">{mailboxSay(now)}</span></p>
      ) : (
        <label className="flex min-w-0 items-center gap-2">From
          <select className="min-h-[36px] min-w-0 max-w-full flex-1 cursor-pointer rounded-md border border-line bg-transparent px-2 text-ink sm:flex-none" disabled={disabled} value={at} onChange={(e) => onPick(e.target.value)}>
            {from.list.map((m) => <option key={m.id} value={m.id}>{mailboxSay(m)}</option>)}
          </select>
        </label>
      )}
      {from.lost && !from.fixed && at === from.id && <p className="break-words text-[12px]" style={{ color: "var(--ac-amber)" }}>The mailbox chosen for this isn&apos;t connected now, so it would go from this one. <Link href={CONNECT_AT} className="underline">Your mailboxes</Link></p>}
    </div>
  );
}
