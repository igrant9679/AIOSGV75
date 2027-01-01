"use client";

import type { ReactNode } from "react";
import { InFolds } from "./folds";
import { useScrollTo } from "./Panel";

/** Parts of a page that belong together, each a line that opens (rules 349 and 352). `id`: an address that leads to the whole group. */
export default function PartGroup({ title, note, id, className = "", children }: { title: string; note?: ReactNode; id?: string; className?: string; children: ReactNode }) {
  const ref = useScrollTo(id);
  return (
    <section ref={ref} id={id} className={`flex scroll-mt-20 flex-col gap-2 pt-1 ${className}`} aria-label={title}>
      <p className="text-[13px] font-semibold text-ink-dim">{title}</p>
      {note}
      <div className="fold-rows">
        <InFolds.Provider value>{children}</InFolds.Provider>
      </div>
    </section>
  );
}
