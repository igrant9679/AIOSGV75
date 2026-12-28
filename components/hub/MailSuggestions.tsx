"use client";

import { useState } from "react";
import { doText, whenText } from "@/lib/mailFilterRules";
import type { Suggestion } from "@/lib/mailHabitRules";
import { SmallButton } from "./SessionPanel";

/** Rule 245: the rules Daedalus suggests from how the owner sorts their mail, above the rules they have. */

export type SuggestView = { on: boolean; items: Suggestion[]; no: number; at: number | null; looking: boolean; read: number; errors: string[] };

const USE: Partial<Record<Suggestion["kind"], string>> = { narrow: "Change it", off: "Switch it off" };
const FIRST = 5;
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export default function MailSuggestions(p: { view?: SuggestView; busy: boolean; labels: (ids?: string[]) => string[] | undefined; use: (s: Suggestion) => void; edit: (s: Suggestion) => void; no: (s: Suggestion) => void; look: () => void; back: () => void }) {
  const { view: v } = p;
  const [all, setAll] = useState(false);
  // an agents' home on older code sends none
  if (!v || (!v.on && !v.items.length)) return null;
  const items = all ? v.items : v.items.slice(0, FIRST);
  const say = (s: Suggestion) =>
    s.kind === "off" ? { b: "Switch off a rule of yours", then: `${whenText(s.rule, p.labels(s.rule.accounts))} → ${doText(s.rule)}` }
    : s.kind === "narrow" ? { b: "Make a rule of yours narrower", then: `${whenText(s.rule, p.labels(s.rule.accounts))} → ${doText(s.rule)}` }
    : { b: whenText(s.rule, p.labels(s.rule.accounts)), then: `→ ${doText(s.rule)}` };
  return (
    <div className="panel flex flex-col p-0">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <p className="min-w-0 flex-1 basis-64 text-sm font-semibold text-ink">{`Suggested from how you sort your mail${v.items.length ? ` · ${v.items.length}` : ""}`}</p>
        <SmallButton disabled={p.busy || v.looking} title="Counts again where your mail is. Only headers are read, and nothing is moved." onClick={p.look}>
          {v.looking ? "Looking…" : "Look again"}
        </SmallButton>
      </div>
      {!v.items.length && (
        <p className="px-4 py-3 text-[13px] text-ink-faint">
          {v.looking ? "Counting where your mail is. This takes a minute or two." : v.at ? "Nothing to suggest right now. Move mail into folders as you like: when a pattern shows, it is offered here." : "The first look through your folders comes by itself, about half an hour after a mailbox is connected."}
        </p>
      )}
      {items.map((s) => {
        const t = say(s);
        const subject = s.examples.find((e) => e.subject)?.subject;
        return (
          <div key={s.id} className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
            <div className="min-w-0 flex-1 basis-64">
              <p className="break-words text-[13px] text-ink">
                <b>{t.b}</b>
              </p>
              <p className="break-words text-[13px] text-ink">{t.then}</p>
              <p className="break-words text-[12px] text-ink-faint">{`${s.why}${subject ? ` For example "${subject.length > 90 ? `${subject.slice(0, 88).trimEnd()}…` : subject}".` : ""}`}</p>
              {s.note && <p className="break-words text-[12px]" style={{ color: "var(--ac-amber)" }}>{s.note}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <SmallButton accent disabled={p.busy} onClick={() => p.use(s)}>
                {USE[s.kind] ?? "Use it"}
              </SmallButton>
              <SmallButton disabled={p.busy} title="Opens it as a rule you can change and try before you save it" onClick={() => p.edit(s)}>
                Edit first
              </SmallButton>
              <SmallButton disabled={p.busy} title="It won't be suggested again" onClick={() => p.no(s)}>
                Not this one
              </SmallButton>
            </div>
          </div>
        );
      })}
      {(v.items.length > FIRST || v.no > 0) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
          {v.items.length > FIRST && <SmallButton onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${v.items.length - FIRST} more`}</SmallButton>}
          {v.no > 0 && (
            <SmallButton disabled={p.busy} onClick={p.back}>
              {`Bring back the ${v.no === 1 ? "one" : v.no} you turned down`}
            </SmallButton>
          )}
        </div>
      )}
      {v.errors.map((e) => (
        <p key={e} className="break-words px-4 pt-2 text-[12px]" style={{ color: "var(--ac-amber)" }}>{`Couldn't look through ${e}`}</p>
      ))}
      <p className="px-4 py-2 text-[12px] text-ink-faint">
        {`${v.at ? `Last look ${day(v.at)}: ${v.read.toLocaleString()} emails of the last 180 days. ` : ""}It counts where you put mail and how you answered, once a week, without what Daedalus moved itself. No message text is read and no AI is used. Nothing changes until you press a button. If your mailbox already files some of these by itself, press Not this one.`}
      </p>
    </div>
  );
}
