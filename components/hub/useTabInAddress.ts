"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * A page's tabs in its address (/mail?tab=rules, rule 296): an answer's button can open the right one, and a reload or
 * the browser's Back comes back to it. The first tab has no address of its own.
 */
export function useTabInAddress<T extends string>(tabs: readonly [T, ...T[]]): [T, (t: T) => void] {
  const [tab, setTab] = useState<T>(tabs[0]);
  useEffect(() => {
    const said = new URLSearchParams(window.location.search).get("tab");
    const known = tabs.find((t) => t === said);
    if (known) setTab(known);
    // the tabs of a page never change while it is open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const go = useCallback(
    (t: T) => {
      setTab(t);
      const q = new URLSearchParams(window.location.search);
      if (t === tabs[0]) q.delete("tab");
      else q.set("tab", t);
      const s = q.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${s ? `?${s}` : ""}${window.location.hash}`);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  return [tab, go];
}
