"use client";

import { useCallback, useState } from "react";

/** A box's width from the moment it is drawn: the box of a folded part comes long after the page (rule 353; the chart stayed empty). */
export function useWidth<T extends HTMLElement>(): [React.RefCallback<T>, number] {
  const [w, setW] = useState(0);
  const ref = useCallback((el: T | null) => {
    if (!el) return;
    const ro = new ResizeObserver((e) => setW(Math.floor(e[0].contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}
