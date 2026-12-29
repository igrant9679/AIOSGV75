"use client";

import { useState } from "react";
import { ACCENTS } from "@/lib/accents";
import { GOING_WORDS, toldLine, type Going, type GoingPick, type GoingTold } from "@/lib/keepGoingRules";
import { ago } from "./common";

const LEVELS: { level: Going; label: string; says: string }[] = [
  { level: "pc", label: "On its PC", says: "It takes the next steps by itself: builds, tests, fixes and commits. It asks before anything goes live." },
  { level: "live", label: "Live too", says: "It also puts each step live once every check has passed, one at a time, and looks at the live result before the next." },
];

/**
 * Rule 250: "…, and keep going", under a session's question. Off each time unless the session was told so before; what
 * is ticked here is added to the answer the owner sends, word for word as shown. `owner`: only the owner may let a
 * session put things live (rule 82 has it the same way for the main branch).
 */
export function KeepGoing({ pick, onPick, told, owner, disabled }: { pick: GoingPick; onPick: (p: GoingPick) => void; told?: GoingTold | null; owner: boolean; disabled?: boolean }) {
  const [words, setWords] = useState(false);
  const on = pick !== "ask";
  const levels = LEVELS.filter((l) => owner || l.level === "pc");
  return (
    <div className="rounded-xl border border-line px-3 py-2" style={on ? { borderColor: ACCENTS.violet.border } : undefined}>
      {told && <p className="pb-1 text-[12px] leading-snug text-ink-dim">{toldLine(told, ago(told.at))}</p>}
      <label className="flex min-h-[32px] cursor-pointer items-center gap-2 text-[13px] leading-snug text-ink">
        <input type="checkbox" className="shrink-0" checked={on} disabled={disabled} onChange={(e) => onPick(e.target.checked ? (told && (owner || told.level === "pc") ? told.level : "pc") : "ask")} />
        <span>Keep going after this, without asking me each time</span>
      </label>
      {on && (
        <div className="pb-1">
          {levels.length > 1 && (
            <div className="flex flex-wrap gap-2 pt-1" role="group" aria-label="How far it may go">
              {levels.map((l) => (
                <button
                  key={l.level}
                  type="button"
                  aria-pressed={pick === l.level}
                  disabled={disabled}
                  onClick={() => onPick(l.level)}
                  className="min-h-[40px] flex-1 cursor-pointer rounded-lg border px-3 text-[13px] font-medium disabled:cursor-default disabled:opacity-40"
                  style={pick === l.level ? { borderColor: ACCENTS.violet.border, background: ACCENTS.violet.soft, color: ACCENTS.violet.base } : { borderColor: "var(--color-line)", color: "var(--color-ink-dim)" }}
                >
                  {l.label}
                </button>
              ))}
            </div>
          )}
          <p className="pt-2 text-[12px] leading-snug text-ink-dim">
            {LEVELS.find((l) => l.level === pick)?.says} It still stops for anything that costs money, reaches other people, can&apos;t be undone, or only you can decide.{" "}
            <button type="button" aria-expanded={words} onClick={() => setWords((x) => !x)} className="cursor-pointer text-ink underline">
              {words ? "Hide the words" : "Show the words it gets"}
            </button>
          </p>
          {words && <p className="mt-2 whitespace-pre-wrap break-words rounded-lg border border-line px-2 py-1.5 text-[12px] leading-relaxed text-ink-dim">{GOING_WORDS[pick]}</p>}
        </div>
      )}
      {!on && told && <p className="pb-1 text-[12px] leading-snug text-ink-dim">Your answer also tells it to ask you before each next step again.</p>}
    </div>
  );
}
