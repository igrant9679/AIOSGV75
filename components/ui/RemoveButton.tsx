"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { IconTrash } from "../icons";

/** How soon after the first press a second one counts: a double tap isn't an answer to a question nobody has read yet. */
const TOO_SOON = 400;

interface Props {
  /** what goes, for whoever hears it: "the goal “Write”" */
  what: string;
  onRemove: () => unknown;
  /** what the second press does */
  verb?: "Delete" | "Remove" | "Clear" | "Discard" | "Disconnect" | "Retire";
  /** what stands there while it asks, where the verb alone says too little: "Retire for good?" */
  ask?: string;
  /** its word is shown instead of the bin, in this look (left out: that of the small buttons) */
  words?: boolean;
  look?: string;
  /** the bin is always there; otherwise it stands back until the mouse is on its row (`group`) */
  always?: boolean;
  size?: number;
  disabled?: boolean;
  title?: string;
}

const BIN = "flex shrink-0 items-center justify-center rounded-lg p-1.5 text-[12px] font-semibold text-ink-faint hover:bg-white/[0.06] hover:text-neon-rose";
const WORD = "small-btn rounded-md border border-line px-2 py-1 font-mono text-[10px] text-ink-dim transition-colors hover:bg-white/[0.06]";

/**
 * The one button that takes something away, and it asks: the first press says "Delete?", the second does it. Rule 348 made it for goals, tasks,
 * builds and chats (a finger that landed on a bin deleted at once); since rule 360 nothing that is kept goes at one press.
 */
export default function RemoveButton({ what, onRemove, verb = "Delete", ask, words, look, always, size = 14, disabled, title }: Props) {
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
      disabled={disabled}
      title={title}
      data-sure={sure || undefined}
      aria-label={sure ? `Yes, ${verb.toLowerCase()} ${what}` : `${verb} ${what}`}
      className={`cursor-pointer disabled:cursor-default disabled:opacity-40 ${words ? (look ?? WORD) : `${BIN} ${always ? "" : "uncovered"}`}`}
      style={sure ? { color: "var(--ac-rose)" } : undefined}
    >
      {sure ? (ask ?? `${verb}?`) : words ? verb : <IconTrash width={size} height={size} />}
    </button>
  );
}
