"use client";

import { ageSay, kindsSay, waitsSay, type NetWaits } from "@/lib/netWaitsRules";
import Glyph from "../ui/Glyph";
import CardLink from "./CardLink";

/**
 * Rule 382: what waits on the owner in the other networks they manage, a line each that opens the Inbox there. It was told
 * only by an alert, or found by switching networks to look.
 */
export default function OtherNetworks({ nets, plain }: { nets: NetWaits[] | undefined; /** inside a card that has a frame already */ plain?: boolean }) {
  if (!nets?.length) return null;
  return (
    <>
      {nets.map((n) => {
        const age = ageSay(n.at, Date.now());
        const line = (
          <>
            <Glyph of={{ icon: "globe", hue: "blue" }} dot={n.holds ? "amber" : undefined} calm={<span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: n.holds ? "var(--ac-amber)" : "var(--tone-line-bright)" }} />} />
            <span className="min-w-0 flex-1">
              <span className="block break-words text-[13px] leading-5 text-ink">
                <b className="font-semibold">{n.name}</b>: {waitsSay(n)}
              </span>
              <span className="line-clamp-2 break-words text-[12px] text-ink-faint">{[age, kindsSay(n.kinds)].filter(Boolean).join(" · ")}</span>
            </span>
            {n.href && <span className="shrink-0 self-center text-[12px] text-ink-dim underline">Open</span>}
          </>
        );
        const look = plain ? "hub-line" : "hub-line !mx-0 rounded-xl border border-line bg-panel !px-3";
        return n.href ? (
          <CardLink key={n.id} href={n.href} className={look}>
            {line}
          </CardLink>
        ) : (
          <div key={n.id} className={look}>
            {line}
          </div>
        );
      })}
    </>
  );
}
