"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { IconTrash } from "../icons";

/** How soon after the first press a second one counts: a double tap isn't an answer to a question nobody has read yet. */
const TOO_SOON = 400;

/**
 * Rule 348: the small bin at the end of a goal, a task, a build or a chat. It showed only under a mouse, so on a phone nobody saw it, and a finger
 * that landed there deleted at once. `.uncovered` (app/globals.css) shows it where there is no mouse, and it asks: the first press says "Delete?".
 */
export default function RemoveButton({ what, onRemove, size = 14 }: { what: string; onRemove: () => unknown; size?: number }) {
  const [sure, setSure] = useState(false);
  const since = useRef(0);
  useEffect(() => {
    if (!sure) return;
    const t = setTimeout(() => setSure(false), 4000);
    return () => clearTimeout(t);
  }, [sure]);
  const press = (e: MouseEvent) => {
    e.stopPropagation();
    if (!sure) {
      since.current = Date.now();
      return setSure(true);
    }
    if (Date.now() - since.current < TOO_SOON) return;
    setSure(false);
    void onRemove();
  };
  return (
    <button
      type="button"
      onClick={press}
      onBlur={() => setSure(false)}
      data-sure={sure || undefined}
      aria-label={sure ? `Yes, delete ${what}` : `Delete ${what}`}
      className="uncovered flex shrink-0 cursor-pointer items-center justify-center rounded-lg p-1.5 text-[12px] font-semibold text-ink-faint hover:bg-white/[0.06] hover:text-neon-rose"
      style={sure ? { color: "var(--ac-rose)" } : undefined}
    >
      {sure ? "Delete?" : <IconTrash width={size} height={size} />}
    </button>
  );
}
