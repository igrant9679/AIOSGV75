"use client";

import Link from "next/link";
import TeamsUpdatesSection from "@/components/hub/TeamsUpdatesSection";

export default function TeamsUpdatesPage() {
  return (
    <div className="flex flex-col gap-3">
      <Link href="/agents" className="text-[12px] text-ink-faint hover:underline">← All agents</Link>
      <TeamsUpdatesSection />
    </div>
  );
}
