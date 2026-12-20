"use client";

import Link from "next/link";
import IncidentsSection from "@/components/hub/IncidentsSection";

export default function IncidentsPage() {
  return (
    <div className="flex flex-col gap-3">
      <Link href="/agents" className="text-[12px] text-ink-faint hover:underline">← All agents</Link>
      <IncidentsSection />
    </div>
  );
}
