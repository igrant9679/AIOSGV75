"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { HubSnapshot } from "@/lib/activity";
import type { SessionJob } from "@/lib/sessionActions";
import { PROJECT_TEMPLATES, starterPrompt } from "@/lib/projectTemplates";
import { JobBubble, NewSessionPanel, SmallButton, parseToolChoice, sessionsPost, toolChoices } from "./SessionPanel";
import { useMe } from "./PeoplePanel";
import WriteBox, { CameBack } from "@/components/ui/WriteBox";
import { useWords } from "@/components/ui/useWords";

/**
 * New project (rule 79): pick a machine, a name and a starting point (empty, a GitHub repository, or a template
 * the coding agent builds), and it is made in that machine's projects folder. With a template or a description
 * the first session starts by itself, allowed to edit files, and builds the starter.
 */
interface MachineProjects {
  host: string;
  label: string;
  root: string;
  folders: string[];
  level?: string;
  /** names of the removed projects it still keeps */
  removed?: string[];
}
interface ProjectsInfo {
  host: string;
  label: string;
  root: string;
  folders: { path: string; name: string; createdAt: number; kind: string; repo?: string }[];
  /** projects removed on this machine that it still keeps */
  removed?: { name: string; removedAt: number }[];
  machines: MachineProjects[];
}

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const field = "w-full rounded-lg border border-line bg-transparent px-2.5 py-1.5 text-xs text-ink outline-none focus:border-[var(--page-accent)]";
const label = "pb-1 font-mono text-[10px] uppercase tracking-wider text-ink-faint";

