"use client";

import { useEffect, useState } from "react";
import { netNow, pageNet, personNow } from "@/lib/pageNet";
import { looked, type Looked } from "@/lib/gotDoneRules";

const EVERY = 15_000;

/**
 * Rule 345: when this browser was last at this page, in this network, before this visit (0: never, or not known yet). Half an hour
 * without a touch ends a visit, so a page that stood open all night has the night to tell when somebody comes back to it.
 */
export function useLooked(what: string): number {
  const [since, setSince] = useState(0);
  useEffect(() => {
    let live = true;
    let slot = "";
    let last = 0;
    const here = () => {
      const now = Date.now();
      if (!slot || document.visibilityState !== "visible" || now - last < EVERY) return;
      last = now;
      try {
        let was: Looked | null = null;
        try {
          was = JSON.parse(localStorage.getItem(slot) ?? "null");
        } catch {
          // not ours, or cut short: as on a first visit
        }
        const is = looked(was, now);
        localStorage.setItem(slot, JSON.stringify(is));
        setSince(is.since);
      } catch {
        // a browser that keeps nothing: nothing is marked as new
      }
    };
    void pageNet().then(() => {
      if (!live) return;
      slot = `mc-looked|${personNow() ?? ""}|${netNow() ?? ""}|${what}`;
      here();
    });
    const on = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const e of on) window.addEventListener(e, here, { passive: true });
    document.addEventListener("visibilitychange", here);
    return () => {
      live = false;
      for (const e of on) window.removeEventListener(e, here);
      document.removeEventListener("visibilitychange", here);
    };
  }, [what]);
  return since;
}
