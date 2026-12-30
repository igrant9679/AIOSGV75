"use client";

import { useEffect, useState } from "react";
import { ACCENTS } from "@/lib/accents";
import { KEEP_DEFAULT, untilFooter } from "@/lib/autopilotRules";
import { GOING_WORDS, toldLine, type Going, type GoingPick, type GoingTold } from "@/lib/keepGoingRules";
import { ago } from "./common";

const LEVELS: { id: Going; label: string; says: string }[] = [
  { id: "pc", label: "On its PC", says: "It builds, tests, fixes and commits. Nothing is pushed, published or released until you say so." },
  { id: "live", label: "Live too", says: "The same, and it puts each finished step live once every check has passed: one at a time, looking at the live result before the next." },
];
const LONG: { id: "steps" | "until"; label: string; says: string }[] = [
  { id: "steps", label: "The agreed steps", says: "It stops when the steps you agreed on are done." },
  { id: "until", label: "Until I stop it", says: "When those are done it chooses the next improvement itself, and the next." },
];
const SHARE: { keep: number; label: string; says: string }[] = [
  { keep: KEEP_DEFAULT, label: `Leave me ${KEEP_DEFAULT}%`, says: `It rests when ${100 - KEEP_DEFAULT}% is used, and goes on when the plan resets.` },
  { keep: 50, label: "Leave me half", says: "It rests when half is used, and goes on when the plan resets." },
  { keep: 0, label: "Use all of it", says: "It goes on to the limit, and rests there until the plan resets." },
];
/** What a run leaves its owner unless they pick something else (rule 278). */
export const KEEP_FIRST = KEEP_DEFAULT;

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

/** Rule 278: how much of the plan a run that goes on until it is stopped may use. A plan that doesn't tell how much is used has no choice to make. */
export function HowMuch({ sessionKey, tool, keep, onPick, disabled }: { sessionKey?: string; tool?: string; keep: number; onPick: (keep: number) => void; disabled?: boolean }) {
  const [plan, setPlan] = useState<{ used: number; words: string; at: number } | null | undefined>(undefined);
  useEffect(() => {
    if (!sessionKey) return;
    let gone = false;
    void fetch(`/api/autopilot?plan=${encodeURIComponent(sessionKey)}`)
      .then((r) => r.json())
      .then((j: { plan?: typeof plan }) => !gone && setPlan(j.plan ?? null))
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [sessionKey]);
  if ((tool ?? sessionKey?.split(":")[0]) === "glm") return <p className="pt-2 text-[12px] leading-snug text-ink-dim">GLM doesn&apos;t say how much of its plan is used: it goes on to the limit, and rests there until the plan resets.</p>;
  return (
    <div className="pt-2" role="group" aria-label="How much of your plan">
      <p className="pb-1 text-[11px] text-ink-faint">How much of your plan</p>
      <div className="grid grid-cols-3 gap-2">
        {SHARE.map((o) => (
          <button
            key={o.keep}
            type="button"
            aria-pressed={keep === o.keep}
            disabled={disabled}
            onClick={() => onPick(o.keep)}
            className="min-h-[44px] cursor-pointer rounded-lg border px-2 py-1.5 text-[13px] font-medium leading-tight disabled:cursor-default disabled:opacity-40"
            style={keep === o.keep ? { borderColor: ACCENTS.violet.border, background: ACCENTS.violet.soft, color: ACCENTS.violet.base } : { borderColor: "var(--color-line)", color: "var(--color-ink-dim)" }}
          >
            {o.label}
          </button>
        ))}
      </div>
      <p className="pt-1 text-[12px] leading-snug text-ink-dim">
        {SHARE.find((o) => o.keep === keep)?.says}
        {plan ? ` Now ${plan.used}% of ${plan.words} is used${keep > 0 && plan.used >= 100 - keep ? ": it would rest at once" : ""}.` : plan === null && keep > 0 ? " How much is used isn't known yet: it asks before its first message." : ""}
      </p>
    </div>
  );
}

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
export function KeepGoing({ pick, onPick, until = false, onUntil, sessionKey, keep = KEEP_DEFAULT, onKeep, told, owner, disabled }: { pick: GoingPick; onPick: (p: GoingPick) => void; until?: boolean; onUntil?: (until: boolean) => void; sessionKey?: string; keep?: number; onKeep?: (keep: number) => void; told?: GoingTold | null; owner: boolean; disabled?: boolean }) {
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
          {onUntil && until && onKeep && <HowMuch sessionKey={sessionKey} keep={keep} onPick={onKeep} disabled={disabled} />}
          <StaysYours level={pick} until={Boolean(onUntil) && until} />
        </div>
      )}
      {pick === "ask" && told && <p className="pb-1 text-[12px] leading-snug text-ink-dim">Your answer also tells it to ask you before each next step again.</p>}
    </div>
  );
}
