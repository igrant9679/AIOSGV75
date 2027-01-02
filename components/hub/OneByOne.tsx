"use client";

import { useEffect, useRef, useState } from "react";
import type { BoardItem } from "@/lib/board";
import { parseRef } from "@/lib/draftRules";
import { endSays, goBack, keepPutOff, nextUp, OFFERS, passed, placeIn, putOff, settled, startRound, type Round } from "@/lib/oneByOneRules";
import { givesUp } from "@/lib/snoozeRules";
import { waitGroup } from "@/lib/waitGroups";
import { Btn, Card } from "../InboxParts";
import { DraftCard } from "./DraftCard";
import type { SnoozeMsg } from "./SnoozeButton";
import { AskedCard, isOffer, readAhead, Waiting } from "./WaitingCard";

/**
 * Rule 262: what waits, one card at a time: the whole message, its buttons, and the next one as soon as this one is
 * settled. The cards are the Inbox's own; nothing can be done here that can't be done in the list.
 */
type Msg = SnoozeMsg;
/** the next card's buttons stand where the last one's stood, and a message moves a card down: a second tap must not hit them */
const GUARD_MS = 700;
const PUT_OFF_KEY = "mc-put-off";
const readPutOff = (): Record<string, number> => {
  try {
    return keepPutOff(JSON.parse(localStorage.getItem(PUT_OFF_KEY) ?? "{}"), Date.now());
  } catch {
    return {};
  }
};

