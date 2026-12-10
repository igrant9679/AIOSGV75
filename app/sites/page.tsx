"use client";

import Link from "next/link";
import SiteHealthSection from "@/components/hub/SiteHealthSection";

export default function SitesPage() {
  return (
    <div className="flex flex-col gap-3">
      <Link href="/agents" className="text-[12px] text-ink-faint hover:underline">← All agents</Link>
      <SiteHealthSection />
    </div>
  );
}
