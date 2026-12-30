"use client";

import { useState } from "react";
import { ACCENTS } from "@/lib/accents";
import { untilFooter } from "@/lib/autopilotRules";
import { GOING_WORDS, toldLine, type Going, type GoingPick, type GoingTold } from "@/lib/keepGoingRules";
import { ago } from "./common";

const LEVELS: { id: Going; label: string; says: string }[] = [
  { id: "pc", label: "On its PC", says: "It builds, tests, fixes and commits. Nothing is pushed, published or released until you say so." },
  { id: "live", label: "Live too", says: "The same, and it puts each finished step live once every check has passed: one at a time, looking at the live result before the next." },
];
const LONG: { id: "steps" | "until"; label: string; says: string }[] = [
  { id: "steps", label: "The agreed steps", says: "It stops when the steps you agreed on are done." },
  { id: "until", label: "Until I stop it", says: "When those are done it chooses the next improvement itself, and the next. It uses your plan as long as it runs, and rests at the limit until it resets." },
];

/** Sessions Autopilot can carry on with (rule 276): the ones a message from here goes into and that can use their tools. */
export const canPilot = (key: string | undefined): boolean => /^(?:claude|glm|codex):/.test(key ?? "");

/** One of two, each with what it means under it. */
function Choice<T extends string>({ label, options, now, disabled, onPick }: { label: string; options: { id: T; label: string; says: string }[]; now: T; disabled?: boolean; onPick: (id: T) => void }) {
  return (
    <div className="pt-2" role="group" aria-label={label}>
      <p className="pb-1 text-[11px] text-ink-faint">{label}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            aria-pressed={now === o.id}
            disabled={disabled}
            onClick={() => onPick(o.id)}
            className="min-h-[44px] cursor-pointer rounded-lg border px-3 py-2 text-left disabled:cursor-default disabled:opacity-40"
            style={now === o.id ? { borderColor: ACCENTS.violet.border, background: ACCENTS.violet.soft } : { borderColor: "var(--color-line)" }}
          >
            <span className="block text-[13px] font-medium" style={{ color: now === o.id ? ACCENTS.violet.base : "var(--color-ink-dim)" }}>
              {o.label}
            </span>
            <span className="block pt-0.5 text-[12px] leading-snug text-ink-dim">{o.says}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** How far a session may go by itself. */
export const HowFar = ({ now, onPick, disabled }: { now: Going; onPick: (g: Going) => void; disabled?: boolean }) => <Choice label="How far it may go" options={LEVELS} now={now} onPick={onPick} disabled={disabled} />;
/** `goal`: a run with a goal of its own (the Workbench) stops when that is met. */
export const HowLong = ({ until, onPick, disabled, goal }: { until: boolean; onPick: (until: boolean) => void; disabled?: boolean; goal?: boolean }) => <Choice label="How long" options={goal ? [{ id: "steps", label: "Until the goal is met", says: "It also stops when it needs you, or at the turns and hours below." }, LONG[1]] : LONG} now={until ? "until" : "steps"} onPick={(x) => onPick(x === "until")} disabled={disabled} />;

/** What stays the owner's whatever was picked, and the words the session gets. */
export function StaysYours({ level, until }: { level: Going; until: boolean }) {
  const [words, setWords] = useState(false);
  return (
    <>
      <p className="pt-2 text-[12px] leading-snug text-ink-dim">
        {until
          ? "What costs money, reaches other people, can't be undone or only you can decide is kept for you in the Inbox, and it goes on with something else meanwhile. You stop it there, or on its own page."
          : "It still stops for anything that costs money, reaches other people, can't be undone, or only you can decide."}{" "}
        <button type="button" aria-expanded={words} onClick={() => setWords((x) => !x)} className="cursor-pointer text-ink underline">
          {words ? "Hide the words" : "Show the words it gets"}
        </button>
      </p>
      {words && <p className="mt-2 whitespace-pre-wrap break-words rounded-lg border border-line px-2 py-1.5 text-[12px] leading-relaxed text-ink-dim">{until ? untilFooter({ goal: "", turns: 0, until: { live: level === "live" } }) : GOING_WORDS[level]}</p>}
    </>
  );
}

/**
 * Rule 250: "…, and keep going", under a session's question. Off each time unless the session was told so before; what
 * is ticked here is added to the answer the owner sends, word for word as shown. `owner`: only the owner may let a
 * session put things live (rule 82 has it the same way for the main branch). `onUntil`: it can also go on until the owner
 * stops it (rule 276); then the answer starts Autopilot on it, which is the owner's too.
 */
export function KeepGoing({ pick, onPick, until = false, onUntil, told, owner, disabled }: { pick: GoingPick; onPick: (p: GoingPick) => void; until?: boolean; onUntil?: (until: boolean) => void; told?: GoingTold | null; owner: boolean; disabled?: boolean }) {
  return (
    <div className="rounded-xl border border-line px-3 py-2" style={pick !== "ask" ? { borderColor: ACCENTS.violet.border } : undefined}>
      {told && <p className="pb-1 text-[12px] leading-snug text-ink-dim">{toldLine(told, ago(told.at))}</p>}
      <label className="flex min-h-[32px] cursor-pointer items-center gap-2 text-[13px] leading-snug text-ink">
        <input type="checkbox" className="shrink-0" checked={pick !== "ask"} disabled={disabled} onChange={(e) => onPick(e.target.checked ? (told && (owner || told.level === "pc") ? told.level : "pc") : "ask")} />
        <span>Keep going after this, without asking me each time</span>
      </label>
      {pick !== "ask" && (
        <div className="pb-1">
          {owner ? <HowFar now={pick} onPick={onPick} disabled={disabled} /> : <p className="pt-1 text-[12px] leading-snug text-ink-dim">{LEVELS[0].says}</p>}
          {onUntil && <HowLong until={until} onPick={onUntil} disabled={disabled} />}
          <StaysYours level={pick} until={Boolean(onUntil) && until} />
        </div>
      )}
      {pick === "ask" && told && <p className="pb-1 text-[12px] leading-snug text-ink-dim">Your answer also tells it to ask you before each next step again.</p>}
    </div>
  );
}
