"use client";

import { useEffect, useState } from "react";
import { inWords } from "@/lib/versionWatchRules";
import { ACCENTS } from "@/lib/accents";
import type { FullText } from "@/lib/cardRules";
import { useFold } from "./ui/folds";

/** What the Inbox's cards are made of (components/InboxSection.tsx, components/hub/DraftCard.tsx): sized for a thumb. */

export const post = async (path: string, body: object, method = "POST") => {
  try {
    const r = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return inWords(await r.json()) as { ok?: boolean; error?: string; warning?: string; message?: string; publicKey?: string; said?: string; known?: boolean; kept?: boolean; id?: string; label?: string };
  } catch (e) {
    return { error: (e as Error).message };
  }
};

/** `long`: its words keep to one line, and what no longer fits beside it goes under it. */
export function Btn({ children, onClick, kind, disabled, small, long }: { children: React.ReactNode; onClick: () => void; kind?: "primary" | "danger"; disabled?: boolean; small?: boolean; long?: boolean }) {
  const c = kind === "primary" ? ACCENTS.violet : kind === "danger" ? ACCENTS.rose : null;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`${small ? "min-h-[36px] px-3 text-[12px]" : `min-h-[44px] ${long ? "flex-auto" : "flex-1"} px-4 text-[14px]`} cursor-pointer rounded-xl border font-medium transition-opacity disabled:cursor-default disabled:opacity-40`}
      style={c ? { borderColor: c.border, background: c.soft, color: c.base } : { borderColor: "var(--color-line)", color: "var(--color-ink-dim)" }}
    >
      {children}
    </button>
  );
}

/**
 * Rule 249: words to read whole before pressing anything: the message a card sends, or what was asked and didn't
 * finish. A long one shows its start; what a technical change sends is folded until asked for.
 */
export function FullWords({ words, small }: { words: FullText; small?: boolean }) {
  const [open, setOpen] = useState(false);
  const long = words.quiet || words.text.length > 420;
  return (
    <div className="mt-2 rounded-xl border border-line px-3 py-2">
      <div className="flex min-h-[24px] items-center gap-2">
        <p className="min-w-0 flex-1 text-[11px] text-ink-faint">{words.label}</p>
        {long && (
          <button type="button" aria-expanded={open} onClick={() => setOpen((x) => !x)} className="-my-1 min-h-[32px] cursor-pointer px-1 text-[12px] text-ink underline">
            {open ? "Show less" : words.quiet ? "Read it" : "Read all of it"}
          </button>
        )}
      </div>
      {(open || !words.quiet) && <p className={`whitespace-pre-wrap break-words leading-relaxed text-ink ${small ? "text-[12px]" : "text-[13px]"} ${long && !open ? "line-clamp-5" : ""}`}>{words.text}</p>}
    </div>
  );
}

/**
 * Rule 350: what is set up once or read now and then: one line that says how it stands, the rest a tap away. It opens by a
 * link to its `id`, and by itself when `says.open` (its next step is a button inside).
 */
export function FoldCard({ id, title, says, children }: { id?: string; title: string; says: { text: string; bad?: boolean; open?: boolean }; children: React.ReactNode }) {
  const [open, setOpen] = useFold(id);
  useEffect(() => {
    if (says.open) setOpen(true);
  }, [says.open, setOpen]);
  return (
    <Card tone={says.bad && !open ? "amber" : undefined}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="-m-4 flex w-[calc(100%+2rem)] cursor-pointer items-center gap-3 p-4 text-left">
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-medium text-ink">{title}</span>
          {!open && (
            <span className="block text-[12px] leading-snug" style={{ color: says.bad ? ACCENTS.amber.base : "var(--color-ink-faint)" }}>
              {says.text}
            </span>
          )}
        </span>
        <span aria-hidden className={`shrink-0 text-[15px] text-ink-faint transition-transform ${open ? "rotate-90" : ""}`}>›</span>
      </button>
      {open && <div className="mt-4">{children}</div>}
    </Card>
  );
}

export function Card({ children, tone }: { children: React.ReactNode; tone?: "amber" | "rose" }) {
  return (
    <div className="rounded-2xl border bg-panel p-4" style={{ borderColor: tone ? ACCENTS[tone].border : "var(--color-line)" }}>
      {children}
    </div>
  );
}
