"use client";

/**
 * Rules 333 and 336: the machines' own small runs (an email being sorted, a note being written, the daily self-test, a
 * memory plugin watching) aren't the owner's sessions. Every list and count leaves them out and says so in this line.
 */
export const SHORT_HELP = "One question without a project, asked by Daedalus or another program: the daily self-test, an email being sorted, a note being written. A helper that only watches sessions counts as well.";

export const shortWords = (n: number): string => `${n.toLocaleString()} short ${n === 1 ? "run by a program" : "runs by programs"}, like the self-test`;

export default function ShortRuns({ n, open, onToggle, className = "" }: { n: number; open?: boolean; onToggle: () => void; className?: string }) {
  if (!n) return null;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={!!open}
      title={SHORT_HELP}
      className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-left font-mono text-[10px] text-ink-faint transition-colors hover:bg-white/[0.03] ${className}`}
    >
      <span className="w-3 shrink-0 text-[11px]">{open ? "▾" : "▸"}</span>
      <span className="min-w-0 flex-1">{shortWords(n)}</span>
      <span className="shrink-0 text-ink-dim underline">{open ? "Hide" : "Show"}</span>
    </button>
  );
}
