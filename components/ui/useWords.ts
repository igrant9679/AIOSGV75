"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { asideOf, leaveHere, leftHere, openHere, slotHere, type Left } from "@/lib/keptWords";
import { pageNet } from "@/lib/pageNet";

/** What `CameBack` says under the box. `since`: the words in it had been waiting. `other`: others had to give way to them. */
export interface Back {
  since: number | null;
  other: (Left & { bring: () => void; forget: () => void }) | null;
}

/**
 * Rule 342: `useState("")` for a box somebody writes in. What isn't sent yet is still there when the page loads again. `what` names the box:
 * "ask", `reply:<session>`, `card:<id>`; null keeps nothing. Setting "" forgets it, so a box that is emptied after sending needs nothing more.
 * So is a box that was left while it was being sent: its words went, unless others were written there since.
 * The third is for `CameBack`. The fourth puts words in the box that somebody didn't type: a suggestion, an example, a link's. What they had
 * written there is put beside it, to be brought back.
 */
export function useWords(what: string | null, start = ""): [string, (v: string | ((was: string) => string)) => void, Back | null, (words: string) => void] {
  const [text, put] = useState(start);
  const [since, setSince] = useState<number | null>(null);
  const [other, setOther] = useState<Left | null>(null);
  const now = useRef(start);
  /** the last words that were put in and not typed: nobody misses them */
  const given = useRef(start);
  const slot = useRef<string | null>(null);
  const shown = useRef(what);
  /** where the box had its words, once it is gone */
  const last = useRef<string | null>(null);

  useEffect(() => {
    // the same box for something else now: its words belong to what it was for
    if (shown.current !== what) {
      shown.current = what;
      now.current = start;
      given.current = start;
      put(start);
      setSince(null);
      setOther(null);
    }
    if (!what) return;
    let gone = false;
    void pageNet().then(() => {
      if (gone) return;
      const here = slotHere(what);
      slot.current = here;
      const open = openHere(here, now.current);
      setOther(open.other);
      if (open.since === null) return;
      now.current = open.text;
      put(open.text);
      // a card that was only drawn anew doesn't say so
      if (Date.now() - open.since > 60_000) setSince(open.since);
    });
    return () => {
      gone = true;
      last.current = slot.current;
      slot.current = null;
    };
    // `start` is what the box begins with, not something to begin again for
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [what]);

  const set = useCallback((v: string | ((was: string) => string)) => {
    const was = now.current;
    const next = typeof v === "string" ? v : v(was);
    now.current = next;
    put(next);
    setSince(null);
    if (slot.current) leaveHere(slot.current, next);
    else if (!next && was && last.current && leftHere(last.current)?.text === was) leaveHere(last.current, "");
  }, []);
  const aside = useCallback((l: Left | null) => {
    setOther(l);
    if (slot.current) leaveHere(asideOf(slot.current), l?.text ?? "", l?.at);
  }, []);
  /** somebody's own words in the box, if there are any */
  const mine = () => (now.current.trim() && now.current !== given.current ? { text: now.current, at: Date.now() } : null);
  const give = useCallback(
    (words: string) => {
      const was = mine();
      if (was && was.text !== words) aside(was);
      given.current = words;
      set(words);
    },
    [aside, set],
  );
  const bring = (l: Left) => {
    aside(mine());
    set(l.text);
  };
  return [text, set, since === null && !other ? null : { since, other: other && { ...other, bring: () => bring(other), forget: () => aside(null) } }, give];
}
