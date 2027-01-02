"use client";

import HowItWorks from "@/components/ui/HowItWorks";
import { counted } from "@/lib/countWords";
import Link from "next/link";
import { useState } from "react";
import { agentGlyph } from "@/lib/glyphRules";
import { meetingLink } from "@/lib/meetingRules";
import Markdown from "../Markdown";
import Nothing from "../ui/Nothing";
import { SmallButton } from "./SessionPanel";
import StandingWishes, { SayLink } from "./StandingWishes";
import { agentInput, agentNumber, ago, AMBER, ROSE, useAgentApi, when } from "./useAgentApi";
import { useTabInAddress } from "./useTabInAddress";
import { fromView, type FromView, type Senders } from "@/lib/senderRules";
import FromPick from "./FromPick";

type Person = { name?: string; email?: string };
type Upcoming = { key: string; title: string; start: number; end: number; allDay: boolean; cancelled?: boolean; link?: string; location?: string; source: string; others: Person[]; wants: boolean; why?: string; briefed: boolean; asked: boolean };
type Brief = { key: string; title: string; start: number; end: number; others: Person[]; client?: string | null; text?: string; error?: string; at: number; sources: string[]; notes?: string; followUp?: { to: string; subject: string; text: string; at: number; sentAt?: number; sentFrom?: string; error?: string }; mailbox?: string; choice?: "always" | "never" };
type View = {
  error?: string;
  home?: { label: string; isThis: boolean };
  settings?: { leadMinutes: number; briefs: boolean; followups: boolean; onlyWithOthers: boolean };
  calendars?: { id: string; name: string; host: string; enabled: boolean; lastOk?: number; lastError?: string; events?: number }[];
  microsoft?: { label: string }[];
  senders?: Senders;
  refreshedAt?: number | null;
  sourceErrors?: { source: string; error: string }[];
  upcoming?: Upcoming[];
  briefs?: Brief[];
  redraft?: string[];
};
const who = (ps: Person[]) => ps.map((p) => p.name || p.email).filter(Boolean).join(", ") || "no one else listed";
const time = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** Rule 376: one tap into the call, from the row and from the brief the phone's alert opens. */
function Join({ of }: { of?: Upcoming }) {
  const at = of && of.end > Date.now() && !of.cancelled ? meetingLink(of.link) : undefined;
  if (!at) return null;
  return (
    <a href={at} target="_blank" rel="noreferrer" title={`Opens ${new URL(at).hostname}`} className="small-btn rounded-md border px-2 py-1 font-mono text-[10px] transition-colors hover:bg-white/[0.06]" style={{ borderColor: "var(--page-accent)", color: "var(--page-accent)" }}>
      Join the call
    </a>
  );
}

/** Rule 321: the owner's own word on whether entries of this name get a brief by themselves. */
function Choice({ title, to, busy, run, children }: { title: string; to: "always" | "never"; busy: string | null; run: ReturnType<typeof useAgentApi<View>>["run"]; children: string }) {
  return (
    <button type="button" disabled={!!busy} className="min-h-[28px] cursor-pointer text-left underline hover:text-ink disabled:opacity-40" onClick={() => void run(`c${title}`, { action: "choice", title, choice: to }, () => (to === "never" ? `Saved: no brief for “${title}” from now on.` : `Saved: “${title}” gets a brief each time.`))}>
      {children}
    </button>
  );
}

