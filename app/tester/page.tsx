"use client";

import Link from "next/link";
import TesterSection from "@/components/hub/TesterSection";

export default function TesterPage() {
  return (
    <div className="flex flex-col gap-3">
      <Link href="/agents" className="text-[12px] text-ink-faint hover:underline">← All agents</Link>
      <TesterSection />
    </div>
  );
}
