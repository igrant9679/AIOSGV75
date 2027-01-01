"use client";

import { useEffect, useSyncExternalStore } from "react";

/**
 * Rule 343: the bar at the top says a page's name (lib/accents.ts ROUTE_META). A page about ONE thing, a session, puts that thing's own name
 * there while it is open, and on the browser's tab; and it knows which page somebody came from, for its way back.
 */
let name: string | null = null;
let here: string | null = null;
const heard = new Set<() => void>();
const say = (n: string | null) => {
  if (name === n) return;
  name = n;
  for (const f of heard) f();
};
const hear = (f: () => void) => {
  heard.add(f);
  return () => void heard.delete(f);
};

export const usePageName = (): string | null => useSyncExternalStore(hear, () => name, () => null);

/** This page is about `n`, until it is left. */
export function useNamePage(n: string | null): void {
  useEffect(() => {
    if (!n) return;
    const before = document.title;
    say(n);
    // the frame writes the app's name there once more when a page's data arrives: this one's name goes back over it
    const write = () => {
      if (document.title !== n) document.title = n;
    };
    write();
    const o = new MutationObserver(write);
    o.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      o.disconnect();
      say(null);
      document.title = before;
    };
  }, [n]);
}

/** The frame notes each page as it is shown. A page's own effects run before the frame's, so it still reads the one before. */
export const noteHere = (pathname: string): void => {
  here = pathname;
};
export const cameFrom = (): string | null => here;
