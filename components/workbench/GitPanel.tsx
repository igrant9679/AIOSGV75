"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ACCENTS } from "@/lib/accents";
import { ago } from "../hub/common";
import { SmallButton } from "../hub/SessionPanel";
import { codeGet, codePost, type CodeStatus, type Place, type PrInfo } from "./api";

/**
 * Save and share the work (rule 82): a branch for the task, commit, push, a pull request, and the undo points
 * Daedalus keeps before every turn that may edit. Every button is one call to /api/code; nothing here forces,
 * merges or deletes.
 */
function Block({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
  return (
    <section className="flex flex-col gap-2 border-b border-line px-4 py-3 last:border-b-0">
      <h3 className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-faint" title={hint}>
        {title}
      </h3>
      {children}
    </section>
  );
}

const input = "w-full rounded-md border border-line bg-transparent px-2 py-1.5 text-xs text-ink outline-none focus:border-[var(--page-accent)]";

export function GitPanel({
  place,
  status,
  canChange,
  whyNot,
  unread,
  reload,
  onCompare,
  checksNote,
  suggestedTitle,
}: {
  place: Place;
  status: CodeStatus | null;
  /** may this browser change that folder (edit access on its machine, and a role that allows it) */
  canChange: boolean;
  whyNot?: string;
  /** the folder couldn't be read: the page says why */
  unread?: boolean;
  reload: () => void;
  /** show the changes since a checkpoint */
  onCompare: (base: string) => void;
  /** a warning to show next to the pull-request button (checks failing or not run: rule 83) */
  checksNote?: string | null;
  suggestedTitle?: string;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [branch, setBranch] = useState("");
  const [commitMsg, setCommitMsg] = useState("");
  const [prTitle, setPrTitle] = useState("");
  const [prBody, setPrBody] = useState("");
  const [draft, setDraft] = useState(false);
  const [pushMain, setPushMain] = useState(false);
  const [pr, setPr] = useState<{ pr: PrInfo | null; why?: string } | null>(null);
  const [restoreAsk, setRestoreAsk] = useState<string | null>(null);
  const [cpLabel, setCpLabel] = useState("");
  const [showAll, setShowAll] = useState(false);

  const run = async (name: string, op: string, body: Record<string, unknown> = {}, after?: () => void) => {
    setBusy(name);
    setMsg(null);
    try {
      const r = await codePost<{ reply?: string; url?: string }>(op, place, body);
      setMsg({ ok: true, text: r.reply ?? "Done." });
      after?.();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
    setBusy(null);
    reload();
  };

  const branchName = status?.branch;
  const hasRemote = Boolean(status?.remote);
  const loadPr = useCallback(async () => {
    try {
      setPr(await codeGet<{ pr: PrInfo | null; why?: string }>("pr-status", place));
    } catch (e) {
      setPr({ pr: null, why: (e as Error).message });
    }
  }, [place]);
  useEffect(() => {
    setPr(null);
    if (!status?.git || !hasRemote || status.onBase || !branchName) return;
    void loadPr();
    const t = setInterval(loadPr, 60_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place.host, place.folder, branchName, hasRemote, status?.onBase, status?.git]);
  useEffect(() => {
    setMsg(null);
    setCommitMsg("");
    setPrTitle("");
    setPrBody("");
    setRestoreAsk(null);
  }, [place.host, place.folder]);

  if (!status) return <div className="px-4 py-6 text-xs text-ink-faint">{unread ? "The folder couldn't be read, so there is nothing to save or share from here now." : "Reading the folder…"}</div>;
  if (!status.git)
    return (
      <div className="px-4 py-5 text-xs leading-relaxed text-ink-dim">
        {status.noGit ? "Git isn't installed on that machine, so there is no history, no undo points and nothing to push." : "This folder has no git history yet, so there is nothing to compare, undo or push. Projects made with + New project start with one."}
      </div>
    );

  const changed = status.files.length;
  const off = !canChange || Boolean(busy);
  const cps = showAll ? status.checkpoints : status.checkpoints.slice(0, 3);
  return (
    <div className="flex flex-col">
      {!canChange && whyNot && <p className="border-b border-line px-4 py-2 text-[11px]" style={{ color: ACCENTS.amber.base }}>{whyNot}</p>}
      {msg && (
        <p className="border-b border-line px-4 py-2 text-[11px] leading-relaxed" style={{ color: msg.ok ? ACCENTS.lime.base : ACCENTS.rose.base }}>
          {msg.text}
        </p>
      )}

      <Block title="Branch">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
          <span className="font-mono font-semibold text-ink">{status.detached ? "(no branch)" : status.branch}</span>
          {status.onBase ? <span className="text-[10.5px] text-ink-faint">the main line</span> : status.base ? <span className="text-[10.5px] text-ink-faint">{status.aheadOfBase ?? 0} commit{status.aheadOfBase === 1 ? "" : "s"} beyond {status.base}</span> : null}
        </div>
        {status.last && (
          <p className="truncate text-[10.5px] text-ink-faint" title={status.last.subject}>
            last commit {ago(status.last.at)} ago: {status.last.subject}
          </p>
        )}
        {hasRemote ? (
          <p className="text-[10.5px] text-ink-faint">
            {status.upstream ? `${status.ahead ?? 0} to push · ${status.behind ?? 0} to pull` : "not on GitHub yet (Push sends it)"}
          </p>
        ) : (
          <p className="text-[10.5px] text-ink-faint">No GitHub repository is connected, so there is nothing to push to. Ask the session to create one, or clone one with + New project.</p>
        )}
        {(status.onBase || status.detached) && (
          <div className="wb-row">
            <input value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="Name of the task" className={input} disabled={off} />
            <SmallButton accent disabled={off || !branch.trim()} onClick={() => void run("branch", "branch", { name: branch.trim() }, () => setBranch(""))} title="Make a branch for this task and switch to it. Your uncommitted changes come along.">
              {busy === "branch" ? "…" : "Start branch"}
            </SmallButton>
          </div>
        )}
      </Block>

      <Block title={`Commit${changed ? ` · ${changed} file${changed > 1 ? "s" : ""} changed` : ""}`} hint="Save the changes into the project's history on that machine. Nothing leaves the machine until you push.">
        {changed === 0 ? (
          <p className="text-[11px] text-ink-faint">{status.hasCommits === false ? "Nothing to commit yet: this project has no files." : "Nothing to commit: the files match the last commit."}</p>
        ) : (
          <>
            <textarea value={commitMsg} onChange={(e) => setCommitMsg(e.target.value)} rows={2} placeholder="What changed, in a sentence" className={`${input} resize-y`} disabled={off} />
            <div className="flex items-center gap-2">
              <SmallButton accent disabled={off || !commitMsg.trim()} onClick={() => void run("commit", "commit", { message: commitMsg.trim() }, () => setCommitMsg(""))}>
                {busy === "commit" ? "Committing…" : `Commit ${changed} file${changed > 1 ? "s" : ""}`}
              </SmallButton>
              {status.onBase && <span className="text-[10.5px]" style={{ color: ACCENTS.amber.base }}>on the main line</span>}
            </div>
          </>
        )}
      </Block>

      {hasRemote && (
        <Block title="GitHub">
          <div className="flex flex-wrap items-center gap-2">
            <SmallButton
              disabled={off || (status.onBase && !pushMain) || (Boolean(status.upstream) && !status.ahead)}
              onClick={() => void run("push", "push", { allowBase: status.onBase && pushMain })}
              title={status.onBase ? "Pushing the main line publishes straight to it, with no review. Tick the box to allow it this once." : "Send this branch's commits to GitHub. Never forces."}
            >
              {busy === "push" ? "Pushing…" : `Push${status.ahead ? ` ${status.ahead}` : ""}`}
            </SmallButton>
            <SmallButton disabled={off || !status.behind} onClick={() => void run("pull", "pull")} title="Bring in GitHub's newer commits, only when that needs no merge.">
              {busy === "pull" ? "Pulling…" : `Pull${status.behind ? ` ${status.behind}` : ""}`}
            </SmallButton>
          </div>
          {status.onBase && (status.ahead ?? 0) > 0 && (
            <label className="flex items-start gap-1.5 text-[10.5px] text-ink-dim">
              <input type="checkbox" checked={pushMain} onChange={(e) => setPushMain(e.target.checked)} className="mt-0.5" />
              Push straight to {status.branch} (no review). Safer: start a branch above and open a pull request.
            </label>
          )}
          {!status.onBase && !status.detached && (
            <div className="mt-1 flex flex-col gap-1.5">
              {pr?.pr ? (
                <div className="rounded-lg border border-line px-2.5 py-2 text-[11px]">
                  <a href={pr.pr.url} target="_blank" rel="noreferrer" className="font-semibold underline" style={{ color: "var(--page-accent)" }}>
                    Pull request #{pr.pr.number}
                  </a>{" "}
                  <span className="text-ink-faint">
                    {pr.pr.state.toLowerCase()}
                    {pr.pr.draft ? " · draft" : ""}
                  </span>
                  <p className="truncate text-ink-dim">{pr.pr.title}</p>
                  {pr.pr.checks && (
                    <p className="text-[10.5px] text-ink-faint">
                      GitHub checks: <span style={{ color: ACCENTS.lime.base }}>{pr.pr.checks.passing} passing</span>
                      {pr.pr.checks.failing > 0 && <span style={{ color: ACCENTS.rose.base }}> · {pr.pr.checks.failing} failing</span>}
                      {pr.pr.checks.pending > 0 && <span> · {pr.pr.checks.pending} running</span>}
                    </p>
                  )}
                  {pr.pr.review && <p className="text-[10.5px] text-ink-faint">Review: {pr.pr.review.toLowerCase().replace(/_/g, " ")}</p>}
                </div>
              ) : (
                <>
                  <input value={prTitle} onChange={(e) => setPrTitle(e.target.value)} placeholder={suggestedTitle ? `Title (blank = from the commits)` : "Title (blank = from the commits)"} className={input} disabled={off} />
                  <textarea value={prBody} onChange={(e) => setPrBody(e.target.value)} rows={2} placeholder="What a reviewer should know (optional)" className={`${input} resize-y`} disabled={off} />
                  <div className="flex flex-wrap items-center gap-2">
                    <SmallButton
                      accent
                      disabled={off || changed > 0 || !(status.aheadOfBase ?? 0)}
                      onClick={() => void run("pr", "pr", { title: prTitle.trim() || undefined, body: prBody.trim() || undefined, draft }, () => void loadPr())}
                      title={changed > 0 ? "Commit the changes first: a pull request holds commits." : !(status.aheadOfBase ?? 0) ? "This branch has no commits beyond the main line yet." : "Push the branch and open a pull request on GitHub, with that machine's GitHub sign-in."}
                    >
                      {busy === "pr" ? "Opening…" : "Open pull request"}
                    </SmallButton>
                    <label className="flex items-center gap-1 text-[10.5px] text-ink-dim">
                      <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} /> as a draft
                    </label>
                  </div>
                  {checksNote && <p className="text-[10.5px]" style={{ color: ACCENTS.amber.base }}>{checksNote}</p>}
                  {pr?.why && <p className="text-[10.5px] text-ink-faint">{pr.why}</p>}
                </>
              )}
            </div>
          )}
        </Block>
      )}

      <Block title={`Undo points · ${status.checkpoints.length}`} hint="Daedalus remembers the files before every turn that may edit them. Restoring puts every file back as it was then; the present is remembered first, so a restore can itself be undone.">
        {status.checkpoints.length === 0 && <p className="text-[11px] text-ink-faint">None yet. One is saved before each message that may edit files.</p>}
        {cps.map((c) => (
          <div key={c.id} className="flex flex-col gap-1 rounded-lg border border-line px-2.5 py-1.5">
            <div className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate text-[11px] text-ink" title={c.label}>
                {c.label}
              </span>
              <span className="shrink-0 font-mono text-[10px] text-ink-faint">{ago(c.at)} ago</span>
            </div>
            {restoreAsk === c.id ? (
              <div className="flex flex-wrap items-center gap-2 text-[10.5px]" style={{ color: ACCENTS.amber.base }}>
                Put every file back as it was then?
                <SmallButton accent disabled={off} onClick={() => void run("restore", "restore", { id: c.id }, () => setRestoreAsk(null))}>
                  {busy === "restore" ? "Restoring…" : "Yes, restore"}
                </SmallButton>
                <SmallButton onClick={() => setRestoreAsk(null)}>No</SmallButton>
              </div>
            ) : (
              <div className="flex gap-3 font-mono text-[10px]">
                <button type="button" onClick={() => onCompare(`cp:${c.id}`)} className="cursor-pointer text-ink-dim underline hover:text-ink">
                  what changed since
                </button>
                <button type="button" disabled={off} onClick={() => setRestoreAsk(c.id)} className="cursor-pointer text-ink-dim underline hover:text-ink disabled:opacity-40">
                  restore
                </button>
              </div>
            )}
          </div>
        ))}
        {status.checkpoints.length > 3 && (
          <button type="button" onClick={() => setShowAll((v) => !v)} className="cursor-pointer self-start font-mono text-[10px] text-ink-faint underline">
            {showAll ? "show fewer" : `show all ${status.checkpoints.length}`}
          </button>
        )}
        <div className="wb-row">
          <input value={cpLabel} onChange={(e) => setCpLabel(e.target.value)} placeholder="Name (optional)" className={input} disabled={off} />
          <SmallButton disabled={off} onClick={() => void run("checkpoint", "checkpoint", { label: cpLabel.trim() || undefined }, () => setCpLabel(""))} title="Remember the files exactly as they are now.">
            {busy === "checkpoint" ? "…" : "Save now"}
          </SmallButton>
        </div>
      </Block>
    </div>
  );
}
