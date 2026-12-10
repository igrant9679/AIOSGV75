"use client";

import Link from "next/link";
import ClientPulseSection from "@/components/hub/ClientPulseSection";

export default function PulsePage() {
  return (
    <div className="flex flex-col gap-3">
      <Link href="/agents" className="text-[12px] text-ink-faint hover:underline">← All agents</Link>
      <ClientPulseSection />
    </div>
  );
}
