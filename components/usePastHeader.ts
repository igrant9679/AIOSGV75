"use client";

import { useEffect, useState } from "react";
import { APPEARANCE_EVENT } from "@/lib/appearance";

/**
 * Rule 329: whether the page's own header has gone up out of sight. It bears the page's name, so the bar above says the
 * name only from then on. True on a page that has no such header (the name must stand somewhere).
 */
export function usePastHeader(pathname: string): boolean {
  const [past, setPast] = useState(false);
  useEffect(() => {
    let o: IntersectionObserver | null = null;
    const look = () => {
      o?.disconnect();
      const el = [...document.querySelectorAll<HTMLElement>("main [data-page-header]")].find((x) => x.offsetParent !== null);
      if (!el || typeof IntersectionObserver === "undefined") return setPast(true);
      // the bar is ~50px high: the header counts as gone once its name is behind it
      o = new IntersectionObserver(([e]) => setPast(!e.isIntersecting), { rootMargin: "-72px 0px 0px 0px" });
      o.observe(el);
    };
    look();
    window.addEventListener(APPEARANCE_EVENT, look);
    return () => {
      o?.disconnect();
      window.removeEventListener(APPEARANCE_EVENT, look);
    };
  }, [pathname]);
  return past;
}
