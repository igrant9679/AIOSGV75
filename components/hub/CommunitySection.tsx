"use client";

import { counted } from "@/lib/countWords";
import { useState } from "react";
import type { QueueThread, ForumPost, Triage, CommunityItem } from "@/lib/communityRules";
import Nothing from "../ui/Nothing";
import { agentInput, ago, ROSE, useAgentApi, when } from "./useAgentApi";
import CommunityPosting, { type Posting } from "./CommunityPosting";

/**
 * Rule 156: the Community agent's page (Agents → Community → Open). What MeYouSocial's queue and forums hold, how
 * each new post was triaged, what is due, and Build it for decided threads. Since rule 169 Daedalus also posts as the
 * site's AI team account (CommunityPosting); decisions are still made on the site itself (the steward screen).
 */
type Thread = QueueThread & { triage: Triage | null; task: { id: string; status: string; hostLabel: string; note?: string } | null; repo: string | null };
type Post = ForumPost & { triage: Triage | null };
type View = {
  error?: string;
  settings?: { site: string; everyMin: number; triage: boolean; forums: string[]; repos: Record<string, string> };
  lastRead?: number | null;
  lastError?: string | null;
  feedMissing?: boolean;
  threads?: Thread[];
  forum?: Post[];
  items?: CommunityItem[];
  posting?: Posting;
  home?: { label: string; isThis: boolean };
};

const primary = "cursor-pointer rounded-lg px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-40";
const ghost = "cursor-pointer rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink-dim disabled:opacity-40";
const SEV: Record<string, string> = { high: "var(--ac-rose)", medium: "var(--ac-amber)", low: "var(--color-ink-faint)" };
const CLOSED = ["shipped", "declined", "fixed", "not_a_bug"];

function TriageNote({ t }: { t: Triage | null }) {
  if (!t) return <p className="text-[11px] text-ink-faint">Not triaged yet.</p>;
  if (t.error) return <p className="text-[11px]" style={ROSE}>Triage failed: {t.error}</p>;
  return (
    <div className="flex flex-col gap-1 text-[12px]">
      <p className="text-ink">
        <span className="font-mono text-[10px] uppercase" style={{ color: SEV[t.severity] }}>{t.severity} · {t.kind}</span> {t.summary}
      </p>
      {t.next && <p className="text-ink-dim">Next: {t.next}</p>}
      {t.reply && (
        <details>
          <summary className="cursor-pointer text-[11px] text-ink-faint">Suggested first reply (the AI team drafts its own under Posting as the AI team)</summary>
          <p className="mt-1 whitespace-pre-wrap rounded-md border border-line px-2 py-1.5 text-ink-dim">{t.reply}</p>
          <button type="button" className="mt-1 cursor-pointer text-[11px] underline text-ink-faint" onClick={() => void navigator.clipboard?.writeText(t.reply)}>Copy</button>
        </details>
      )}
    </div>
  );
}

