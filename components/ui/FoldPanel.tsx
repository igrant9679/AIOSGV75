"use client";

import type { ReactNode } from "react";
import Panel from "./Panel";
import { useFold } from "./folds";
import { panelId } from "@/lib/settingsIndex";

/**
 * Rule 333: a part of a page that is set up once and seldom looked at: a title and how it stands, with the rest a press
 * away. It opens by itself when a link leads to it (/work#levelup) or "On this page" does. What is inside is only asked
 * for once it is open.
 */
export default function FoldPanel({ title, says, always, children, start = false }: { title: string; says?: ReactNode; /** on a phone too: it may say that something is wrong */ always?: boolean; children: ReactNode; start?: boolean }) {
  const [open, setOpen] = useFold(panelId(title), start);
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
