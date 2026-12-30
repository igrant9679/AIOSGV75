"use client";

import { useEffect, useState } from "react";

/**
 * How many things wait on the person, for the menu, the top bar and the phone's tab bar (rule 260): one request every
 * half minute for all three, none while the page is in the background, one at once when it comes back.
 */
export interface Counts {
  waiting: number;
  running: number;
}
let now: Counts | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
const seen = new Set<(c: Counts | null) => void>();

const load = async () => {
  if (document.visibilityState !== "visible") return;
  try {
    const j = (await (await fetch("/api/board?count=1")).json()) as Partial<Counts>;
    if (typeof j.waiting !== "number") return;
    now = { waiting: j.waiting, running: typeof j.running === "number" ? j.running : 0 };
    seen.forEach((f) => f(now));
  } catch {
    /* the last number stands until the next answer */
  }
};

/** Something was just settled on this page: the number follows at once, not half a minute later (rule 262). */
export const recount = (): void => void (seen.size && load());

export function useWaiting(): Counts | null {
  const [c, setC] = useState<Counts | null>(now);
  useEffect(() => {
    seen.add(setC);
    if (seen.size === 1) {
      timer = setInterval(load, 30_000);
      document.addEventListener("visibilitychange", load);
      void load();
    }
    setC(now);
    return () => {
      seen.delete(setC);
      if (!seen.size) {
        if (timer) clearInterval(timer);
        timer = null;
        document.removeEventListener("visibilitychange", load);
      }
    };
  }, []);
  return c;
}
