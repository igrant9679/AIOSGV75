"use client";

import { useState } from "react";
import { SmallButton } from "./SessionPanel";
import { agentInput, AMBER, ROSE, useAgentApi, when } from "./useAgentApi";

type Source = { kind: "commits" | "latest" | "since" | "help"; repo: string; branch: string; path?: string; pattern?: string };
type Stream = { id: string; name: string; app: string; chatId: string; chatName: string; sources: Source[]; schedule: { weekday: number; time: string; tz: string }; enabled: boolean; lastPostAt?: number; avoid: string[]; test?: boolean; nextSlot: number; since: number };
type Run = {
  id: string; stream: string; streamName: string; chatName: string; by: "schedule" | "you"; scheduledFor?: number; ranAt: number; since: number;
  state: "drafting" | "nothing" | "drafted" | "approved" | "posting" | "posted" | "failed" | "declined";
  commits: { sha: string; title: string; date: number }[]; docs?: string[]; text?: string; html?: string; hash?: string; problems?: string[]; dropped?: string[]; why?: string; edited?: boolean;
  approvedBy?: string; approvedAt?: number; declinedBy?: string; reason?: string; route?: string; postedAt?: number; link?: string; sessionId?: string; error?: string; tries?: number; finishedAt?: number;
};
type Flag = { id: string; kind: "draft" | "stale" | "failed"; title: string; detail?: string; at: number; runId: string };
type View = { error?: string; home?: { label: string; isThis: boolean }; streams?: Stream[]; runs?: Run[]; flags?: Flag[]; asked?: string[] };

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const STATE: Record<Run["state"], string> = { drafting: "drafting…", nothing: "nothing to post", drafted: "drafted: waiting for your Yes", approved: "approved: posting soon", posting: "posting…", posted: "posted", failed: "failed", declined: "declined" };
const preview = "text-[13px] leading-relaxed text-ink [&_b]:font-semibold [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-1.5 [&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-6";
const srcText = (s: Source) => (s.kind === "commits" ? `what went live on ${s.repo} (${s.branch})` : s.kind === "latest" ? `the newest ${s.pattern} on ${s.branch}` : s.kind === "since" ? `${s.path}: the parts dated since the last post` : `${s.path}: the app's help text`);

