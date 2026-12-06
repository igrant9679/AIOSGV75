"use client";

import { useEffect } from "react";
import { useCrashRecover } from "@/components/CrashRecover";

/**
 * A page that broke, shown inside the Shell (the menu and the version watcher stay). When Daedalus changed under
 * the page it loads the new version by itself; when it is mid-update it says so and waits; otherwise it is a
 * fault of the page's own and is shown as one (rule 90).
 */
export default function PageError({ error, unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  const say = useCrashRecover(error);
  useEffect(() => {
    console.error(error);
  }, [error]);
  const busy = say.kind !== "stay";
  return (
    <div role="alert" className="mx-auto flex max-w-xl flex-col gap-3 px-4 py-16">
      <h1 className="text-lg font-semibold text-ink">{busy ? "One moment" : "This page hit a problem"}</h1>
      <p className="text-[13px] leading-relaxed text-ink-dim">
        {busy ? say.text : "Nothing changed on this machine while it was open, so this is a fault in the page itself. Try again; if it keeps happening, the line below says what went wrong."}
      </p>
      {!busy && (
        <p className="break-words rounded-lg border border-line px-3 py-2 font-mono text-[11px] leading-relaxed text-ink-faint">
          {error.digest ? `Server error ${error.digest}` : (error.message || "No message").slice(0, 400)}
        </p>
      )}
      <div className="flex gap-2 pt-1">
        {!busy && (
          <button type="button" onClick={() => unstable_retry()} className="cursor-pointer rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink hover:border-line-bright">
            Try again
          </button>
        )}
        <button type="button" onClick={() => window.location.reload()} className="cursor-pointer rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink hover:border-line-bright">
          Reload the page
        </button>
      </div>
    </div>
  );
}
