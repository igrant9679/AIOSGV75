"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { Board } from "@/lib/board";
import type { GotDone } from "@/lib/gotDoneRules";
import { HIGH, WIDE, greeting, inOrder, places, shortName } from "@/lib/fleetPictureRules";
import Emblem from "../Emblem";
import Labyrinth from "../ui/Labyrinth";

/**
 * Rule 329: the Hub's header. What matters this minute in three figures, and the fleet as a picture: every machine around
 * Daedalus, lit while it works, dark while it is off. All of it from the same answer the cards below use.
 */
export default function HubHero({ board, done, name }: { board: Board | null; done: GotDone | null; name: string }) {
  // the clock of this browser, not the server's: said only once the page is here
  const [hello, setHello] = useState("Welcome back");
  useEffect(() => setHello(greeting(new Date().getHours())), []);
  const machines = inOrder(board?.machines ?? []);
  const up = machines.filter((m) => m.online).length;
  const running = board?.items.filter((i) => i.state === "running").length ?? 0;
  const figures: { label: string; value: string; href: string; hot?: boolean }[] = [
    { label: "Waiting on you", value: board ? String(board.counts.waiting) : "–", href: "/inbox", hot: !!board?.counts.waiting },
    { label: "Running now", value: board ? String(running) : "–", href: "/city" },
    { label: "Done, last day", value: done ? String(done.total) : "–", href: "#done" },
    { label: "Machines on", value: board ? `${up}/${machines.length}` : "–", href: "/fleet" },
  ];
  return (
    <section data-page-header className="vivid-only hub-hello hub-hero" data-hue="today" aria-label="Right now">
      <Labyrinth seed="/" rings={11} className="hub-hero-lab" />
      <div className="hub-hero-words">
        <h2 className="hub-hero-hello">{`${hello}${name ? `, ${name}` : ""}`}</h2>
        <p className="hub-hero-say">{!board ? "Looking at your fleet…" : running ? `${running} thing${running === 1 ? " is" : "s are"} being worked on right now.` : "Nothing is being worked on right now."}</p>
        <div className="hub-figures">
          {figures.map((f) => (
            <Link key={f.label} href={f.href} className="hub-figure" data-hot={f.hot ? "" : undefined}>
              <span className="hub-figure-n">{f.value}</span>
              <span className="hub-figure-l">{f.label}</span>
            </Link>
          ))}
        </div>
      </div>
      <FleetPicture machines={machines} board={board} />
    </section>
  );
}

function FleetPicture({ machines, board }: { machines: Board["machines"]; board: Board | null }) {
  const at = places(machines.length);
  const busy = (label: string) => board?.items.filter((i) => i.machine === label && i.state === "running").length ?? 0;
  const say = machines.map((m) => `${m.label}: ${!m.online ? "off" : busy(m.label) ? `${busy(m.label)} running` : "on"}`).join(", ");
  return (
    <Link href="/fleet" className="fleet-picture" aria-label={machines.length ? `Your machines. ${say}` : "Your machines"} title="Your machines: open Fleet">
      <svg viewBox={`0 0 ${WIDE} ${HIGH}`} aria-hidden>
        <ellipse cx={WIDE / 2} cy={HIGH / 2} rx="150" ry="88" className="fp-ring" />
        <ellipse cx={WIDE / 2} cy={HIGH / 2} rx="98" ry="56" className="fp-ring fp-ring-in" />
        {machines.map((m, i) => (
          <line key={m.host} x1={WIDE / 2} y1={HIGH / 2} x2={at[i].x} y2={at[i].y} className="fp-line" data-off={m.online ? undefined : ""} data-busy={busy(m.label) ? "" : undefined} />
        ))}
        {machines.map((m, i) => {
          const p = at[i];
          const n = busy(m.label);
          const r = n ? 13 : 8;
          const dx = p.side === "left" ? -r - 8 : p.side === "right" ? r + 8 : 0;
          const dy = p.side === "over" ? -r - 7 : p.side === "under" ? r + 16 : 4;
          return (
            <g key={m.host} className="fp-node" data-off={m.online ? undefined : ""} data-busy={n ? "" : undefined}>
              {n > 0 && <circle cx={p.x} cy={p.y} r={r + 6} className="fp-halo" />}
              <circle cx={p.x} cy={p.y} r={r} className="fp-dot" />
              {n > 0 && (
                <text x={p.x} y={p.y + 4} textAnchor="middle" className="fp-n">
                  {n}
                </text>
              )}
              <text x={p.x + dx} y={p.y + dy} textAnchor={p.side === "left" ? "end" : p.side === "right" ? "start" : "middle"} className="fp-name">
                {shortName(m.label)}
              </text>
            </g>
          );
        })}
      </svg>
      <span className="fleet-picture-mid">
        <Emblem size={64} />
      </span>
    </Link>
  );
}
