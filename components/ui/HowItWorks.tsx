import type { ReactNode } from "react";

/**
 * Rule 344: how a page works, one tap away. Meeting prep, Incidents, Site health, the Watcher, Teams updates and the Tester each opened with 8 to
 * 18 lines of it on a phone, and what waited there stood below. `fresh`: nothing is set up here yet, so it stands open: that is when it helps.
 */
export default function HowItWorks({ fresh = false, children }: { fresh?: boolean; children: ReactNode }) {
  return (
    <details className="group text-[13px]" open={fresh}>
      <summary className="flex min-h-[32px] w-fit cursor-pointer list-none items-center gap-1.5 text-[12px] text-ink-faint hover:text-ink">
        <span aria-hidden className="inline-block transition-transform group-open:rotate-90">›</span> How it works
      </summary>
      <div className="max-w-3xl pb-1 leading-relaxed text-ink-dim">{children}</div>
    </details>
  );
}
