"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { rowAt, rowSeen } from "@/lib/threadStepsRules";

/** this near the end counts as being there */
const NEAR = 90;
/** this far up, a way back to the end is offered */
const FAR = 500;
/** on its way to the end: as long as a smooth scroll may take */
const GOING = 2_000;
const calm = () => ["none", "reduced"].includes(document.documentElement.dataset.motion ?? "") || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const gap = () => document.documentElement.scrollHeight - window.innerHeight - window.scrollY;
const jump = (top: number, smooth = false) => window.scrollTo({ top, behavior: smooth && !calm() ? "smooth" : "instant" });

/**
 * Rule 343: a page that is read from its end, like a chat. It opens there once there is something to read (`ready`), and stays there while
 * more comes, also when a picture or a longer reply box takes room. Somebody who has scrolled up, or opened something in the conversation
 * (`.talk-body`), isn't moved: the row they read (`.talk-row`, its place in `data-at`) stays where it is, whatever comes or goes above it.
 * Not every browser does that by itself (an iPhone doesn't), so app/session.css switches it off and it is done here. `shown`: what the page
 * shows; each change of it is looked at before it is painted.
 */
export function useEnd(box: RefObject<HTMLElement | null>, ready: boolean, of: string, shown: unknown): { away: boolean; toEnd: () => void } {
  const [away, setAway] = useState(false);
  const at = useRef(true);
  /** sent to the end at this time, and not there yet */
  const going = useRef(0);
  /** the first row in sight, and how far down it stands */
  const reads = useRef<{ at: number; top: number } | null>(null);

  const note = useCallback(() => {
    const rows = box.current?.getElementsByClassName("talk-row");
    if (!rows?.length) return;
    const under = box.current?.querySelector(".talk-head")?.getBoundingClientRect().bottom ?? 0;
    const row = rows[rowSeen(rows.length, (i) => rows[i].getBoundingClientRect().bottom, Math.max(0, under))] as HTMLElement | undefined;
    reads.current = row ? { at: Number(row.dataset.at), top: row.getBoundingClientRect().top } : null;
  }, [box]);
  /** at the end it stays there; further up, the row that was read goes back to its place */
  const keep = useCallback(() => {
    if (at.current) jump(document.documentElement.scrollHeight);
    else if (reads.current) {
      const rows = box.current?.getElementsByClassName("talk-row");
      const row = rows?.[rowAt(rows.length, (i) => Number((rows[i] as HTMLElement).dataset.at), reads.current.at)];
      const off = row ? row.getBoundingClientRect().top - reads.current.top : 0;
      if (Math.abs(off) >= 1) jump(window.scrollY + off);
    }
    note();
  }, [box, note]);

  const toEnd = useCallback(() => {
    at.current = true;
    going.current = Date.now();
    jump(document.documentElement.scrollHeight, true);
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!ready || !el) return;
    at.current = true;
    going.current = 0;
    jump(document.documentElement.scrollHeight);
    note();
    const far = () => setAway(!going.current && gap() > FAR);
    let last = window.scrollY;
    const moved = () => {
      const near = gap() < NEAR;
      // a browser tells of its own jump to the end a moment later, when the page may have grown again: only a page that went up was scrolled
      const up = window.scrollY < last - 1;
      last = window.scrollY;
      // a smooth scroll passes everything in between: that isn't somebody reading there
      if (near || Date.now() - going.current > GOING) going.current = 0;
      if (!going.current) at.current = near || (at.current && !up);
      far();
      note();
    };
    // a hand on the page ends its way down
    const held = () => (going.current = 0);
    // what somebody opens is read from its top: the page doesn't run on to the end because it got longer
    const opened = (e: Event) => {
      const t = e.target as Element | null;
      if (t?.closest?.(".talk-body") && t.closest("summary, [aria-expanded]")) at.current = false;
    };
    const grew = new ResizeObserver(() => {
      keep();
      far();
    });
    grew.observe(el);
    // the newest words stay above a phone's keyboard, and after the phone is turned
    const turned = () => at.current && jump(document.documentElement.scrollHeight);
    el.addEventListener("click", opened, true);
    window.addEventListener("scroll", moved, { passive: true });
    window.addEventListener("wheel", held, { passive: true });
    window.addEventListener("touchmove", held, { passive: true });
    window.addEventListener("resize", turned);
    return () => {
      grew.disconnect();
      el.removeEventListener("click", opened, true);
      window.removeEventListener("scroll", moved);
      window.removeEventListener("wheel", held);
      window.removeEventListener("touchmove", held);
      window.removeEventListener("resize", turned);
    };
  }, [box, ready, of, keep, note]);

  // as much can come at the end as goes at the beginning: then nothing got longer, and every row moved
  useLayoutEffect(() => {
    if (ready) keep();
  }, [shown, ready, keep]);
  return { away, toEnd };
}
