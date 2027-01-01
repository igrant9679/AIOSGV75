"use client";

import { counted } from "@/lib/countWords";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useProductName } from "../useNetSettings";
import Markdown from "../Markdown";
import { ThreadImages, LatestImageStrip, imageBase } from "./ThreadImages";
import { AttachButton, AttachChips, CLAUDE_MODELS, SkillPicker, useAttachments } from "./ComposerExtras";

/** What a message carries beyond its words and access (rule 81). */
export interface SendMore {
  permit?: "plan" | "auto";
  model?: string;
  attachments?: string[];
  /** to a session at work: at its next step (rule 293) */
  nextStep?: boolean;
}
import type { SessionSummary } from "@/lib/sessions";
import type { SessionJob } from "@/lib/sessionActions";
import type { ThreadEntry } from "@/lib/sessionThread";
import { threadOf, type LightEntry, type LightThread } from "@/lib/threadPartsRules";
import { haveOf, mergeParts } from "@/lib/answerPartsRules";
import { readAnswer } from "@/lib/apiAnswer";
import type { HubSnapshot } from "@/lib/activity";
import { ACCENTS } from "@/lib/accents";
import { ownerWords } from "@/lib/frontDoorRules";
import { mergeList, sameSource } from "@/lib/deltaRules";
import { unreadOf } from "@/lib/liveReplyRules";
import { GOING_WORDS, goingIn, goingLabel, goingWordsOf, pilotFoot, saysNo, sentLine, shortGoing, toldLine, withGoing, type GoingPick, type GoingTold } from "@/lib/keepGoingRules";
import { canPilot, KEEP_FIRST, KeepGoing } from "./KeepGoing";
import { PilotBar } from "./Pilot";
import { post } from "../InboxParts";
import { useMe } from "./PeoplePanel";
import MicButton from "../MicButton";
import Choices from "../ui/Choices";
import { appendSpoken } from "@/lib/voiceRules";
import { ago, stamp } from "./common";
import { ConversationView } from "./Conversation";
import { actionsFor, answeredByResult, askFromTool, ASK_LABEL, tapAnswers, turnAsk, turnSays } from "@/lib/needsYouRules";
import { SESSION_TOOLS, SESSION_TOOL_IDS, isSessionTool, resumeCommand, toolLabel, toolRunsOn, toolShort, type SessionTool } from "@/lib/sessionTools";
import WriteBox, { CameBack } from "@/components/ui/WriteBox";
import { afterSent } from "@/lib/keptWords";
import { useWords } from "@/components/ui/useWords";

/**
 * Everything you can DO with a session on the Projects page: read its full
 * thread (tool calls included), reply to it (continues the real session),
 * open it in a terminal / its folder / VS Code, move or hide it - and start
 * new sessions in a project's folder. Backend: /api/hub/sessions.
 */

type Level = "off" | "answer" | "edit";
const ACTIVE = ["queued", "sent", "running"];

