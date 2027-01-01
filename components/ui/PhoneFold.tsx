"use client";

import { useState, type ReactNode } from "react";

/** Rule 351: what a wide screen has room for and a phone hasn't (filters, a long text): on a phone one line that says how it stands and opens. */
export default function PhoneFold({ title, says, children, className = "" }: { title: string; says?: string; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={className}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex min-h-[36px] w-full cursor-pointer items-center gap-1.5 text-left text-[12.5px] sm:hidden">
        <span aria-hidden className={`inline-block w-3 text-ink-faint transition-transform ${open ? "rotate-90" : ""}`}>›</span>
        <span className="shrink-0 font-semibold text-ink">{title}</span>
        {says && <span className="min-w-0 flex-1 truncate text-ink-faint">{says}</span>}
      </button>
      <div className={open ? "" : "max-sm:hidden"}>{children}</div>
    </div>
  );
}