function FollowUp({ b, from, busy, run, redrafting }: { b: Brief; from?: FromView; busy: string | null; run: ReturnType<typeof useAgentApi<View>>["run"]; redrafting: boolean }) {
  const f = b.followUp;
  const [to, setTo] = useState(f?.to ?? "");
  const [subject, setSubject] = useState(f?.subject ?? "");
  const [text, setText] = useState(f?.text ?? "");
  const [notes, setNotes] = useState(b.notes ?? "");
  const [box, setBox] = useState<string | undefined>();
  const at = from?.list.find((m) => m.id === (box ?? from.id));
  const [seen, setSeen] = useState(f?.at);
  if (f && f.at !== seen) {
    setSeen(f.at);
    setTo(f.to);
    setSubject(f.subject);
    setText(f.text);
  }
  return (
    <div className="flex flex-col gap-2 border-t border-line px-4 py-3 text-[13px]">
      <p className="font-semibold text-ink">Follow-up</p>
      <label className="flex flex-col gap-1 text-ink-dim">
        Your notes from the meeting (what was agreed, next steps): the draft uses only these
        <textarea className={`${agentInput} min-h-16`} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <div className="flex gap-2">
        <SmallButton disabled={!!busy || redrafting} onClick={() => void run(`rd${b.key}`, { action: "redraft", key: b.key, notes }, () => "Drafting: it appears here within a minute or two.")}>{redrafting ? "Drafting…" : f ? "Draft again with my notes" : "Draft the follow-up"}</SmallButton>
      </div>
      {f?.error && <p className="text-[12px]" style={ROSE}>{f.error}</p>}
      {f && !f.error && (
        <>
          <label className="flex flex-col gap-1 text-ink-dim">To<input className={agentInput} value={to} onChange={(e) => setTo(e.target.value)} /></label>
          {!f.sentAt && <FromPick from={from} id={box} onPick={setBox} disabled={!!busy} />}
          <label className="flex flex-col gap-1 text-ink-dim">Subject<input className={agentInput} value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
          <textarea className={`${agentInput} min-h-40`} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex flex-wrap items-center gap-2">
            <SmallButton accent disabled={!!busy || !!f.sentAt || from?.list.length === 0} onClick={() => { if (confirm(`Send this email to ${to}${at ? ` from ${at.address}` : ""}?`)) void run(`s${b.key}`, { action: "send", key: b.key, to, subject, text, ...(at ? { from: at.id } : {}) }, (j) => `Sent from ${j.from}.`); }}>{f.sentAt ? "Sent" : "Send"}</SmallButton>
            <SmallButton onClick={() => void navigator.clipboard?.writeText(`${subject}\n\n${text}`)}>Copy</SmallButton>
            {!f.sentAt && <SayLink draft={`meeting:${b.key}`} />}
            {f.sentAt && <span className="text-[12px] text-ink-faint">Sent {ago(f.sentAt)}{f.sentFrom ? ` from ${f.sentFrom}` : ""}</span>}
          </div>
        </>
      )}
    </div>
  );
}

