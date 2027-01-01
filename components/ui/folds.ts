"use client";

import { createContext, useEffect, useState } from "react";
import { partOfLink } from "@/lib/pageJumpRules";

/** Told when somebody goes to a part of the page ("On this page"), so a folded one opens. */
export const OPEN_PART = "mc-open-part";

/** Rule 349: inside this, every Panel with a title is one line that says how it stands, until somebody opens it. */
export const InFolds = createContext(false);

/** Is this part open? By itself when a link leads to it (/fleet#versions) or "On this page" does (rule 333). */
export function useFold(id: string | undefined, start = false) {
  const [open, setOpen] = useState(start);
  useEffect(() => {
    if (!id) return;
    const look = () => {
      if (window.location.hash === `#${id}`) setOpen(true);
    };
    const told = (e: Event) => {
      if ((e as CustomEvent<string>).detail === id) setOpen(true);
    };
    const pressed = (e: MouseEvent) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return; // that opens it in another tab
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (a && a.getAttribute("target") !== "_blank" && partOfLink((a as HTMLAnchorElement).href, window.location.href) === id) setOpen(true);
    };
    look();
    document.addEventListener("click", pressed);
    window.addEventListener("hashchange", look);
    window.addEventListener(OPEN_PART, told);
    return () => {
      document.removeEventListener("click", pressed);
      window.removeEventListener("hashchange", look);
      window.removeEventListener(OPEN_PART, told);
    };
  }, [id]);
  return [open, setOpen] as const;
}
