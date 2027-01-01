"use client";

import { useState, type ReactNode } from "react";

/** Rule 344: a list of what has been begins with the newest few; the rest is a tap away. One more than `few` is shown with them: a button for one row is a row. */
export default function FewFirst<T>({ of, few, draw, className = "self-start" }: { of: T[]; few: number; draw: (x: T, i: number) => ReactNode; className?: string }) {
  const [all, setAll] = useState(false);
  const short = !all && of.length > few + 1;
  return (
    <>
      {(short ? of.slice(0, few) : of).map(draw)}
      {short && (
        <button type="button" onClick={() => setAll(true)} className={`min-h-[32px] cursor-pointer text-left text-[12px] text-ink-faint underline hover:text-ink ${className}`}>
          Show {of.length - few} more
        </button>
      )}
    </>
  );
}
