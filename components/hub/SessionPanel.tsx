"use client";

import { counted } from "@/lib/countWords";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useProductName } from "../useNetSettings";
import Markdown from "../Markdown";
import { FilesOf, useFilesOf } from "../ui/FileLinks";
import { LatestImageStrip } from "./ThreadImages";
import { ThreadEntries, when, type TapAnswer } from "./ThreadEntries";
import { useThread } from "./useThread";
import { sessionsPost } from "./sessionsPost";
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
import type { HubSnapshot } from "@/lib/activity";
import type { FileAt } from "@/lib/fileLinkRules";
import { ACCENTS } from "@/lib/accents";
import { ownerWords } from "@/lib/frontDoorRules";
import { mergeList, sameSource } from "@/lib/deltaRules";
import { GOING_WORDS, shortGoing, withGoing, type GoingPick } from "@/lib/keepGoingRules";
import { canPilot } from "./KeepGoing";
import { PilotBar } from "./Pilot";
import { post } from "../InboxParts";
import { useMe } from "./PeoplePanel";
import MicButton from "../MicButton";
import Choices from "../ui/Choices";
import { appendSpoken } from "@/lib/voiceRules";
import { ago, stamp, StatusDot } from "./common";
import Link from "next/link";
import { useEnd } from "./useEnd";
import { sessionHref } from "@/lib/sessionAddress";
import { ConversationView } from "./Conversation";
import { SESSION_TOOLS, START_TOOL_IDS, asSessionTool, onlyFollowed, resumeCommand, toolLabel, toolRunsOn, toolShort, type SessionTool } from "@/lib/sessionTools";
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

export { sessionsPost };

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
  const base = START_TOOL_IDS.filter((t) => t !== "acp").map((t) => ({ value: t as string, label: toolLabel(t) }));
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
  return { tool: asSessionTool(v) };
}

/** What another machine lets this one do with its sessions. */
export function machineInfo(hub: HubSnapshot | null, host: string): { local: boolean; label: string; level: Level; queue: boolean } {
  if (!hub || host === hub.host) return { local: true, label: "this machine", level: "edit", queue: true };
  const m = hub.machines.find((x) => x.host === host);
  return { local: false, label: m?.label ?? host, level: (m?.acceptsReplies as Level) ?? "off", queue: (m?.queue ?? 0) >= 1 };
}

export function SmallButton({ onClick, children, title, disabled, accent, open }: { onClick: () => void; children: ReactNode; title?: string; disabled?: boolean; accent?: boolean; /** it opens and closes something: is that open? */ open?: boolean }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      title={title}
      disabled={disabled}
      aria-expanded={open}
      className="small-btn cursor-pointer rounded-md border px-2 py-1 font-mono text-[10px] transition-colors hover:bg-white/[0.06] disabled:cursor-default disabled:opacity-40"
      style={accent ? { borderColor: "var(--page-accent)", color: "var(--page-accent)" } : { borderColor: "var(--color-line)", color: "var(--color-ink-dim)" }}
    >
      {children}
    </button>
  );
}

/**
 * Full thread. On this machine it's read live (and refreshed while the session
 * is active); for another machine's session it shows the shared conversation
 * and can fetch the full thread through the vault.
 * `page`: on the session's own page (rule 343) it stands in the page itself, which scrolls; in a list it has a box of its own.
 */
