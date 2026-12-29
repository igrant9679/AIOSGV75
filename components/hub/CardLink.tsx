"use client";

import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

/**
 * A card's link. Most lead to a page of this app; a card about another network leads to the web front, which SWITCHES this
 * browser to that network when the address is opened (/_front/env/…). So that one is a plain link: next/link asks for
 * the pages it links to beforehand, and showing the Inbox would then have switched the network by itself (rule 256).
 */
export default function CardLink({ href, className, style, children }: { href: string; className?: string; style?: CSSProperties; children: ReactNode }) {
  if (href.startsWith("/") && !href.startsWith("/_front/")) return <Link href={href} className={className} style={style}>{children}</Link>;
  const same = typeof window !== "undefined" && (href.startsWith("/") || href.startsWith(`${window.location.origin}/`));
  return <a href={href} target={same ? undefined : "_blank"} rel="noreferrer" className={className} style={style}>{children}</a>;
}
