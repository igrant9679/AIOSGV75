"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { leaveHere, leftHere, slotHere } from "@/lib/keptWords";
import { pageNet } from "@/lib/pageNet";

/**
 * Rule 342: `useState("")` for a box somebody writes in. What isn't sent yet is still there when the page loads again. `what` names the box:
 * "ask", `reply:<session>`, `card:<id>`; null keeps nothing. Setting "" forgets it, so a box that is emptied after sending needs nothing more.
 * `back`: since when the words had been waiting, when they came back; null as soon as something is typed.
 */
export function useWords(what: string | null, start = ""): [string, (v: string | ((was: string) => string)) => void, number | null] {
  const [text, put] = useState(start);
  const [back, setBack] = useState<number | null>(null);
  const now = useRef(start);
  const slot = useRef<string | null>(null);
  const shown = useRef(what);

  useEffect(() => {
    // the same box for something else now: its words belong to what it was for
    if (shown.current !== what) {
      shown.current = what;
      now.current = start;
      put(start);
      setBack(null);
    }
    if (!what) return;
    let gone = false;
    void pageNet().then(() => {
      if (gone) return;
      const here = slotHere(what);
      slot.current = here;
      if (now.current) return leaveHere(here, now.current);
      const l = leftHere(here);
      if (!l) return;
      now.current = l.text;
      put(l.text);
      // a card that was only drawn anew doesn't say so
      if (Date.now() - l.at > 60_000) setBack(l.at);
    });
    return () => {
      gone = true;
      slot.current = null;
    };
    // `start` is what the box begins with, not something to begin again for
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [what]);

  const set = useCallback((v: string | ((was: string) => string)) => {
    const next = typeof v === "string" ? v : v(now.current);
    now.current = next;
    put(next);
    setBack(null);
    if (slot.current) leaveHere(slot.current, next);
  }, []);
  return [text, set, back];
}
