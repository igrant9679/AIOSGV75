"use client";

import { counted } from "@/lib/countWords";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import Panel from "../ui/Panel";
import GlowTile from "../ui/GlowTile";
import Markdown from "../Markdown";
import { ACCENTS, type Accent } from "@/lib/accents";
import type { GithubProgress, GithubReport, RepoReport, Waiting, WaitingKind } from "@/lib/githubReport";
import { Chip, ago } from "./common";
import { MiniBars } from "./Charts";
import { SmallButton } from "./SessionPanel";
import FewFirst from "../ui/FewFirst";
import HowItWorks from "../ui/HowItWorks";
import PhoneFold from "../ui/PhoneFold";
import { STATE_WORDS, eventWords, groupOf, orderRepos, repoLine, repoNames, repoState, splitWaiting, waitingPlace } from "@/lib/githubViewRules";

interface View {
  report: GithubReport | null;
  progress: GithubProgress | null;
  signin: { installed: boolean; accounts: { login: string; active: boolean }[]; note?: string };
  error?: string;
}

const KIND_LABEL: Record<WaitingKind, string> = {
  "review-requested": "review requested",
  "changes-requested": "changes requested",
  "checks-failing": "checks failing",
  "ready-to-merge": "ready to merge",
  "idle-pr": "idle PR",
  "pr-to-review": "PR to review",
  assigned: "assigned",
  "awaiting-reply": "awaiting reply",
  "ci-failing": "main failing",
  security: "security",
  doc: "from a status doc",
};
const PRIORITY: Record<1 | 2 | 3, { label: string; accent: Accent }> = { 1: { label: "Do soon", accent: "rose" }, 2: { label: "This week", accent: "amber" }, 3: { label: "When you can", accent: "cyan" } };
const STATUS: Record<string, Accent> = { attention: "rose", active: "lime", quiet: "cyan" };
const ts = (iso?: string) => (iso ? Date.parse(iso) : 0);
const fmt = (n: number) => n.toLocaleString();

/**
 * /github: every repository on the owner's GitHub accounts, what happened in them, what is waiting
 * on the owner, and reports in plain language (lib/githubReport.ts).
 */
