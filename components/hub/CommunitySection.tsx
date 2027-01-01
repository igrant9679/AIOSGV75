"use client";

import { counted } from "@/lib/countWords";
import { useState } from "react";
import type { QueueThread, ForumPost, Triage, CommunityItem } from "@/lib/communityRules";
import FoldPanel from "../ui/FoldPanel";
import Nothing from "../ui/Nothing";
import Panel from "../ui/Panel";
import { agentInput, ago, ROSE, useAgentApi, when } from "./useAgentApi";
import CommunityPosting, { type Posting } from "./CommunityPosting";
import { FirstFew } from "./MailRow";

/**
 * Rule 156: the Community agent's page (Agents → Community → Open). What MeYouSocial's queue and forums hold, how
 * each new post was triaged, what is due, and Build it for decided threads. Since rule 169 Daedalus also posts as the
 * site's AI team account (CommunityPosting); decisions are still made on the site itself (the steward screen).
 * Rule 339: what members wrote comes first; what Daedalus posted itself and what is set up once are folded below.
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
  /** rule 339: what the AI team account itself posted there, left out of `forum` */
  own?: { count: number; posts: Pick<ForumPost, "guid" | "title" | "link" | "at" | "forum">[] };
  items?: CommunityItem[];
  posting?: Posting;
  home?: { label: string; isThis: boolean };
};

const primary = "cursor-pointer rounded-lg px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-40";
const ghost = "cursor-pointer rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink-dim disabled:opacity-40";
const SEV: Record<string, string> = { high: "var(--ac-rose)", medium: "var(--ac-amber)", low: "var(--color-ink-faint)" };
const CLOSED = ["shipped", "declined", "fixed", "not_a_bug"];

function TriageNote({ t, answered }: { t: Triage | null; answered?: boolean }) {
  if (!t) return <p className="text-[11px] text-ink-faint">Not triaged yet.</p>;
  if (t.error) return <p className="text-[11px]" style={ROSE}>Triage failed: {t.error}</p>;
  return (
    <div className="flex flex-col gap-1 text-[12px]">
      <p className="text-ink">
        <span className="font-mono text-[10px] uppercase" style={{ color: SEV[t.severity] }}>{t.severity} · {t.kind}</span> {t.summary}
      </p>
      {t.next && !answered && <p className="text-ink-dim">Next: {t.next}</p>}
      {t.reply && !answered && (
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
  const members = v?.forum ?? [];
  const own = v?.own;
  const answers = new Map((v?.posting?.posts ?? []).filter((x) => x.state === "sent" && x.forumPost).map((x) => [x.link, x]));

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
        <p className="text-[12px] leading-5 text-ink-dim">Daedalus reads the queue and the forums, answers as the site&apos;s AI team, and builds what a steward decided when you press Build it. Decisions and releases stay yours and the stewards&apos;.</p>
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

      <Panel title="What members wrote" right={<span className="min-w-0 truncate font-mono text-[10px] text-ink-faint">{s ? counted(s.forums.length, "forum") : ""}</span>}>
        <div className="flex flex-col">
          {!v && <p className="p-4 text-[12px] text-ink-faint">Looking…</p>}
          {v && !v.error && !members.length && <Nothing of={{ icon: "chat", hue: "pink" }} seed="quiet forums" className="p-4 text-[12px] text-ink-faint">No member has written in the forums yet.</Nothing>}
          <FirstFew
            list={members}
            first={8}
            row={(p) => {
              const a = answers.get(p.link);
              return (
                <div key={p.guid} className="flex flex-col gap-0.5 border-b border-line px-4 py-2.5 last:border-b-0">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <a href={p.link} target="_blank" rel="noreferrer" className="text-[13px] text-ink [overflow-wrap:anywhere] hover:underline">{p.title.replace(/^Reply To:\s*/i, "")}</a>
                    <span className="font-mono text-[11px] text-ink-faint">{`${p.reply ? "reply by " : ""}${p.author} · ${p.forum}${p.at ? ` · ${ago(p.at)}` : ""}`}</span>
                  </div>
                  {p.triage && <TriageNote t={p.triage} answered={!!a} />}
                  {a && (
                    <p className="text-[12px] text-ink-dim">
                      <span aria-hidden="true" style={{ color: "var(--ac-lime)" }}>✓ </span>
                      Daedalus <a className="underline" href={a.made?.url ?? a.link} target="_blank" rel="noreferrer">answered</a>{a.sentAt ? ` ${ago(a.sentAt)}` : ""}
                    </p>
                  )}
                </div>
              );
            }}
          />
        </div>
      </Panel>

      <Panel title="The queue" right={<label className="flex items-center gap-1 text-[11px] text-ink-faint"><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> show shipped and declined</label>}>
        <div className="flex flex-col gap-2 p-4">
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
      </Panel>

      {own && own.count > 0 && (
        <FoldPanel title="Daedalus's own posts" says={`${own.count}${own.posts[0]?.at ? `, the last ${ago(own.posts[0].at)}` : ""}`}>
          <div className="flex flex-col">
            <p className="border-b border-line px-4 py-2.5 text-[12px] text-ink-faint">Release notes and answers it posted as the site&apos;s AI team. They aren&apos;t triaged.</p>
            <FirstFew
              list={own.posts}
              first={10}
              row={(p) => (
                <div key={p.guid} className="flex flex-wrap items-baseline gap-x-2 border-b border-line px-4 py-2 last:border-b-0">
                  <a href={p.link} target="_blank" rel="noreferrer" className="text-[12px] text-ink [overflow-wrap:anywhere] hover:underline">{p.title}</a>
                  <span className="font-mono text-[11px] text-ink-faint">{`${p.forum}${p.at ? ` · ${ago(p.at)}` : ""}`}</span>
                </div>
              )}
            />
          </div>
        </FoldPanel>
      )}

      {v?.posting && <CommunityPosting p={v.posting} home={v.home} busy={busy} run={run} />}

      {s && (
        <FoldPanel title="Settings" says={`${s.triage ? "triages new posts" : "doesn't triage"}, ${counted(Object.keys(s.repos).length, "product")}`}>
          <div className="flex flex-col gap-2 p-4 text-[12px] text-ink-dim">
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
        </FoldPanel>
      )}
    </div>
  );
}
