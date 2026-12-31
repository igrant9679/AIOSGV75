"use client";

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