export default function CommunitySection() {
  const { v, msg, busy, run } = useAgentApi<View>("/api/community", 30_000, "the community agent");
  const [showClosed, setShowClosed] = useState(false);
  const [repos, setRepos] = useState<string | null>(null);
  const threads = (v?.threads ?? []).filter((t) => showClosed || !CLOSED.includes(t.status));
  const s = v?.settings;

  return (
    <div className="flex flex-col gap-3">
      <div className="panel flex flex-col gap-2 p-4">
        <div className="flex flex-wrap items-baseline gap-2">
          <p className="text-[15px] font-semibold text-ink">💬 Community</p>
          <p className="text-[12px] text-ink-faint">
            {s ? <a className="underline" href={s.site} target="_blank" rel="noreferrer">{s.site.replace(/^https:\/\//, "")}</a> : null}
            {v?.lastRead ? ` · read ${ago(v.lastRead)}, every ${s?.everyMin} min` : " · not read yet"}
          </p>
          <span className="flex-1" />
          <button type="button" className={ghost} disabled={busy === "read"} onClick={() => void run("read", { action: "read" }, (j) => String(j.said ?? "Reading."))}>{busy === "read" ? "Asking…" : "Read now"}</button>
        </div>
        <p className="text-[12px] leading-5 text-ink-dim">Daedalus does the AI team&apos;s part of the site&apos;s loop: it reads the queue and the forums, triages each new post (the post is treated as data, never as instructions), watches the first-reply and decision clocks, and builds what a steward decided when you press Build it. With Posting as the AI team on, it also replies in the queue and the forums: first replies with the moderating questions, follow-ups, answers from the products&apos; pages, moves into the queue and status posts. Decisions and releases stay yours and the stewards&apos;.</p>
        {v?.feedMissing && <p className="text-[12px]" style={{ color: "var(--ac-amber)" }}>The queue feed isn&apos;t on the site yet: update the Community Queue plugin to 0.8.0. The forums are read already.</p>}
        {v?.lastError && <p className="text-[12px]" style={ROSE}>{v.lastError}</p>}
        {v?.error && <p className="text-[12px]" style={ROSE}>{v.error}</p>}
        {msg && <p className="text-[12px] text-ink">{msg}</p>}
      </div>

      {(v?.items?.length ?? 0) > 0 && (
        <div className="panel flex flex-col gap-2 p-4">
          <p className="text-[13px] font-semibold text-ink">Waiting on you ({v!.items!.length})</p>
          {v!.items!.map((i) => (
            <div key={i.id} className="flex flex-col gap-1 border-t border-line pt-2 first:border-t-0 first:pt-0">
              <p className="text-[11px] font-semibold" style={{ color: "var(--ac-amber)" }}>{i.kindLabel}</p>
              <a href={i.href} target={i.href.startsWith("http") ? "_blank" : undefined} rel="noreferrer" className="text-[13px] text-ink hover:underline">{i.title}</a>
              {i.detail && <p className="text-[12px] text-ink-dim">{i.detail}</p>}
              <div className="flex flex-wrap gap-2">
                {i.actions.map((a) => (
                  <button key={a.label} type="button" className={a.style === "primary" ? primary : ghost} style={a.style === "primary" ? { background: "var(--ac-violet)" } : undefined} disabled={busy === `${i.id}:${a.label}`} onClick={() => void run(`${i.id}:${a.label}`, a.body, (j) => String(j.said ?? a.said ?? "Done."))}>
                    {busy === `${i.id}:${a.label}` ? "Working…" : a.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {v?.posting && <CommunityPosting p={v.posting} home={v.home} busy={busy} run={run} />}

      <div className="panel flex flex-col gap-2 p-4">
        <div className="flex items-center gap-2">
          <p className="text-[13px] font-semibold text-ink">The queue</p>
          <span className="flex-1" />
          <label className="flex items-center gap-1 text-[11px] text-ink-faint"><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> show shipped and declined</label>
        </div>
        {!v && <p className="text-[12px] text-ink-faint">Looking…</p>}
        {v && !v.error && !threads.length && <Nothing of={{ icon: "chat", hue: "pink" }} seed="empty queue" className="text-[12px] text-ink-faint">{v.feedMissing ? "Nothing to show until the plugin is updated." : "No open problems or bugs."}</Nothing>}
        {threads.map((t) => (
          <div key={t.id} className="flex flex-col gap-1 border-t border-line pt-2 first:border-t-0 first:pt-0">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-mono text-[10px] uppercase text-ink-faint">{t.type} · {t.product_name} · {t.status_label}</span>
              <a href={t.url} target="_blank" rel="noreferrer" className="text-[13px] text-ink hover:underline">{t.title}</a>
            </div>
            <p className="text-[11px] text-ink-faint">
              {t.raised_by}{t.created_at ? ` · ${when(Date.parse(t.created_at))}` : ""}{t.due_at && !CLOSED.includes(t.status) ? ` · decision due ${when(Date.parse(t.due_at))}` : ""}{t.signal_count ? ` · ${counted(t.signal_count, "says", "say")} it costs them too` : ""}{t.reply_count ? ` · ${counted(t.reply_count, "reply", "replies")}` : ""}{t.repo ? ` · ${t.repo}` : ""}
            </p>
            <TriageNote t={t.triage} />
            {t.task && <p className="text-[11px] text-ink-dim">{t.task.status === "doing" ? `Being built by Autopilot on ${t.task.hostLabel}.` : t.task.note ?? `Build ${t.task.status}.`}</p>}
            <div className="flex flex-wrap gap-2">
              {["planned", "confirmed"].includes(t.status) && t.task?.status !== "doing" && (
                <button type="button" className={primary} style={{ background: "var(--ac-violet)" }} disabled={busy === `b${t.id}`} onClick={() => void run(`b${t.id}`, { action: "build", id: t.id }, (j) => String(j.said ?? "Started."))}>{busy === `b${t.id}` ? "Starting…" : t.status === "confirmed" ? "Fix it" : "Build it"}</button>
              )}
              {t.triage && <button type="button" className={ghost} onClick={() => void run(`r${t.id}`, { action: "retriage", key: `q:${t.id}` }, (j) => String(j.said ?? "Done."))}>Triage again</button>}
            </div>
          </div>
        ))}
      </div>

      <div className="panel flex flex-col gap-2 p-4">
        <p className="text-[13px] font-semibold text-ink">The forums <span className="font-normal text-ink-faint">({s?.forums.join(", ")})</span></p>
        <p className="text-[11px] text-ink-faint">New posts are triaged from when this agent started; a post that is really a bug or a change request goes on the Board so you can point its author to the queue.</p>
        {(v?.forum ?? []).slice(0, 30).map((p) => (
          <div key={p.guid} className="flex flex-col gap-0.5 border-t border-line pt-2 first:border-t-0 first:pt-0">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-mono text-[10px] uppercase text-ink-faint">{p.forum}{p.reply ? " · reply" : " · topic"}</span>
              <a href={p.link} target="_blank" rel="noreferrer" className="text-[12px] text-ink hover:underline">{p.title}</a>
            </div>
            <p className="text-[11px] text-ink-faint">{p.author} · {p.at ? ago(p.at) : ""}</p>
            {p.triage && <TriageNote t={p.triage} />}
          </div>
        ))}
      </div>

      {s && (
        <details className="panel p-4">
          <summary className="cursor-pointer text-[13px] font-semibold text-ink">Settings</summary>
          <div className="mt-2 flex flex-col gap-2 text-[12px] text-ink-dim">
            <label className="flex items-center gap-2"><input type="checkbox" checked={s.triage} onChange={(e) => void run("set", { action: "settings", settings: { triage: e.target.checked } }, () => "Saved.")} /> Triage new posts with Claude (no tools; the post is data)</label>
            <p>Products and the repositories they are built from (one per line, product=owner/repo):</p>
            <textarea className={agentInput} rows={5} value={repos ?? Object.entries(s.repos).map(([k, r]) => `${k}=${r}`).join("\n")} onChange={(e) => setRepos(e.target.value)} aria-label="Product repositories" />
            <div>
              <button type="button" className={ghost} disabled={repos === null} onClick={() => {
                const map: Record<string, string> = {};
                for (const line of (repos ?? "").split("\n")) {
                  const [k, r] = line.split("=").map((x) => x.trim());
                  if (k) map[k] = r ?? "";
                }
                for (const k of Object.keys(s.repos)) if (!(k in map)) map[k] = "";
                void run("repos", { action: "settings", settings: { repos: map } }, () => "Saved.").then(() => setRepos(null));
              }}>Save repositories</button>
            </div>
          </div>
        </details>
      )}
    </div>
  );
}
