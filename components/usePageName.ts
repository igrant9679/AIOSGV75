"use client";

import { useEffect, useSyncExternalStore } from "react";

/**
 * Rule 343: the bar at the top says a page's name (lib/accents.ts ROUTE_META). A page about ONE thing, a session, puts that thing's own name
 * there while it is open, and on the browser's tab; and it knows which page somebody came from, for its way back.
 */
let name: string | null = null;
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

/** This page is about `of`, until it is left. */
export function useNamePage(of: string | null): void {
  const n = of?.replace(/\s+/g, " ").trim();
  useEffect(() => {
    if (!n) return;
    const before = document.title;
    say(n);
    // the frame writes the app's name there once more when a page's data arrives: this one's name goes back over it. Compared with what
    // the browser made of it, not with what was written: it drops spaces, and a name it changed would be written without end
    let stands: string | null = null;
    const write = () => {
      if (document.title === stands) return;
      document.title = n;
      stands = document.title;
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

/**
 * The page before, kept with the page's own entry in the browser's history: Back and Forward bring it along, and so does loading the page
 * again. Whoever asks first after a page opened writes it down, the page itself or the frame (components/Shell.tsx).
 */
let here: string | null = null;
function before(): string | null {
  const state = (window.history.state ?? {}) as { mcFrom?: string | null };
  if (state.mcFrom !== undefined) return state.mcFrom;
  window.history.replaceState({ ...state, mcFrom: here }, "");
  return here;
}
/** The frame notes each page as it is shown. */
export const noteHere = (pathname: string): void => {
  before();
  here = pathname;
};
/** The page that Back goes to; null when this one was opened by itself (an alert, a bookmark). */
export const cameFrom = (): string | null => before();
/** This page under a shorter address (what stood in it has been used): no new entry, and it still knows where somebody came from. */
export const sameAs = (href: string): void => window.history.replaceState({ mcFrom: before() }, "", href);
