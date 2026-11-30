"use client";

import { useEffect } from "react";

/**
 * Marks the page when it is being served by the hosted web front (rule 55): <html data-front="1">.
 * CSS then hides what only works at a machine (.machine-only: settings that take keys, buttons that open a
 * window there) and shows the notes that say so (.front-note). Hiding is a courtesy: the machine refuses
 * those requests whatever the page shows (lib/webFrontRules.ts).
 */
export default function FrontFlag() {
  useEffect(() => {
    fetch("/_front/api/state")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j && typeof j.machines === "number") document.documentElement.dataset.front = "1";
      })
      .catch(() => {});
  }, []);
  // which network is showing, and switching, is NetworkSwitcher at the top left (rule 62)
  return null;
}

/** Shown only on the web front, where the thing beside it is hidden. */
export function FrontNote({ children }: { children: React.ReactNode }) {
  return <p className="front-note rounded-lg border border-dashed border-line px-3 py-2 text-[12px] text-ink-dim">{children}</p>;
}
