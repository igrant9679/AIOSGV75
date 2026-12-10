"use client";

import Link from "next/link";
import MailSection from "@/components/hub/MailSection";

export default function MailPage() {
  return (
    <div className="flex flex-col gap-3">
      <Link href="/agents" className="text-[12px] text-ink-faint hover:underline">← All agents</Link>
      <MailSection />
    </div>
  );
}
