"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { SETTLE_MS } from "@/lib/promptCardRules";

/**
 * Rule 312: which permission questions have a card on the page in front of the person ("perm:<machine>:<id>"). A question floats
 * until it is one of them: the Inbox makes its list only every ten seconds, and one from a terminal gives up after a minute.
 */
const cards = new Map<object, string>();
/** answered here a moment ago: its card has left the page, and the next list of what waits is up to 2.5 seconds away */
const answered = new Set<string>();
const NONE: string[] = [];
let all = NONE;
const readers = new Set<() => void>();
const put = (who: object, id: string | null) => {
  if (id) cards.set(who, id);
  else cards.delete(who);
  all = [...cards.values(), ...answered];
  readers.forEach((f) => f());
};
const read = (f: () => void) => {
  readers.add(f);
  return () => void readers.delete(f);
};

/** This card is on the page now. */
export function useShowsPrompt(card: { id: string }): void {
  const id = card.id.startsWith("perm:") ? card.id : null;
  useEffect(() => {
    if (!id) return;
    const who = {};
    put(who, id);
    return () => put(who, null);
  }, [id]);
}
/** It got its answer on this page: it doesn't come up again by floating. */
export function promptAnswered(id: string): void {
  if (!id.startsWith("perm:")) return;
  answered.add(id);
  put(answered, null);
}
/** …and all of them. */
export const usePromptsOnPage = (): string[] => useSyncExternalStore(read, () => all, () => NONE);

/** Has what stands here (`order`: its ids, joined) stood still long enough for a tap to be meant for it? The first moment after a change
 *  it hasn't, not only after the page has noticed. */
export function useSettled(order: string, ms = SETTLE_MS): boolean {
  const [calm, setCalm] = useState(order);
  useEffect(() => {
    const t = setTimeout(() => setCalm(order), order ? ms : 0);
    return () => clearTimeout(t);
  }, [order, ms]);
  return calm === order;
}
