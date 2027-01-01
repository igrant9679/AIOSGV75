"use client";

import { useEffect, useState, type ReactNode } from "react";

/** One thing inside a part of Settings (rule 352): its name and how it stands; pressed, its fields. `start`: open by itself, while nothing was pressed. `bare`: a list with its own lines, edge to edge. */
export function SetRow({ name, says, tone, badges, start = false, bare = false, children }: { name: ReactNode; says?: ReactNode; tone?: "good" | "warn" | "bad"; badges?: ReactNode; start?: boolean; bare?: boolean; children: ReactNode }) {
  const [pressed, setPressed] = useState<boolean | null>(null);
  const open = pressed ?? start;
  const color = tone === "good" ? "var(--ac-lime)" : tone === "warn" ? "var(--ac-amber)" : tone === "bad" ? "var(--ac-rose)" : "var(--color-ink-faint)";
  return (
    <div className="rounded-xl border border-line">
      <button type="button" aria-expanded={open} onClick={() => setPressed(!open)} className="flex min-h-[48px] w-full cursor-pointer items-center gap-3 px-3 py-2 text-left">
        {tone && <i aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />}
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-semibold text-ink">
            {name}
            {badges}
          </span>
          {says && <span className="block text-[12px] leading-[1.45] text-ink-faint [overflow-wrap:anywhere]" style={tone === "warn" || tone === "bad" ? { color } : undefined}>{says}</span>}
        </span>
        <span aria-hidden className={`shrink-0 text-[15px] text-ink-faint transition-transform ${open ? "rotate-90" : ""}`}>›</span>
      </button>
      {open && <div className={`flex flex-col border-t border-line ${bare ? "" : "gap-3 p-3"}`}>{children}</div>}
    </div>
  );
}

/** The form that adds one more: a button until it is wanted. `start`: there is none yet, so it stands open. `done` counts what was added: then it closes. */
export function Adder({ label, start = false, done = 0, className = "", children }: { label: string; start?: boolean; done?: number; className?: string; children: ReactNode }) {
  const [pressed, setPressed] = useState<boolean | null>(null);
  useEffect(() => {
    if (done) setPressed(false);
  }, [done]);
  const open = pressed ?? start;
  if (!open)
    return (
      <button type="button" onClick={() => setPressed(true)} className={`min-h-[40px] w-fit cursor-pointer rounded-lg border border-line px-4 text-[13px] text-ink transition-colors hover:bg-white/[0.06] ${className}`}>
        {`+ ${label}`}
      </button>
    );
  return (
    <div className={`flex flex-col gap-3 rounded-xl border border-line p-4 ${className}`}>
      <p className="flex items-center justify-between gap-3 text-[13px] font-semibold text-ink">
        {label}
        <button type="button" onClick={() => setPressed(false)} className="cursor-pointer text-[12px] font-normal text-ink-faint hover:text-ink">Close</button>
      </p>
      {children}
    </div>
  );
}
