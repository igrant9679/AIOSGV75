"use client";

import { ACCENTS } from "@/lib/accents";
import { dueSay } from "@/lib/deadlineRules";

/** Rule 299: by when a question has to be answered, above its words; or that its time has passed. */
export function DueBy({ due, className = "" }: { due?: number; className?: string }) {
  if (!due) return null;
  const now = Date.now();
  return (
    <p className={`text-[12px] font-medium ${className}`} style={{ color: due > now ? ACCENTS.amber.base : "var(--color-ink-faint)" }}>
      {dueSay(due, now)}
    </p>
  );
}
