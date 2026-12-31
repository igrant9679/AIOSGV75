"use client";

import { useEffect, useSyncExternalStore } from "react";
import { resumeNotes, unsentNotes, watchUnsent } from "@/lib/keptNotes";
import "@/lib/noteKinds";
import { pageNet } from "@/lib/pageNet";

const NONE: string[] = [];

/**
 * Rules 319 and 320: which network this page belongs to, and the words an earlier page couldn't save any more. Says when words can't be
 * saved and the page they were typed on isn't open any more.
 */
export default function KeptNotes() {
  const unsent = useSyncExternalStore(watchUnsent, unsentNotes, () => NONE);
  useEffect(() => {
    let timer = 0;
    let gone = false;
    void pageNet().then(() => {
      if (gone) return;
      resumeNotes();
      timer = window.setInterval(resumeNotes, 100_000);
    });
    return () => {
      gone = true;
      window.clearInterval(timer);
    };
  }, []);
  if (!unsent.length) return null;
  const which = unsent.length > 1 ? `${unsent.slice(0, -1).join(", ")} and ${unsent[unsent.length - 1]}` : unsent[0];
  return (
    <p role="status" className="mb-4 rounded-xl border border-line bg-panel px-4 py-3 text-[13px] leading-relaxed text-ink">
      Not saved yet: what you wrote in {which}. It is kept in this browser, and Daedalus tries again by itself.
    </p>
  );
}