export default function GithubSection() {
  const [view, setView] = useState<View | null>(null);
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch("/api/github")
      .then((r) => r.json())
      .then((b: View) => {
        setView(b);
        if (b.report?.days) setDays((d) => (b.progress?.running ? d : b.report!.days));
      })
      .catch((e: Error) => setErr(e.message));
  }, []);
  const running = !!view?.progress?.running;
  useEffect(() => {
    load();
    const t = setInterval(load, running ? 2_500 : 60_000);
    return () => clearInterval(t);
  }, [load, running]);

  const refresh = async (d = days) => {
    setBusy(true);
    setErr(null);
    const r = await fetch("/api/github", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "refresh", days: d }) })
      .then((x) => x.json())
      .catch((e: Error) => ({ error: e.message }));
    setBusy(false);
    if (r.error) setErr(r.error);
    load();
  };

  const rep = view?.report ?? null;
  const signedIn = (view?.signin.accounts.length ?? 0) > 0;

  return (
    <div className="flex flex-col gap-4">
      <Panel title="GitHub" right={rep ? <span className="font-mono text-[10px] text-ink-faint">updated {ago(ts(rep.generatedAt))} ago · last {rep.days} days</span> : undefined}>
        <div className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            {view && !signedIn && <span style={{ color: ACCENTS.amber.base }}>not signed in: public repositories only</span>}
            <span className="text-ink-faint">The last</span>
            {[7, 14, 30].map((d) => (
              <Chip key={d} active={days === d} onClick={() => setDays(d)}>
                {d} days
              </Chip>
            ))}
            <SmallButton accent onClick={() => void refresh()} disabled={busy || running} title="Collect everything again and write new reports (a few minutes)">
              {running ? "Working…" : busy ? "Starting…" : rep && rep.days !== days ? `Refresh for ${days} days` : "Refresh"}
            </SmallButton>
          </div>
          {running && view?.progress && <ProgressBar p={view.progress} />}
          {!running && view?.progress?.error && (
            <p className="text-[11px]" style={{ color: ACCENTS.rose.base }}>
              The last refresh didn&apos;t finish: {view.progress.error}
            </p>
          )}
          {err && (
            <p className="text-[11px]" style={{ color: ACCENTS.rose.base }}>
              {err}
            </p>
          )}
          {view && !signedIn && (
            <div className="rounded-lg border px-3 py-2 text-[11px] leading-5" style={{ borderColor: ACCENTS.amber.border }}>
              <p className="font-semibold text-ink">Sign the GitHub CLI in to both accounts to see private repositories and everything in them.</p>
              <p className="text-ink-dim">
                In a <b>normal PowerShell window</b> (from the Start menu, not a terminal inside the Claude app) run <code>gh auth login --hostname github.com --git-protocol https --web</code>, choose HTTPS and the browser, and approve. Then run it again signed in to the browser as the other account. Mission Control asks the GitHub CLI for each account&apos;s sign-in when it collects; it never stores or shows a token.
              </p>
            </div>
          )}
          {!rep && view && !running && <p className="text-[11px] text-ink-faint">No report yet. Press Refresh to make the first one{signedIn ? "" : " (public repositories only until you sign in)"}.</p>}
          {!view && !err && <p className="text-[12px] text-ink-faint">Looking…</p>}
        </div>
      </Panel>

      {rep && <Report rep={rep} />}
      {rep && (
        <p className="px-1 text-[11.5px] leading-5 text-ink-faint">
          {counted(rep.repos.length, "repository", "repositories")} ({rep.repos.filter((r) => r.private).length} private, {rep.repos.filter((r) => !r.private).length} public)
          {rep.accounts.length ? ` of ${rep.accounts.map((a) => `${a.login} (${a.ok ? a.repos : "couldn't be read"})`).join(" and ")}` : ""}, {rep.repos.filter((r) => r.summary).length} with a written report. Collected in {Math.round(rep.tookMs / 1000)} s and stored on this machine only. The reports are written by Claude with no tools: it only reads what is shown here.
        </p>
      )}
    </div>
  );
}

function ProgressBar({ p }: { p: GithubProgress }) {
  const pct = p.total ? Math.round((100 * p.done) / p.total) : 0;
  return (
    <div className="flex flex-col gap-1">
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
        <div className="h-full rounded-full transition-all" style={{ width: `${p.total ? pct : 15}%`, background: ACCENTS.cyan.base }} />
      </div>
      <p className="font-mono text-[10px]" style={{ color: ACCENTS.cyan.base }}>
        {p.step} · {ago(p.startedAt)}
      </p>
    </div>
  );
}

