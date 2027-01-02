"use client";

import { useEffect } from "react";

/** Look now, then every `every` ms while the page is in front; one that comes back to the front looks at once (rules 386, 392). `load` has to stay the same between two draws (useCallback). */
export function useAgain(load: () => unknown, every: number): void {
  useEffect(() => {
    void load();
    const look = () => void (document.visibilityState === "visible" && load());
    const t = setInterval(look, every);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", look);
    };
  }, [load, every]);
}
