"use client";

import Link from "next/link";
import SpendSection from "@/components/hub/SpendSection";

export default function SpendPage() {
  return (
    <div className="flex flex-col gap-3">
      <Link href="/agents" className="text-[12px] text-ink-faint hover:underline">← All agents</Link>
      <SpendSection />
    </div>
  );
}