function Report({ rep }: { rep: GithubReport }) {
  const allWaiting = useMemo(() => {
    const list: (Waiting & { repo: string })[] = [];
    for (const r of rep.repos) for (const w of r.waiting) list.push({ ...w, repo: r.id });
    for (const w of rep.elsewhere) list.push({ ...w, repo: "elsewhere" });
    return list.sort((a, b) => a.priority - b.priority || ts(b.since) - ts(a.since));
  }, [rep]);
  const names = useMemo(() => repoNames(rep.repos), [rep]);
  const active = rep.repos.filter((r) => r.commits.total > 0 || (r.activityCount ?? 0) > 0);
  // without a sign-in the repositories' own figures are unknown, not zero
  const unknown = rep.anonymous;
  const num = (n: number) => (unknown ? "—" : fmt(n));
  const commits = rep.repos.reduce((n, r) => n + r.commits.total, 0);
  const merged = rep.repos.reduce((n, r) => n + r.prs.merged.length, 0);
  const closedIssues = rep.repos.reduce((n, r) => n + r.issues.closed.length, 0);
  const releases = rep.repos.reduce((n, r) => n + r.releases.length, 0);
  const urgent = allWaiting.filter((w) => w.priority === 1).length;
  // commits per day across every repository, oldest first
  const daily = useMemo(() => {
    const n = Math.min(rep.days, 30);
    const out = new Array(n).fill(0);
    const today = new Date();
    for (const r of rep.repos)
      for (const [day, c] of Object.entries(r.commits.perDay)) {
        const diff = Math.floor((Date.parse(today.toISOString().slice(0, 10)) - Date.parse(day)) / 86_400_000);
        if (diff >= 0 && diff < n) out[n - 1 - diff] += c;
      }
    return out;
  }, [rep]);

  return (
    <>
      {rep.overall ? (
        <Panel title="This period in your repositories">
          <div className="flex flex-col gap-3 p-5">
            <p className="text-base font-semibold leading-6 text-ink sm:text-lg sm:leading-7">{rep.overall.headline}</p>
            {rep.overall.priorities.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <p className="panel-title">Priorities</p>
                <ol className="flex flex-col gap-1.5">
                  <FewFirst
                    of={rep.overall.priorities}
                    few={5}
                    draw={(p, i) => (
                      <li key={i} className="flex gap-2 text-[13px] leading-5">
                        <span className="text-[11px] tabular-nums text-ink-faint">{i + 1}.</span>
                        <span className="min-w-0">
                          <span className="text-[11.5px]" style={{ color: ACCENTS.violet.base }}>
                            {names.get(p.repo) ?? p.repo}
                          </span>{" "}
                          <b className="text-ink">{p.action}</b> <span className="text-ink-dim">— {p.why}</span>
                        </span>
                      </li>
                    )}
                  />
                </ol>
              </div>
            )}
            <PhoneFold title="What happened" says="the whole report">
              <div className="text-sm leading-6 text-ink-dim">
                <Markdown>{rep.overall.narrative}</Markdown>
              </div>
              {rep.overall.quiet && <p className="pt-2 text-[12px] italic text-ink-faint">{rep.overall.quiet}</p>}
              <p className="pt-2 text-[11px] text-ink-faint">Written by {rep.overall.model} from the reports of each repository.</p>
            </PhoneFold>
          </div>
        </Panel>
      ) : rep.overallError ? (
        <p className="text-[11px]" style={{ color: ACCENTS.amber.base }}>
          The overview couldn&apos;t be written: {rep.overallError}
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <GlowTile accent="violet" label="Repositories" value={`${active.length}/${rep.repos.length}`}>
          <span className="font-mono text-[10px] text-ink-faint">active / total</span>
        </GlowTile>
        <GlowTile accent="lime" label={`Commits · ${rep.days}d`} value={num(commits)}>
          <MiniBars values={daily} color={ACCENTS.lime.base} label="Commits per day across every repository (today on the right)" />
        </GlowTile>
        <GlowTile accent="cyan" label="PRs merged" value={num(merged)} />
        <GlowTile accent="magenta" label="Issues closed" value={num(closedIssues)} />
        <GlowTile accent="amber" label="Releases" value={num(releases)} />
        <GlowTile accent="rose" label="Waiting on you" value={num(allWaiting.length)}>
          <span className="font-mono text-[10px]" style={{ color: urgent ? ACCENTS.rose.base : undefined }}>
            {urgent} to do soon
          </span>
        </GlowTile>
      </div>

      <WaitingPanel items={allWaiting} names={names} />
      <RepoGrid rep={rep} names={names} />
      <ActivityPanel rep={rep} names={names} />

      {rep.errors.length > 0 && (
        <Panel title="Problems while collecting">
          <ul className="flex flex-col gap-1 p-4 font-mono text-[10px] text-ink-dim">
            {rep.errors.slice(0, 40).map((e, i) => (
              <li key={i}>· {e}</li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}

/** How many of a group stand there before the rest is asked for: all that is urgent, a handful of this week's, three of what has time. */
const WAIT_FEW: Record<1 | 2 | 3, number> = { 1: 12, 2: 6, 3: 3 };
const WAIT_STEP = 15;

function WaitingPanel({ items, names }: { items: (Waiting & { repo: string })[]; names: Map<string, string> }) {
  const [kind, setKind] = useState<string>("");
  const kinds = [...new Set(items.map((w) => w.kind))];
  const shown = items.filter((w) => !kind || w.kind === kind);
  return (
    <Panel title="Waiting on you" right={<span className="text-[11px] text-ink-faint">{counted(items.length, "item")}</span>}>
      <div className="flex flex-col gap-3 p-4">
        {kinds.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            <Chip active={!kind} onClick={() => setKind("")}>
              all
            </Chip>
            {kinds.map((k) => (
              <Chip key={k} active={kind === k} onClick={() => setKind(k)}>
                {KIND_LABEL[k]} ({items.filter((w) => w.kind === k).length})
              </Chip>
            ))}
          </div>
        )}
        {shown.length === 0 && <p className="text-[12px] text-ink-faint">Nothing is waiting on you.</p>}
        {([1, 2, 3] as const).map((p) => {
          const group = shown.filter((w) => w.priority === p);
          if (!group.length) return null;
          return (
            <div key={p} className="flex flex-col gap-1">
              <p className="text-[11.5px] font-semibold" style={{ color: ACCENTS[PRIORITY[p].accent].base }}>
                {PRIORITY[p].label} · {group.length}
              </p>
              <FewFirst key={kind} of={group} few={WAIT_FEW[p]} step={WAIT_STEP} draw={(w, i) => <WaitRow key={`${w.repo}-${i}`} w={w} name={names.get(w.repo) ?? w.repo} />} />
            </div>
          );
        })}
        <HowItWorks>
          <p>
            From GitHub itself: reviews asked of you, your pull requests that need something, issues assigned to you or waiting for your reply, failing checks and security alerts. And from the “waiting on you”, “for you to do” and “next steps” parts of each repository&apos;s status documents; what such a document calls optional stands under When you can.
          </p>
        </HowItWorks>
      </div>
    </Panel>
  );
}

/** One thing that waits, in two lines. What a status document says about it opens; what GitHub says leads there. */
function WaitRow({ w, name }: { w: Waiting; name: string }) {
  const [open, setOpen] = useState(false);
  const doc = w.kind === "doc";
  const { line, rest } = splitWaiting(doc ? (w.full ?? w.title) : w.title);
  const dot = <span className="mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: ACCENTS[PRIORITY[w.priority].accent].base }} />;
  const text = (
    <span className="min-w-0 flex-1">
      <span className={`block text-[12.5px] leading-5 text-ink ${open ? "" : "line-clamp-2"}`}>{doc ? line : w.title}</span>
      <span className="block truncate text-[11px] text-ink-faint">
        <span style={{ color: ACCENTS.violet.base }}>{name}</span>
        {` · ${KIND_LABEL[w.kind]}`}
        {!doc && w.detail ? ` · ${w.detail}` : ""}
        {w.since ? ` · ${ago(ts(w.since))} ago` : ""}
      </span>
    </span>
  );
  const row = "flex w-full items-start gap-2 px-2.5 py-2 text-left transition-colors hover:bg-white/[0.03]";
  if (!doc && w.url)
    return (
      <a href={w.url} target="_blank" rel="noreferrer" className={`${row} rounded-lg border border-line`}>
        {dot}
        {text}
      </a>
    );
  return (
    <div className="rounded-lg border border-line">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={`${row} cursor-pointer`}>
        {dot}
        {text}
        <span aria-hidden className={`pt-0.5 text-ink-faint transition-transform ${open ? "rotate-90" : ""}`}>›</span>
      </button>
      {open && (
        <div className="flex flex-col gap-1.5 px-2.5 pb-2.5 pl-[26px] text-[12px] leading-5 text-ink-dim">
          {rest && <p className="break-words">{rest}</p>}
          <p className="break-words text-[11px] text-ink-faint">
            {waitingPlace(w)}
            {w.url && (
              <>
                {" "}
                <a href={w.url} target="_blank" rel="noreferrer" className="whitespace-nowrap underline hover:text-ink">
                  Open the document
                </a>
              </>
            )}
          </p>
        </div>
      )}
    </div>
  );
}

type RepoFilter = "all" | "attention" | "active" | "quiet" | "private" | "archived";
const FILTER_LABEL: Record<RepoFilter, string> = { all: "All", attention: "Needs attention", active: "Active", quiet: "Quiet", private: "Private", archived: "Archived" };

const REPO_FEW = 8;

function RepoGrid({ rep, names }: { rep: GithubReport; names: Map<string, string> }) {
  const [filter, setFilter] = useState<RepoFilter>("all");
  const [q, setQ] = useState("");
  const fits = (r: RepoReport, f: RepoFilter) => (f === "private" ? r.private : f === "archived" ? r.archived : f === "all" ? true : repoState(r) === f && !r.archived);
  const repos = useMemo(() => orderRepos(rep.repos), [rep]);
  const needle = q.trim().toLowerCase();
  const list = repos.filter((r) => fits(r, filter) && (!needle || `${r.id} ${r.description ?? ""} ${r.summary?.about ?? ""} ${r.language ?? ""}`.toLowerCase().includes(needle)));
  const count = (f: RepoFilter) => repos.filter((r) => fits(r, f)).length;
  return (
    <Panel title="Repositories" right={<span className="text-[11px] text-ink-faint">{list.length === repos.length ? repos.length : `${list.length} of ${repos.length}`}</span>}>
      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {(["all", "attention", "active", "quiet", "private", "archived"] as RepoFilter[])
            .filter((f) => f === "all" || f === filter || count(f) > 0)
            .map((f) => (
              <Chip key={f} active={filter === f} onClick={() => setFilter(f)}>
                {FILTER_LABEL[f]} ({count(f)})
              </Chip>
            ))}
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a repository" aria-label="Find a repository" className="ml-auto rounded-md border border-line bg-transparent px-2 py-1 text-[12px] text-ink outline-none max-sm:w-full" />
        </div>
        {list.length === 0 && <p className="text-[12px] text-ink-faint">{needle ? `No repository matches “${q.trim()}”.` : "No repository here."}</p>}
        <div className="grid items-start gap-2 lg:grid-cols-2">
          <FewFirst key={`${filter}|${needle}`} of={list} few={REPO_FEW} className="self-start lg:col-span-2" draw={(r, i) => {
              const group = groupOf(r);
              const first = i === 0 || groupOf(list[i - 1]) !== group;
              return (
                <Fragment key={r.id}>
                  {first && (
                    <p className={`text-[11.5px] font-semibold lg:col-span-2 ${i ? "pt-2" : ""}`} style={{ color: group === "archived" ? undefined : ACCENTS[STATUS[group]].base }}>
                      {STATE_WORDS[group]} · {list.filter((x) => groupOf(x) === group).length}
                    </p>
                  )}
                  <RepoCard r={r} days={rep.days} status={repoState(r)} name={names.get(r.id) ?? r.id} />
                </Fragment>
              );
            }} />
        </div>
      </div>
    </Panel>
  );
}

function Badge({ children, accent }: { children: string; accent?: Accent }) {
  return (
    <span className="rounded border px-1 font-mono text-[9px]" style={accent ? { borderColor: ACCENTS[accent].border, color: ACCENTS[accent].base } : { borderColor: "var(--color-line)", color: "var(--color-ink-faint)" }}>
      {children}
    </span>
  );
}

/** A repository in two lines: its name, how it stands, and its figures. The written report and everything behind it open. */
function RepoCard({ r, days, status, name }: { r: RepoReport; days: number; status: string; name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="min-w-0 rounded-xl border border-line" style={{ borderLeft: `3px solid ${ACCENTS[STATUS[status] ?? "cyan"].base}` }}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex w-full cursor-pointer items-start gap-2 px-3 py-2 text-left transition-colors hover:bg-white/[0.03]">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-ink">{name}</span>
          <span className="line-clamp-2 text-[11.5px] leading-4 text-ink-faint">{repoLine(r, days)}</span>
        </span>
        <span className="shrink-0 whitespace-nowrap pt-0.5 text-[11px] tabular-nums text-ink-faint" title={r.pushedAt ? "last pushed" : undefined}>
          {r.pushedAt ? `${ago(ts(r.pushedAt))} ago` : ""}
        </span>
        <span aria-hidden className={`text-ink-faint transition-transform ${open ? "rotate-90" : ""}`}>›</span>
      </button>
      {open && <RepoBody r={r} days={days} />}
    </div>
  );
}

function RepoBody({ r, days }: { r: RepoReport; days: number }) {
  const [open, setOpen] = useState(false);
  const ciAccent: Accent | undefined = r.ci === "SUCCESS" ? "lime" : r.ci === "FAILURE" || r.ci === "ERROR" ? "rose" : r.ci ? "amber" : undefined;
  const waitingText = r.summary?.waiting.length ? r.summary.waiting : r.waiting.map((w) => w.title);
  return (
    <div className="flex flex-col gap-2 border-t border-line p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <a href={r.url} target="_blank" rel="noreferrer" className="break-all text-[12px] text-ink underline">
          {r.id}
        </a>
        {r.private && <Badge>private</Badge>}
        {r.fork && <Badge>fork</Badge>}
        {r.relation !== "owner" && <Badge>{r.relation}</Badge>}
        {r.language && <span className="text-[11px] text-ink-faint">{r.language}</span>}
      </div>
      {r.summary?.about ? <p className="text-[11px] italic text-ink-faint">{r.summary.about}</p> : r.description ? <p className="text-[11px] text-ink-faint">{r.description}</p> : null}
      {r.summary ? (
        <p className="text-[12.5px] leading-5 text-ink">{r.summary.week}</p>
      ) : (
        <p className="text-[12px] italic text-ink-faint">{r.commits.total ? `${counted(r.commits.total, "commit")} in the last ${days} days.` : r.activityCount ? `${r.activityCount} of your GitHub events here in the last ${days} days${r.errors.length ? " (sign in for its details)" : ""}.` : `No changes in the last ${days} days.`}{r.summaryError ? ` (No written report: ${r.summaryError})` : ""}</p>
      )}
      {waitingText.length > 0 && (
        <div className="rounded-lg px-2.5 py-1.5" style={{ background: "color-mix(in srgb, var(--ac-rose) 7%, transparent)" }}>
          <p className="font-mono text-[10px] font-semibold" style={{ color: ACCENTS.rose.base }}>
            Waiting on you
          </p>
          <ul className="mt-0.5 flex flex-col gap-0.5">
            <FewFirst
              of={waitingText}
              few={6}
              draw={(w, i) => (
                <li key={i} className="text-[11.5px] leading-4 text-ink-dim">
                  · {w}
                </li>
              )}
            />
          </ul>
        </div>
      )}
      {r.summary?.health && <p className="text-[11px] text-ink-faint">{r.summary.health}</p>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-ink-dim">
        <span>
          <b className="text-ink">{r.commits.total}</b> {r.commits.total === 1 ? "commit" : "commits"}{r.commits.total ? ` (+${fmt(r.commits.additions)} / −${fmt(r.commits.deletions)})` : ""}
        </span>
        <span>
          <b className="text-ink">{r.prs.merged.length}</b> merged · {r.prs.openCount} open PRs
        </span>
        <span>
          {r.issues.openCount} open issues{r.issues.closed.length ? ` · ${r.issues.closed.length} closed` : ""}
        </span>
        {r.releases.length > 0 && <span>{r.releases.length} release{r.releases.length === 1 ? "" : "s"}</span>}
        {r.ci && <span style={{ color: ciAccent ? ACCENTS[ciAccent].base : undefined }}>checks: {r.ci.toLowerCase()}</span>}
        {r.alerts?.count ? <span style={{ color: ACCENTS.rose.base }}>{r.alerts.count} security alerts</span> : null}
        {r.docs.length > 0 && <span>{r.docs.length} status doc{r.docs.length === 1 ? "" : "s"}</span>}
        {r.activityCount ? <span>your activity: {counted(r.activityCount, "event")}</span> : null}
        <span className="flex-1" />
        <button type="button" onClick={() => setOpen(!open)} className="cursor-pointer underline">
          {open ? "less" : "details"}
        </button>
      </div>
      {open && <RepoDetails r={r} />}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <p className="panel-title">{title}</p>
      {children}
    </div>
  );
}

function Line({ href, text, meta }: { href?: string; text: string; meta?: string }) {
  return (
    <p className="truncate text-[11px] text-ink-dim">
      {href ? (
        <a href={href} target="_blank" rel="noreferrer" className="hover:underline">
          {text}
        </a>
      ) : (
        text
      )}
      {meta && <span className="font-mono text-[10px] text-ink-faint"> · {meta}</span>}
    </p>
  );
}

function RepoDetails({ r }: { r: RepoReport }) {
  return (
    <div className="flex flex-col gap-2.5 border-t border-line pt-2">
      {Object.keys(r.commits.byAuthor).length > 0 && (
        <p className="font-mono text-[10px] text-ink-faint">
          by{" "}
          {Object.entries(r.commits.byAuthor)
            .sort((a, b) => b[1] - a[1])
            .map(([a, n]) => `${a} (${n})`)
            .join(", ")}
        </p>
      )}
      {!r.commits.items.length && r.latest?.items.length ? (
        <Section title={`Latest commits (${r.latest.total} on ${r.defaultBranch ?? "main"} in all)`}>
          {r.latest.items.map((c, i) => (
            <Line key={i} text={c.message} meta={`${c.author} · ${c.date.slice(0, 10)}`} />
          ))}
        </Section>
      ) : null}
      {r.commits.items.length > 0 && (
        <Section title={`Commits (${r.commits.total})`}>
          {r.commits.items.slice(0, 25).map((c) => (
            <Line key={c.sha} href={c.url} text={c.message} meta={`${c.sha} · ${c.author} · ${c.date.slice(0, 10)}`} />
          ))}
          {r.commits.total > 25 && <p className="font-mono text-[10px] text-ink-faint">+ {r.commits.total - 25} more</p>}
        </Section>
      )}
      {(r.prs.open.length > 0 || r.prs.merged.length > 0) && (
        <Section title="Pull requests">
          {r.prs.merged.map((p) => (
            <Line key={`m${p.number}`} href={p.url} text={`merged #${p.number} ${p.title}`} meta={`${p.author} · ${p.at.slice(0, 10)}`} />
          ))}
          {r.prs.open.map((p) => (
            <Line key={`o${p.number}`} href={p.url} text={`open #${p.number} ${p.title}`} meta={[p.author, p.draft ? "draft" : "", p.review?.toLowerCase().replace("_", " ") ?? "", p.checks ? `checks ${p.checks.toLowerCase()}` : "", `updated ${ago(ts(p.updatedAt))} ago`].filter(Boolean).join(" · ")} />
          ))}
        </Section>
      )}
      {(r.issues.open.length > 0 || r.issues.closed.length > 0) && (
        <Section title={`Issues (${r.issues.openCount} open)`}>
          {r.issues.closed.map((i) => (
            <Line key={`c${i.number}`} href={i.url} text={`closed #${i.number} ${i.title}`} meta={i.at.slice(0, 10)} />
          ))}
          {r.issues.open.slice(0, 15).map((i) => (
            <Line key={`i${i.number}`} href={i.url} text={`#${i.number} ${i.title}`} meta={[i.author, i.labels.join(", "), i.assignees.length ? `assigned ${i.assignees.join(", ")}` : "", `updated ${ago(ts(i.updatedAt))} ago`].filter(Boolean).join(" · ")} />
          ))}
        </Section>
      )}
      {r.releases.length > 0 && (
        <Section title="Releases">
          {r.releases.map((x) => (
            <Line key={x.tag} href={x.url} text={x.name} meta={x.at.slice(0, 10)} />
          ))}
        </Section>
      )}
      {r.docs.length > 0 && (
        <Section title="Status documents">
          {r.docs.map((d) => (
            <div key={d.path} className="flex flex-col gap-0.5">
              <Line href={d.url} text={d.path} meta={d.error ? `couldn't read: ${d.error}` : `${d.updatedAt ? `updated ${d.updatedAt.slice(0, 10)}` : ""}${d.waiting.length ? ` · ${d.waiting.length} waiting items` : ""}`} />
              {d.waiting.slice(0, 8).map((w, i) => (
                <p key={i} className="pl-3 text-[11px] text-ink-faint">
                  · {w.text}
                </p>
              ))}
            </div>
          ))}
        </Section>
      )}
      {r.branches.total > 1 && (
        <Section title={`Branches (${r.branches.total})`}>
          <p className="font-mono text-[10px] text-ink-faint">{r.branches.recent.map((b) => `${b.name}${b.at ? ` (${b.at.slice(0, 10)})` : ""}`).join(" · ")}</p>
        </Section>
      )}
      {r.alerts?.items.length ? (
        <Section title="Security alerts">
          {r.alerts.items.map((a, i) => (
            <p key={i} className="text-[11px]" style={{ color: ACCENTS.rose.base }}>
              · {a}
            </p>
          ))}
        </Section>
      ) : null}
      {r.errors.length > 0 && <p className="font-mono text-[10px]" style={{ color: ACCENTS.amber.base }}>{r.errors.join(" · ")}</p>}
    </div>
  );
}

function ActivityPanel({ rep, names }: { rep: GithubReport; names: Map<string, string> }) {
  const [acct, setAcct] = useState("");
  const accounts = [...new Set(rep.activity.map((a) => a.account))];
  const list = rep.activity.filter((a) => !acct || a.account === acct);
  return (
    <Panel title="Your activity" right={<span className="text-[11px] text-ink-faint">{counted(list.length, "event")} in {rep.days} days</span>}>
      <div className="flex flex-col gap-3 p-4">
        {accounts.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Chip active={!acct} onClick={() => setAcct("")}>
              {accounts.length === 2 ? "both accounts" : "all accounts"}
            </Chip>
            {accounts.map((a) => (
              <Chip key={a} active={acct === a} onClick={() => setAcct(a)}>
                {a}
              </Chip>
            ))}
          </div>
        )}
        {list.length === 0 ? (
          <p className="text-[12px] text-ink-faint">No activity recorded by GitHub in this period.</p>
        ) : (
          <p className="text-[11.5px] text-ink-faint">
            {eventWords(list.map((a) => a.type))}
          </p>
        )}
        <div className="flex flex-col">
          <FewFirst
            key={acct}
            of={list}
            few={10}
            step={30}
            draw={(a, i) => (
              <div key={i} className="flex items-baseline gap-3 border-b border-line py-1.5 last:border-b-0">
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-[12px] leading-4 text-ink-dim">{a.text}</span>
                  <span className="block truncate text-[11px] text-ink-faint">
                    <span style={{ color: ACCENTS.violet.base }}>{names.get(a.repo) ?? a.repo}</span>
                    {accounts.length > 1 && !acct ? ` · ${a.account}` : ""}
                  </span>
                </span>
                <span className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-ink-faint">{ago(ts(a.at))}</span>
              </div>
            )}
          />
        </div>
      </div>
    </Panel>
  );
}
