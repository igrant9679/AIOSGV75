"use client";

/** The answer of a request as it is, or why there is none, in the words the server gave for it. */
export async function askFor<T>(url: string, init?: RequestInit): Promise<{ data?: T; why?: string }> {
  try {
    // the page is on its way out: a small save still arrives (a browser takes no more than 64 KB for that)
    const leaving = typeof init?.body === "string" && document.visibilityState === "hidden" && new Blob([init.body]).size < 60_000;
    const res = await fetch(url, leaving ? { ...init, keepalive: true } : init);
    const j = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (res.ok && j) return { data: j };
    return { why: j?.error || "Daedalus didn't answer as it should. Try again in a moment." };
  } catch {
    return { why: "Daedalus isn't answering just now. Try again in a moment." };
  }
}

/** A note that couldn't be read: said, with a way to try again. Never an empty note: whatever is typed there would replace the real one. */
export default function NotRead({ what, why, again }: { what: string; why: string; again: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-3 text-[12.5px] leading-5 text-ink-dim">
      <span className="min-w-0 flex-1">
        {what} can’t be shown right now. {why}
      </span>
      <button type="button" onClick={again} className="cursor-pointer rounded-lg border border-line-bright px-3 py-1.5 text-[12px] font-semibold text-ink hover:bg-white/[0.04]">
        Try again
      </button>
    </div>
  );
}