export default function MeetingsSection() {
  const { v, msg, busy, run } = useAgentApi<View>("/api/meetings", 15_000, "meeting prep");
  const [tab, setTab] = useTabInAddress(["briefs", "calendars"]);
  const [cal, setCal] = useState({ url: "", name: "" });
  const [open, setOpen] = useState<string | null>(null);
  const atFront = typeof document !== "undefined" && document.documentElement.dataset.where === "front";
  const s = v?.settings;
  const sources = (v?.calendars?.filter((c) => c.enabled).length ?? 0) + (v?.microsoft?.length ?? 0);
  const now = Date.now();
  const next = (v?.upcoming ?? []).filter((e) => e.end > now && !e.allDay && !e.cancelled);

  return (
    <div className="flex flex-col gap-4">
      <div className="panel flex flex-col gap-2 p-4 text-[13px] text-ink-dim">
        <div className="flex flex-wrap items-center gap-2">
          <SmallButton accent={tab === "briefs"} onClick={() => setTab("briefs")}>Meetings &amp; briefs</SmallButton>
          <SmallButton accent={tab === "calendars"} onClick={() => setTab("calendars")}>Calendars &amp; settings</SmallButton>
          <SmallButton disabled={!!busy || !sources} onClick={() => void run("rf", { action: "refresh" }, () => "Reading the calendars again within a minute.")}>Refresh</SmallButton>
          {v?.refreshedAt && <span className="text-[12px] text-ink-faint">read {ago(v.refreshedAt)}</span>}
          {msg && <span className="text-[12px] text-ink">{msg}</span>}
        </div>
        {v && !v.error && !sources && <p className="text-[12px]" style={AMBER}>No calendar yet: add one under Calendars &amp; settings, or sign in a Microsoft mailbox in <Link className="underline" href="/mail?tab=settings">Email</Link>.</p>}
        {v?.sourceErrors?.map((e) => <p key={e.source} className="text-[12px]" style={ROSE}>{e.source}: {e.error}</p>)}
        {v?.error && <p className="text-[12px]" style={ROSE}>{v.error}</p>}
        <HowItWorks fresh={Boolean(v && !v.error && !sources)}>
          {s?.leadMinutes ?? 60} minutes before a meeting with someone else, Daedalus sends a brief to your phone and Telegram: who they are, where things stand, open items and questions to ask, from your email, past sessions and chats and Work items. After it, a follow-up email is drafted from your notes; only your Send sends it. Reminders, deadlines and private dates in your calendar get no brief, and each entry says why. Calendar and email text is read by Claude with no tools, as data. {v?.home && !v.home.isThis ? `It runs on ${v.home.label}.` : ""}
        </HowItWorks>
      </div>

      <StandingWishes of="meeting" />
      {tab === "briefs" && (
        <>
          <div className="panel flex flex-col p-0">
            <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">Coming up (next 36 hours)</p>
            {!v && <p className="px-4 py-3 text-[13px] text-ink-faint">Looking…</p>}
            {v && !v.error && !next.length && <Nothing of={agentGlyph("meetings")} seed="no meetings" className="px-4 py-3 text-[13px] text-ink-faint">No meetings.</Nothing>}
            {next.map((e) => (
              <div key={e.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2 text-[13px] last:border-b-0">
                <span className="w-full shrink-0 text-[12px] text-ink-faint sm:w-32">{when(e.start)}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-ink">{e.title}</p>
                  <p className="truncate text-[12px] text-ink-faint">{who(e.others)} · {e.source}{!e.link && e.location ? ` · ${e.location}` : ""}</p>
                  {s?.briefs && (
                    <p className="flex flex-wrap items-center gap-x-3 text-[12px] text-ink-faint">
                      {!e.wants && e.why && <span>No brief by itself: {e.why}.</span>}
                      {e.wants ? <Choice title={e.title} to="never" busy={busy} run={run}>Never brief it</Choice> : e.why !== "you declined it" && <Choice title={e.title} to="always" busy={busy} run={run}>Brief it each time</Choice>}
                    </p>
                  )}
                </div>
                <Join of={e} />
                {e.briefed ? <span className="text-[12px] text-ink-faint">brief ready</span> : e.asked ? <span className="text-[12px]" style={AMBER}>writing…</span> : <SmallButton disabled={!!busy} onClick={() => void run(`b${e.key}`, { action: "brief", key: e.key }, () => "Writing the brief: a minute or two.")}>{e.wants ? "Brief now" : "Brief anyway"}</SmallButton>}
              </div>
            ))}
          </div>

          {(v?.briefs ?? []).map((b) => {
            const isOpen = open === b.key || (open === null && b.end > now - 6 * 3600e3);
            return (
              <div key={b.key} className="panel flex flex-col p-0">
                <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5">
                  <div className="min-w-0 basis-full sm:flex-1">
                    <p className="text-sm font-semibold text-ink">{b.title}</p>
                    <p className="text-[12px] text-ink-faint">{when(b.start)}–{time(b.end)} · {who(b.others)}{b.client ? ` · ${b.client}` : ""}{b.sources.length ? ` · from ${b.sources.join(", ")}` : ""}</p>
                    <p className="flex flex-wrap items-center gap-x-3 text-[12px] text-ink-faint">
                      {b.choice === "never" ? <><span>It gets no more briefs.</span><Choice title={b.title} to="always" busy={busy} run={run}>Brief it each time</Choice></> : <Choice title={b.title} to="never" busy={busy} run={run}>Never brief it again</Choice>}
                    </p>
                  </div>
                  <Join of={next.find((e) => e.key === b.key)} />
                  <SmallButton onClick={() => setOpen(isOpen ? "" : b.key)}>{isOpen ? "Hide" : "Show"}</SmallButton>
                  <SmallButton disabled={!!busy} onClick={() => void run(`d${b.key}`, { action: "dismiss", key: b.key }, () => "Hidden.")}>Dismiss</SmallButton>
                </div>
                {isOpen && (
                  <>
                    <div className="px-4 py-3 text-[13px] text-ink">{b.text ? <Markdown>{b.text}</Markdown> : <span style={ROSE}>{b.error ?? "No brief."}</span>}</div>
                    {b.end < now + 3600e3 && <FollowUp b={b} from={v?.senders && fromView(v.senders, b.mailbox)} busy={busy} run={run} redrafting={!!v?.redraft?.includes(b.key)} />}
                  </>
                )}
              </div>
            );
          })}
        </>
      )}

      {tab === "calendars" && (
        <>
          <div className="panel flex flex-col gap-2 p-4 text-[13px]">
            <p className="text-sm font-semibold text-ink">Settings</p>
            {s && (
              <div className="flex flex-wrap items-center gap-4 text-ink-dim">
                <label className="leading-9">Brief<input className={agentNumber} type="number" min={5} max={1440} defaultValue={s.leadMinutes} onBlur={(e) => void run("lead", { action: "settings", settings: { leadMinutes: Number(e.target.value) } }, () => "Saved.")} />minutes before</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={s.briefs} onChange={(e) => void run("br", { action: "settings", settings: { briefs: e.target.checked } }, () => "Saved.")} />Briefs</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={s.followups} onChange={(e) => void run("fu", { action: "settings", settings: { followups: e.target.checked } }, () => "Saved.")} />Follow-up drafts</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={s.onlyWithOthers} onChange={(e) => void run("ow", { action: "settings", settings: { onlyWithOthers: e.target.checked } }, () => "Saved.")} />Only meetings with someone else</label>
              </div>
            )}
          </div>

          <div className="panel flex flex-col p-0">
            <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">Calendars</p>
            {v?.microsoft?.map((m) => (
              <p key={m.label} className="border-b border-line px-4 py-2 text-[13px] text-ink-dim">{m.label} <span className="text-[12px] text-ink-faint">· Microsoft mailbox from Email (its calendar comes with the sign-in)</span></p>
            ))}
            {v?.calendars?.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2 text-[13px]">
                <div className="min-w-0 flex-1">
                  <p className="text-ink">{c.name}{!c.enabled && <span className="ml-2 text-[11px] text-ink-faint">off</span>}</p>
                  <p className="text-[12px] text-ink-faint">{c.host}{c.lastOk ? ` · read ${ago(c.lastOk)}, ${counted(c.events ?? 0, "event")}` : ""}</p>
                  {c.lastError && <p className="text-[12px]" style={ROSE}>{c.lastError}</p>}
                </div>
                <SmallButton disabled={!!busy} onClick={() => void run(`t${c.id}`, { action: "calendar-toggle", id: c.id }, () => "Saved.")}>{c.enabled ? "Turn off" : "Turn on"}</SmallButton>
                <SmallButton disabled={!!busy} onClick={() => { if (confirm(`Remove ${c.name}?`)) void run(`x${c.id}`, { action: "calendar-remove", id: c.id }, () => "Removed."); }}>Remove</SmallButton>
              </div>
            ))}
            <div className="flex flex-col gap-2 px-4 py-3 text-[13px] text-ink-dim">
              <p className="font-semibold text-ink">Add a calendar by its secret address</p>
              <p className="text-[12px] leading-relaxed">
                Google Calendar: Settings → your calendar → <b>Secret address in iCal format</b>. Outlook.com: Settings → Calendar → Shared calendars → <b>Publish a calendar</b> → the ICS link. iCloud: share the calendar as a <b>Public Calendar</b> and copy the link. The address works like a password: it stays on {v?.home?.label ?? "the agents' home"} and is never shown again.
              </p>
              {atFront ? (
                <p className="text-[12px]" style={AMBER}>For your safety a calendar address is added on one of your machines&apos; own screens, not through the web front.</p>
              ) : (
                <>
                  <input className={agentInput} placeholder="https://… or webcal://…" value={cal.url} onChange={(e) => setCal({ ...cal, url: e.target.value })} />
                  <input className={agentInput} placeholder="Name (e.g. Work calendar)" value={cal.name} onChange={(e) => setCal({ ...cal, name: e.target.value })} />
                  <div>
                    <SmallButton accent disabled={!!busy || !cal.url.trim()} onClick={() => void run("add", { action: "calendar-add", url: cal.url, name: cal.name }, () => "Added: its meetings show within a minute.").then((j) => j && setCal({ url: "", name: "" }))}>{busy === "add" ? "Checking…" : "Add"}</SmallButton>
                  </div>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
