"use client";

import { useState } from "react";
import { habitSays, habitText, habitTitle, outageLine, type DownHabit } from "@/lib/outageRules";
import Anchor from "../ui/Anchor";
import { FirstFew } from "./MailRow";
import { SmallButton } from "./SessionPanel";

type Run = (key: string, body: unknown, done?: (j: Record<string, unknown>) => string) => Promise<Record<string, unknown> | undefined>;

/** Rule 358: a website that keeps going down, as one matter, with its times to hand to whoever hosts it. */
export default function MailKeepsDown({ list, busy, run, say }: { list: (DownHabit & { open?: boolean })[]; busy: string | null; run: Run; say: (text: string) => void }) {
  if (!list.length) return null;
  const copy = async (h: DownHabit) => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
    const ok = await (navigator.clipboard?.writeText(habitText(h, zone)) ?? Promise.reject()).then(() => true, () => false);
    say(ok ? `Copied: the ${h.list.length} times ${h.host} was reported down.` : "This browser didn't let Daedalus copy. Open “The times” and select them there.");
  };
  return (
    <Anchor id="keeps-going-down">
      <div className="panel flex flex-col p-0" style={{ borderColor: "var(--ac-amber)" }}>
        <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">Keeps going down</p>
        {list.map((h) => (
          <Row key={h.host} h={h} busy={busy} run={run} copy={() => void copy(h)} />
        ))}
        <p className="border-t border-line px-4 py-2 text-[12px] text-ink-faint">Whoever hosts the website can look up in the server&apos;s log what happened at these times.</p>
      </div>
    </Anchor>
  );
}

function Row({ h, busy, run, copy }: { h: DownHabit & { open?: boolean }; busy: string | null; run: Run; copy: () => void }) {
  const [times, setTimes] = useState(false);
  return (
    <div className="flex flex-col gap-2 border-b border-line px-4 py-3 last:border-b-0">
      <p className="text-[13px] text-ink [overflow-wrap:anywhere]">
        <b>{habitTitle(h)}</b>
        {h.open ? " · one report is still open" : ""}
      </p>
      <p className="text-[12px] leading-5 text-ink-dim">{habitSays(h, Date.now())}</p>
      <div className="flex flex-wrap items-center gap-2">
        <SmallButton onClick={copy}>Copy the times</SmallButton>
        <SmallButton onClick={() => setTimes(!times)}>{times ? "Hide the times" : "The times"}</SmallButton>
        <SmallButton disabled={busy === `kd${h.host}`} title="It comes back once the website was reported down three more times" onClick={() => void run(`kd${h.host}`, { action: "keeps-down-done", host: h.host }, (j) => String(j.said ?? "Done."))}>
          Done
        </SmallButton>
      </div>
      {times && (
        <div className="flex flex-col rounded-lg border border-line">
          <FirstFew list={h.list} first={8} row={(o) => <p key={o.at} className="border-b border-line px-3 py-1.5 text-[12px] text-ink-dim last:border-b-0">{outageLine(o)}</p>} />
        </div>
      )}
    </div>
  );
}
