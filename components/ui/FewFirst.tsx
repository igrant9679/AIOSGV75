"use client";

import { useState, type ReactNode } from "react";

/**
 * Rule 344: a list of what has been begins with the newest few; the rest is a tap away. One more than `few` is shown with them: a button for
 * one row is a row. Rule 351: a list that can be hundreds long comes `step` at a time.
 */
export default function FewFirst<T>({ of, few, step, draw, className = "self-start" }: { of: T[]; few: number; step?: number; draw: (x: T, i: number) => ReactNode; className?: string }) {
  const [upTo, setUpTo] = useState(few);
  const left = of.length - upTo;
  const short = left > 1;
  const next = step && left > step + 1 ? step : left;
  return (
    <>
      {(short ? of.slice(0, upTo) : of).map(draw)}
      {short && (
        <button type="button" onClick={() => setUpTo(next === left ? Infinity : upTo + next)} className={`min-h-[32px] cursor-pointer text-left text-[12px] text-ink-faint underline hover:text-ink ${className}`}>
          Show {next} more{next < left ? ` of ${left}` : ""}
        </button>
      )}
    </>
  );
}
