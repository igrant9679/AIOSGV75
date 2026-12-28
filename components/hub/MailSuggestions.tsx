"use client";

import { useEffect, useRef, useState } from "react";
import { MAX_TERMS, doText, shortWhen, whenText } from "@/lib/mailFilterRules";
import { howMany, together, type NewRule, type Suggestion } from "@/lib/mailHabitRules";
import { SmallButton } from "./SessionPanel";

/** Rule 245: the rules Daedalus suggests from how the owner sorts their mail, above the rules they have. Rule 246:
 *  senders whose mail goes to one place (Trash, a folder) are one list, taken together. */

export type SuggestView = { on: boolean; items: Suggestion[]; no: number; at: number | null; looking: boolean; read: number; errors: string[] };

const USE: Partial<Record<Suggestion["kind"], string>> = { narrow: "Change it", drop: "Change it", off: "Switch it off" };
const FIRST = 5;
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export default function MailSuggestions(p: { view?: SuggestView; busy: boolean; labels: (ids?: string[]) => string[] | undefined; use: (s: Suggestion) => void; useMany: (ids: string[]) => Promise<{ said?: string; error?: string }>; edit: (s: Pick<Suggestion, "rule" | "change">) => void; no: (s: Suggestion) => void; look: () => void; back: () => void }) {
  const { view: v } = p;
  const [all, setAll] = useState(false);
  /** every list there has been, so the answer to a press stays where the list was */
  const [seen, setSeen] = useState<string[]>([]);
  // an agents' home on older code sends none
  if (!v || (!v.on && !v.items.length)) return null;
  const lists = together(v.items);
  // about a rule they have: first, and never behind "Show more"
  const about = v.items.filter((s) => s.change);
  const single = v.items.filter((s) => !s.change && !lists.some((l) => l.includes(s)));
  const shown = all ? single : single.slice(0, FIRST);
  const count = howMany(v.items);
  const say = (s: Suggestion) =>
    s.kind === "off" ? { b: "Switch off a rule of yours", then: `${s.rule.name ? `${s.rule.name}: ` : ""}${shortWhen(s.rule, p.labels(s.rule.accounts))} → ${doText(s.rule)}` }
    : s.kind === "drop" ? { b: `Take ${s.out!.join(" and ")} out of a rule of yours`, then: `${s.rule.name ?? shortWhen(s.rule, p.labels(s.rule.accounts))} → ${doText(s.rule)}` }
    : s.kind === "narrow" ? { b: "Make a rule of yours narrower", then: `${whenText(s.rule, p.labels(s.rule.accounts))} → ${doText(s.rule)}` }
    : { b: whenText(s.rule, p.labels(s.rule.accounts)), then: `→ ${doText(s.rule)}` };
  const places = [...new Set([...lists.map(keyOf), ...seen])];
  if (lists.some((l) => !seen.includes(keyOf(l)))) setSeen(places);
  const row = (s: Suggestion) => {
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
  };
  return (
    <div className="panel flex flex-col p-0">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <p className="min-w-0 flex-1 basis-64 text-sm font-semibold text-ink">{`Suggested from how you sort your mail${count ? ` · ${count}` : ""}`}</p>
        <SmallButton disabled={p.busy || v.looking} title="Counts again where your mail is. Only headers are read, and nothing is moved." onClick={p.look}>
          {v.looking ? "Looking…" : "Look again"}
        </SmallButton>
      </div>
      {!v.items.length && (
        <p className="px-4 py-3 text-[13px] text-ink-faint">
          {v.looking ? "Counting where your mail is. This takes a few minutes." : v.at ? "Nothing to suggest right now. Move mail into folders as you like: when a pattern shows, it is offered here." : "The first look through your folders comes by itself, about half an hour after a mailbox is connected."}
        </p>
      )}
      {about.map(row)}
      {places.map((k) => (
        <Together key={k} list={lists.find((l) => keyOf(l) === k) ?? []} busy={p.busy} labels={p.labels} useMany={p.useMany} edit={p.edit} no={p.no} />
      ))}
      {shown.map(row)}
      {(single.length > FIRST || v.no > 0) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
          {single.length > FIRST && <SmallButton onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${single.length - FIRST} more`}</SmallButton>}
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

const keyOf = (l: Suggestion[]) => `${l[0].rule.action} ${l[0].rule.folder ?? ""}`;
const address = (s: Suggestion) => s.rule.from?.[0] ?? "";
/** the sender's name; a rule for a whole company is not one person's */
const nameOf = (s: Suggestion) => (address(s).startsWith("@") ? "" : (s.examples[0]?.from ?? "").replace(/<.*/, "").replace(/"/g, "").trim()) || address(s);
/** The names of the first few: one name once, however many addresses it writes from. */
const someNames = (l: Suggestion[]) => {
  const names = [...new Set(l.map(nameOf))];
  return names.length > 4 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ");
};

/**
 * Senders whose mail is deleted unopened, or kept in one folder: a list to tick, and one rule for the ticked ones. The list has to be open
 * before anything can be pressed, and what comes in while it is open is not ticked: nobody agrees to a name they haven't seen.
 */
function Together(p: { list: Suggestion[]; busy: boolean; labels: (ids?: string[]) => string[] | undefined; useMany: (ids: string[]) => Promise<{ said?: string; error?: string }>; edit: (s: { rule: NewRule }) => void; no: (s: Suggestion) => void }) {
  const [ticks, setTicks] = useState<Set<string> | null>(null);
  const [told, setTold] = useState<{ said?: string; error?: string } | null>(null);
  const top = useRef<HTMLDivElement>(null);
  // the list closes (or is gone): what came of it must be on the screen
  useEffect(() => {
    if (told) top.current?.scrollIntoView({ block: "center" });
  }, [told]);
  // the ones to look at first come last, unticked
  const list = [...p.list.filter((s) => !s.note), ...p.list.filter((s) => s.note)];
  const picked = list.filter((s) => ticks?.has(s.id));
  const boxes = new Set(list.map((s) => (s.rule.accounts ?? []).join()));
  const flip = (id: string) => setTicks((t) => {
    const n = new Set(t);
    if (!n.delete(id)) n.add(id);
    return n;
  });
  const answer = told && (
    <p role="status" className="border-b border-line break-words px-4 py-2.5 text-[13px]" style={{ color: told.error ? "var(--ac-rose)" : "var(--ac-lime)" }}>{told.error ?? told.said}</p>
  );
  if (!list.length) return answer && <div ref={top}>{answer}</div>;
  const count = list.reduce((n, s) => n + s.count, 0).toLocaleString();
  const trash = list[0].kind === "trash";
  const folder = list[0].rule.folder ?? "";
  const place = trash ? "Trash" : folder;
  return (
    <>
      <div ref={top} className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <div className="min-w-0 flex-1 basis-64">
          <p className="break-words text-[13px] text-ink">
            <b>{trash ? `${list.length} senders whose mail you delete without opening` : `${list.length} senders whose mail you put in ${folder}`}</b>
          </p>
          <p className="break-words text-[13px] text-ink">{`→ Move to ${place}, one rule for all you tick${boxes.size > 1 ? " in a mailbox" : ""}`}</p>
          <p className="break-words text-[12px] text-ink-faint">{`${someNames(list)}. ${trash ? `You deleted ${count} of their emails.` : `${count} of their emails are there.`}`}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <SmallButton accent={!ticks} onClick={() => (setTold(null), setTicks(ticks ? null : new Set(list.filter((s) => !s.note).map((s) => s.id))))}>
            {ticks ? "Close the list" : "Choose which"}
          </SmallButton>
        </div>
      </div>
      {answer}
      {ticks && (
        <div className="border-b border-line">
          {list.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line py-2 pl-6 pr-4">
              <label className="flex min-w-0 flex-1 basis-64 cursor-pointer items-start gap-2.5">
                <input type="checkbox" className="mt-0.5 shrink-0" checked={ticks.has(s.id)} disabled={p.busy} onChange={() => flip(s.id)} />
                <span className="min-w-0">
                  <span className="block break-words text-[13px] text-ink">
                    {nameOf(s) === address(s) ? address(s) : `${nameOf(s)} · ${address(s)}`}
                    {boxes.size > 1 ? ` · ${(p.labels(s.rule.accounts) ?? ["every mailbox"]).join(", ")}` : ""}
                  </span>
                  <span className="block break-words text-[12px] text-ink-faint">{`${s.why}${s.examples[0]?.subject ? ` The newest: "${s.examples[0].subject.length > 70 ? `${s.examples[0].subject.slice(0, 68).trimEnd()}…` : s.examples[0].subject}".` : ""}`}</span>
                  {s.note && <span className="block break-words text-[12px]" style={{ color: "var(--ac-amber)" }}>{s.note}</span>}
                </span>
              </label>
              <SmallButton disabled={p.busy} title="It won't be suggested again" onClick={() => p.no(s)}>
                Not this one
              </SmallButton>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
            <SmallButton
              accent
              disabled={p.busy || !picked.length}
              onClick={async () => {
                const r = await p.useMany(picked.map((s) => s.id));
                if (!r.error) setTicks(null);
                setTold(r);
              }}
            >
              {`Move to ${place.split("/").pop()} from now on · ${picked.length}`}
            </SmallButton>
            <SmallButton
              disabled={p.busy || !picked.length || picked.length > MAX_TERMS}
              title={picked.length > MAX_TERMS ? `One rule holds up to ${MAX_TERMS} senders: tick fewer to change it first` : "Opens them as one rule you can change (another folder, say) and try before you save it"}
              onClick={() => {
                const own = [...new Set(picked.flatMap((s) => s.rule.accounts ?? []))];
                p.edit({ rule: { ...picked[0].rule, from: [...new Set(picked.map(address))], accounts: own } });
              }}
            >
              Edit first
            </SmallButton>
            <SmallButton disabled={p.busy} onClick={() => setTicks(picked.length === list.length ? new Set() : new Set(list.map((s) => s.id)))}>
              {picked.length === list.length ? "Untick all" : "Tick all"}
            </SmallButton>
          </div>
          <p className="px-4 pb-2.5 text-[12px] text-ink-faint">{`For new mail. ${trash ? "An email from them that looks important, or holds a sign-in code, still stays in your inbox" : "A sign-in code from them still stays in your inbox, you are still told about important mail"}, and what the rule moves can be put back for 30 days.`}</p>
        </div>
      )}
    </>
  );
}
