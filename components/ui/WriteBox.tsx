"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type TextareaHTMLAttributes } from "react";
import { leftAgo, sendsNow } from "@/lib/keptWords";
import type { Back } from "./useWords";

/** a phone or a tablet: its keyboard has no Shift+Enter */
const onTouch = () => window.matchMedia("(hover: none) and (pointer: coarse)").matches;
export function useTouch(): boolean {
  const [touch, setTouch] = useState(false);
  useEffect(() => setTouch(onTouch()), []);
  return touch;
}

/** Does this key send what is in the box? (lib/keptWords.ts `sendsNow`) */
export const enterSends = (e: KeyboardEvent, enter: "send" | "line"): boolean =>
  sendsNow({ key: e.key, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, composing: e.nativeEvent.isComposing }, { enter, touch: onTouch() });

/**
 * Rule 342: the box somebody writes a job, a reply or an answer in. It grows with its words up to 45% of the screen, and Enter sends only
 * where there is a Shift to hold for a new line. `enter`: what Enter alone does at a computer.
 */
export default function WriteBox({ value, onText, onSend, enter = "send", ...rest }: { value: string; onText: (v: string) => void; onSend?: () => void; enter?: "send" | "line" } & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange" | "onKeyDown">) {
  const box = useRef<HTMLTextAreaElement>(null);
  /** the height this gave it: another one is from the hand that dragged its corner, and stays */
  const gave = useRef("");
  const long = useRef(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || el.style.height !== gave.current) return;
    const at = window.scrollY;
    if (value.length < long.current) el.style.height = "";
    long.current = value.length;
    if (el.scrollHeight > el.clientHeight + 1) el.style.height = `${Math.min(el.scrollHeight + el.offsetHeight - el.clientHeight, Math.round(window.innerHeight * 0.45))}px`;
    gave.current = el.style.height;
    if (window.scrollY !== at) window.scrollTo(window.scrollX, at);
  }, [value]);
  return (
    <textarea
      {...rest}
      ref={box}
      value={value}
      onChange={(e) => onText(e.target.value)}
      onKeyDown={(e) => {
        if (!onSend || !enterSends(e, enter)) return;
        e.preventDefault();
        onSend();
      }}
    />
  );
}

/** Under a box whose words came back, or whose words gave way to others. */
export function CameBack({ at, clear }: { at: Back | null; clear: () => void }) {
  if (!at) return null;
  const { since, other } = at;
  const first = other?.text.trim().split("\n")[0] ?? "";
  const line = "flex flex-wrap items-center gap-x-3 text-[12px] text-ink-faint";
  const act = "min-h-[32px] cursor-pointer text-ink-dim underline hover:text-ink";
  return (
    <>
      {since !== null && (
        <p className={line}>
          <span>You left these words here {leftAgo(since, Date.now())}; they weren&apos;t sent.</span>
          <button type="button" onClick={clear} className={act}>
            Clear them
          </button>
        </p>
      )}
      {other && (
        <p className={line}>
          <span className="break-words">
            You had written something else here {leftAgo(other.at, Date.now())}: “{first.length > 70 ? `${first.slice(0, 70).trimEnd()}…` : first}”
          </span>
          <button type="button" onClick={other.bring} className={act}>
            Put it back
          </button>
          <button type="button" onClick={other.forget} className={act}>
            Forget it
          </button>
        </p>
      )}
    </>
  );
}
