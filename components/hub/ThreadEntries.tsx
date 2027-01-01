"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import Markdown from "../Markdown";
import { ThreadImages } from "./ThreadImages";
import { askFromTool, answeredByResult, actionsFor, ASK_LABEL, tapAnswers, turnAsk, turnSays } from "@/lib/needsYouRules";
import { goingIn, goingLabel, goingWordsOf, pilotFoot, saysNo, sentLine, shortGoing, toldLine, type GoingPick, type GoingTold } from "@/lib/keepGoingRules";
import { rowsOf, sameSteps, stepsSay, type Step } from "@/lib/threadStepsRules";
import type { LightEntry, LightThread } from "@/lib/threadPartsRules";
import { ACCENTS } from "@/lib/accents";
import { counted } from "@/lib/countWords";
import { readAnswer } from "@/lib/apiAnswer";
import { toolShort } from "@/lib/sessionTools";
import { KEEP_FIRST, KeepGoing } from "./KeepGoing";
import { useMe } from "./PeoplePanel";
import { ago } from "./common";

/**
 * What a session's conversation is made of: what was said, the steps between (folded, rule 343), a question asked through a tool, and
 * what waits on you at its end. Used where a session opens in a list (SessionPanel.tsx) and on its own page (SessionPage.tsx).
 */
