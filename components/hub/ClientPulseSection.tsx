"use client";

import { counted } from "@/lib/countWords";
import { useState } from "react";
import { hourText } from "@/lib/hourWords";
import Markdown from "../Markdown";
import { SmallButton } from "./SessionPanel";
import StandingWishes, { SayLink } from "./StandingWishes";
import { agentInput, AMBER, ROSE, useAgentApi, when } from "./useAgentApi";
import { useTabInAddress } from "./useTabInAddress";

type Draft = { id: string; client: string; week: string; at: number; subject?: string; text?: string; quiet?: boolean; error?: string; facts: number; sentAt?: number; sentTo?: string; edited?: boolean };
type View = {
  error?: string;
  home?: { label: string; isThis: boolean };
  settings?: { enabled: boolean; day: number; hour: number; clients: string[]; recipients: Record<string, string> };
  known?: string[];
  clients?: string[];
  drafts?: Draft[];
  lastWeek?: string | null;
  asked?: string[];
  running?: { client: string; startedAt: number } | null;
};
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function DraftCard({ d, to0, busy, run }: { d: Draft; to0: string; busy: string | null; run: ReturnType<typeof useAgentApi<View>>["run"] }) {
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(d.subject ?? "");
  const [text, setText] = useState(d.text ?? "");
  const [to, setTo] = useState(d.sentTo ?? to0);
  return (
    <div className="panel flex flex-col p-0">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5">
        <div className="min-w-[14rem] flex-1">
          <p className="text-sm font-semibold text-ink">{d.client} <span className="text-[12px] font-normal text-ink-faint">· {d.week} · {when(d.at)} · {counted(d.facts, "fact")}{d.edited ? " · edited" : ""}</span></p>
          {d.subject && !editing && <p className="text-[13px] text-ink-dim">{d.subject}</p>}
        </div>
        {d.text && !d.sentAt && <SayLink draft={`pulse:${d.id}`} />}
        {d.text && <SmallButton onClick={() => setEditing(!editing)}>{editing ? "Done editing" : "Edit"}</SmallButton>}
        {d.text && <SmallButton onClick={() => void navigator.clipboard?.writeText(`${subject}\n\n${text}`)}>Copy</SmallButton>}
        <SmallButton disabled={!!busy} onClick={() => void run(`rm${d.id}`, { action: "remove", id: d.id }, () => "Removed.")}>Remove</SmallButton>
      </div>
      {d.quiet && <p className="px-4 py-3 text-[13px] text-ink-faint">A quiet week: nothing in GitHub, Work or session notes for {d.client}, so no draft.</p>}
      {d.error && <p className="px-4 py-3 text-[13px]" style={ROSE}>{d.error}</p>}
      {d.text && (editing ? (
        <div className="flex flex-col gap-2 px-4 py-3">
          <input className={agentInput} value={subject} onChange={(e) => setSubject(e.target.value)} />
          <textarea className={`${agentInput} min-h-64 font-mono`} value={text} onChange={(e) => setText(e.target.value)} />
          <div><SmallButton accent disabled={!!busy} onClick={() => void run(`ed${d.id}`, { action: "edit", id: d.id, subject, text }, () => "Saved.").then((j) => j && setEditing(false))}>Save</SmallButton></div>
        </div>
      ) : (
        <div className="px-4 py-3 text-[13px] text-ink"><Markdown>{text}</Markdown></div>
      ))}
      {d.text && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5 text-[13px]">
          <input className={`${agentInput} max-w-md flex-1`} placeholder="Send to (comma-separated)" value={to} onChange={(e) => setTo(e.target.value)} />
          <SmallButton accent disabled={!!busy || !to.trim() || !!d.sentAt} onClick={() => { if (confirm(`Email this update to ${to}?`)) void run(`s${d.id}`, { action: "send", id: d.id, to, subject, text }, () => "Sent."); }}>{d.sentAt ? "Sent" : "Email it"}</SmallButton>
          {d.sentAt && <span className="text-[12px] text-ink-faint">sent {when(d.sentAt)} to {d.sentTo}</span>}
          {!d.sentAt && <span className="text-[12px] text-ink-faint">{to0 && to.trim() === to0 ? `Saved for ${d.client}.` : `Remembered for ${d.client} once sent (change it under Settings).`}</span>}
        </div>
      )}
    </div>
  );
}

