"use client";

import { useEffect, useState, type ReactNode } from "react";
import Panel from "./Panel";
import { panelId } from "@/lib/settingsIndex";

/** Told when somebody goes to a part of the page ("On this page"), so a folded one opens. */
export const OPEN_PART = "mc-open-part";

/**
 * Rule 333: a part of a page that is set up once and seldom looked at: a title and how it stands, with the rest a press
 * away. It opens by itself when a link leads to it (/work#levelup) or "On this page" does. What is inside is only asked
 * for once it is open.
 */
export default function FoldPanel({ title, says, always, children, start = false }: { title: string; says?: ReactNode; /** on a phone too: it may say that something is wrong */ always?: boolean; children: ReactNode; start?: boolean }) {
  const [open, setOpen] = useState(start);
  const id = panelId(title);
  useEffect(() => {
    const look = () => {
      if (window.location.hash === `#${id}`) setOpen(true);
    };
    const told = (e: Event) => {
      if ((e as CustomEvent<string>).detail === id) setOpen(true);
    };
    look();
    window.addEventListener("hashchange", look);
    window.addEventListener(OPEN_PART, told);
    return () => {
      window.removeEventListener("hashchange", look);
      window.removeEventListener(OPEN_PART, told);
    };
  }, [id]);
  return (
    <Panel
      title={title}
      right={
        <span className="flex min-w-0 items-center gap-3">
          {says && <span className={`min-w-0 truncate font-mono text-[10px] text-ink-faint ${always ? "" : "hidden sm:inline"}`}>{says}</span>}
          <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="small-btn shrink-0 cursor-pointer rounded-md border border-line px-2 py-1 font-mono text-[10px] text-ink-dim transition-colors hover:bg-white/[0.06]">
            {open ? "Hide" : "Show"}
          </button>
        </span>
      }
    >
      {open && children}
    </Panel>
  );
}