function ThreadView({ s, t, local, level, machineLabel, page, brief, onAnswer, onTap }: {
  onAnswer?: (text: string) => void;
  onTap?: TapAnswer;
  s: SessionSummary;
  t: ReturnType<typeof useThread>;
  local: boolean;
  level: Level;
  machineLabel: string;
  page?: boolean;
  /** in the Workbench (rule 347): one line above it; the whole of it is on its own page */
  brief?: boolean;
}) {
  const { thread, fetched, unread, lan, live } = t;
  const box = useRef<HTMLDivElement>(null);
  const scrolled = useRef(false);
  useEffect(() => {
    scrolled.current = false;
  }, [s.key]);
  // follow new entries while the reader is at the bottom of the box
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
  const fetching = Boolean(fetched && ACTIVE.includes(fetched.status));
  // where it is seen: the page is read from its end, the box in a list has its own
  const kept = t.keptFrom !== null && (
    <p className="text-[12px] text-ink-dim" role="status">
      {machineLabel} doesn&apos;t answer right now. This is what it sent {ago(t.keptFrom)} ago; it is asked again by itself.
    </p>
  );

  return (
    <div className="flex flex-col gap-2">
      <div className={`flex flex-wrap items-center gap-2 font-mono text-[10px] text-ink-faint ${page ? "justify-center" : ""}`}>
        {!page && !brief && <span className="panel-title">Thread</span>}
        {thread && (
          <span>
            {counted(t.msgs, "message")} · {counted(t.tools, "step")}
            {thread.truncated && !brief ? ` · newest ${thread.entries.length} of ${thread.total}` : ""}
            {!local && lan !== "up" && fetched?.finishedAt ? ` · fetched from ${machineLabel} ${ago(fetched.finishedAt)} ago` : ""}
          </span>
        )}
        {live && !page && (
          <span className="flex items-center gap-1" style={{ color: ACCENTS.cyan.base }} title="Refreshes every few seconds while the session is open">
            <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full" style={{ background: ACCENTS.cyan.base }} />
            live{!local && !brief ? ` from ${machineLabel} over the LAN` : ""}
          </span>
        )}
        {t.loading && !thread && <span>{page ? "Opening the conversation…" : "loading…"}</span>}
        {t.loading && thread && !live && !page && <span>loading…</span>}
        {!page && <span className="flex-1" />}
        {(local || lan === "up") && !brief && thread?.truncated && !t.all && <SmallButton onClick={t.loadAll}>{page ? "Show it from the beginning" : `Load all ${thread.total}`}</SmallButton>}
        {(local || lan === "up") && !page && !brief && <SmallButton onClick={() => void t.load()}>Refresh</SmallButton>}
        {!local && level !== "off" && lan === "down" && (
          <SmallButton onClick={() => void t.askRemote()} disabled={fetching}>
            {fetching ? "Fetching…" : thread ? "Fetch again" : `Load full thread from ${machineLabel}`}
          </SmallButton>
        )}
      </div>
      {!page && kept}
      {t.error && <p className="text-[11px] text-ink-faint">{t.error}</p>}
      {t.asking && <p className="text-[11px] text-ink-faint">{t.asking}</p>}
      {!local && fetched && fetching && (
        <p className="text-[11px] text-ink-faint">
          Asked {machineLabel} for the full thread {ago(fetched.createdAt)} ago - it arrives through OneDrive, usually within a minute or two.
        </p>
      )}
      {!local && fetched && (fetched.status === "error" || fetched.status === "expired") && <p className="text-[11px] text-ink-faint">{fetched.error}</p>}
      {!page && live && s.status !== "idle" && <LatestImageStrip thread={thread} base={t.imgBase} when={when} />}
      {thread ? (
        <div ref={page ? undefined : box} className={page ? "talk-words" : "max-h-[62vh] overflow-y-auto rounded-xl border border-line bg-black/[0.04] p-3"}>
          {thread.entries.length === 0 ? <p className="text-[11px] text-ink-faint">Nothing in this session yet.</p> : <ThreadEntries thread={thread} tool={s.tool} running={s.status === "running"} onAnswer={onAnswer} onTap={onTap} imgBase={t.imgBase} step={t.step} />}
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
        !local && lan === "down" && (
          <>
            <p className="text-[11px] leading-4 text-ink-faint">
              {level === "off"
                ? `This session is on ${machineLabel}. Below is the conversation it shares (messages only). To see its steps too, or to reply, turn on "Replies from my other machines" on ${machineLabel} (Fleet → Sharing).`
                : `This session is on ${machineLabel}. Below is the conversation it shares (messages only) - load the full thread for its steps and their results.`}
            </p>
            <ConversationView sessionKey={s.key} />
          </>
        )
      )}
      {page && kept}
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

/** A long text that was sent: its first lines, the rest on a press. Short ones are never cut, so nothing is hidden without the button. */
function LongWords({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const long = text.length > 600 || text.split("\n").length > 10;
  return (
    <>
      <p className={`whitespace-pre-wrap text-xs text-ink [overflow-wrap:anywhere] ${long && !all ? "line-clamp-[8]" : ""}`}>{text}</p>
      {long && (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="min-h-[32px] cursor-pointer self-start text-[12px] text-ink-dim underline underline-offset-2 hover:text-ink">
          {all ? "Show less" : "Show all of it"}
        </button>
      )}
    </>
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
      <LongWords
        text={shortGoing(ownerWords(job.prompt ?? "")) ||
          (job.mode === "import"
            ? `Move "${job.title ?? "this session"}" to ${job.hostLabel}`
            : job.mode === "export"
              ? `Bring "${job.title ?? "this session"}" here from ${job.hostLabel}`
              : job.mode === "stop"
                ? `Stop "${job.title ?? "this session"}" on ${job.hostLabel}`
                : job.mode === "thread"
                  ? `Load the full thread from ${job.hostLabel}`
                  : "")}
      />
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
  onPrefilled,
  keep,
  host,
  going,
  bar,
}: {
  /** on the session's own page (rule 343): one line at the foot of the screen, and how it is sent behind one button */
  bar?: boolean;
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
  /** it is in the box: whoever gave it lets go of it, so that it doesn't come back over what was made of it (rule 343) */
  onPrefilled?: () => void;
  /** the box's name for words that aren't sent yet (rule 342) */
  keep: string;
  /** rule 250: offer to let it keep going after this message; `owner` may also let it put things live */
  going?: { owner: boolean };
}) {
  const [then, setThen] = useState<GoingPick | "">("");
  const [text, setText, cameBack, give] = useWords(keep, prefill ?? "");
  const filled = useRef(onPrefilled);
  filled.current = onPrefilled;
  useEffect(() => {
    if (!prefill) return;
    give(prefill);
    filled.current?.();
  }, [prefill, give]);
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
  /** the bar: written in, or its choices opened */
  const [used, setUsed] = useState(false);
  const [how, setHow] = useState(false);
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
      setHow(false);
    }
  };

  const box = (className: string, rows: number) => (
    <WriteBox
      value={text}
      onText={setText}
      onSend={() => void send()}
      enter="line"
      onPaste={files.onPaste}
      onDrop={files.onDrop}
      onDragOver={(e) => e.preventDefault()}
      onFocus={() => setUsed(true)}
      disabled={Boolean(disabledReason)}
      rows={rows}
      placeholder={disabledReason ?? placeholder}
      aria-label={placeholder}
      className={`${className} rounded-lg border border-line text-ink outline-none placeholder:text-ink-faint focus:border-line-bright disabled:opacity-60`}
    />
  );
  const mic = !disabledReason && <MicButton size={8} onFinal={(t) => setText((x) => appendSpoken(x, t))} />;
  const attach = <AttachButton onFiles={(f) => void files.add(f)} disabled={Boolean(disabledReason)} />;
  const came = (
    <>
      <CameBack at={cameBack} clear={() => setText("")} />
      <AttachChips items={files.items} busy={files.busy} onRemove={files.remove} />
      {files.error && <p className="text-[10.5px]" style={{ color: ACCENTS.amber.base }}>{files.error}</p>}
    </>
  );
  const choices = (
    <>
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
        {!bar && attach}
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
    </>
  );
  const under = then && access === "edit" && <p className="whitespace-pre-wrap break-words rounded-lg border border-line px-2 py-1.5 text-[11px] leading-4 text-ink-dim">{`Added under your message:\n${GOING_WORDS[then]}`}</p>;
  const branch = fork || (forkLocked && !held);
  const explained = branch ? "A copy of this session goes on with your message, in the same folder. The session itself stays as it was and doesn't see this reply." : !atWork ? hint : later ? "It finishes what it is doing, then reads this." : "It reads this between two steps, as if you had typed it in its window. A session on an older Claude Code reads it when its turn is over.";
  const wrong = err && (
    <p className="text-[11px]" style={{ color: ACCENTS.rose.base }}>
      {err}
    </p>
  );
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void send();
  };

  if (bar) {
    const may = { answer: "Answer only", plan: "Plan first", edit: "Can edit files", auto: "Edits files and runs commands" }[level];
    const goes = branch ? "as a new branch" : atWork ? (later ? "when its turn is over" : "at its next step") : held ? "when it's free" : "now";
    return (
      <form className="talk-bar" onSubmit={submit}>
        {how && !disabledReason && (
          <div className="talk-how">
            <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-ink-dim">{choices}</div>
            {under}
            <p className="break-words text-[11px] leading-4 text-ink-faint">{explained}</p>
          </div>
        )}
        {came}
        {wrong}
        <div className="flex items-end gap-2">
          {box("talk-box min-w-0 flex-1 resize-none bg-transparent px-3 py-2 text-sm", 1)}
          <button type="submit" disabled={busy || files.busy || !text.trim() || Boolean(disabledReason)} className="talk-send">
            {busy ? "Sending…" : "Send"}
          </button>
        </div>
        {!disabledReason && (used || how || Boolean(text) || files.items.length > 0) && (
          <div className="flex items-center gap-2 font-mono text-[10px] text-ink-dim">
            {mic}
            {attach}
            <button type="button" aria-expanded={how} onClick={() => setHow((x) => !x)} title="What it may do, which model, and when it reads this" className="talk-goes">
              <span className="truncate">
                {may} · {goes}
              </span>
              <span aria-hidden>{how ? "▾" : "▸"}</span>
            </button>
          </div>
        )}
      </form>
    );
  }

  return (
    <form className="flex flex-col gap-2 rounded-xl border border-line p-3" onSubmit={submit}>
      {box("min-h-[70px] w-full resize-y bg-transparent px-3 py-2 text-sm", 3)}
      {came}
      <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-ink-dim">
        {mic}
        {choices}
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
      {under}
      <p className="break-words text-[10px] leading-4 text-ink-faint">{explained}</p>
      {wrong}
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
  onPrefilled,
  page,
  brief,
  onFile,
}: {
  /** a file its words name was pressed: the Workbench shows it itself (rule 364) */
  onFile?: (a: FileAt) => void;
  /** beside something else (the Workbench, rule 347): its name and how it stands, the conversation, one line to write in; the rest behind More */
  brief?: boolean;
  /** on its own page (rule 343): its way back, and what is said beside its state */
  page?: { back: ReactNode; /** its machine, by name: on a phone "this machine" is none */ where: string; step?: string; since?: number };
  s: SessionSummary;
  hub: HubSnapshot | null;
  jobs: SessionJob[];
  reloadJobs: () => void;
  reloadHub: () => void;
  projectNames: string[];
  onOpenSession: (key: string) => void;
  /** start the reply box with this (a "Suggested next" prompt) */
  prefill?: string;
  onPrefilled?: () => void;
}) {
  const m = machineInfo(hub, s.host);
  const files = useFilesOf(hub, s, onFile);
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
  // rule 361: its program takes no messages, and a Codex session that is open takes them into its own window
  const followed = onlyFollowed(s.tool, m.local ? undefined : m.label);
  const inWindow = s.tool === "codex" && s.status !== "ended" && interactive;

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
  const t = useThread({ s, local: m.local, refresh, jobs, reloadJobs });
  // a reply that is done stands in the conversation itself, as far as that has come
  const showJobs = mine.filter((j) => j.mode !== "reply" || j.status !== "done" || (j.finishedAt ?? Infinity) > t.upTo || (j.resultKey && j.resultKey !== s.key));
  const whole = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const { away, toEnd } = useEnd(whole, Boolean(page) && (Boolean(t.thread) || t.lan === "down"), s.key, t.thread);

  const manage = (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        {!page && !brief && (
          <Link href={sessionHref(s.key)} className="small-btn rounded-md border px-2 py-1 font-mono text-[10px] transition-colors hover:bg-white/[0.06]" style={{ borderColor: "var(--page-accent)", color: "var(--page-accent)" }} title="The whole conversation, with the reply box always at hand">
            Open on its own page
          </Link>
        )}
        {m.local ? (
          <span className="machine-only flex flex-wrap items-center gap-1.5">
            {resume && (
              <SmallButton onClick={() => act({ action: "open", what: "terminal", key: s.key })} title={`Opens a terminal in ${s.cwd} running: ${resume}`}>
                Open in terminal
              </SmallButton>
            )}
            <SmallButton onClick={() => act({ action: "open", what: "folder", key: s.key })} title={s.folder || s.cwd}>
              Open folder
            </SmallButton>
            <SmallButton onClick={() => act({ action: "open", what: "editor", key: s.key })}>VS Code</SmallButton>
          </span>
        ) : null}
        {resume && <SmallButton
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
        </SmallButton>}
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
          !followed &&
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
    </>
  );
  const now = page && s.status === "running" && (
    <p className="talk-now" role="status">
      <StatusDot status="running" /> <span className="min-w-0 break-words">{page.since ? `At work for ${ago(page.since)}` : "At work"}{page.step ? `: ${page.step}` : ""}</span>
    </p>
  );
  const talk = (
    <FilesOf value={files}>
      <ThreadView s={s} t={t} page={Boolean(page)} brief={brief} local={m.local} level={m.level} machineLabel={m.label} onAnswer={setAnswer} onTap={s.tool === "claude" && (m.local || m.level !== "off") ? tapAnswer : undefined} />
      {now}

      {(!me || me.role === "owner") && canPilot(s.key) && (m.local || m.level === "edit") && <PilotBar key={s.key} sessionKey={s.key} onChanged={reloadJobs} beside={page ? (s.status === "running" ? "working" : "resting") : brief ? "resting" : undefined} />}

      {showJobs.map((j) => (
        <JobBubble key={j.id} job={j} onOpenSession={onOpenSession} knownKeys={knownKeys} />
      ))}
    </FilesOf>
  );
  const reply = (
      <Composer
        bar={Boolean(page) || brief}
        placeholder={page || brief ? "Reply…" : `Reply to this session…`}
        going={{ owner: !me || me.role === "owner" }}
        prefill={answer ?? prefill}
        onPrefilled={() => (answer === undefined ? onPrefilled?.() : setAnswer(undefined))}
        keep={`reply:${s.key}`}
        tool={s.tool}
        toolName={s.tool === "acp" ? s.model : undefined}
        whenFree={{ available: m.local || m.queue, busy, atWork: s.tool === "claude" && s.status === "running" }}
        allowEdit={m.level === "edit"}
        showFork={SESSION_TOOLS[s.tool].canFork}
        forkDefault={false}
        forkLocked={SESSION_TOOLS[s.tool].canFork && s.status === "running"}
        openElsewhere={busy && s.status !== "running"}
        disabledReason={followed ? followed : !m.local && m.level === "off" ? `Replies to ${m.label} are off - turn on "Replies from my other machines" there (Fleet → Sharing).` : undefined}
        hint={inWindow ? `Codex has this session open on ${m.local ? "this machine" : m.label}: your message goes into that window, as if you had typed it there, and Codex takes it once the turn under way is over. What it may do is that window's own setting. A Codex too old for this gets it after the window is closed.` : s.tool === "acp" ? `Continues this ${s.model ?? "agent"} session on ${m.local ? "this machine" : m.label} with the agent's own sign-in (ACP session/load, in ${s.cwd}). Answer only lets it read, search and fetch; Can edit files also lets it edit files in this folder. Commands and deletions are always refused.` : `Continues this session on ${m.local ? "this machine" : m.label} with your ${toolRunsOn(s.tool)} (${s.tool === "claude" ? "claude --resume" : s.tool === "codex" ? "codex exec resume" : "hermes chat --resume"}, in ${s.cwd}). The reply is saved in the session itself, so ${s.tool === "claude" ? "the Claude app and terminal show" : s.tool === "codex" ? "the Codex app shows" : "Hermes shows"} it too.${s.tool === "hermes" ? " Hermes can't stop to ask, so a run from here never gets its terminal, browser or desktop tools: Answer only reads the web and its memory, Can edit files adds file access and its skills." : ""}`}
        host={s.host}
        onSend={async (prompt, access, fork, held, more) => {
          const r = await sessionsPost({ action: "reply", key: s.key, prompt, access, fork, same: !fork, whenFree: held, ...more });
          reloadJobs();
          if (page) toEnd();
          return r.error;
        }}
      />
  );

  const state = { running: "Working", waiting: "Waits for your permission", idle: "Open", ended: "Closed" }[s.status];
  if (page) {
    return (
      <div ref={whole} className="talk">
        <div className="talk-head">
          {page.back}
          <StatusDot status={s.status === "ended" ? "done" : s.status} />
          <span className="min-w-0 flex-1 truncate text-[12px] text-ink-dim" title={page.step}>
            <span className="font-semibold text-ink">{state}</span> · {page.where}
            {s.project && s.project !== "Unsorted" ? (
              <>
                {" · "}
                <Link href={`/projects?project=${encodeURIComponent(s.project)}`} className="hover:text-ink hover:underline">
                  {s.project}
                </Link>
              </>
            ) : null}
          </span>
          <button type="button" aria-expanded={more} onClick={() => setMore((x) => !x)} className="talk-more">
            {more ? "Less" : "More"}
          </button>
          {more && (
            <div className="talk-manage">
              <p className="text-[13px] font-semibold text-ink">{s.title}</p>
              {manage}
            </div>
          )}
        </div>
        <div className="talk-body">{talk}</div>
        <div className="talk-foot">
          {away && (
            <button type="button" onClick={toEnd} className="talk-newest">
              ↓ To the newest
            </button>
          )}
          {reply}
        </div>
      </div>
    );
  }
  if (brief)
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <StatusDot status={s.status === "ended" ? "done" : s.status} />
          <span className="min-w-0 flex-1 text-[12px] leading-snug text-ink-dim">
            <span className="line-clamp-2 font-semibold text-ink">{s.title}</span>
            {state} · {s.status === "running" ? "last word" : "last changed"} {ago(s.updatedAt)} ago
          </span>
          <Link href={sessionHref(s.key)} className="talk-more" title="The whole conversation, on a page of its own">
            Full page
          </Link>
          <button type="button" aria-expanded={more} onClick={() => setMore((x) => !x)} className="talk-more">
            {more ? "Less" : "More"}
          </button>
        </div>
        {more && <div className="flex flex-col gap-3 rounded-xl border border-line p-3">{manage}</div>}
        {talk}
        {reply}
      </div>
    );
  return (
    <div className="flex flex-col gap-3 pb-4 pt-1" onClick={(e) => e.stopPropagation()}>
      {manage}
      {talk}
      {reply}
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
