"use client";

import type { ReactNode, Ref } from "react";
import { useScrollTo } from "./Panel";

/** A part of a page that a link can open (/inbox#notifications), for one that isn't a Panel. */
export default function Anchor({ id, children, className = "" }: { id: string; children: ReactNode; className?: string }) {
  const ref = useScrollTo(id);
  return (
    <div id={id} ref={ref as Ref<HTMLDivElement>} className={`scroll-mt-20 ${className}`}>
      {children}
    </div>
  );
}