export function OneByOne({ round, setRound, waiting, offers, checking, canAct, owner, onDone, onList }: { round: Round; setRound: (r: Round) => void; waiting: BoardItem[]; offers: BoardItem[]; checking: boolean; canAct: boolean; owner: boolean; onDone: (m: Msg, id: string) => void; onList: () => void }) {
  const items = round.kind === OFFERS ? offers : waiting.filter((i) => !round.kind || waitGroup(i) === round.kind);
  const rows = items.map((i) => ({ id: i.id, at: i.at, group: waitGroup(i), ends: givesUp(i), ...(i.soon ? { due: i.due } : {}), ...(i.holds ? { holds: true } : {}), ...(i.part ? { of: i.part.of } : {}) }));
  // what was put off in an earlier round comes last in this one; what is put off now is the round's own `later`
  const [before] = useState(readPutOff);
  const up = nextUp(rows, round, before);
  const listed = items.find((i) => i.id === up.now);
  /** the card on screen as it was last listed: it stays when it leaves the list while it is being read */
  const [held, setHeld] = useState<BoardItem | null>(null);
  const item = listed ?? (held?.id === up.now ? held : undefined);
  const left = Boolean(item && !listed && !checking);
  const after = items.find((i) => i.id === up.after);
  const place = placeIn(rows, round);

  useEffect(() => {
    if (listed) setHeld(listed);
  }, [listed]);
  // what is shown is pinned, so that a new arrival never takes its place; what an older visit pinned and is gone lets go
  useEffect(() => {
    if (round.at === null && up.now !== null) setRound({ ...round, at: up.now });
    else if (round.at !== null && !item && !checking) setRound(passed(round, Date.now()));
  }, [round, up.now, item, checking, setRound]);

  const [ready, setReady] = useState(true);
  const guard = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hold = () => {
    setReady(false);
    clearTimeout(guard.current);
    guard.current = setTimeout(() => setReady(true), GUARD_MS);
  };
  useEffect(() => () => clearTimeout(guard.current), []);
  const shown = useRef<string | null>(null);
  const head = useRef<HTMLParagraphElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const id = item?.id ?? null;
  useEffect(() => {
    const was = shown.current;
    shown.current = id;
    if (was === null || was === id) return;
    top.current?.scrollIntoView({ block: "start" });
    head.current?.focus({ preventScroll: true });
    hold();
  }, [id]);

  const nextId = after?.sessionKey && (after.id.startsWith("needs:") || isOffer(after)) ? after.id : null;
  const nextKey = after?.sessionKey;
  useEffect(() => {
    if (!nextId || !nextKey) return;
    const t = setTimeout(() => void readAhead(nextId, nextKey), 800);
    return () => clearTimeout(t);
  }, [nextId, nextKey]);

  const done = (m: Msg, about?: string) => {
    if (!item) return;
    // the next card is about something else: what was sent says to whom
    const name = item.title.length > 48 ? `${item.title.slice(0, 47).trimEnd()}…` : item.title;
    if (m.bad) hold();
    else setRound((m.snoozed ? passed : settled)(round, Date.now()));
    // a session that asked something newer since: that is the one that was answered
    onDone(m.text ? { ...m, text: `${name}: ${m.text}` } : m, about ?? item.id);
  };
  const later = () => {
    if (!item) return;
    const now = Date.now();
    if (left) return setRound(passed(round, now));
    try {
      localStorage.setItem(PUT_OFF_KEY, JSON.stringify({ ...readPutOff(), [item.id]: now }));
    } catch {}
    setRound(putOff(round, item.id, now));
  };
  const canGoBack = round.later.some((x) => rows.some((r) => r.id === x));

  const bar = (say: string) => (
    <div className="flex min-h-[36px] items-center gap-3">
      <p ref={head} tabIndex={-1} aria-live="polite" className="text-[17px] font-semibold tracking-tight text-ink outline-none">
        {say}
      </p>
      <span className="flex-1" />
      <button type="button" onClick={onList} className="min-h-[36px] cursor-pointer px-1 text-[13px] text-ink underline">
        Show the list
      </button>
    </div>
  );

  if (!item) {
    if (checking)
      return (
        <div ref={top} className="one-by-one">
          {bar("Looking at what waits on you…")}
        </div>
      );
    const back = round.later.filter((x) => rows.some((r) => r.id === x)).length;
    const others = round.kind ? waiting.length - (round.kind === OFFERS ? 0 : rows.length) : 0;
    const say = endSays({ settled: round.settled, later: back, others, offers: offers.length, kind: round.kind });
    return (
      <div ref={top} className="one-by-one">
        {bar(say.title)}
        <Card>
          <p className="text-[14px] leading-relaxed text-ink-dim">{say.line}</p>
          <div className="mt-3 flex flex-col gap-2 empty:hidden">
            {others > 0 && (
              <Btn kind="primary" onClick={() => setRound(startRound(Date.now()))}>
                {round.kind === OFFERS ? "Go through what waits" : "Go through the rest"}
              </Btn>
            )}
            {back > 0 && (
              <Btn onClick={() => setRound({ ...round, later: [], touched: Date.now() })}>
                {back === 1 ? "Go through the one you left" : `Go through the ${back} you left`}
              </Btn>
            )}
            {offers.length > 0 && round.kind !== OFFERS && (
              <Btn onClick={() => setRound(startRound(Date.now(), { kind: OFFERS }))}>
                {offers.length === 1 ? "See the next step on offer" : `See the ${offers.length} next steps on offer`}
              </Btn>
            )}
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div ref={top} className="one-by-one">
      {bar(round.kind === OFFERS ? `Next step ${place.n} of ${place.of}` : `${place.n} of ${place.of}`)}
      <div className="one-line" aria-hidden>
        <span style={{ width: `${Math.round(((place.n - 1) / place.of) * 100)}%` }} />
      </div>
      <div key={item.id} inert={!ready} className="one-card flex flex-col gap-3">
        {left && !(item.sessionKey && /^(?:needs|next):/.test(item.id)) && <p className="text-[13px] text-ink-dim">This one has left the list: it was settled somewhere else, or it is no longer needed.</p>}
        {item.draft && parseRef(item.draft) ? (
          <DraftCard id={item.draft} item={item} startOpen canAct={canAct} onClose={later} onDone={(m) => done(m)} />
        ) : /^(?:needs|next):/.test(item.id) ? (
          <AskedCard asked={{ id: item.id, session: item.sessionKey }} listed={item} ready left={left} canAct={canAct} owner={owner} onDone={done} />
        ) : (
          <div inert={left} className={left ? "opacity-60" : undefined}>
            <Waiting item={item} canAct={canAct} owner={owner} onDone={(m) => done(m)} />
          </div>
        )}
        <div className="flex items-center gap-2">
          {canGoBack && (
            <Btn small onClick={() => setRound(goBack(round, rows, Date.now()))}>
              Back
            </Btn>
          )}
          <Btn onClick={later}>{left ? "Next" : up.after ? "Later: show me the next one" : "Later"}</Btn>
        </div>
      </div>
    </div>
  );
}
