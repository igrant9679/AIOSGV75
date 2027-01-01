"use client";

import { useEffect, useState } from "react";
import { habitSays, habitText, habitTitle, outageLine, type DownHabit } from "@/lib/outageRules";
import Anchor from "../ui/Anchor";
import { FirstFew } from "./MailRow";
import { SmallButton } from "./SessionPanel";

type Run = (key: string, body: unknown, done?: (j: Record<string, unknown>) => string) => Promise<Record<string, unknown> | undefined>;

/** Rule 358: a website that keeps going down, as one matter, with its times to hand to whoever hosts it. */
export default function MailKeepsDown({ list, busy, run }: { list: DownHabit[]; busy: string | null; run: Run }) {
  if (!list.length) return null;
  const copy = async (h: DownHabit) => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
    return (navigator.clipboard?.writeText(habitText(h, zone)) ?? Promise.reject()).then(() => true, () => false);
  };
  return (
    <Anchor id="keeps-going-down">
      <div className="panel flex flex-col p-0" style={{ borderColor: "var(--ac-amber)" }}>
        <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">Keeps going down</p>
        {list.map((h) => (
          <Row key={h.host} h={h} busy={busy} run={run} copy={() => copy(h)} />
        ))}
        <p className="border-t border-line px-4 py-2 text-[12px] text-ink-faint">Whoever hosts the website can look up in the server&apos;s log what happened at these times.</p>
      </div>
    </Anchor>
  );
}

function Row({ h, busy, run, copy }: { h: DownHabit; busy: string | null; run: Run; copy: () => Promise<boolean> }) {
  const [times, setTimes] = useState(false);
  /** undefined: not pressed, or a while ago */
  const [copied, setCopied] = useState<boolean>();
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(undefined), 4000);
    return () => clearTimeout(t);
  }, [copied]);
  const press = async () => {
    const ok = await copy();
    setCopied(ok);
    if (!ok) setTimes(true); // to select them there
  };
  return (
    <div className="flex flex-col gap-2 border-b border-line px-4 py-3 last:border-b-0">
      <p className="text-[13px] text-ink [overflow-wrap:anywhere]">
        <b>{habitTitle(h)}</b>
      </p>
      <p className="text-[12px] leading-5 text-ink-dim">{habitSays(h, Date.now())}</p>
      <div className="flex flex-wrap items-center gap-2">
        <SmallButton onClick={() => void press()}>{copied ? "Copied" : "Copy the times"}</SmallButton>
        <SmallButton open={times} onClick={() => setTimes(!times)}>{times ? "Hide the times" : "The times"}</SmallButton>
        <SmallButton disabled={busy === `kd${h.host}`} title="It comes back once the website was reported down three more times" onClick={() => void run(`kd${h.host}`, { action: "keeps-down-done", host: h.host }, (j) => String(j.said ?? "Done."))}>
          Done
        </SmallButton>
      </div>
      <p role="status" className={copied === undefined ? "sr-only" : "text-[12px] text-ink-dim"}>
        {copied ? `The ${h.list.length} times are copied, ready to paste into a message.` : copied === false ? "This browser didn't let Daedalus copy. Select the times here instead." : ""}
      </p>
      {times && (
        <div className="flex flex-col rounded-lg border border-line">
          <FirstFew list={h.list} first={8} row={(o) => <p key={o.at} className="border-b border-line px-3 py-1.5 text-[12px] text-ink-dim last:border-b-0">{outageLine(o)}</p>} />
        </div>
      )}
    </div>
  );
}
