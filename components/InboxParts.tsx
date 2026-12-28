"use client";

import { ACCENTS } from "@/lib/accents";

/** What the Inbox's cards are made of (components/InboxSection.tsx, components/hub/DraftCard.tsx): sized for a thumb. */

export const post = async (path: string, body: object, method = "POST") => {
  try {
    const r = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return (await r.json()) as { ok?: boolean; error?: string; warning?: string; message?: string; publicKey?: string; said?: string; known?: boolean; id?: string; label?: string };
  } catch (e) {
    return { error: (e as Error).message };
  }
};

export function Btn({ children, onClick, kind, disabled, small }: { children: React.ReactNode; onClick: () => void; kind?: "primary" | "danger"; disabled?: boolean; small?: boolean }) {
  const c = kind === "primary" ? ACCENTS.lime : kind === "danger" ? ACCENTS.rose : null;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`${small ? "min-h-[36px] px-3 text-[12px]" : "min-h-[44px] flex-1 px-4 text-[14px]"} cursor-pointer rounded-xl border font-medium transition-opacity disabled:cursor-default disabled:opacity-40`}
      style={c ? { borderColor: c.border, background: c.soft, color: c.base } : { borderColor: "var(--color-line)", color: "var(--color-ink-dim)" }}
    >
      {children}
    </button>
  );
}

export function Card({ children, tone }: { children: React.ReactNode; tone?: "amber" | "rose" }) {
  return (
    <div className="rounded-2xl border bg-panel p-4" style={{ borderColor: tone ? ACCENTS[tone].border : "var(--color-line)" }}>
      {children}
    </div>
  );
}