export async function sessionsPost(body: object): Promise<{ ok?: boolean; error?: string; message?: string; job?: SessionJob }> {
  try {
    const r = await fetch("/api/hub/sessions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return await r.json();
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/**
 * Rule 291: the job list as this page has it. Every later look asks only for what changed: the whole list is a third of a
 * megabyte, and was fetched every second and a half while any job was running.
 */
let kept: { jobs: SessionJob[]; rev?: string } | null = null;
async function askJobs(): Promise<SessionJob[] | null> {
  const ask = async (since = "") => {
    const r = await fetch(`/api/hub/sessions?since=${encodeURIComponent(since)}`);
    return r.ok ? ((await r.json()) as { jobs?: SessionJob[]; rev?: string; delta?: string[] }) : null;
  };
  let b = await ask(kept?.rev);
  if (b?.delta && !sameSource(kept?.rev, b.rev)) b = await ask(); // what it changes isn't what this page has any more
  if (!b?.jobs) return null;
  kept = { jobs: b.delta && kept ? mergeList(kept.jobs, b.jobs, b.delta, (j) => j.id, (j) => j.createdAt) : b.jobs, rev: b.rev };
  return kept.jobs;
}

/** Jobs started from the Projects page; polls fast while any is in flight. */
export function useSessionJobs() {
  const [jobs, setJobs] = useState<SessionJob[]>(() => kept?.jobs ?? []);
  const load = useCallback(async () => {
    try {
      const now = await askJobs();
      if (now) setJobs(now);
    } catch {
      /* next poll */
    }
  }, []);
  const active = jobs.some((j) => ACTIVE.includes(j.status));
  useEffect(() => {
    load();
    const t = setInterval(load, active ? 1_500 : 30_000);
    window.addEventListener("mc-session-jobs", load);
    return () => {
      clearInterval(t);
      window.removeEventListener("mc-session-jobs", load);
    };
  }, [load, active]);
  return { jobs, reloadJobs: load };
}

/**
 * The tools a new session can use, as select options: the session tools, then each ACP agent
 * ("acp:gemini"), then each Hermes Bot ("hermes:researcher", a Hermes profile: rule 72). With a host,
 * that machine's agents and Bots only; without, every one any machine has.
 */
export function toolChoices(hub: HubSnapshot | null, host?: string): { value: string; label: string }[] {
  const base = SESSION_TOOL_IDS.filter((t) => t !== "acp").map((t) => ({ value: t as string, label: toolLabel(t) }));
  const lists = !hub ? [] : host ? [host === hub.host ? (hub.acpAgents ?? []) : (hub.machines.find((m) => m.host === host)?.acpAgents ?? [])] : [hub.acpAgents ?? [], ...hub.machines.map((m) => m.acpAgents ?? [])];
  const seen = new Set<string>();
  const agents: { value: string; label: string }[] = [];
  for (const l of lists) for (const a of l) if (!seen.has(a.id)) seen.add(a.id) && agents.push({ value: `acp:${a.id}`, label: `${a.label} (ACP)` });
  const botLists = !hub ? [] : host ? [host === hub.host ? (hub.hermesBots ?? []) : (hub.machines.find((m) => m.host === host)?.hermesBots ?? [])] : [hub.hermesBots ?? [], ...hub.machines.map((m) => m.hermesBots ?? [])];
  const bots: { value: string; label: string }[] = [];
  for (const l of botLists) for (const b of l) if (b.name !== "default" && !seen.has(`hermes:${b.name}`)) seen.add(`hermes:${b.name}`) && bots.push({ value: `hermes:${b.name}`, label: `Hermes · ${b.title || b.name} (Bot)` });
  return [...base, ...agents, ...bots];
}

/** "acp:gemini" → { tool: "acp", agent: "gemini" }; "hermes:researcher" → { tool: "hermes", bot: "researcher" }; "codex" → { tool: "codex" }. */
export function parseToolChoice(v: string): { tool: SessionTool; agent?: string; bot?: string } {
  if (v.startsWith("acp:")) return { tool: "acp", agent: v.slice(4) };
  if (v.startsWith("hermes:")) return { tool: "hermes", bot: v.slice(7) };
  return { tool: isSessionTool(v) ? v : "claude" };
}

/** What another machine lets this one do with its sessions. */
export function machineInfo(hub: HubSnapshot | null, host: string): { local: boolean; label: string; level: Level; queue: boolean } {
  if (!hub || host === hub.host) return { local: true, label: "this machine", level: "edit", queue: true };
  const m = hub.machines.find((x) => x.host === host);
  return { local: false, label: m?.label ?? host, level: (m?.acceptsReplies as Level) ?? "off", queue: (m?.queue ?? 0) >= 1 };
}

export function SmallButton({ onClick, children, title, disabled, accent }: { onClick: () => void; children: ReactNode; title?: string; disabled?: boolean; accent?: boolean }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      title={title}
      disabled={disabled}
      className="small-btn cursor-pointer rounded-md border px-2 py-1 font-mono text-[10px] transition-colors hover:bg-white/[0.06] disabled:cursor-default disabled:opacity-40"
      style={accent ? { borderColor: "var(--page-accent)", color: "var(--page-accent)" } : { borderColor: "var(--color-line)", color: "var(--color-ink-dim)" }}
    >
      {children}
    </button>
  );
}

const when = (ts: number) => (ts ? new Date(ts).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");

// ─── the thread ───

/** `step`: where its input and result are asked for, `at`: its place in the whole session (rule 318). */
const ToolEntry = memo(function ToolEntry({ e, at, onAnswer, imgBase, step }: { e: Extract<LightEntry, { kind: "tool" }>; at: number; onAnswer?: (text: string) => void; imgBase?: string | null; step?: string | null }) {
  const [opened, setOpened] = useState(false);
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
    <details className="group rounded-lg border border-line bg-black/[0.06]" onToggle={(ev) => setOpened(ev.currentTarget.open)}>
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
          <p className="pb-0.5 font-mono text-[9px] uppercase tracking-wider text-ink-faint">Input</p>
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
type TapAnswer = (answer: string, askedAt: number, going: GoingPick, told?: GoingTold | null, keep?: number) => Promise<string | undefined>;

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

function ThreadEntries({ thread, tool, showTools, running, onAnswer, onTap, imgBase, step }: { thread: LightThread; tool: string; showTools: boolean; running?: boolean; onAnswer?: (text: string) => void; onTap?: TapAnswer; imgBase?: string | null; step?: string | null }) {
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
  return (
    <div className="flex flex-col gap-2">
      {thread.entries.map((e, i) => {
        // named by its place in the whole session: an opened row stays open, and the same row, when newer ones come (rule 318)
        const key = thread.from + i;
        if (e.kind !== "tool") return <SaidEntry key={key} e={e} name={name} imgBase={imgBase} />;
        return showTools || askFromTool(e.name, e.input) ? <ToolEntry key={key} e={e} at={key} onAnswer={onAnswer} imgBase={imgBase} step={step} /> : null;
      })}
      {ask && <WaitingEntry key={seenTo} label={ASK_LABEL[ask.reason]} text={ask.options?.length ? `${ask.text} (${ask.options.join(" / ")})` : ask.text} taps={tapAnswers(ask)} told={told} onTap={onTap && seenTo > 2_000 ? (a, g, t, u) => onTap(a, seenTo, g, t, u) : undefined} />}
      {says && onTap && seenTo > 2_000 && <WaitingEntry key={`says${seenTo}`} offer label="Suggested next" text={says.text} taps={says.say} told={told} onTap={(a, g, t, u) => onTap(a, seenTo, g, t, u)} />}
    </div>
  );
}

/**
 * Full thread. On this machine it's read live (and refreshed while the session
 * is active); for another machine's session it shows the shared conversation
 * and can fetch the full thread through the vault.
 */
function ThreadView({ s, local, level, machineLabel, refresh, jobs, reloadJobs, onAnswer, onTap }: {
  onAnswer?: (text: string) => void;
  onTap?: TapAnswer;
  s: SessionSummary;
  local: boolean;
  level: Level;
  machineLabel: string;
  refresh: number;
  jobs: SessionJob[];
  reloadJobs: () => void;
}) {
  const [thread, setThread] = useState<LightThread | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [all, setAll] = useState(false);
  const [showTools, setShowTools] = useState(true);
  const [asking, setAsking] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const scrolled = useRef(false);

  // a full thread fetched from another machine
  const fetched = useMemo(
    () => jobs.filter((j) => j.mode === "thread" && j.key === s.key).sort((a, b) => b.createdAt - a.createdAt)[0],
    [jobs, s.key],
  );

  // another machine's session: read it straight over the LAN when that works (live)
  const [lan, setLan] = useState<"unknown" | "up" | "down">("unknown");
  useEffect(() => setLan("unknown"), [s.key]);

  /** which thread is on the page: asked with it, only its blocks that changed are sent (rule 318; a machine on an older version
   *  sends the whole of it with a `tag`, or "the same": rule 258) */
  const have = useRef<{ of: string; answer: Record<string, unknown> } | null>(null);
  const showing = useRef("");
  showing.current = `${s.key}|${all}`;
  const load = useCallback(async () => {
    setLoading(true);
    const page = `${s.key}|${all}`;
    const look = (of: string) => {
      const base = have.current?.of === of ? have.current : null;
      return {
        known: `&light=1&have=${encodeURIComponent(typeof base?.answer.tag === "string" ? base.answer.tag : haveOf(base?.answer))}`,
        take: (b: Record<string, unknown>) => {
          // the page shows another session by now, or another look came in first and these are changes to what it no longer has
          if (b.same || showing.current !== page || (base && have.current !== base)) return;
          const answer = mergeParts<Record<string, unknown>>(base?.answer ?? null, b);
          if (answer === base?.answer) return;
          have.current = { of, answer };
          setThread(threadOf(answer));
        },
      };
    };
    try {
      if (!local && lan !== "down") {
        const { known, take } = look(`${page}|lan`);
        const r = await fetch(`/api/hub/sessions?lanThread=${encodeURIComponent(s.key)}&host=${encodeURIComponent(s.host)}&limit=600${known}`);
        if (r.ok) {
          take((await r.json()) as Record<string, unknown>);
          setError(null);
          setLan("up");
          return;
        }
        setLan("down");
      }
      const { known, take } = look(local ? page : `${page}|${fetched?.id}`);
      const url = local
        ? `/api/hub/sessions?thread=${encodeURIComponent(s.key)}&limit=${all ? 0 : 600}${known}`
        : fetched?.status === "done"
          ? `/api/hub/sessions?jobThread=${encodeURIComponent(fetched.id)}${known}`
          : null;
      if (!url) {
        setThread(null);
        have.current = null;
        return;
      }
      const r = await fetch(url);
      const b = (await r.json()) as Record<string, unknown> & { error?: string };
      if (r.ok) {
        take(b);
        setError(null);
      } else setError(b.error ?? `HTTP ${r.status}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [local, lan, s.key, s.host, all, fetched?.id, fetched?.status]);

  useEffect(() => {
    scrolled.current = false;
  }, [s.key]);
  useEffect(() => {
    load();
  }, [load, refresh]);
  // live sessions - on this machine, or another one over the LAN: keep the thread current
  const live = s.status !== "ended" && (local || lan === "up");
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 4_000);
    return () => clearInterval(t);
  }, [live, load]);
  // rule 293: sent into its window, and not read yet (another machine's session shows the message itself, below)
  const unread = local && thread ? unreadOf(jobs, s.key, thread.entries.filter((e) => e.kind === "user").map((e) => ({ ts: e.ts, text: e.text })), s.status === "running", Date.now()) : [];
  // follow new entries while the reader is at the bottom
  useEffect(() => {
    const el = box.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight;
  }, [thread?.entries.length, unread.length]);
  useEffect(() => {
    if (thread && box.current && !scrolled.current) {
      box.current.scrollTop = box.current.scrollHeight;
      scrolled.current = true;
    }
  }, [thread]);

  const askRemote = async () => {
    setAsking("Asking…");
    const r = await sessionsPost({ action: "thread", key: s.key });
    setAsking(r.error ?? null);
    reloadJobs();
  };

  const tools = thread?.entries.filter((e) => e.kind === "tool").length ?? 0;
  const msgs = thread ? thread.entries.length - tools : 0;
  // pictures are read where the session lives: here, or over the LAN; a thread fetched through the vault has none
  const imgBase = local ? imageBase(s.key) : lan === "up" ? imageBase(s.key, s.host) : null;
  const step = local
    ? `/api/hub/sessions?thread=${encodeURIComponent(s.key)}`
    : lan === "up"
      ? `/api/hub/sessions?lanThread=${encodeURIComponent(s.key)}&host=${encodeURIComponent(s.host)}`
      : fetched ? `/api/hub/sessions?jobThread=${encodeURIComponent(fetched.id)}` : null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-ink-faint">
        <span className="panel-title">Thread</span>
        {thread && (
          <span>
            {counted(msgs, "message")} · {counted(tools, "tool call")}
            {thread.truncated ? ` · newest ${thread.entries.length} of ${thread.total}` : ""}
            {!local && lan !== "up" && fetched?.finishedAt ? ` · fetched from ${machineLabel} ${ago(fetched.finishedAt)} ago` : ""}
          </span>
        )}
        {live && (
          <span className="flex items-center gap-1" style={{ color: ACCENTS.cyan.base }} title="Refreshes every few seconds while the session is open">
            <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full" style={{ background: ACCENTS.cyan.base }} />
            live{!local ? ` from ${machineLabel} over the LAN` : ""}
          </span>
        )}
        {loading && (!live || !thread) && <span>loading…</span>}
        <span className="flex-1" />
        {thread && (
          <label className="flex cursor-pointer items-center gap-1">
            <input type="checkbox" checked={showTools} onChange={(e) => setShowTools(e.target.checked)} /> tool calls
          </label>
        )}
        {local && thread?.truncated && <SmallButton onClick={() => setAll(true)}>Load all {thread.total}</SmallButton>}
        {local && <SmallButton onClick={load}>Refresh</SmallButton>}
        {!local && lan === "up" && <SmallButton onClick={load}>Refresh</SmallButton>}
        {!local && level !== "off" && lan !== "up" && (
          <SmallButton onClick={askRemote} disabled={Boolean(fetched && ACTIVE.includes(fetched.status))}>
            {fetched && ACTIVE.includes(fetched.status) ? "Fetching…" : thread ? "Fetch again" : `Load full thread from ${machineLabel}`}
          </SmallButton>
        )}
      </div>
      {error && <p className="text-[11px] text-ink-faint">{error}</p>}
      {asking && <p className="text-[11px] text-ink-faint">{asking}</p>}
      {!local && fetched && ACTIVE.includes(fetched.status) && (
        <p className="text-[11px] text-ink-faint">
          Asked {machineLabel} for the full thread {ago(fetched.createdAt)} ago - it arrives through OneDrive, usually within a minute or two.
        </p>
      )}
      {!local && fetched && (fetched.status === "error" || fetched.status === "expired") && <p className="text-[11px] text-ink-faint">{fetched.error}</p>}
      {live && s.status !== "idle" && <LatestImageStrip thread={thread} base={imgBase} when={when} />}
      {thread ? (
        <div ref={box} className="max-h-[62vh] overflow-y-auto rounded-xl border border-line bg-black/[0.04] p-3">
          {thread.entries.length === 0 ? <p className="text-[11px] text-ink-faint">Nothing in this session yet.</p> : <ThreadEntries thread={thread} tool={s.tool} showTools={showTools} running={s.status === "running"} onAnswer={onAnswer} onTap={onTap} imgBase={imgBase} step={step} />}
          {unread.map((j) => (
            <div key={j.id} className="ml-6 mt-2 rounded-xl border border-dashed px-3 py-2" style={{ borderColor: "color-mix(in srgb, var(--page-accent) 40%, transparent)" }}>
              <p className="pb-1 text-[11px] font-semibold" style={{ color: "var(--page-accent)" }}>
                {j.by ?? "You"} <span className="font-normal text-ink-dim">· {when(j.createdAt)} · {s.status !== "running" ? "on its way in" : j.nextStep ? "it reads this at its next step" : "it reads this when its turn is over"}</span>
              </p>
              <p className="whitespace-pre-wrap break-words text-xs text-ink">{shortGoing(ownerWords(j.prompt ?? ""))}</p>
            </div>
          ))}
        </div>
      ) : (
        !local && (
          <>
            <p className="text-[11px] leading-4 text-ink-faint">
              {level === "off"
                ? `This session is on ${machineLabel}. Below is the conversation it shares (messages only). To see tool calls too, or to reply, turn on "Replies from my other machines" on ${machineLabel} (Fleet → Sharing).`
                : `This session is on ${machineLabel}. Below is the conversation it shares (messages only) - load the full thread for tool calls and results.`}
            </p>
            <ConversationView sessionKey={s.key} />
          </>
        )
      )}
    </div>
  );
}

// ─── jobs (replies / new sessions) ───

/** A running reply, live: the tools used so far and the text written so far (streamed). */
function LiveProgress({ progress }: { progress: NonNullable<SessionJob["progress"]> }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [progress.updatedAt]);
  return (
    <div ref={box} className="max-h-64 overflow-y-auto rounded-lg bg-white/[0.03] px-2.5 py-2">
      {progress.steps.length > 0 && (
        <div className="mb-1.5 flex flex-col gap-0.5">
          {progress.steps.slice(-8).map((s, i, arr) => (
            <p key={`${i}-${s}`} className="truncate font-mono text-[10px]" style={{ color: i === arr.length - 1 ? ACCENTS.cyan.base : undefined }}>
              <span className="text-ink-faint">{i === arr.length - 1 ? "▸" : "·"}</span> {s}
            </p>
          ))}
          {progress.steps.length > 8 && <p className="font-mono text-[10px] text-ink-faint">+ {progress.steps.length - 8} earlier steps</p>}
        </div>
      )}
      {progress.text && <p className="whitespace-pre-wrap text-xs leading-5 text-ink-dim">{progress.text.slice(-2500)}</p>}
      <p className="pt-1 font-mono text-[9px] text-ink-faint">live · updated {Math.max(0, Math.round((Date.now() - progress.updatedAt) / 1000))}s ago</p>
    </div>
  );
}

export function JobBubble({ job, onOpenSession, knownKeys }: { job: SessionJob; onOpenSession?: (key: string) => void; knownKeys?: Set<string> }) {
  const product = useProductName(); // this network's product name
  const [busy, setBusy] = useState(false);
  const toolName = job.fellBack ? job.fellBack.toLabel : job.tool === "acp" ? job.agentLabel || "Agent" : toolShort(job.tool);
  const final = !ACTIVE.includes(job.status);
  const status =
    job.waitReason && (job.status === "queued" || job.status === "sent")
      ? `Held until it's free: waiting for ${job.waitReason}`
      : job.status === "queued"
      ? job.whenFree ? "Held until the session is free…" : "Waiting to start…"
      : job.status === "sent"
        ? `Sent to ${job.hostLabel} through the vault - waiting for it to pick it up (OneDrive sync can take a minute)`
        : job.status === "running"
          ? `${toolName} is working on ${job.hostLabel}${job.startedAt ? ` (started ${ago(job.startedAt)} ago)` : ""}…`
          : null;
  const newKey = job.resultKey && job.resultKey !== job.key ? job.resultKey : undefined;
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-dashed border-line px-3 py-2">
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 font-mono text-[10px] text-ink-faint">
          <span style={{ color: "var(--page-accent)" }}>{job.by ? `${job.by}, from ${product}` : `You, from ${product}`}</span> · {when(job.createdAt)}
          {job.requestedByLabel ? ` · asked from ${job.requestedByLabel}` : ""} · {job.permit === "plan" ? "plan only" : job.access === "edit" ? (job.permit === "auto" ? "can edit files and run commands" : "can edit files") : "answer only"}
          {job.attachments?.length ? ` · ${job.attachments.length} file${job.attachments.length > 1 ? "s" : ""} attached` : ""}
          {job.fork ? " · as a new branch" : ""}
          {job.nextStep ? " · at its next step" : job.whenFree ? " · when it's free" : ""}
        </p>
        {!final && job.whenFree && (job.status === "queued" || job.status === "sent") && (
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await sessionsPost({ action: "stop", jobId: job.id });
              setBusy(false);
              window.dispatchEvent(new Event("mc-session-jobs"));
            }}
            title="Don't send this message"
            className="cursor-pointer font-mono text-[10px] text-ink-faint underline hover:text-ink"
          >
            cancel
          </button>
        )}
        {final && (
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await sessionsPost({ action: "dismiss", id: job.id });
              window.dispatchEvent(new Event("mc-session-jobs"));
            }}
            title="Remove from this list"
            className="cursor-pointer font-mono text-[11px] text-ink-faint hover:text-ink"
          >
            ✕
          </button>
        )}
      </div>
      <p className="whitespace-pre-wrap text-xs text-ink">
        {shortGoing(ownerWords(job.prompt ?? "")) ||
          (job.mode === "import"
            ? `Move "${job.title ?? "this session"}" to ${job.hostLabel}`
            : job.mode === "export"
              ? `Bring "${job.title ?? "this session"}" here from ${job.hostLabel}`
              : job.mode === "stop"
                ? `Stop "${job.title ?? "this session"}" on ${job.hostLabel}`
                : job.mode === "thread"
                  ? `Load the full thread from ${job.hostLabel}`
                  : "")}
      </p>
      {status && (
        <p className="flex items-center gap-2 font-mono text-[10px]" style={{ color: ACCENTS.cyan.base }}>
          <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full" style={{ background: ACCENTS.cyan.base }} /> {status}
        </p>
      )}
      {job.status === "running" && job.progress && (job.progress.steps.length > 0 || job.progress.text) && <LiveProgress progress={job.progress} />}
      {job.fellBack && (
        <p className="font-mono text-[10px]" style={{ color: ACCENTS.amber.base }}>
          {job.fellBack.fromLabel} hit its limit, so {job.fellBack.toLabel} took over{job.fellBack.local ? " (an answer only: no session holds it)" : ", with the conversation so far"}.
          {job.fellBack.skipped?.length ? ` Skipped: ${job.fellBack.skipped.join(", ")}.` : ""}
        </p>
      )}
      {(job.status === "error" || job.status === "expired") && (
        <p className="text-[11px]" style={{ color: ACCENTS.rose.base }}>
          {job.error}
        </p>
      )}
      {job.status === "done" && job.reply !== undefined && (
        <div className="rounded-lg border border-line px-3 py-2">
          <p className="pb-1 font-mono text-[10px] font-semibold text-ink">
            {toolName} <span className="font-normal text-ink-faint">· {job.finishedAt ? when(job.finishedAt) : ""}</span>
          </p>
          <div className="max-h-[50vh] overflow-y-auto text-xs">
            <Markdown>{job.reply || "(no text reply)"}</Markdown>
          </div>
        </div>
      )}
      {job.status === "done" && newKey && onOpenSession && (
        <p className="font-mono text-[10px] text-ink-faint">
          {job.fellBack ? `Continued in a new ${job.fellBack.toLabel} session.` : job.mode === "new" ? "Started a new session." : "Continued as a new branch of this session."}{" "}
          {knownKeys?.has(newKey) ? (
            <button type="button" onClick={() => onOpenSession(newKey)} className="cursor-pointer underline" style={{ color: "var(--page-accent)" }}>
              Open it
            </button>
          ) : (
            "It appears in the list within a minute."
          )}
        </p>
      )}
    </div>
  );
}

function Composer({
  placeholder,
  tool,
  allowEdit,
  showFork,
  forkDefault,
  forkLocked,
  openElsewhere,
  disabledReason,
  hint,
  onSend,
  extra,
  toolName,
  whenFree,
  prefill,
  keep,
  host,
  going,
}: {
  placeholder: string;
  tool: string;
  allowEdit: boolean;
  showFork: boolean;
  forkDefault: boolean;
  forkLocked: boolean;
  /** the session is open in an app or terminal, but not mid-reply */
  openElsewhere?: boolean;
  disabledReason?: string;
  hint: string;
  onSend: (prompt: string, access: "answer" | "edit", fork: boolean, held: boolean, more: SendMore) => Promise<string | undefined>;
  /** the machine that will run it (for its skills) */
  host?: string;
  extra?: ReactNode;
  /** the button's name for the tool, when toolShort can't say (an ACP agent) */
  toolName?: string;
  /** offer "when it's free": available = the machine can hold a message; atWork: it can be told something while it works (rule 293) */
  whenFree?: { available: boolean; busy: boolean; atWork?: boolean };
  /** text to start the box with (a "Suggested next" prompt), replaced when it changes */
  prefill?: string;
  /** the box's name for words that aren't sent yet (rule 342) */
  keep: string;
  /** rule 250: offer to let it keep going after this message; `owner` may also let it put things live */
  going?: { owner: boolean };
}) {
  const [then, setThen] = useState<GoingPick | "">("");
  const [text, setText, cameBack] = useWords(keep, prefill ?? "");
  useEffect(() => {
    if (prefill) setText(prefill);
  }, [prefill, setText]);
  // The owner's defaults (2026-11-28): may edit files where that is allowed, and wait until the session is
  // free where the machine can hold a reply. Each follows what is possible until the owner picks for themselves.
  // four levels (rule 81): answer, plan (a plan and nothing else), edit files, edit files and run commands
  const [levelPick, setLevel] = useState<"answer" | "plan" | "edit" | "auto" | null>(null);
  const level = levelPick ?? (allowEdit ? "edit" : "answer");
  const access: "answer" | "edit" = level === "edit" || level === "auto" ? "edit" : "answer";
  const claudeLike = tool === "claude" || tool === "glm";
  const [model, setModel] = useState("");
  const files = useAttachments();
  const [fork, setFork] = useState(forkDefault);
  const [heldPick, setHeld] = useState<boolean | null>(null);
  // to a session at work: at its next step, as typing in its own window does, or when its turn is over
  const [later, setLater] = useState(false);
  const atWork = Boolean(whenFree?.available && whenFree.atWork) && !fork && !files.ids.length;
  // a branch is a copy: unless it is told to, it waits for nothing (rule 304)
  const held = atWork || (Boolean(whenFree?.available) && (heldPick ?? !fork));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setFork(forkDefault), [forkDefault]);

  const send = async () => {
    if (!text.trim() || busy || disabledReason || files.busy) return;
    setBusy(true);
    setErr(null);
    // rule 250: what was picked goes under the message, in the owner's name. Going on by itself takes commands (tests, commits)
    const sent = text;
    const said = sent.trim();
    const full = then && access === "edit" ? withGoing(said, then, { level: "pc", at: 0 }) : said;
    const runs = level === "auto" || (levelPick === null && level === "edit" && claudeLike && full !== said && then !== "ask");
    const e = await onSend(full, access, fork, held, { permit: level === "plan" ? "plan" : runs ? "auto" : undefined, model: claudeLike && model ? model : undefined, attachments: files.ids.length ? files.ids : undefined, ...(atWork && !later ? { nextStep: true } : {}) });
    setBusy(false);
    if (e) setErr(e);
    else {
      setText(afterSent(sent));
      setThen("");
      files.clear();
    }
  };

  return (
    <form
      className="flex flex-col gap-2 rounded-xl border border-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <WriteBox
        value={text}
        onText={setText}
        onSend={() => void send()}
        enter="line"
        onPaste={files.onPaste}
        onDrop={files.onDrop}
        onDragOver={(e) => e.preventDefault()}
        disabled={Boolean(disabledReason)}
        rows={3}
        placeholder={disabledReason ?? placeholder}
        aria-label={placeholder}
        className="min-h-[70px] w-full resize-y rounded-lg border border-line bg-transparent px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-faint focus:border-line-bright disabled:opacity-60"
      />
      <CameBack at={cameBack} clear={() => setText("")} />
      <AttachChips items={files.items} busy={files.busy} onRemove={files.remove} />
      {files.error && <p className="text-[10.5px]" style={{ color: ACCENTS.amber.base }}>{files.error}</p>}
      <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-ink-dim">
        {!disabledReason && <MicButton size={8} onFinal={(t) => setText((x) => appendSpoken(x, t))} />}
        {extra}
        <select
          value={level}
          onChange={(e) => setLevel(e.target.value as "answer" | "plan" | "edit" | "auto")}
          aria-label="What it may do"
          className="rounded-md border border-line bg-transparent px-1.5 py-1 text-[10px] text-ink"
          title={"Answer only: it reads and answers; anything that needs approval is refused.\nPlan first: it reads, thinks and proposes a plan, and changes nothing. Reply to approve or adjust the plan.\nCan edit files: file edits are allowed; commands still wait for your approval.\nEdit files and run commands: it also runs commands (installs, builds, tests, git) by itself; Claude's own safety check judges each one and stops risky ones."}
        >
          <option value="answer" style={{ background: "var(--color-panel)" }}>
            Answer only
          </option>
          {claudeLike && (
            <option value="plan" style={{ background: "var(--color-panel)" }}>
              Plan first (changes nothing)
            </option>
          )}
          <option value="edit" disabled={!allowEdit} style={{ background: "var(--color-panel)" }}>
            Can edit files{allowEdit ? "" : " (not allowed there)"}
          </option>
          {claudeLike && (
            <option value="auto" disabled={!allowEdit} style={{ background: "var(--color-panel)" }}>
              Edit files and run commands{allowEdit ? "" : " (not allowed there)"}
            </option>
          )}
        </select>
        {claudeLike && (
          <select value={model} onChange={(e) => setModel(e.target.value)} aria-label="Model" className="rounded-md border border-line bg-transparent px-1.5 py-1 text-[10px] text-ink" title="Which model answers this message. Default = what Claude Code on that machine is set to.">
            {CLAUDE_MODELS.map((m) => (
              <option key={m.value} value={m.value} style={{ background: "var(--color-panel)" }}>
                {m.label}
              </option>
            ))}
          </select>
        )}
        {going && access === "edit" && (
          <select value={then} onChange={(e) => setThen(e.target.value as GoingPick | "")} aria-label="What it does after this" className="rounded-md border border-line bg-transparent px-1.5 py-1 text-[10px] text-ink" title="What the session does after this message. Keep going: it takes the next steps by itself instead of asking before each one. The words that are added show below.">
            <option value="" style={{ background: "var(--color-panel)" }}>
              Then: as before
            </option>
            <option value="pc" style={{ background: "var(--color-panel)" }}>
              Then keep going on its PC
            </option>
            {going.owner && (
              <option value="live" style={{ background: "var(--color-panel)" }}>
                Then keep going, live too
              </option>
            )}
            <option value="ask" style={{ background: "var(--color-panel)" }}>
              Then ask me before each step
            </option>
          </select>
        )}
        <AttachButton onFiles={(f) => void files.add(f)} disabled={Boolean(disabledReason)} />
        {claudeLike && <SkillPicker host={host} disabled={Boolean(disabledReason)} onPick={(sk) => setText((t) => `/${sk} ${t.replace(/^\/[\w:.-]+\s*/, "")}`)} />}
        {atWork && (
          <Choices
            label="When it reads this"
            value={later ? "later" : "now"}
            options={[
              { v: "now", l: "At its next step", title: "It is at work. It reads this between two steps, as if you had typed it in its window. A session that can't do that yet reads it when its turn is over." },
              { v: "later", l: "When its turn is over", title: "It finishes what it is doing first." },
            ]}
            onPick={(v) => setLater(v === "later")}
          />
        )}
        {whenFree && !atWork && (
          <label
            className={`flex items-center gap-1 ${whenFree.available ? "cursor-pointer" : "opacity-50"}`}
            title={
              whenFree.available && fork
                ? "Let the session finish the reply it is writing first, so that the new branch has it. An open window is not waited for."
                : whenFree.available
                ? "Hold the message until the session is free - closed in the app or terminal, nothing else still running in it, and its plan not at its limit - then continue the session itself. Gives up after 24 hours."
                : "That machine runs an older version that can't hold a message. Update it (Fleet → Versions)."
            }
          >
            <input type="checkbox" checked={held} disabled={!whenFree.available} onChange={(e) => setHeld(e.target.checked)} />{" "}when it&apos;s free
            {whenFree.busy && !held && !fork ? " (it's busy)" : ""}
          </label>
        )}
        {showFork && (
          <label className="flex cursor-pointer items-center gap-1" title={forkLocked && !held ? "The session is in the middle of a reply, so this one goes into a new branch of it - two at once would collide. Or tick 'when it's free'." : "Ticked: leave the original session as it is and continue in a copy. Unticked: continue the session itself."}>
            <input type="checkbox" checked={fork || (forkLocked && !held)} disabled={forkLocked && !held && !fork} onChange={(e) => setFork(e.target.checked)} /> as a new branch
            {forkLocked && !held ? " (it's mid-reply)" : ""}
            {!forkLocked && openElsewhere && !fork && !held ? <span className="text-ink-faint"> · the session is open elsewhere: that window shows this reply after it is reopened</span> : null}
          </label>
        )}
        <span className="flex-1" />
        <span className="text-ink-faint">Ctrl+Enter</span>
        <button
          type="submit"
          disabled={busy || files.busy || !text.trim() || Boolean(disabledReason)}
          className="cursor-pointer rounded-md border px-3 py-1 font-mono text-[11px] font-semibold transition-colors hover:bg-white/[0.06] disabled:cursor-default disabled:opacity-40"
          style={{ borderColor: "var(--page-accent)", color: "var(--page-accent)" }}
        >
          {busy ? "Sending…" : atWork ? "Send" : held ? "Send when free" : `Send to ${toolName ?? toolShort(tool)}`}
        </button>
      </div>
      {then && access === "edit" && <p className="whitespace-pre-wrap break-words rounded-lg border border-line px-2 py-1.5 text-[11px] leading-4 text-ink-dim">{`Added under your message:\n${GOING_WORDS[then]}`}</p>}
      <p className="break-words text-[10px] leading-4 text-ink-faint">{fork || (forkLocked && !held) ? "A copy of this session goes on with your message, in the same folder. The session itself stays as it was and doesn't see this reply." : !atWork ? hint : later ? "It finishes what it is doing, then reads this." : "It reads this between two steps, as if you had typed it in its window. A session on an older Claude Code reads it when its turn is over."}</p>
      {err && (
        <p className="text-[11px]" style={{ color: ACCENTS.rose.base }}>
          {err}
        </p>
      )}
    </form>
  );
}

// ─── move a session to another machine ───

function HandoffForm({ s, hub, onSent }: { s: SessionSummary; hub: HubSnapshot | null; onSent: () => void }) {
  const m = machineInfo(hub, s.host);
  const targets = (hub?.machines ?? []).filter((x) => x.host !== s.host);
  const [target, setTarget] = useState(targets.find((t) => t.acceptsReplies !== "off")?.host ?? targets[0]?.host ?? "");
  // where the project lives on the receiving machine, if a session there knows it
  const folderOn = (host: string | undefined) => hub?.sessions.find((x) => x.host === host && x.project === s.project && x.folder)?.folder ?? s.cwd;
  const [folder, setFolder] = useState(m.local ? folderOn(target) : folderOn(hub?.host));
  const [openIt, setOpenIt] = useState(true);
  const [hide, setHide] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (m.local) setFolder(folderOn(target));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);
  const t = targets.find((x) => x.host === target);
  const blocked = m.local ? (!t ? "No other machine in the group." : t.acceptsReplies === "off" ? `${t.label} doesn't accept requests from other machines (Fleet → Sharing there).` : null) : m.level === "off" ? `${m.label} doesn't accept requests from other machines (Fleet → Sharing there).` : null;

  const send = async () => {
    setBusy(true);
    setErr(null);
    const r = await sessionsPost(
      m.local
        ? { action: "import", key: s.key, host: target, folder: folder.trim(), openTerminal: openIt, hideSource: hide }
        : { action: "export", key: s.key, folder: folder.trim(), openTerminal: openIt, hideSource: hide },
    );
    setBusy(false);
    if (r.error) setErr(r.error);
    else onSent();
  };

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line p-3 text-[11px] text-ink-dim">
      <p className="font-semibold text-ink">{m.local ? "Move this session to another machine" : `Bring this session here from ${m.label}`}</p>
      <p className="text-[10px] leading-4 text-ink-faint">
        Copies the whole conversation into Claude Code on the {m.local ? "other" : "this"}{" "}machine, with folder paths changed to where the project lives there, so you
        can keep going with claude --resume. The project&apos;s files themselves aren&apos;t copied - the folder must already exist there (a clone, or the same
        OneDrive folder).
      </p>
      <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
        {m.local && (
          <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Machine" className="rounded-md border border-line bg-transparent px-1.5 py-1 text-[10px] text-ink">
            {targets.map((x) => (
              <option key={x.host} value={x.host} style={{ background: "var(--color-panel)" }}>
                {x.label}
                {x.acceptsReplies === "off" ? " (not accepting)" : ""}
              </option>
            ))}
          </select>
        )}
        <span>folder there:</span>
        <input
          value={folder}
          onChange={(e) => setFolder(e.target.value)}
          aria-label="Folder on the receiving machine"
          className="min-w-[260px] flex-1 rounded-md border border-line bg-transparent px-2 py-1 text-[10px] text-ink outline-none"
        />
      </div>
      <div className="flex flex-wrap items-center gap-3 font-mono text-[10px]">
        <label className="flex cursor-pointer items-center gap-1">
          <input type="checkbox" checked={openIt} onChange={(e) => setOpenIt(e.target.checked)} /> open it in a terminal {m.local ? "there" : "here"}
        </label>
        <label className="flex cursor-pointer items-center gap-1">
          <input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} /> hide the {m.local ? "original" : "other machine's copy"} from Projects
        </label>
        <span className="flex-1" />
        <button
          type="button"
          onClick={send}
          disabled={busy || Boolean(blocked) || !folder.trim()}
          className="cursor-pointer rounded-md border px-3 py-1 font-mono text-[11px] font-semibold transition-colors hover:bg-white/[0.06] disabled:cursor-default disabled:opacity-40"
          style={{ borderColor: "var(--page-accent)", color: "var(--page-accent)" }}
        >
          {busy ? "Moving…" : m.local ? `Move to ${t?.label ?? "…"}` : "Bring it here"}
        </button>
      </div>
      {(blocked || err) && <p style={{ color: ACCENTS.rose.base }}>{err ?? blocked}</p>}
    </div>
  );
}