export const when = (ts: number) => (ts ? new Date(ts).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");

// ─── the thread ───

/** What somebody has opened in this conversation, by place: a step alone in its row gets a row around it when the next one comes, and a
 *  row whose first steps left the page begins at another place; what was open there stays open. */
interface Opened {
  steps: Set<number>;
  /** the places of every step in a row that is open */
  rows: Set<number>;
}
const mark = (set: Set<number> | undefined, at: number, on: boolean) => void (on ? set?.add(at) : set?.delete(at));

/** `step`: where its input and result are asked for, `at`: its place in the whole session (rule 318). */
const ToolEntry = memo(function ToolEntry({ e, at, onAnswer, imgBase, step, was, onOpened }: { e: Extract<LightEntry, { kind: "tool" }>; at: number; onAnswer?: (text: string) => void; imgBase?: string | null; step?: string | null; was?: Opened; onOpened?: (open: boolean) => void }) {
  const [opened, setOpened] = useState(() => was?.steps.has(at) ?? false);
  // a record that lost its oldest lines puts another step in this row: what was fetched for the one before isn't shown under it
  const which = `${e.id} ${e.ts}`;
  const [had, setGot] = useState<{ which: string; input: string; output?: string } | null>(null);
  const got = had?.which === which ? had : null;
  const [bad, setBad] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const finished = e.output !== undefined;
  useEffect(() => {
    if (!opened || !e.more || !step) return;
    let left = false;
    setBad(null);
    void readAnswer(fetch(`${step}&entry=${encodeURIComponent(e.id)}&at=${at}`), "a session's steps").then((j) => {
      if (left) return;
      if (j.entry && typeof j.entry === "object") setGot({ ...(j.entry as { input: string; output?: string }), which });
      else setBad(typeof j.error === "string" ? j.error : "Its input and result didn't come.");
    });
    return () => {
      left = true;
    };
  }, [opened, e.more, e.id, which, at, step, finished, again]); // `finished`: opened while it ran, its result comes later
  // a question asked through a tool (the Claude app's wrap-up card, AskUserQuestion): show the question, not "TOOL"
  const ask = askFromTool(e.name, e.input);
  const [picks, setPicks] = useState<Record<number, string>>({});
  if (ask) {
    const qs = ask.questions ?? [{ text: ask.text, options: ask.options }];
    // still open: its result is the answer and none came yet (a wrap-up card's result is not an answer)
    const open = !!onAnswer && !(answeredByResult(ask.tool) && e.output !== undefined);
    // a choice goes into the reply box (sent as a reply, which the session reads as the answer); with several
    // questions, one line per question, in order
    const pick = (qi: number, o: string) => {
      const next = { ...picks, [qi]: o };
      setPicks(next);
      onAnswer?.(qs.length === 1 ? o : qs.map((q, i) => (next[i] ? `${i + 1}. ${next[i]}` : "")).filter(Boolean).join("\n"));
    };
    return (
      <div className="flex flex-col gap-1.5 rounded-lg border px-2.5 py-1.5" style={{ borderColor: ACCENTS.amber.border }}>
        {qs.map((q, qi) => (
          <div key={qi}>
            <p className="flex items-center gap-2 font-mono text-[10.5px]">
              <span className="shrink-0 rounded px-1 py-px text-[9px] font-bold" style={{ background: ACCENTS.amber.soft, color: ACCENTS.amber.base }}>
                {qs.length > 1 ? `QUESTION ${qi + 1}` : "QUESTION"}
              </span>
              <span className="min-w-0 flex-1 text-ink">{q.text}</span>
            </p>
            {q.options.length > 0 && (
              <p className="flex flex-wrap gap-1.5 pt-1.5 pl-[3.6rem]">
                {q.options.map((o) =>
                  open ? (
                    <button
                      key={o}
                      type="button"
                      onClick={() => pick(qi, o)}
                      title="Put this answer in the reply box"
                      className="cursor-pointer rounded-md border px-2 py-0.5 text-[10.5px] transition-colors hover:bg-white/[0.06]"
                      style={picks[qi] === o ? { borderColor: ACCENTS.amber.base, color: ACCENTS.amber.base, background: ACCENTS.amber.soft } : { borderColor: "var(--color-line)", color: "var(--color-ink-dim)" }}
                    >
                      {o}
                    </button>
                  ) : (
                    <span key={o} className="rounded-md border border-line px-2 py-0.5 text-[10.5px] text-ink-dim">
                      {o}
                    </span>
                  ),
                )}
              </p>
            )}
          </div>
        ))}
        {open && qs.some((q) => q.options.length) && <p className="pl-[3.6rem] text-[10px] text-ink-faint">Pick an answer: it goes into the reply box below; press Send.</p>}
      </div>
    );
  }
  const tone = e.isError ? ACCENTS.rose : ACCENTS.cyan;
  const whole = e.more ? got : e;
  const failed = bad && <>{bad} <button type="button" className="cursor-pointer underline" onClick={() => setAgain((n) => n + 1)}>Try again</button></>;
  return (
    <>
    <details
      className="group rounded-lg border border-line bg-black/[0.06]"
      open={opened}
      onToggle={(ev) => {
        const on = ev.currentTarget.open;
        setOpened(on);
        mark(was?.steps, at, on);
        onOpened?.(on);
      }}
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 px-2.5 py-1.5 font-mono text-[10.5px] text-ink-dim hover:text-ink">
        <span className="shrink-0 rounded px-1 py-px text-[9px] font-bold" style={{ background: tone.soft, color: tone.base }}>
          {e.isError ? "ERROR" : "TOOL"}
        </span>
        <span className="min-w-0 flex-1 truncate">{e.summary}</span>
        {e.output === undefined && <span className="shrink-0 text-ink-faint">no result</span>}
        <span className="shrink-0 text-ink-faint group-open:rotate-90">›</span>
      </summary>
      {!whole ? (
        <p className="border-t border-line px-2.5 py-2 text-[11px] text-ink-dim">
          {failed || "Loading its input and result…"}
        </p>
      ) : (
      <div className="flex flex-col gap-2 border-t border-line px-2.5 py-2">
        <div>
          <p className="pb-0.5 font-mono text-[9px] uppercase tracking-wider text-ink-faint">
            Input{e.name.startsWith("mcp__") && <span className="break-all normal-case tracking-normal"> · {e.name}</span>}
          </p>
          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md bg-black/[0.12] p-2 font-mono text-[10.5px] leading-4 text-ink-dim">{whole.input}</pre>
        </div>
        {whole.output !== undefined && (
          <div>
            <p className="pb-0.5 font-mono text-[9px] uppercase tracking-wider text-ink-faint">Result</p>
            <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md bg-black/[0.12] p-2 font-mono text-[10.5px] leading-4 text-ink-dim">
              {whole.output || "(empty)"}
            </pre>
          </div>
        )}
        {whole.output === undefined && finished && <p className="text-[11px] text-ink-dim">{failed || "Loading its result…"}</p>}
      </div>
      )}
    </details>
    {/* the pictures this call returned (a screenshot, an image it read): shown without opening the row (rule 77) */}
    {e.images?.length ? <ThreadImages refs={e.images} base={imgBase} caption={e.summary} /> : null}
    </>
  );
});

/**
 * The end of a thread whose last reply asks the owner to sign in, approve, answer or do something (rule 68): shown
 * like a TOOL row, in amber, so a session that is idle but waiting on you says so where you read it. A question that
 * one word answers has its answers here, each sent in one tap (rule 242): an alert opens this page.
 */
function WaitingEntry({ label, text, taps: named, told, onTap, offer }: { /** nothing waits: a finished reply named the words that take it further (rule 263) */ offer?: boolean; label: string; text: string; taps?: string[]; told?: GoingTold | null; onTap?: (answer: string, going: GoingPick, told?: GoingTold | null, keep?: number) => Promise<string | undefined> }) {
  const me = useMe();
  const owner = !me || me.role === "owner"; // until it answers, the owner is the usual case (rule 84); the words are shown either way
  // "push the release now" is the owner's to say (rule 263)
  const taps = owner ? named : actionsFor(named?.map((w) => ({ path: "/api/hub/sessions", body: { action: "reply", answers: 1, prompt: w } })), "member", offer ? text : undefined)?.map((a) => a.body.prompt);
  const [picked, setPicked] = useState<GoingPick | null>(null);
  const going: GoingPick = picked ?? (told && (owner || told.level === "pc") ? told.level : "ask"); // rule 250
  const [forever, setForever] = useState(false); // rule 276: until the owner stops it
  const [keep, setKeep] = useState(KEEP_FIRST); // rule 278: the percent of the plan it leaves them
  const until = forever && owner && going !== "ask";
  const [sent, setSent] = useState<{ text: string; bad?: boolean; busy?: boolean } | null>(null);
  const tap = async (answer: string) => {
    if (!onTap || sent?.busy) return;
    setSent({ text: `Sending "${answer}"…`, busy: true });
    const starts = until && !saysNo(answer);
    const err = await onTap(answer, going, told, starts ? keep : undefined);
    setSent(err ? { text: err, bad: true } : { text: starts ? `Sent "${answer}". It is on Autopilot until you stop it.` : sentLine(answer, going, told) });
  };
  return (
    <div className={`rounded-lg border px-2.5 py-1.5 text-[10.5px] ${offer ? "border-line" : ""}`} style={offer ? undefined : { borderColor: ACCENTS.amber.border, background: ACCENTS.amber.soft }}>
      <div className="flex flex-wrap items-center gap-2 font-mono">
        {!offer && (
          <span className="shrink-0 rounded px-1 py-px text-[9px] font-bold" style={{ background: ACCENTS.amber.soft, color: ACCENTS.amber.base }}>
            WAITING
          </span>
        )}
        <span className={`shrink-0 font-semibold ${offer ? "text-ink-dim" : ""}`} style={offer ? undefined : { color: ACCENTS.amber.base }}>{label}</span>
        <span className="min-w-[12rem] flex-1 break-words text-ink-dim">{text}</span>
      </div>
      {told && !(onTap && taps?.length) && <p className="pt-1 text-[12px] leading-snug text-ink-dim">{toldLine(told, ago(told.at))}</p>}
      {onTap && taps?.length && (!sent || sent.bad || sent.busy) ? (
        <div className="pt-2">
          <KeepGoing pick={going} onPick={setPicked} until={forever} onUntil={owner ? setForever : undefined} keep={keep} onKeep={setKeep} told={told} owner={owner} disabled={sent?.busy} />
        </div>
      ) : null}
      {onTap && taps?.length && (!sent || sent.bad || sent.busy) ? (
        <div className="flex flex-wrap gap-2 pb-1 pt-2">
          {taps.map((o) => (
            <button
              key={o}
              type="button"
              disabled={sent?.busy}
              onClick={() => void tap(o)}
              className="min-h-[44px] min-w-[5.5rem] cursor-pointer rounded-xl border px-4 py-2 text-[14px] font-medium leading-snug transition-opacity disabled:cursor-default disabled:opacity-40"
              style={{ borderColor: ACCENTS.violet.border, background: ACCENTS.violet.soft, color: ACCENTS.violet.base }}
            >
              {goingLabel(o, going, until)}
            </button>
          ))}
        </div>
      ) : null}
      {sent && <p className="pt-1 text-[12px] leading-snug" style={{ color: sent.bad ? ACCENTS.rose.base : "var(--color-ink-dim)" }}>{sent.text}</p>}
    </div>
  );
}

/** Send a one-tap answer to the question asked at `askedAt` (rule 242); resolves to what went wrong, if anything. `keep`: it goes on until it is stopped, leaving that percent of the plan. */
export type TapAnswer = (answer: string, askedAt: number, going: GoingPick, told?: GoingTold | null, keep?: number) => Promise<string | undefined>;

/** One message of the thread. An entry that didn't change is the same object at the next look, so its row isn't worked out again. */
const SaidEntry = memo(function SaidEntry({ e, name, imgBase }: { e: Exclude<LightEntry, { kind: "tool" }>; name: string; imgBase?: string | null }) {
  if (e.kind === "user") {
    return (
      <div className="ml-6 rounded-xl px-3 py-2" style={{ background: "color-mix(in srgb, var(--page-accent) 12%, transparent)" }}>
        <p className="pb-1 font-mono text-[10px] font-semibold" style={{ color: "var(--page-accent)" }}>
          {pilotFoot(e.text) ? "Autopilot, for you" : "You"} <span className="font-normal text-ink-faint">· {when(e.ts)}</span>
        </p>
        {e.text && (
          <div className="text-xs">
            <Markdown>{shortGoing(e.text)}</Markdown>
          </div>
        )}
        {goingWordsOf(e.text) && (
          // rule 250: the added words are the same each time: folded, there to read
          <details className="pt-1 text-[11px] text-ink-dim">
            <summary className="cursor-pointer">The words it got</summary>
            <p className="whitespace-pre-wrap break-words pt-1 leading-relaxed">{goingWordsOf(e.text)}</p>
          </details>
        )}
        {e.images?.length ? <ThreadImages refs={e.images} base={imgBase} caption="You attached it" /> : null}
      </div>
    );
  }
  if (e.kind === "assistant") {
    return (
      <div className="mr-6 rounded-xl border border-line px-3 py-2">
        <p className="pb-1 font-mono text-[10px] font-semibold text-ink">
          {name} <span className="font-normal text-ink-faint">· {when(e.ts)}</span>
        </p>
        <div className="text-xs">
          <Markdown>{e.text}</Markdown>
        </div>
      </div>
    );
  }
  return (
    <p className="py-1 text-center font-mono text-[10px] italic text-ink-faint">
      {e.text} · {when(e.ts)}
    </p>
  );
});

/** a question, also when it can't be read as one (an older machine cuts a long one) */
const ALWAYS_ASKS = new Set(["AskUserQuestion", "ExitPlanMode"]);
/** how many pictures of a closed row are shown, the newest */
const PICTURES = 3;
/**
 * The steps that follow each other: one row, which opens to each of them (rule 343). Its newest pictures are shown without opening it,
 * small (rule 77: a picture stands where it happened). `talk-row` with its place: what stays where it is while the page is read
 * (components/hub/useEnd.ts); in an opened row that is each step.
 */
const StepsEntry = memo(
  function StepsEntry({ list, imgBase, step, was }: { list: Step[]; imgBase?: string | null; step?: string | null; was: Opened }) {
    const [open, setOpen] = useState(() => list.some((s) => was.rows.has(s.at)));
    useEffect(() => {
      for (const s of list) mark(was.rows, s.at, open);
    }, [open, list, was]);
    const say = stepsSay(list);
    if (list.length === 1)
      return (
        <div className="talk-row flex flex-col gap-2" data-at={list[0].at}>
          <ToolEntry e={list[0].e} at={list[0].at} imgBase={imgBase} step={step} was={was} onOpened={setOpen} />
        </div>
      );
    const more = say.pictures.length - PICTURES;
    const turn = () => {
      // closed with what was open in it
      if (open) for (const s of list) was.steps.delete(s.at);
      setOpen(!open);
    };
    return (
      <div className={`flex flex-col gap-2 ${open ? "" : "talk-row"}`} data-at={list[0].at}>
        <button type="button" aria-expanded={open} onClick={turn} data-at={list[0].at - 0.5} className={`${open ? "talk-row " : ""}flex w-full cursor-pointer items-center gap-2 rounded-lg border border-line bg-black/[0.03] px-2.5 py-1.5 text-left font-mono text-[10.5px] text-ink-dim hover:text-ink`}>
          <span className="shrink-0 rounded px-1 py-px text-[9px] font-bold" style={{ background: ACCENTS.cyan.soft, color: ACCENTS.cyan.base }}>
            {counted(list.length, "step").toUpperCase()}
          </span>
          {say.bad > 0 && (
            <span className="shrink-0" style={{ color: ACCENTS.rose.base }}>
              {say.bad}{" "}didn&apos;t work
            </span>
          )}
          <span className="min-w-0 flex-1 truncate">{open ? "" : say.last}</span>
          <span className={`shrink-0 text-ink-faint ${open ? "rotate-90" : ""}`}>›</span>
        </button>
        {open ? (
          <div className="flex flex-col gap-1.5 border-l-2 border-line pl-2">
            {list.map((s) => (
              <div key={s.at} className="talk-row flex flex-col gap-2" data-at={s.at}>
                <ToolEntry e={s.e} at={s.at} imgBase={imgBase} step={step} was={was} />
              </div>
            ))}
          </div>
        ) : say.pictures.length ? (
          <ThreadImages refs={say.pictures.slice(-PICTURES)} base={imgBase} caption={say.last} small more={more > 0 ? `${more} more in the steps` : undefined} />
        ) : null}
      </div>
    );
  },
  (a, b) => a.imgBase === b.imgBase && a.step === b.step && sameSteps(a.list, b.list),
);

export function ThreadEntries({ thread, tool, running, onAnswer, onTap, imgBase, step }: { thread: LightThread; tool: string; running?: boolean; onAnswer?: (text: string) => void; onTap?: TapAnswer; imgBase?: string | null; step?: string | null }) {
  const name = toolShort(tool);
  // rule 250: told to keep going, and not taken back since
  const told = useMemo(() => goingIn(thread.entries.filter((e) => e.kind === "user")), [thread.entries]);
  // the turn ended with Claude's words (nothing after them but notes) and they ask something of the owner
  const ask = useMemo(() => (running ? null : turnAsk(thread.entries, Boolean(told))), [thread.entries, running, told]);
  // nothing waits, but its last message names the words that take it further (rule 263)
  const says = useMemo(() => (running || ask ? null : turnSays(thread.entries)), [thread.entries, running, ask]);
  // everything this page has seen: an answer goes to the question at its end, so anything newer refuses it (a reply's
  // last lines are written within the same second or two)
  const seenTo = useMemo(() => Math.max(0, ...thread.entries.map((e) => e.ts || 0)) + 2_000, [thread.entries]);
  // rule 343: the steps between two things that were said are one row
  const rows = useMemo(() => rowsOf(thread.entries, thread.from, (e) => ALWAYS_ASKS.has(e.name) || Boolean(askFromTool(e.name, e.input))), [thread.entries, thread.from]);
  const opened = useRef<{ of: string; was: Opened }>({ of: thread.key, was: { steps: new Set(), rows: new Set() } });
  if (opened.current.of !== thread.key) opened.current = { of: thread.key, was: { steps: new Set(), rows: new Set() } };
  const was = opened.current.was;
  return (
    <div className="flex flex-col gap-2">
      {rows.map((r) =>
        // named by its place in the whole session: the same row when newer ones come (rule 318)
        r.kind === "steps" ? (
          <StepsEntry key={r.at} list={r.list} imgBase={imgBase} step={step} was={was} />
        ) : (
          <div key={r.at} className="talk-row flex flex-col gap-2" data-at={r.at}>
            {r.e.kind === "tool" ? <ToolEntry e={r.e} at={r.at} onAnswer={onAnswer} imgBase={imgBase} step={step} was={was} /> : <SaidEntry e={r.e} name={name} imgBase={imgBase} />}
          </div>
        ),
      )}
      {ask && <WaitingEntry key={seenTo} label={ASK_LABEL[ask.reason]} text={ask.options?.length ? `${ask.text} (${ask.options.join(" / ")})` : ask.text} taps={tapAnswers(ask)} told={told} onTap={onTap && seenTo > 2_000 ? (a, g, t, u) => onTap(a, seenTo, g, t, u) : undefined} />}
      {says && onTap && seenTo > 2_000 && <WaitingEntry key={`says${seenTo}`} offer label="Suggested next" text={says.text} taps={says.say} told={told} onTap={(a, g, t, u) => onTap(a, seenTo, g, t, u)} />}
    </div>
  );
}
