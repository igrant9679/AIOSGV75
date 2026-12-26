"use client";

import Link from "next/link";
import { useState } from "react";
import { byDay, WHATS_NEW } from "@/lib/whatsNew";

const dayText = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

/** Rule 230: what the version this page runs brought, inside Fleet → Versions. The newest day open, the rest on a tap. */
export default function WhatsNew() {
  const days = byDay(WHATS_NEW);
  const [all, setAll] = useState(false);
  const shown = all ? days : days.slice(0, 1);
  return (
    <details className="rounded-xl border border-line px-3 py-2" open>
      <summary className="cursor-pointer text-xs font-semibold text-ink">What&apos;s new</summary>
      {shown.map((d) => (
        <div key={d.day} className="pt-2">
          <p className="text-[11px] text-ink-faint">{dayText(d.day)}</p>
          <ul className="flex flex-col gap-1.5 pt-1">
            {d.things.map((x) => (
              <li key={x.rule} className="text-[12px] leading-relaxed text-ink-dim">
                <Link href={x.href} className="font-medium text-ink hover:underline">{x.title}</Link>
                {`: ${x.say}`}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {days.length > 1 && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 cursor-pointer rounded-md border border-line px-2 py-0.5 text-[11px] text-ink-dim hover:bg-white/[0.06]">
          {all ? "Only the newest" : "Earlier"}
        </button>
      )}
    </details>
  );
}
