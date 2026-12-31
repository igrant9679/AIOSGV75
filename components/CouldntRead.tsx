"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { pageSays, reads } from "@/lib/readWatch";

/** a page that asks again right away gets this long before anything is said */
const FIRST_LOOK_MS = 1_500;

/** Rule 322: a page that couldn't read something looks empty, or as if all were well. Said once, above it, unless the page says so itself. */
export default function CouldntRead() {
  const missed = useSyncExternalStore(reads.watch, reads.missed, () => null);
  const path = usePathname();
  const [silent, setSilent] = useState(false);
  useEffect(() => reads.opened(path), [path]);
  useEffect(() => {
    if (!missed) return;
    const look = () => {
      const page = [...(document.querySelector(".page-content")?.children ?? [])].filter((e) => !e.hasAttribute("data-couldnt-read"));
      setSilent(!pageSays(page.map((e) => e.textContent).join(" "), missed.why));
    };
    const [first, again] = [window.setTimeout(look, FIRST_LOOK_MS), window.setInterval(look, 4_000)];
    return () => {
      window.clearTimeout(first);
      window.clearInterval(again);
      setSilent(false);
    };
  }, [missed, path]);
  if (!missed || !silent) return null;
  return (
    <div role="status" data-couldnt-read className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-line bg-panel px-4 py-3 text-[13px] leading-relaxed text-ink">
      <p className="min-w-0 flex-1">
        {missed.old
          ? "The machine that answers still runs an older version of Daedalus and can't show all of this page yet. It can once it is updated."
          : "Daedalus couldn't read everything for this page just now. What looks empty here may not be."}
      </p>
      {!missed.old && (
        <button type="button" onClick={() => window.location.reload()} className="rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink hover:border-ink-dim">
          Load again
        </button>
      )}
    </div>
  );
}