// ─── one session, opened ───

export function SessionDetail({
  s,
  hub,
  jobs,
  reloadJobs,
  reloadHub,
  projectNames,
  onOpenSession,
  prefill,
}: {
  s: SessionSummary;
  hub: HubSnapshot | null;
  jobs: SessionJob[];
  reloadJobs: () => void;
  reloadHub: () => void;
  projectNames: string[];
  onOpenSession: (key: string) => void;
  /** start the reply box with this (a "Suggested next" prompt) */
  prefill?: string;
}) {
  const m = machineInfo(hub, s.host);
  const me = useMe();
  const [msg, setMsg] = useState<string | null>(null);
  // an answer picked on a QUESTION row in the thread, put into the reply box
  const [answer, setAnswer] = useState<string | undefined>(undefined);
  const [moving, setMoving] = useState(false);
  const [moveTo, setMoveTo] = useState(s.project === "Unsorted" ? "" : s.project);
  const resume = resumeCommand(s.tool, s.id, s.bot);
  const copyCmd = `cd "${s.cwd}" && ${resume}`;

  const [stopAsk, setStopAsk] = useState(false);
  const [handoff, setHandoff] = useState(false);
  const interactive = !/^sdk|exec/i.test(s.origin ?? "");

  const mine = useMemo(
    () =>
      jobs
        .filter((j) => (j.mode === "reply" || j.mode === "import" || j.mode === "export" || j.mode === "stop") && (j.key === s.key || j.resultKey === s.key))
        .sort((a, b) => a.createdAt - b.createdAt),
    [jobs, s.key],
  );
  // a finished in-place reply is part of the thread itself - refetch it then
  const refresh = mine.filter((j) => j.mode === "reply" && j.status === "done").length;
  const knownKeys = useMemo(() => new Set(hub?.sessions.map((x) => x.key)), [hub]);
  const showJobs = mine.filter((j) => j.mode !== "reply" || ACTIVE.includes(j.status) || j.status !== "done" || !m.local || (j.resultKey && j.resultKey !== s.key));

  const stop = async () => {
    setStopAsk(false);
    const r = await act({ action: "stop", key: s.key });
    if (!r.error && r.job) setMsg(r.job.reply ?? (r.job.status === "sent" ? `Sent to ${m.label}.` : "Stopped."));
    reloadJobs();
    reloadHub();
  };

  const act = async (body: object) => {
    setMsg("…");
    const r = await sessionsPost(body);
    setMsg(r.error ?? r.message ?? "Done.");
    return r;
  };

  // a tapped Yes / No goes in as the owner's next message, like the reply box's own default (rule 242)
  const tapAnswer: TapAnswer = async (answer, askedAt, going, told, keep) => {
    if (keep !== undefined) {
      const r = await post("/api/autopilot", { action: "start", key: s.key, say: answer, live: going === "live", keep, answers: askedAt });
      reloadJobs();
      return r.error;
    }
    const prompt = withGoing(answer, going, told);
    const edit = m.local || m.level === "edit";
    const r = await sessionsPost({ action: "reply", key: s.key, prompt, answers: askedAt, access: edit ? "edit" : "answer", ...(edit && going !== "ask" && prompt !== answer && (s.tool === "claude" || s.tool === "glm") ? { permit: "auto" } : {}), fork: false, same: true, whenFree: m.local || m.queue });
    reloadJobs();
    return r.error;
  };

  const busy = s.status !== "ended";
  return (
    <div className="flex flex-col gap-3 pb-4 pt-1" onClick={(e) => e.stopPropagation()}>
      <div className="flex flex-wrap items-center gap-1.5">
        {m.local ? (
          <span className="machine-only flex flex-wrap items-center gap-1.5">
            <SmallButton accent onClick={() => act({ action: "open", what: "terminal", key: s.key })} title={`Opens a terminal in ${s.cwd} running: ${resume}`}>
              Open in terminal
            </SmallButton>
            <SmallButton onClick={() => act({ action: "open", what: "folder", key: s.key })} title={s.folder || s.cwd}>
              Open folder
            </SmallButton>
            <SmallButton onClick={() => act({ action: "open", what: "editor", key: s.key })}>VS Code</SmallButton>
          </span>
        ) : null}
        <SmallButton
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(copyCmd);
              setMsg(m.local ? "Resume command copied." : `Resume command copied - paste it in a terminal on ${m.label}.`);
            } catch {
              setMsg(copyCmd);
            }
          }}
          title={copyCmd}
        >
          Copy resume command
        </SmallButton>
        <SmallButton onClick={() => setMoving((v) => !v)}>Move to project…</SmallButton>
        <SmallButton
          onClick={async () => {
            const r = await act({ action: "hide", keys: [s.key], hidden: !s.hidden });
            if (!r.error) reloadHub();
          }}
          title={s.hidden ? "Show this session in Projects again" : "Hide this session from Projects (nothing is deleted)"}
        >
          {s.hidden ? "Unhide" : "Hide"}
        </SmallButton>
        {SESSION_TOOLS[s.tool].canMove && (
          <SmallButton onClick={() => setHandoff((v) => !v)} title="Continue this session on a different machine">
            {m.local ? "Move to another machine…" : "Bring to this machine…"}
          </SmallButton>
        )}
        {busy &&
          (stopAsk ? (
            <span className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]" style={{ color: ACCENTS.rose.base }}>
              {interactive ? `It's open in ${s.tool === "claude" ? "the Claude app or a terminal" : toolLabel(s.tool)} on ${m.label} - stopping ends it there.` : "Stop this run?"}
              <SmallButton onClick={stop}>Stop it</SmallButton>
              <SmallButton onClick={() => setStopAsk(false)}>Cancel</SmallButton>
            </span>
          ) : (
            <SmallButton onClick={() => (interactive ? setStopAsk(true) : stop())} title="Stop this session (asks first when it's open in an app or terminal)">
              Stop
            </SmallButton>
          ))}
        {msg && <span className="font-mono text-[10px] text-ink-faint">{msg}</span>}
      </div>

      {handoff && <HandoffForm s={s} hub={hub} onSent={() => (reloadJobs(), setHandoff(false))} />}

      {moving && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await act({ action: "move", keys: [s.key], project: moveTo.trim() });
            if (!r.error) {
              setMoving(false);
              reloadHub();
            }
          }}
        >
          <input
            list="mc-project-names"
            value={moveTo}
            onChange={(e) => setMoveTo(e.target.value)}
            placeholder="Project name (empty = automatic)"
            aria-label="Move to project"
            className="min-w-0 flex-1 rounded-md border border-line bg-transparent px-2 py-1 text-xs text-ink outline-none"
          />
          <datalist id="mc-project-names">
            {projectNames.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          <button
            type="submit"
            className="cursor-pointer rounded-md border px-2 py-1 font-mono text-[10px] transition-colors hover:bg-white/[0.06]"
            style={{ borderColor: "var(--page-accent)", color: "var(--page-accent)" }}
          >
            Move
          </button>
        </form>
      )}

      <p className="font-mono text-[10px] leading-4 text-ink-faint">
        {toolLabel(s.tool)} · {m.local ? "this machine" : m.label} · {s.status === "ended" ? "closed" : `open now (${s.status})`}
        {s.model ? ` · ${s.model}` : ""} · started {stamp(s.startedAt)} · last changed {stamp(s.updatedAt)}
        <br />
        {s.cwd}
      </p>

      <ThreadView s={s} local={m.local} level={m.level} machineLabel={m.label} refresh={refresh} jobs={jobs} reloadJobs={reloadJobs} onAnswer={setAnswer} onTap={s.tool === "claude" && (m.local || m.level !== "off") ? tapAnswer : undefined} />

      {(!me || me.role === "owner") && canPilot(s.key) && (m.local || m.level === "edit") && <PilotBar key={s.key} sessionKey={s.key} onChanged={reloadJobs} />}

      {showJobs.map((j) => (
        <JobBubble key={j.id} job={j} onOpenSession={onOpenSession} knownKeys={knownKeys} />
      ))}

      <Composer
        placeholder={`Reply to this session…`}
        going={{ owner: !me || me.role === "owner" }}
        prefill={answer ?? prefill}
        keep={`reply:${s.key}`}
        tool={s.tool}
        toolName={s.tool === "acp" ? s.model : undefined}
        whenFree={{ available: m.local || m.queue, busy, atWork: s.tool === "claude" && s.status === "running" }}
        allowEdit={m.level === "edit"}
        showFork={SESSION_TOOLS[s.tool].canFork}
        forkDefault={false}
        forkLocked={s.status === "running"}
        openElsewhere={busy && s.status !== "running"}
        disabledReason={!m.local && m.level === "off" ? `Replies to ${m.label} are off - turn on "Replies from my other machines" there (Fleet → Sharing).` : undefined}
        hint={s.tool === "acp" ? `Continues this ${s.model ?? "agent"} session on ${m.local ? "this machine" : m.label} with the agent's own sign-in (ACP session/load, in ${s.cwd}). Answer only lets it read, search and fetch; Can edit files also lets it edit files in this folder. Commands and deletions are always refused.` : `Continues this session on ${m.local ? "this machine" : m.label} with your ${toolRunsOn(s.tool)} (${s.tool === "claude" ? "claude --resume" : s.tool === "codex" ? "codex exec resume" : "hermes chat --resume"}, in ${s.cwd}). The reply is saved in the session itself, so ${s.tool === "claude" ? "the Claude app and terminal show" : s.tool === "codex" ? "the Codex app shows" : "Hermes shows"} it too.${s.tool === "hermes" ? " Hermes can't stop to ask, so a run from here never gets its terminal, browser or desktop tools: Answer only reads the web and its memory, Can edit files adds file access and its skills." : ""}`}
        host={s.host}
        onSend={async (prompt, access, fork, held, more) => {
          const r = await sessionsPost({ action: "reply", key: s.key, prompt, access, fork, same: !fork, whenFree: held, ...more });
          reloadJobs();
          return r.error;
        }}
      />
    </div>
  );
}

