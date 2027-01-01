"use client";

import { useMemo } from "react";
import { labyrinth } from "@/lib/labyrinthRules";

/** Rule 329: a page's own labyrinth, drawn in the colour of the text around it. Purely a picture: never read out. */
export default function Labyrinth({ seed, rings = 7, className, way = true }: { seed: string; rings?: number; className?: string; way?: boolean }) {
  const l = useMemo(() => labyrinth(seed, rings), [seed, rings]);
  const r = 16 + rings * 12;
  return (
    <svg aria-hidden className={className} viewBox={`${-r} ${-r} ${r * 2} ${r * 2}`} fill="none" strokeLinecap="round">
      <path d={l.walls.join("")} stroke="currentColor" strokeWidth="1.6" />
      {way && <path className="lab-way" d={l.way} pathLength={1} stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" />}
    </svg>
  );
}
