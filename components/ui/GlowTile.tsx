"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ACCENTS, type Accent } from "@/lib/accents";

/** Stat tile with a soft accent glow bleeding in from the top-right corner. */
export default function GlowTile({
  accent,
  label,
  value,
  children,
  className = "",
  href,
}: {
  accent: Accent;
  label: string;
  value: ReactNode;
  children?: ReactNode;
  className?: string;
  /** the page the number comes from: the whole tile leads there */
  href?: string;
}) {
  const c = ACCENTS[accent];
  const box = {
    className: `glow-tile relative block overflow-hidden rounded-xl border border-line p-3 ${href ? "transition-colors hover:border-line-bright" : ""} ${className}`,
    style: { background: `radial-gradient(130px 80px at 100% 0%, ${c.soft}, transparent 70%)`, ["--tile-accent" as string]: c.base },
  };
  const inside = (
    <>
      <p className="panel-title">{label}</p>
      <p className="glow-tile-value mt-1 font-mono text-2xl font-bold" style={{ color: c.base }}>
        {value}
      </p>
      {children && <div className="mt-2 flex h-4 items-center">{children}</div>}
    </>
  );
  // a place on this page: the browser's own link, so the part hears of it and opens (rule 296)
  if (href?.startsWith("#"))
    return (
      <a href={href} {...box}>
        {inside}
      </a>
    );
  return href ? (
    <Link href={href} {...box}>
      {inside}
    </Link>
  ) : (
    <div {...box}>{inside}</div>
  );
}