// ─── start a new session in a project ───

export function NewSessionPanel({
  project,
  folder,
  host,
  hub,
  jobs,
  reloadJobs,
  onOpenSession,
}: {
  project: string;
  folder: string;
  host: string;
  hub: HubSnapshot | null;
  jobs: SessionJob[];
  reloadJobs: () => void;
  onOpenSession: (key: string) => void;
}) {
  const m = machineInfo(hub, host);
  const [choice, setChoice] = useState("claude");
  const { tool, agent, bot } = parseToolChoice(choice);
  const choices = toolChoices(hub, host);
  const agentLabel = choices.find((c) => c.value === choice)?.label.replace(/ \(ACP\)$/, "");
  const knownKeys = useMemo(() => new Set(hub?.sessions.map((x) => x.key)), [hub]);
  const started = jobs.filter((j) => j.mode === "new" && (j.project === project || j.cwd === folder)).sort((a, b) => a.createdAt - b.createdAt);
  return (
    <div className="flex flex-col gap-2">
      {started.map((j) => (
        <JobBubble key={j.id} job={j} onOpenSession={onOpenSession} knownKeys={knownKeys} />
      ))}
      <Composer
        placeholder={`Start a new session in ${project}…`}
        keep={`new:${host}|${folder}`}
        tool={tool}
        toolName={tool === "acp" ? agentLabel : undefined}
        allowEdit={m.level === "edit"}
        showFork={false}
        forkDefault={false}
        forkLocked={false}
        disabledReason={!m.local && m.level === "off" ? `This folder is on ${m.label}, which doesn't accept requests from other machines (Fleet → Sharing there).` : undefined}
        hint={`Runs in ${folder} on ${m.local ? "this machine" : m.label}, with ${tool === "acp" ? `${agentLabel}'s own sign-in` : `your ${toolRunsOn(tool)}`}. It becomes a normal session in this project - open it afterwards to keep going.`}
        extra={
          <select
            value={choice}
            onChange={(e) => setChoice(e.target.value)}
            aria-label="Which tool"
            className="rounded-md border border-line bg-transparent px-1.5 py-1 text-[10px] text-ink"
          >
            {choices.map((c) => (
              <option key={c.value} value={c.value} style={{ background: "var(--color-panel)" }}>
                {c.label}
              </option>
            ))}
          </select>
        }
        host={host}
        onSend={async (prompt, access, _fork, _held, more) => {
          const r = await sessionsPost({ action: "new", host, folder, tool, agent, bot, project, prompt, access, ...more });
          reloadJobs();
          return r.error;
        }}
      />
    </div>
  );
}
