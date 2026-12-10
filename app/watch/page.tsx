"use client";

import Link from "next/link";
import WebWatchSection from "@/components/hub/WebWatchSection";

export default function WatchPage() {
  return (
    <div className="flex flex-col gap-3">
      <Link href="/agents" className="text-[12px] text-ink-faint hover:underline">← All agents</Link>
      <WebWatchSection />
    </div>
  );
}
