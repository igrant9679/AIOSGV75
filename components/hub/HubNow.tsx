"use client";

import Link from "next/link";
import type { Board, BoardItem } from "@/lib/board";
import { askHref } from "@/lib/inboxRules";
import { dueSay } from "@/lib/deadlineRules";
import { byNeed, byNewest, firstSay } from "@/lib/snoozeRules";
import { glyphOf } from "@/lib/glyphRules";
import Glyph from "../ui/Glyph";
import CardLink from "./CardLink";
import OtherNetworks from "./OtherNetworks";
import { ago } from "./common";

/**
 * Beside the Hub's box (rule 260): what waits on you, each line opening that one question in the Inbox, and what is running
 * now. It used to be a row of links the menu already had, and a number.
 */
const FEW = 5;

function Line({ item, href, waits }: { item: BoardItem; href: string; waits?: boolean }) {
  return (
    <CardLink href={href} className="hub-line">
      <Glyph of={glyphOf(item)} dot={waits ? "amber" : "lime"} calm={<span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: waits ? "var(--ac-amber)" : "var(--ac-lime)" }} />} />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 break-words text-[13px] leading-5 text-ink">{item.title}</span>
        {waits && item.soon && item.due && <span className="block text-[12px]" style={{ color: "var(--ac-amber)" }}>{dueSay(item.due, Date.now())}</span>}
        <span className="block truncate text-[12px] text-ink-faint">{[item.kindLabel, item.machine, item.at ? ago(item.at) : ""].filter(Boolean).join(" · ")}</span>
      </span>
    </CardLink>
  );
}

export default function HubNow({ board }: { board: Board | null }) {
  const waits = (board?.items ?? []).filter((i) => i.state === "waiting").sort(byNeed);
  const held = firstSay(waits);
  const runs = (board?.items ?? []).filter((i) => i.state === "running").sort(byNewest);
  return (
    <>
      <section className="panel p-4" aria-label="Waiting on you">
        <div className="flex items-baseline justify-between gap-3 pb-1">
          <h2 className="text-[15px] font-semibold text-ink">Waiting on you</h2>
          {waits.length > FEW && (
            <Link href="/inbox" className="hub-more">
              All {waits.length}
            </Link>
          )}
        </div>
        {held && <p className="pb-1 text-[12px] text-ink-faint">{held}</p>}
        {!board && <p className="py-2 text-[13px] text-ink-faint">Looking…</p>}
        {board && !waits.length && <p className="py-2 text-[13px] text-ink-dim">{board.elsewhere?.length ? "Nothing in this network." : <>Nothing. You&apos;re clear.</>}</p>}
        {waits.slice(0, FEW).map((i) => (
          <Line key={i.id} item={i} href={askHref(i)} waits />
        ))}
        <OtherNetworks nets={board?.elsewhere} plain />
      </section>
      <section className="panel p-4" aria-label="Running now">
        <div className="flex items-baseline justify-between gap-3 pb-1">
          <h2 className="text-[15px] font-semibold text-ink">Running now</h2>
          <Link href="/city" className="hub-more">
            Board
          </Link>
        </div>
        {!board && <p className="py-2 text-[13px] text-ink-faint">Looking…</p>}
        {board && !runs.length && <p className="py-2 text-[13px] text-ink-dim">Nothing is running on your machines.</p>}
        {runs.slice(0, FEW).map((i) => (
          <Line key={i.id} item={i} href={i.href ?? "/city"} />
        ))}
        {runs.length > FEW && <p className="pt-1 text-[12px] text-ink-faint">and {runs.length - FEW} more</p>}
      </section>
    </>
  );
}
