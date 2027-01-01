"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

/** this near the end counts as being there */
const NEAR = 90;
/** this far up, a way back to the end is offered */
const FAR = 500;
const calm = () => ["none", "reduced"].includes(document.documentElement.dataset.motion ?? "") || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const gap = () => document.documentElement.scrollHeight - window.innerHeight - window.scrollY;
const jump = (top: number, smooth = false) => window.scrollTo({ top, behavior: smooth && !calm() ? "smooth" : "instant" });

/**
 * Rule 343: a page that is read from its end, like a chat. It opens there once there is something to read (`ready`), and stays there while
 * more comes, also when a picture or a longer reply box takes room; somebody who has scrolled up, or opened something, isn't moved.
 * `first`: the place of the first entry on the page. When older ones are added above, what was being read stays where it was.
 */
export function useEnd(box: RefObject<HTMLElement | null>, ready: boolean, of: string, first: number): { away: boolean; toEnd: () => void } {
  const [away, setAway] = useState(false);
  const at = useRef(true);
  const toEnd = useCallback(() => {
    at.current = true;
    jump(document.documentElement.scrollHeight, true);
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!ready || !el) return;
    at.current = true;
    jump(document.documentElement.scrollHeight);
    const far = () => setAway(gap() > FAR);
    const moved = () => {
      at.current = gap() < NEAR;
      far();
    };
    // what somebody opens is read from its top: the page doesn't run on to the end because it got longer
    const opened = (e: Event) => {
      if ((e.target as Element | null)?.closest?.("summary, [aria-expanded]")) at.current = false;
    };
    const grew = new ResizeObserver(() => {
      if (at.current) jump(document.documentElement.scrollHeight);
      far();
    });
    grew.observe(el);
    // the newest words stay above a phone's keyboard, and after the phone is turned
    const turned = () => at.current && jump(document.documentElement.scrollHeight);
    el.addEventListener("click", opened, true);
    window.addEventListener("scroll", moved, { passive: true });
    window.addEventListener("resize", turned);
    return () => {
      grew.disconnect();
      el.removeEventListener("click", opened, true);
      window.removeEventListener("scroll", moved);
      window.removeEventListener("resize", turned);
    };
  }, [box, ready, of]);

  // older entries came in above: measured from the end, the reader is where they were
  const was = useRef({ of, first, left: 0 });
  useEffect(() => {
    const before = was.current;
    if (before.of === of && first < before.first && !at.current) jump(document.documentElement.scrollHeight - before.left);
    was.current = { of, first, left: before.left };
  }, [of, first]);
  useEffect(() => {
    const note = () => (was.current.left = document.documentElement.scrollHeight - window.scrollY);
    window.addEventListener("scroll", note, { passive: true });
    return () => window.removeEventListener("scroll", note);
  }, []);
  return { away, toEnd };
}
