"use client";

import { useCallback, useEffect, useState } from "react";
import { MENU_ALL_EVENT, MENU_ALL_KEY, readMenuAll } from "@/lib/coreMenu";

/**
 * "Show everything" in the menu (rule 165): this browser's own choice. Starts as the short menu on the
 * server and on first paint (no flash of the long one), then reads the stored choice.
 */
export function useMenuAll(): [boolean, (v: boolean) => void] {
  const [all, setAll] = useState(false);
  useEffect(() => {
    const read = () => {
      try {
        setAll(readMenuAll(localStorage.getItem(MENU_ALL_KEY)));
      } catch {
        setAll(false);
      }
    };
    read();
    window.addEventListener(MENU_ALL_EVENT, read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(MENU_ALL_EVENT, read);
      window.removeEventListener("storage", read);
    };
  }, []);
  const set = useCallback((v: boolean) => {
    try {
      if (v) localStorage.setItem(MENU_ALL_KEY, "1");
      else localStorage.removeItem(MENU_ALL_KEY);
    } catch {
      /* private browsing: the choice lasts for this page only */
    }
    setAll(v);
    window.dispatchEvent(new Event(MENU_ALL_EVENT));
  }, []);
  return [all, set];
}