function Approval({ r, busy, run }: { r: Run; busy: string | null; run: ReturnType<typeof useAgentApi<View>>["run"] }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(r.text ?? "");
  const [showCommits, setShowCommits] = useState(false);
  const held = !!r.problems?.length;
  return (
    <div className="panel flex flex-col p-0">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">{r.streamName} <span className="text-[12px] font-normal text-ink-faint">· drafted {when(r.ranAt)}{r.by === "schedule" ? " by the schedule" : ""}{r.edited ? " · edited" : ""}</span></p>
          <p className="text-[13px] text-ink-dim">To the Teams chat <b className="text-ink">&ldquo;{r.chatName}&rdquo;</b> · covers {r.commits.length} commit{r.commits.length === 1 ? "" : "s"} since {when(r.since)}{r.docs?.length ? ` and ${r.docs.join(", ")}` : ""}</p>
        </div>
        <SmallButton onClick={() => setShowCommits(!showCommits)}>{showCommits ? "Hide commits" : "Commits"}</SmallButton>
        <SmallButton onClick={() => { setText(r.text ?? ""); setEditing(!editing); }}>{editing ? "Cancel edit" : "Edit"}</SmallButton>
      </div>
      {held && <p className="px-4 pt-3 text-[13px]" style={ROSE}>Held: {r.problems!.join("; ")}. Edit the text to take it out; Yes works once the check passes.</p>}
      {!!r.dropped?.length && <p className="px-4 pt-2 text-[12px] text-ink-faint">Left out because they didn&apos;t trace to a commit in the period: {r.dropped.join("; ")}</p>}
      {showCommits && (
        <ul className="mx-4 mt-3 max-h-56 overflow-auto rounded-md border border-line p-2 text-[12px] text-ink-dim">
          {r.commits.map((c) => <li key={c.sha}><code className="text-ink-faint">{c.sha.slice(0, 7)}</code> {new Date(c.date).toLocaleDateString()} · {c.title}</li>)}
        </ul>
      )}
      {editing ? (
        <div className="flex flex-col gap-2 px-4 py-3">
          <p className="text-[12px] text-ink-faint">A blank line ends a block; &quot;- &quot; is a bullet, &quot;1. &quot; a numbered section, an indented &quot;- &quot; a bullet inside it, **text** bold.</p>
          <textarea className={`${agentInput} min-h-80 font-mono`} value={text} onChange={(e) => setText(e.target.value)} />
          <div><SmallButton accent disabled={!!busy} onClick={() => void run(`ed${r.id}`, { action: "edit", id: r.id, text }, (j) => String(j.said ?? "Saved.")).then((j) => j && setEditing(false))}>Save</SmallButton></div>
        </div>
      ) : (
        <div className="mx-4 my-3 rounded-md border border-line px-4 py-2">
          <p className="mb-1 text-[11px] uppercase tracking-wide text-ink-faint">As it will look in Teams</p>
          {/* our own HTML: every character of the text is escaped by textToHtml before **bold** and lists are added */}
          <div className={preview} dangerouslySetInnerHTML={{ __html: r.html ?? "" }} />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5">
        <SmallButton accent disabled={!!busy || held || editing} onClick={() => { if (confirm(`Post this to the Teams chat "${r.chatName}" now?`)) void run(`ok${r.id}`, { action: "approve", id: r.id, hash: r.hash }, (j) => String(j.said ?? "Approved.")); }}>Yes, post it</SmallButton>
        <SmallButton disabled={!!busy} onClick={() => { const reason = prompt("Why not? (kept in the register)"); if (reason?.trim()) void run(`no${r.id}`, { action: "decline", id: r.id, reason }, (j) => String(j.said ?? "Declined.")); }}>No</SmallButton>
        <span className="text-[12px] text-ink-faint">Nothing is posted until you press Yes.</span>
      </div>
    </div>
  );
}

function StreamCard({ s, busy, run, asked }: { s: Stream; busy: string | null; run: ReturnType<typeof useAgentApi<View>>["run"]; asked: boolean }) {
  const save = (key: string, body: Record<string, unknown>) => void run(`${key}${s.id}`, { action: "stream", stream: s.id, ...body }, () => "Saved.");
  return (
    <div className="panel flex flex-col gap-2 p-4 text-[13px] text-ink-dim">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-sm font-semibold text-ink">{s.name}{s.test ? <span className="ml-2 text-[11px] font-normal" style={AMBER}>test</span> : null} <span className="text-[12px] font-normal text-ink-faint">→ Teams chat &ldquo;{s.chatName}&rdquo;</span></p>
        <label className="flex items-center gap-2"><input type="checkbox" checked={s.enabled} onChange={(e) => save("en", { enabled: e.target.checked })} />Scheduled drafts on</label>
        <SmallButton disabled={!!busy || asked} onClick={() => void run(`d${s.id}`, { action: "draft", stream: s.id }, (j) => String(j.said ?? "Drafting."))}>{asked ? "Drafting soon…" : "Draft now"}</SmallButton>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2">Every
          <select className={`${agentInput} w-auto`} value={s.schedule.weekday} onChange={(e) => save("wd", { schedule: { weekday: Number(e.target.value) } })}>
            {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2">at
          <input type="time" className={`${agentInput} w-auto`} defaultValue={s.schedule.time} onBlur={(e) => { if (e.target.value && e.target.value !== s.schedule.time) save("tm", { schedule: { time: e.target.value } }); }} />
        </label>
        <span className="text-[12px] text-ink-faint">{s.schedule.tz.replace("America/New_York", "Eastern")} · next {s.enabled ? when(s.nextSlot) : "— (off)"} · last post {s.lastPostAt ? when(s.lastPostAt) : "none yet"} · the next run reads from {when(s.since)}</span>
      </div>
      <p className="text-[12px] text-ink-faint">Reads: {s.sources.map(srcText).join(" · ")}</p>
      <label className="flex flex-wrap items-center gap-2 text-[12px]">Never mention (partners, clients; comma-separated):
        <input className={`${agentInput} max-w-xl flex-1`} defaultValue={s.avoid.join(", ")} onBlur={(e) => { const v = e.target.value.split(",").map((x) => x.trim()).filter(Boolean); if (v.join(",") !== s.avoid.join(",")) save("av", { avoid: v }); }} />
      </label>
    </div>
  );
}

export default function TeamsUpdatesSection() {
  const { v, msg, busy, run } = useAgentApi<View>("/api/teams-updates", 15_000, "Teams updates");
  const runs = v?.runs ?? [];
  const drafts = runs.filter((r) => r.state === "drafted");
  const flags = (v?.flags ?? []).filter((f) => f.kind !== "draft");
  return (
    <div className="flex flex-col gap-4">
      <div className="panel flex flex-col gap-2 p-4 text-[13px] text-ink-dim">
        <p className="max-w-3xl leading-relaxed">
          Teams updates post &ldquo;What&apos;s new&rdquo; and &ldquo;How to use it&rdquo; to your Teams group chats. On each stream&apos;s day (or when you press Draft now) Daedalus reads what went live since that chat&apos;s last post, and Claude drafts the post from the commits, the write-up and the app&apos;s own help text: every item traces to a commit, with no partner or client names, prices, pay, keys or links. A draft waits here for your Yes; nothing is posted without it. Posting uses the Microsoft 365 connector when it may send, otherwise Chrome with your Teams sign-in on {v?.home?.label ?? "the Work home"}. The drafts stay on that machine.
        </p>
        {flags.map((f) => <p key={f.id} className="text-[12px]" style={f.kind === "failed" ? ROSE : AMBER}>{f.title}{f.detail ? `: ${f.detail}` : ""}</p>)}
        {msg && <p className="text-[12px] text-ink">{msg}</p>}
        {v?.error && <p className="text-[12px]" style={ROSE}>{v.error}</p>}
      </div>

      {drafts.length > 0 && <p className="text-sm font-semibold text-ink">Waiting for your Yes</p>}
      {drafts.map((r) => <Approval key={`${r.id}${r.hash}`} r={r} busy={busy} run={run} />)}

      <p className="text-sm font-semibold text-ink">Streams</p>
      {(v?.streams ?? []).map((s) => <StreamCard key={s.id} s={s} busy={busy} run={run} asked={!!v?.asked?.includes(s.id) || runs.some((r) => r.stream === s.id && r.state === "drafting")} />)}

      <p className="text-sm font-semibold text-ink">Register</p>
      <div className="panel overflow-x-auto p-0">
        <table className="w-full text-left text-[12px] text-ink-dim">
          <thead className="border-b border-line text-ink-faint">
            <tr><th className="px-3 py-2">Stream</th><th className="px-3 py-2">Scheduled</th><th className="px-3 py-2">Ran</th><th className="px-3 py-2">Result</th><th className="px-3 py-2">Approved by</th><th className="px-3 py-2">Commits</th><th className="px-3 py-2">Post</th><th className="px-3 py-2">Note</th></tr>
          </thead>
          <tbody>
            {!runs.length && <tr><td className="px-3 py-3" colSpan={8}>No runs yet.</td></tr>}
            {runs.map((r) => (
              <tr key={r.id} className="border-b border-line/60 align-top">
                <td className="px-3 py-2 text-ink">{r.streamName}</td>
                <td className="px-3 py-2">{r.scheduledFor ? when(r.scheduledFor) : "Draft now"}</td>
                <td className="px-3 py-2">{when(r.ranAt)}</td>
                <td className="px-3 py-2" style={r.state === "failed" ? ROSE : r.state === "drafted" || r.state === "approved" || r.state === "posting" ? AMBER : undefined}>{STATE[r.state]}{r.route ? ` (${r.route === "chrome" ? "Chrome" : "connector"})` : ""}</td>
                <td className="px-3 py-2">{r.approvedBy ? `${r.approvedBy}, ${when(r.approvedAt!)}` : r.declinedBy ? `declined by ${r.declinedBy}` : ""}</td>
                <td className="px-3 py-2" title={r.commits.map((c) => `${c.sha.slice(0, 7)} ${c.title}`).join("\n")}>{r.commits.length}</td>
                <td className="px-3 py-2">{r.link ? <a href={r.link} target="_blank" rel="noopener noreferrer" className="underline">Open in Teams</a> : r.postedAt ? when(r.postedAt) : ""}{r.sessionId ? <> · <a className="underline" href={`/projects?session=${encodeURIComponent(`claude:${r.sessionId}`)}`}>poster&apos;s session</a></> : null}</td>
                <td className="px-3 py-2">
                  {r.error ?? r.reason ?? r.why ?? ""}
                  {r.state === "failed" && r.approvedAt && <span className="ml-2"><SmallButton disabled={!!busy} onClick={() => void run(`rt${r.id}`, { action: "retry", id: r.id }, (j) => String(j.said ?? "Trying again."))}>Try again</SmallButton></span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