export default function ClientPulseSection() {
  const { v, msg, busy, run } = useAgentApi<View>("/api/client-pulse", 15_000, "the client pulse agent");
  const [tab, setTab] = useTabInAddress(["drafts", "settings"]);
  const [client, setClient] = useState<string>("all");
  const s = v?.settings;
  const drafts = (v?.drafts ?? []).filter((d) => client === "all" || d.client === client);

  return (
    <div className="flex flex-col gap-4">
      <div className="panel flex flex-col gap-2 p-4 text-[13px] text-ink-dim">
        <p className="max-w-3xl leading-relaxed">
          {s ? `Every ${DAYS[s.day]} at ${hourText(s.hour)}` : "Once a week"}, Daedalus drafts a status update for each client from the week&apos;s facts: work in their repositories on GitHub, Work tasks and LevelUp hand-offs filed under them, and notes of the sessions that worked on them. Written for the client (outcomes, not code), using only those facts. You edit, copy or email it; nothing is sent by itself. The drafts stay on {v?.home?.label ?? "the Work home"} (they quote private repositories). {s && !s.enabled ? "Weekly drafts are off." : ""}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <SmallButton accent={tab === "drafts"} onClick={() => setTab("drafts")}>Drafts</SmallButton>
          <SmallButton accent={tab === "settings"} onClick={() => setTab("settings")}>Clients &amp; settings</SmallButton>
          <select className={`${agentInput} w-auto`} value={client} onChange={(e) => setClient(e.target.value)}>
            <option value="all">All clients</option>
            {(v?.clients ?? []).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <SmallButton disabled={!!busy || !!v?.running || !!v?.asked?.length} onClick={() => void run("draft", { action: "draft", client }, () => "Drafting: about a minute per client.")}>{client === "all" ? "Draft all now" : `Draft ${client} now`}</SmallButton>
          {v?.running && <span className="text-[12px]" style={AMBER}>Writing {v.running.client}…</span>}
          {msg && <span className="text-[12px] text-ink">{msg}</span>}
        </div>
        {v?.error && <p className="text-[12px]" style={ROSE}>{v.error}</p>}
      </div>

      <StandingWishes of="pulse" />
      {tab === "drafts" && (
        <>
          {!drafts.length && <div className="panel p-4 text-[13px] text-ink-faint">No drafts yet.</div>}
          {drafts.map((d) => <DraftCard key={d.id} d={d} to0={s?.recipients[d.client] ?? ""} busy={busy} run={run} />)}
        </>
      )}

      {tab === "settings" && s && (
        <div className="panel flex flex-col gap-3 p-4 text-[13px] text-ink-dim">
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2"><input type="checkbox" checked={s.enabled} onChange={(e) => void run("en", { action: "settings", settings: { enabled: e.target.checked } }, () => "Saved.")} />Weekly drafts</label>
            <label className="flex items-center gap-2">On
              <select className={`${agentInput} w-auto`} value={s.day} onChange={(e) => void run("day", { action: "settings", settings: { day: Number(e.target.value) } }, () => "Saved.")}>
                {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2">at
              <select className={`${agentInput} w-auto`} value={s.hour} onChange={(e) => void run("hr", { action: "settings", settings: { hour: Number(e.target.value) } }, () => "Saved.")}>
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourText(h)}</option>)}
              </select>
            </label>
          </div>
          <p className="font-semibold text-ink">Clients</p>
          <p className="text-[12px] text-ink-faint">{s.clients.length ? "Only the ticked ones get a draft." : `None ticked: ${(v?.clients ?? []).join(" and ")} ${(v?.clients ?? []).length === 1 ? "gets" : "get"} a draft here. A client that has a network of its own gets its draft there.`}</p>
          {(v?.known ?? []).map((c) => (
            <div key={c} className="flex flex-wrap items-center gap-3">
              <label className="flex w-48 items-center gap-2">
                <input type="checkbox" checked={s.clients.includes(c)} onChange={(e) => void run(`c${c}`, { action: "settings", settings: { clients: e.target.checked ? [...s.clients, c] : s.clients.filter((x) => x !== c) } }, () => "Saved.")} />
                {c}
              </label>
              <input className={`${agentInput} max-w-md flex-1`} placeholder="Who gets it (email, comma-separated)" defaultValue={s.recipients[c] ?? ""} onBlur={(e) => { if (e.target.value !== (s.recipients[c] ?? "")) void run(`r${c}`, { action: "settings", settings: { recipients: { [c]: e.target.value } } }, () => "Saved."); }} />
            </div>
          ))}
          <p className="text-[12px] text-ink-faint">Clients come from Work&apos;s areas; a repository belongs to a client by Work → Repositories by area, else by its name.</p>
        </div>
      )}
    </div>
  );
}
