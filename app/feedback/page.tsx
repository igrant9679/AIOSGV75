"use client";

import Link from "next/link";
import CommunitySection from "@/components/hub/CommunitySection";

export default function FeedbackPage() {
  return (
    <div className="flex flex-col gap-3">
      <Link href="/agents" className="text-[12px] text-ink-faint hover:underline">← All agents</Link>
      <CommunitySection />
    </div>
  );
}
