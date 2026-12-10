"use client";

import Link from "next/link";
import MeetingsSection from "@/components/hub/MeetingsSection";

export default function MeetingsPage() {
  return (
    <div className="flex flex-col gap-3">
      <Link href="/agents" className="text-[12px] text-ink-faint hover:underline">← All agents</Link>
      <MeetingsSection />
    </div>
  );
}