export function NewProjectPanel({ hub, jobs, reloadJobs, onOpenSession, onClose }: { hub: HubSnapshot | null; jobs: SessionJob[]; reloadJobs: () => void; onOpenSession: (key: string) => void; onClose?: () => void }) {
  const [info, setInfo] = useState<ProjectsInfo | null>(null);
  const [host, setHost] = useState("");
  const [name, setName] = useState("");
  const [start, setStart] = useState<"empty" | "clone" | string>("empty");
  const [repo, setRepo] = useState("");
  const [describe, setDescribe, cameBack] = useWords("new-project");
  const [choice, setChoice] = useState("claude");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [makeId, setMakeId] = useState<string | null>(null);
  const [firstId, setFirstId] = useState<string | null>(null);
  const [pending, setPending] = useState<{ prompt: string; choice: string; name: string; auto: boolean } | null>(null);
  // a starting point is built by installing and running things: without this the first session stops at its first command
  const [runCmds, setRunCmds] = useState(true);
  const [rootDraft, setRootDraft] = useState<string | null>(null);
  const [backId, setBackId] = useState<string | null>(null);
  const [backMsg, setBackMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [purgeAsk, setPurgeAsk] = useState<string | null>(null);
  const me = useMe();
  const isOwner = !me || me.role === "owner";

  const load = useCallback(async (fresh = false) => {
    try {
      const r = await fetch(`/api/projects${fresh ? "?fresh=1" : ""}`);
      if (r.ok) setInfo((await r.json()) as ProjectsInfo);
    } catch {
      /* shown as "loading" */
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const target = host || info?.host || "";
  const local = !info || target === info.host;
  const machine = local ? null : info?.machines.find((m) => m.host === target);
  const root = local ? info?.root : machine?.root;
  const blocked = !local && machine?.level !== "edit" ? `${machine?.label ?? "That machine"} only allows answers from your other machines. Making a project there needs "Answers + file edits" (Fleet → Sharing on that machine).` : null;
  const make = useMemo(() => jobs.find((j) => j.id === makeId), [jobs, makeId]);
  const first = useMemo(() => jobs.find((j) => j.id === firstId), [jobs, firstId]);
  const knownKeys = useMemo(() => new Set(hub?.sessions.map((x) => x.key)), [hub]);
  const template = PROJECT_TEMPLATES.find((t) => t.id === start);
  const choices = toolChoices(hub, target || undefined);

  // the project was made: start its first session when a starting point or a description asked for one
  useEffect(() => {
    if (!make || make.status !== "done" || !make.madeFolder || !pending) return;
    const p = pending;
    setPending(null);
    void (async () => {
      const { tool, agent, bot } = parseToolChoice(p.choice);
      const r = await sessionsPost({ action: "new", host: make.host, folder: make.madeFolder, tool, agent, bot, prompt: p.prompt, access: "edit", permit: p.auto ? "auto" : undefined, project: p.name, collect: false });
      if (r.error) setError(`The project was made, but its first session didn't start: ${r.error}`);
      else if (r.job) {
        setFirstId(r.job.id);
        setDescribe(""); // sent now: kept any longer, it would be the next project's first message
      }
      reloadJobs();
    })();
  }, [make, pending, reloadJobs, setDescribe]);

  const create = async () => {
    setError(null);
    const n = name.trim();
    if (!NAME_RE.test(n)) return setError("Give it a name of letters, digits, dots, dashes or underscores (no spaces), like invoice-tool.");
    if (start === "clone" && !repo.trim()) return setError("Which repository? Paste its github.com address, or owner/repository.");
    setBusy(true);
    try {
      const r = await fetch("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "create", host: local ? undefined : target, name: n, repo: start === "clone" ? repo.trim() : undefined }) });
      const b = (await r.json()) as { job?: SessionJob; error?: string };
      if (!r.ok || !b.job) return setError(b.error ?? `HTTP ${r.status}`);
      const prompt = start === "clone" ? (describe.trim() ? describe.trim() : null) : starterPrompt(n, template?.id, describe);
      setPending(prompt ? { prompt, choice, name: n, auto: runCmds } : null);
      setFirstId(null);
      setMakeId(b.job.id);
      reloadJobs();
      window.dispatchEvent(new Event("mc-session-jobs"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveRoot = async () => {
    const r = await fetch("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "root", root: rootDraft }) });
    const b = (await r.json()) as { root?: string; error?: string };
    if (!r.ok) return setError(b.error ?? `HTTP ${r.status}`);
    setRootDraft(null);
    void load();
  };

  // removed projects that machine still keeps (the owner can put one back)
  const removedNames = local ? [...new Set((info?.removed ?? []).map((r) => r.name))] : (machine?.removed ?? []);
  const back = useMemo(() => jobs.find((j) => j.id === backId), [jobs, backId]);
  useEffect(() => {
    if (!back || back.status === "queued" || back.status === "sent" || back.status === "running") return;
    setBackId(null);
    setBackMsg(back.status === "done" ? { ok: true, text: back.reply ?? "Done." } : { ok: false, text: back.error ?? "It didn't work." });
    void load(true);
  }, [back, load]);
  const putBack = async (n: string, action: "restore" | "purge" = "restore") => {
    setBackMsg(null);
    setPurgeAsk(null);
    const r = await fetch("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, host: local ? undefined : target, name: n }) });
    const b = (await r.json().catch(() => ({}))) as { job?: SessionJob; error?: string };
    if (!r.ok || !b.job) return setBackMsg({ ok: false, text: b.error ?? `HTTP ${r.status}` });
    setBackId(b.job.id);
    reloadJobs();
    window.dispatchEvent(new Event("mc-session-jobs"));
  };

  const working = make && (make.status === "queued" || make.status === "sent" || make.status === "running");
  const made = make?.status === "done" && make.madeFolder ? make : null;

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-black/[0.04] p-3">
      <div className="flex items-center gap-2">
        <p className="panel-title flex-1">New project</p>
        {onClose && <SmallButton onClick={onClose}>Close</SmallButton>}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <p className={label}>Name</p>
          <input className={field} value={name} onChange={(e) => setName(e.target.value.replace(/\s+/g, "-"))} placeholder="invoice-tool" maxLength={64} spellCheck={false} />
        </div>
        <div>
          <p className={label}>On</p>
          <select className={field} value={target} onChange={(e) => setHost(e.target.value)}>
            {info && <option value={info.host}>{info.label} (this machine)</option>}
            {info?.machines.map((m) => (
              <option key={m.host} value={m.host}>
                {m.label}
                {m.level !== "edit" ? " (answers only)" : ""}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="font-mono text-[10px] text-ink-faint">
        {root ? (
          <>
            It will be made in {root}
            {name.trim() ? `${root.includes("\\") ? "\\" : "/"}${name.trim()}` : ""}.{" "}
            {local && rootDraft === null && (
              <button type="button" className="underline" onClick={() => setRootDraft(root)}>
                change this machine&apos;s projects folder
              </button>
            )}
          </>
        ) : (
          "Loading where projects go…"
        )}
      </p>
      {rootDraft !== null && (
        <div className="flex gap-2">
          <input className={field} value={rootDraft} onChange={(e) => setRootDraft(e.target.value)} spellCheck={false} />
          <SmallButton onClick={saveRoot} accent>
            Save
          </SmallButton>
          <SmallButton onClick={() => setRootDraft(null)}>Cancel</SmallButton>
        </div>
      )}

      <div>
        <p className={label}>Start from</p>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {[{ id: "empty", label: "Empty project", what: "A folder with git started. Say below what to build, or start a session later." }, { id: "clone", label: "A GitHub repository", what: "Copy an existing repository to that machine and work on it." }, ...PROJECT_TEMPLATES].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setStart(t.id)}
              className="cursor-pointer rounded-lg border px-2.5 py-2 text-left transition-colors hover:bg-white/[0.04]"
              style={start === t.id ? { borderColor: "var(--page-accent)", background: "color-mix(in srgb, var(--page-accent) 10%, transparent)" } : { borderColor: "var(--color-line)" }}
            >
              <p className="text-xs font-semibold text-ink">{t.label}</p>
              <p className="pt-0.5 text-[10.5px] leading-4 text-ink-faint">{t.what}</p>
            </button>
          ))}
        </div>
      </div>

      {start === "clone" && (
        <div>
          <p className={label}>Repository</p>
          <input className={field} value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="owner/repository, or https://github.com/owner/repository" spellCheck={false} />
          <p className="pt-1 text-[10.5px] text-ink-faint">A private repository needs the GitHub CLI signed in on that machine.</p>
        </div>
      )}

      <div>
        <p className={label}>{start === "clone" ? "First task (optional)" : template ? "Anything to add (optional)" : "What should it build? (optional)"}</p>
        <WriteBox
          className={`${field} min-h-[70px]`}
          value={describe}
          onText={setDescribe}
          placeholder={start === "clone" ? "e.g. Read the code and tell me how it is organised and how to run it." : template ? "e.g. Use a dark theme, and add a sign-in page." : "Describe the app in your own words. Leave empty to only make the folder."}
        />
        <CameBack at={cameBack} clear={() => setDescribe("")} />
      </div>

      {(template || describe.trim()) && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[10px] text-ink-faint">Built by</span>
          <select className="rounded-lg border border-line bg-transparent px-2 py-1 text-xs text-ink" value={choice} onChange={(e) => setChoice(e.target.value)}>
            {choices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          <span className="text-[10.5px] text-ink-faint">{start === "clone" && describe.trim() ? "The first session starts when the copy is done, allowed to edit files there." : "The first session starts by itself, allowed to edit files in the new folder."}</span>
          <label className="flex w-full cursor-pointer items-start gap-2 text-[11px] text-ink-dim">
            <input type="checkbox" className="mt-0.5" checked={runCmds} onChange={(e) => setRunCmds(e.target.checked)} />
            <span>
              Let it install and run commands by itself (needed to set up most starting points). Off: it only edits files, and each command waits for your approval in the Inbox. A machine that doesn&apos;t allow commands keeps it to file edits either way.
            </span>
          </label>
        </div>
      )}

      {blocked && <p className="text-[11px]" style={{ color: "var(--ac-amber)" }}>{blocked}</p>}
      {error && <p className="text-[11px]" style={{ color: "var(--ac-rose)" }}>{error}</p>}

      <div className="flex items-center gap-2">
        <SmallButton onClick={create} disabled={busy || Boolean(working) || Boolean(blocked) || !name.trim()} accent>
          {working ? (start === "clone" ? "Copying…" : "Making…") : "Create project"}
        </SmallButton>
        {working && <span className="font-mono text-[10px] text-ink-faint">{make?.status === "sent" ? `Sent to ${make.hostLabel}; waiting for it to pick it up…` : `Working on ${make?.hostLabel}…`}</span>}
      </div>

      {make?.status === "error" && <p className="text-[11px]" style={{ color: "var(--ac-rose)" }}>{make.error}</p>}
      {isOwner && (removedNames.length > 0 || backId || backMsg) && (
        <div className="flex flex-col gap-1.5 border-t border-line pt-3">
          <p className={label}>Removed projects</p>
          <p className="text-[10.5px] text-ink-faint">Removed from the list, kept on that machine in a holding folder. Put one back to work on it again.</p>
          <div className="flex flex-wrap gap-2">
            {removedNames.map((n) => (
              <span key={n} className="flex items-center gap-2 rounded-lg border border-line px-2 py-1 text-xs text-ink">
                {n}
                <SmallButton onClick={() => void putBack(n)} disabled={Boolean(backId) || (!local && machine?.level !== "edit")}>
                  Put back
                </SmallButton>
                <button type="button" className="cursor-pointer font-mono text-[10px] text-ink-faint underline disabled:opacity-40" disabled={Boolean(backId) || (!local && machine?.level !== "edit")} onClick={() => setPurgeAsk(n)}>
                  delete for good
                </button>
              </span>
            ))}
          </div>
          {purgeAsk && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs text-ink-dim" style={{ borderColor: "var(--ac-rose)" }}>
              <span>
                Delete <b className="text-ink">{purgeAsk}</b> for good from {local ? (info?.label ?? "this machine") : (machine?.label ?? "that machine")}? Its files are erased there and this cannot be undone.
              </span>
              <SmallButton onClick={() => void putBack(purgeAsk, "purge")}>Delete for good</SmallButton>
              <SmallButton onClick={() => setPurgeAsk(null)} accent>
                Keep it
              </SmallButton>
            </div>
          )}
          {backId && <p className="font-mono text-[10px] text-ink-faint">Working…</p>}
          {backMsg && (
            <p className="text-[11px]" style={{ color: backMsg.ok ? "var(--color-ink-dim)" : "var(--ac-rose)" }}>
              {backMsg.text}
            </p>
          )}
        </div>
      )}
      {made && (
        <div className="flex flex-col gap-2 border-t border-line pt-3">
          <p className="text-xs text-ink">{made.reply}</p>
          {first ? (
            <JobBubble job={first} onOpenSession={onOpenSession} knownKeys={knownKeys} />
          ) : pending ? (
            <p className="font-mono text-[10px] text-ink-faint">Starting its first session…</p>
          ) : (
            <NewSessionPanel project={made.setupTarget ?? name} folder={made.madeFolder!} host={made.host} hub={hub} jobs={jobs} reloadJobs={reloadJobs} onOpenSession={onOpenSession} />
          )}
        </div>
      )}
    </div>
  );
}
