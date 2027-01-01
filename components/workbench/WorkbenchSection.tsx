"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ACCENTS } from "@/lib/accents";
import Panel from "../ui/Panel";
import { HubError, ago, useHub } from "../hub/common";
import { NewSessionPanel, SessionDetail, SmallButton, machineInfo, sessionsPost, useSessionJobs } from "../hub/SessionPanel";
import { DiffView } from "./DiffView";
import { PreviewView, TerminalView } from "./TerminalView";
import { useMe } from "../hub/PeoplePanel";
import { FilesView } from "./FilesView";
import { GitPanel } from "./GitPanel";
import { ChecksPanel } from "./ChecksPanel";
import { AutopilotPanel } from "./AutopilotPanel";
import { CopiesPanel } from "./CopiesPanel";
import type { ChecksView } from "@/lib/codeChecks";
import { baseName, codeGet, codePost, notesPrompt, placeKey, type CodeDiff, type CodeStatus, type LineNote, type Place } from "./api";

/**
 * The Workbench (rule 80): one project folder on one machine, with the three things a coding session needs side
 * by side: the conversation, what it changed (a real diff, with notes you can send back), and saving the work
 * (branch, commit, push, pull request, undo). Everything it shows comes from /api/code and the session APIs the
 * other pages already use.
 */
interface ProjectsInfo {
  host: string;
  label: string;
  root: string;
  folders: { path: string; name: string }[];
  /** task copies made here (rule 134) */
  copies?: { path: string; of: string; branch: string }[];
  /** folders this machine's sessions ran in that no longer exist */
  gone?: string[];
  machines: { host: string; label: string; root: string; folders: string[]; copies?: string[]; level: string; canRemove?: boolean }[];
}

const PLACE_KEY = "mc-workbench-place";
const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
// a home folder is not a project: the server refuses it too
const HOME_RE = /^(~|[a-z]:\/users\/[^/]+|\/(home|users)\/[^/]+|\/root)$/i;
const ACTIVE = ["running", "waiting"];

type Tab = "changes" | "files" | "terminal" | "preview";
const TAB_TITLE: Record<Tab, string> = { changes: "Changes", files: "Files", terminal: "Terminal", preview: "Preview" };
type View = "session" | "work" | "save";

export default function WorkbenchSection() {
  const { hub, error, reload: reloadHub } = useHub(20_000);
  const { jobs, reloadJobs } = useSessionJobs();
  const me = useMe();
  const [projects, setProjects] = useState<ProjectsInfo | null>(null);
  const [sel, setSel] = useState<{ host: string; folder: string } | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [wantNew, setWantNew] = useState(false);
  const [status, setStatus] = useState<CodeStatus | null>(null);
  const [statusErr, setStatusErr] = useState<string | null>(null);
  const [diff, setDiff] = useState<CodeDiff | null>(null);
  const [diffErr, setDiffErr] = useState<string | null>(null);
  const [base, setBase] = useState("work");
  const [onlyPath, setOnlyPath] = useState("");
  const [tab, setTab] = useState<Tab>("changes");
  const [view, setView] = useState<View>("work");
  const [notes, setNotes] = useState<LineNote[]>([]);
  const [overall, setOverall] = useState("");
  const [sendMsg, setSendMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [discardAsk, setDiscardAsk] = useState<string | null>(null);
  const [checks, setChecks] = useState<ChecksView | null>(null);
  const fromUrl = useRef<{ folder?: string; host?: string; session?: string } | null>(null);
  // folders that turned out to be deleted (their sessions still list them), and whether the page chose the place itself
  const [gone, setGone] = useState<Set<string>>(() => new Set());
  const autoPick = useRef(false);
  // removing a project made from Daedalus (the owner's): asked, then the job that does it
  const [removeAsk, setRemoveAsk] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; host: string; folder: string } | null>(null);
  const [removeMsg, setRemoveMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const loadProjects = useCallback((fresh = false) => {
    fetch(`/api/projects${fresh ? "?fresh=1" : ""}`)
      .then((r) => (r.ok ? (r.json() as Promise<ProjectsInfo>) : null))
      .then((v) => v && setProjects(v))
      .catch(() => {});
  }, []);

  // /workbench?folder=&host=&session=
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    fromUrl.current = { folder: q.get("folder") ?? undefined, host: q.get("host") ?? undefined, session: q.get("session") ?? undefined };
    if (fromUrl.current.session) setOpenKey(fromUrl.current.session);
    loadProjects();
  }, [loadProjects]);

  // every project folder the fleet knows: where sessions ran, and projects made from Daedalus
  const places = useMemo(() => {
    const map = new Map<string, Place & { at: number; sessions: number }>();
    if (!hub) return [];
    const labelOf = (host: string) => (host === hub.host ? (projects?.label ?? "This machine") : (hub.machines.find((m) => m.host === host)?.label ?? host));
    const add = (host: string, folder: string, at: number, isSession: boolean) => {
      if (!folder || HOME_RE.test(norm(folder))) return;
      const k = `${host}|${norm(folder)}`;
      const cur = map.get(k);
      if (cur) {
        cur.at = Math.max(cur.at, at);
        if (isSession) cur.sessions++;
      } else map.set(k, { host, label: labelOf(host), folder, name: baseName(folder), local: host === hub.host, at, sessions: isSession ? 1 : 0 });
    };
    for (const s of hub.sessions) if (!s.indexing && !s.hidden) add(s.host, s.cwd, s.updatedAt, true);
    for (const f of projects?.folders ?? []) add(hub.host, f.path, 0, false);
    for (const m of projects?.machines ?? []) for (const f of m.folders) add(m.host, f, 0, false);
    // task copies are places of their own (rule 134)
    for (const c of projects?.copies ?? []) add(hub.host, c.path, 0, false);
    for (const m of projects?.machines ?? []) for (const f of m.copies ?? []) add(m.host, f, 0, false);
    const goneHere = new Set((projects?.gone ?? []).map(norm));
    return [...map.values()].filter((p) => !gone.has(`${p.host}|${norm(p.folder)}`) && !(p.local && goneHere.has(norm(p.folder)))).sort((a, b) => b.at - a.at);
  }, [hub, projects, gone]);

  // first choice: the address, else the session named in it, else the last place used here, else the newest
  useEffect(() => {
    if (sel || !hub || !places.length) return;
    const u = fromUrl.current;
    const bySession = u?.session ? hub.sessions.find((s) => s.key === u.session) : undefined;
    if (bySession) return setSel({ host: bySession.host, folder: bySession.cwd });
    if (u?.folder) return setSel({ host: u.host || hub.host, folder: u.folder });
    try {
      const saved = JSON.parse(localStorage.getItem(PLACE_KEY) ?? "null") as { host: string; folder: string } | null;
      if (saved && places.some((p) => p.host === saved.host && norm(p.folder) === norm(saved.folder))) {
        autoPick.current = true;
        return setSel(saved);
      }
    } catch {
      /* private window */
    }
    const first = places.find((p) => p.local) ?? places[0];
    autoPick.current = true;
    setSel({ host: first.host, folder: first.folder });
  }, [hub, places, sel]);

  const place = useMemo<Place | null>(() => {
    if (!sel || !hub) return null;
    const known = places.find((p) => p.host === sel.host && norm(p.folder) === norm(sel.folder));
    return known ?? { host: sel.host, folder: sel.folder, name: baseName(sel.folder), local: sel.host === hub.host, label: sel.host === hub.host ? (projects?.label ?? "This machine") : (hub.machines.find((m) => m.host === sel.host)?.label ?? sel.host) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel?.host, sel?.folder, hub?.host, places.length]);
  const pk = place ? placeKey(place) : "";

  const pick = (host: string, folder: string) => {
    autoPick.current = false;
    setRemoveAsk(false);
    setRemoveMsg(null);
    setSel({ host, folder });
    setOpenKey(null);
    setWantNew(false);
    setBase("work");
    setOnlyPath("");
    setNotes([]);
    setStatus(null);
    setDiff(null);
    setChecks(null);
    setSendMsg(null);
    try {
      localStorage.setItem(PLACE_KEY, JSON.stringify({ host, folder }));
    } catch {
      /* private window */
    }
  };

  // this folder's sessions, newest first
  const sessions = useMemo(() => (place && hub ? hub.sessions.filter((s) => s.host === place.host && norm(s.cwd) === norm(place.folder) && !s.indexing).sort((a, b) => b.updatedAt - a.updatedAt) : []), [hub, place]);
  // a "second opinion" is a session too, but never the one you are working in
  const isReview = (s: { firstPrompt?: string; title: string }) => /^You are reviewing changes another coding session made/.test(s.firstPrompt ?? s.title);
  const session = !wantNew ? (sessions.find((s) => s.key === openKey) ?? (openKey ? undefined : (sessions.find((s) => !isReview(s)) ?? sessions[0]))) : undefined;
  // stay with the session that was showing: a newer one in the folder (a review, someone else's) doesn't take over
  useEffect(() => {
    if (!wantNew && !openKey && session) setOpenKey(session.key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.key, wantNew, openKey]);
  const busyHere = sessions.some((s) => ACTIVE.includes(s.status)) || jobs.some((j) => (j.status === "running" || j.status === "queued") && j.host === place?.host && norm(j.cwd ?? "") === norm(place?.folder ?? ""));

  // keep the address in step, so the page can be linked
  useEffect(() => {
    if (!place) return;
    const q = new URLSearchParams({ folder: place.folder });
    if (!place.local) q.set("host", place.host);
    if (session) q.set("session", session.key);
    window.history.replaceState(null, "", `/workbench?${q}`);
  }, [place, session]);

  // the remove job settled: on success the project leaves the list and the page moves to the next one
  useEffect(() => {
    if (!removing) return;
    const j = jobs.find((x) => x.id === removing.id);
    if (!j || j.status === "queued" || j.status === "sent" || j.status === "running") return;
    setRemoving(null);
    setRemoveAsk(false);
    if (j.status !== "done") return setRemoveMsg({ ok: false, text: j.error ?? "It couldn't be removed." });
    setRemoveMsg({ ok: true, text: j.reply ?? "Removed." });
    setGone((g) => new Set(g).add(`${removing.host}|${norm(removing.folder)}`));
    try {
      localStorage.removeItem(PLACE_KEY);
    } catch {
      /* private window */
    }
    loadProjects(true);
    autoPick.current = true;
    fromUrl.current = null;
    setOpenKey(null);
    setStatus(null);
    setDiff(null);
    setSel(null);
  }, [jobs, removing, loadProjects]);

  const loadStatus = useCallback(async () => {
    if (!place) return;
    try {
      setStatus(await codeGet<CodeStatus>("status", place));
      setStatusErr(null);
    } catch (e) {
      const msg = (e as Error).message;
      // a deleted folder leaves the list; when the page chose it itself (the last place used here), it moves on
      // to the next project instead of opening on an error. A link or a pick of yours keeps the message.
      if (/doesn't exist on this machine any more/.test(msg)) {
        setGone((g) => new Set(g).add(`${place.host}|${norm(place.folder)}`));
        try {
          const saved = JSON.parse(localStorage.getItem(PLACE_KEY) ?? "null") as { host: string; folder: string } | null;
          if (saved && saved.host === place.host && norm(saved.folder) === norm(place.folder)) localStorage.removeItem(PLACE_KEY);
        } catch {
          /* private window */
        }
        if (autoPick.current) {
          fromUrl.current = null;
          setOpenKey(null);
          return setSel(null);
        }
      }
      setStatusErr(msg);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pk]);
  useEffect(() => {
    if (!place) return;
    void loadStatus();
    // while a session works here the files change under us: look often
    const t = setInterval(loadStatus, busyHere ? 6_000 : 30_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadStatus, busyHere]);

  // the project's checks and how each last ended (rule 83)
  const loadChecks = useCallback(async () => {
    if (!place) return;
    try {
      setChecks(await codeGet<ChecksView>("checks", place));
    } catch {
      /* an older version on that machine, or it can't be reached: the panel says "Reading…" */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pk]);
  const checksActive = Boolean(checks?.results.some((r) => r.state === "running" || r.state === "queued"));
  useEffect(() => {
    if (!place) return;
    void loadChecks();
    const t = setInterval(loadChecks, checksActive || busyHere ? 5_000 : 30_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadChecks, checksActive, busyHere]);

  // what the diff depends on: re-read it only when the files really changed
  const sig = status ? `${status.branch}|${status.last?.hash}|${status.files.map((f) => `${f.path}:${f.status}:${f.added}:${f.removed}`).join(",")}|${status.checkpoints[0]?.id}` : "";
  const loadDiff = useCallback(async () => {
    if (!place || !status?.git) return setDiff(null);
    try {
      setDiff(await codeGet<CodeDiff>("diff", place, { base, path: onlyPath || undefined }));
      setDiffErr(null);
    } catch (e) {
      setDiffErr((e as Error).message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pk, base, onlyPath, status?.git]);
  useEffect(() => {
    void loadDiff();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadDiff, sig]);
  // a checkpoint that was compared against is gone (only the newest 40 are kept)
  useEffect(() => {
    if (base.startsWith("cp:") && status && !status.checkpoints.some((c) => `cp:${c.id}` === base)) setBase("work");
  }, [base, status]);

  const m = place ? machineInfo(hub, place.host) : null;
  const canChange = Boolean(place && (place.local || m?.level === "edit"));
  const isOwner = !me || me.role === "owner";
  const whyNot = place && !canChange ? `${place.label} doesn't allow changes from other machines (Fleet → Sharing there), so this is read-only from here.` : undefined;

  /** Words for the session that is open on the left: continues it. One at work reads them at its next step (rule 293), or in its turn. */
  const sendToSession = async (prompt: string): Promise<string | undefined> => {
    if (!session || !m) return "Open or start a session on the left first.";
    const active = ACTIVE.includes(session.status);
    const r = await sessionsPost({ action: "reply", key: session.key, prompt, access: canChange ? "edit" : "answer", fork: false, same: true, whenFree: active && m.queue, ...(active && m.queue && session.tool === "claude" && session.status === "running" ? { nextStep: true } : {}) });
    if (r.error) return r.error;
    reloadJobs();
    setView("session");
    return undefined;
  };
  const sendNotes = async () => {
    if (!session || !notes.length) return;
    setSending(true);
    setSendMsg(null);
    const e = await sendToSession(notesPrompt(notes, overall));
    setSending(false);
    if (e) return setSendMsg({ ok: false, text: e });
    setNotes([]);
    setOverall("");
    setSendMsg({ ok: true, text: "Sent to the session." });
  };
  const failing = checks?.results.filter((r) => r.state === "failed").map((r) => r.name) ?? [];
  const notRun = checks ? checks.defined.filter((d) => !checks.results.some((r) => r.name === d.name)).length : 0;
  const checksNote = failing.length ? `Failing now: ${failing.join(", ")}. Fix ${failing.length > 1 ? "them" : "it"} before asking for a review.` : checksActive ? "Checks are still running." : notRun ? "This project's checks haven't been run yet." : null;

  const discard = async (path: string) => {
    if (!place) return;
    setDiscardAsk(null);
    try {
      const r = await codePost("discard", place, { path });
      setSendMsg({ ok: true, text: r.reply ?? "Put back." });
    } catch (e) {
      setSendMsg({ ok: false, text: (e as Error).message });
    }
    void loadStatus();
  };

  const changedSet = useMemo(() => new Set(status?.files.map((f) => f.path) ?? []), [status]);
  const totals = useMemo(() => (diff ? diff.files.reduce((t, f) => ({ a: t.a + (f.added ?? 0), r: t.r + (f.removed ?? 0) }), { a: 0, r: 0 }) : null), [diff]);
  const projectNames = useMemo(() => [...new Set(hub?.sessions.map((s) => s.project) ?? [])].sort(), [hub]);
  const byHost = useMemo(() => {
    const g = new Map<string, typeof places>();
    for (const p of places) g.set(p.host, [...(g.get(p.host) ?? []), p]);
    // this machine first
    return [...g.entries()].sort((a, b) => (a[0] === hub?.host ? -1 : b[0] === hub?.host ? 1 : a[1][0].label.localeCompare(b[1][0].label)));
  }, [places, hub?.host]);

  // a project made from Daedalus on its machine can be removed from here (moved aside there, never deleted)
  const madeName = !place
    ? null
    : place.local
      ? (projects?.folders.find((f) => norm(f.path) === norm(place.folder))?.name ?? null)
      : projects?.machines.find((m) => m.host === place.host && m.canRemove && m.level === "edit")?.folders.some((f) => norm(f) === norm(place.folder))
        ? place.name
        : null;
  const askRemove = async () => {
    if (!place || !madeName) return;
    setRemoveMsg(null);
    try {
      const r = await fetch("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "remove", host: place.local ? undefined : place.host, name: madeName }) });
      const b = (await r.json()) as { job?: { id: string }; error?: string };
      if (!r.ok || !b.job) return setRemoveMsg({ ok: false, text: b.error ?? `HTTP ${r.status}` });
      setRemoving({ id: b.job.id, host: place.host, folder: place.folder });
      reloadJobs();
      window.dispatchEvent(new Event("mc-session-jobs"));
    } catch (e) {
      setRemoveMsg({ ok: false, text: (e as Error).message });
    }
  };
  const col = (v: View) => (view === v ? "" : "hidden xl:block");
  return (
    <div className="flex flex-col gap-3">
      <HubError error={error} />
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={pk && place ? `${place.host}|${place.folder}` : ""}
          onChange={(e) => {
            const i = e.target.value.indexOf("|");
            pick(e.target.value.slice(0, i), e.target.value.slice(i + 1));
          }}
          aria-label="Project"
          className="max-w-full rounded-lg border border-line bg-transparent px-2.5 py-1.5 text-sm font-semibold text-ink"
        >
          {!place && <option value="">Choose a project…</option>}
          {place && !places.some((p) => placeKey(p) === pk) && <option value={`${place.host}|${place.folder}`}>{place.name}</option>}
          {byHost.map(([host, list]) => (
            <optgroup key={host} label={list[0].label} style={{ background: "var(--color-panel)" }}>
              {list.slice(0, 60).map((p) => (
                <option key={placeKey(p)} value={`${p.host}|${p.folder}`} style={{ background: "var(--color-panel)" }}>
                  {p.name}
                  {p.sessions ? ` · ${p.sessions} session${p.sessions > 1 ? "s" : ""}` : " · new"}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {place && (
          <span className="min-w-0 truncate font-mono text-[10.5px] text-ink-faint" title={place.folder}>
            {place.label} · {place.folder}
          </span>
        )}
        <span className="flex-1" />
        {busyHere && (
          <span className="flex items-center gap-1.5 font-mono text-[10px]" style={{ color: ACCENTS.lime.base }}>
            <span className="h-1.5 w-1.5 animate-pulse rounded-full" style={{ background: ACCENTS.lime.base }} /> a session is working here
          </span>
        )}
        <a href="/projects" className="font-mono text-[10px] text-ink-faint underline">
          + New project
        </a>
        {place && isOwner && madeName && !busyHere && !removeAsk && !removing && (
          <button type="button" className="cursor-pointer font-mono text-[10px] text-ink-faint underline" title="Take this project off the list. Its folder is moved to a holding folder on that machine, not deleted, and can be put back." onClick={() => setRemoveAsk(true)}>
            Remove project
          </button>
        )}
      </div>
      {place && removeAsk && !removing && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line px-3 py-2 text-xs text-ink-dim">
          <span>
            Remove <b className="text-ink">{place.name}</b> from {place.label}? Nothing is deleted: its folder is moved to a holding folder there, and New project → Removed projects puts it back.
          </span>
          <SmallButton onClick={() => void askRemove()} accent>
            Remove
          </SmallButton>
          <SmallButton onClick={() => setRemoveAsk(false)}>Keep it</SmallButton>
        </div>
      )}
      {removing && <p className="font-mono text-[10px] text-ink-faint">Removing it…</p>}
      {removeMsg && (
        <p className="text-xs" style={{ color: removeMsg.ok ? "var(--color-ink-dim)" : ACCENTS.rose.base }}>
          {removeMsg.text}
        </p>
      )}

      {/* narrow screens: one column at a time */}
      <div className="studio-seg self-start xl:!hidden">
        {(
          [
            ["session", "Session"],
            ["work", `Changes${status?.files.length ? ` · ${status.files.length}` : ""}`],
            ["save", "Save & share"],
          ] as [View, string][]
        ).map(([v, label]) => (
          <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>
            {label}
          </button>
        ))}
      </div>

      {!place && hub && places.length === 0 && (
        <Panel>
          <p className="px-5 py-8 text-center text-sm text-ink-dim">
            No project folders yet. Make one in <a className="underline" href="/projects">Projects → + New project</a>, then come back here.
          </p>
        </Panel>
      )}

      {place && (
        <div className="grid grid-cols-1 items-start gap-3 xl:grid-cols-[minmax(360px,440px)_minmax(0,1fr)_300px]">
          {/* the conversation */}
          <div className={`${col("session")} min-w-0`}>
            <Panel
              title="Session"
              right={
                <select
                  value={wantNew || !session ? "new" : session.key}
                  onChange={(e) => {
                    if (e.target.value === "new") {
                      setWantNew(true);
                      setOpenKey(null);
                    } else {
                      setWantNew(false);
                      setOpenKey(e.target.value);
                    }
                  }}
                  aria-label="Session"
                  className="max-w-[230px] rounded-md border border-line bg-transparent px-1.5 py-1 font-mono text-[10px] text-ink"
                >
                  <option value="new" style={{ background: "var(--color-panel)" }}>
                    + New session here
                  </option>
                  {sessions.slice(0, 40).map((s) => (
                    <option key={s.key} value={s.key} style={{ background: "var(--color-panel)" }}>
                      {ACTIVE.includes(s.status) ? "● " : ""}
                      {isReview(s) ? "Review of the changes" : s.title.slice(0, 48)} · {ago(s.updatedAt)}
                    </option>
                  ))}
                </select>
              }
            >
              <div className="p-3">
                {session ? (
                  <SessionDetail
                    key={session.key}
                    s={session}
                    hub={hub}
                    jobs={jobs}
                    reloadJobs={reloadJobs}
                    reloadHub={reloadHub}
                    projectNames={projectNames}
                    onOpenSession={(k) => {
                      setWantNew(false);
                      setOpenKey(k);
                    }}
                  />
                ) : (
                  <NewSessionPanel
                    key={`${place.host}|${place.folder}`}
                    project={place.name}
                    folder={place.folder}
                    host={place.host}
                    hub={hub}
                    jobs={jobs}
                    reloadJobs={reloadJobs}
                    onOpenSession={(k) => {
                      setWantNew(false);
                      setOpenKey(k);
                      reloadHub();
                    }}
                  />
                )}
              </div>
            </Panel>
          </div>

          {/* what changed, and the files */}
          <div className={`${col("work")} min-w-0`}>
            <Panel
              title={tab === "changes" ? `Changes${diff ? ` · ${diff.files.length} file${diff.files.length === 1 ? "" : "s"}` : ""}` : TAB_TITLE[tab]}
              right={
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {tab === "changes" && totals && diff && diff.files.length > 0 && (
                    <span className="font-mono text-[10px]">
                      <span style={{ color: ACCENTS.lime.base }}>+{totals.a}</span> <span style={{ color: ACCENTS.rose.base }}>−{totals.r}</span>
                    </span>
                  )}
                  <div className="studio-seg">
                    <button type="button" aria-pressed={tab === "changes"} onClick={() => setTab("changes")}>
                      Changes
                    </button>
                    <button type="button" aria-pressed={tab === "files"} onClick={() => setTab("files")}>
                      Files
                    </button>
                    {/* the terminal: on the web front too when the machine allows it (rule 136; the machine decides); the preview is the machine's own (rule 85) */}
                    <button type="button" aria-pressed={tab === "terminal"} onClick={() => setTab("terminal")}>
                      Terminal
                    </button>
                    <button type="button" className="machine-only" aria-pressed={tab === "preview"} onClick={() => setTab("preview")}>
                      Preview
                    </button>
                  </div>
                  <SmallButton onClick={() => void loadStatus().then(loadDiff)} title="Read the folder again">
                    Refresh
                  </SmallButton>
                </div>
              }
            >
              <div className="flex flex-col gap-3 p-3">
                {statusErr && <p className="text-xs" style={{ color: ACCENTS.rose.base }}>{statusErr}</p>}
                {sendMsg && <p className="text-[11px]" style={{ color: sendMsg.ok ? ACCENTS.lime.base : ACCENTS.rose.base }}>{sendMsg.text}</p>}
                {tab === "changes" && status?.git && (
                  <>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-ink-dim">
                      Compared with
                      <select value={base} onChange={(e) => setBase(e.target.value)} aria-label="Compared with" className="max-w-[260px] rounded-md border border-line bg-transparent px-1.5 py-1 text-[10px] text-ink">
                        <option value="work" style={{ background: "var(--color-panel)" }}>
                          the last commit (what isn&apos;t committed)
                        </option>
                        {!status.onBase && status.base && (
                          <option value="branch" style={{ background: "var(--color-panel)" }}>
                            {status.base} (everything on this branch)
                          </option>
                        )}
                        {status.checkpoints.map((c) => (
                          <option key={c.id} value={`cp:${c.id}`} style={{ background: "var(--color-panel)" }}>
                            {ago(c.at)} ago · {c.label.slice(0, 50)}
                          </option>
                        ))}
                      </select>
                      {diff && (diff.files.length > 1 || onlyPath) && (
                        <select value={onlyPath} onChange={(e) => setOnlyPath(e.target.value)} aria-label="File" className="max-w-[220px] rounded-md border border-line bg-transparent px-1.5 py-1 text-[10px] text-ink">
                          <option value="" style={{ background: "var(--color-panel)" }}>
                            all files
                          </option>
                          {(onlyPath && !diff.files.some((f) => f.path === onlyPath) ? [{ path: onlyPath }, ...diff.files] : diff.files).map((f) => (
                            <option key={f.path} value={f.path} style={{ background: "var(--color-panel)" }}>
                              {f.path}
                            </option>
                          ))}
                        </select>
                      )}
                      <span className="text-ink-faint">Click a line number to leave a note for the session.</span>
                    </div>
                    {discardAsk && (
                      <div className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-[11px]" style={{ borderColor: ACCENTS.amber.border, color: ACCENTS.amber.base }}>
                        Put <span className="font-mono">{discardAsk}</span> back as it was at the last commit? (An undo point is saved first.)
                        <SmallButton accent onClick={() => void discard(discardAsk)}>
                          Yes, discard
                        </SmallButton>
                        <SmallButton onClick={() => setDiscardAsk(null)}>No</SmallButton>
                      </div>
                    )}
                    {diffErr && <p className="text-xs" style={{ color: ACCENTS.rose.base }}>{diffErr}</p>}
                    {diff ? (
                      <DiffView
                        diff={diff}
                        notes={notes}
                        onNote={(n) => setNotes((cur) => [...cur.filter((x) => !(x.path === n.path && x.line === n.line && x.side === n.side)), n])}
                        onDropNote={(n) => setNotes((cur) => cur.filter((x) => x !== n))}
                        onDiscard={canChange && base === "work" ? (p) => setDiscardAsk(p) : undefined}
                      />
                    ) : (
                      !diffErr && <p className="py-6 text-center text-xs text-ink-faint">Reading the changes…</p>
                    )}
                    {notes.length > 0 && (
                      <div className="sticky bottom-2 flex flex-col gap-2 rounded-xl border px-3 py-2.5 shadow-xl" style={{ borderColor: ACCENTS.amber.border, background: "var(--color-panel)" }}>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink">
                          <span className="font-semibold" style={{ color: ACCENTS.amber.base }}>
                            {notes.length} note{notes.length > 1 ? "s" : ""}
                          </span>
                          <input value={overall} onChange={(e) => setOverall(e.target.value)} placeholder="Anything overall? (optional)" className="min-w-0 flex-1 rounded-md border border-line bg-transparent px-2 py-1 text-xs text-ink outline-none" />
                          <SmallButton accent disabled={!session || sending} onClick={() => void sendNotes()} title={session ? "Send the notes to the session on the left as one message" : "Open or start a session on the left first"}>
                            {sending ? "Sending…" : session ? "Send to the session" : "Open a session first"}
                          </SmallButton>
                          <SmallButton onClick={() => setNotes([])}>Clear</SmallButton>
                        </div>
                      </div>
                    )}
                  </>
                )}
                {tab === "changes" && status && !status.git && (
                  <p className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-xs text-ink-dim">
                    {status.noGit ? "Git isn't installed on that machine, so changes can't be compared." : "This folder has no git history, so changes can't be compared. The Files tab still shows what is in it."}
                  </p>
                )}
                {tab === "changes" && !status && !statusErr && <p className="py-6 text-center text-xs text-ink-faint">Reading the folder…</p>}
                {tab === "files" && <FilesView place={place} changed={changedSet} refreshKey={sig} />}
                {(tab === "terminal" || tab === "preview") &&
                  (place.local ? (
                    tab === "terminal" ? <TerminalView place={place} owner={isOwner} /> : <div className="machine-only"><PreviewView place={place} owner={isOwner} /></div>
                  ) : (
                    <p className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-xs text-ink-dim">
                      The terminal and the preview work on the machine that has the project, in a browser on that machine. This project is on {place.label}: open Daedalus there, or ask the session to run the command and show you the result.
                    </p>
                  ))}
              </div>
            </Panel>
          </div>

          {/* save and share */}
          <div className={`${col("save")} min-w-0`}>
            <Panel title="Autopilot">
              <AutopilotPanel place={place} sessionKey={session?.key} sessionTitle={session?.title} canChange={canChange && isOwner} whyNot={!isOwner ? "Autopilot is started by the owner." : whyNot} refreshKey={sig} />
            </Panel>
            <div className="h-3" />
            <Panel title="Task copies">
              <CopiesPanel place={place} canChange={canChange} whyNot={whyNot} refreshKey={sig} onOpen={(folder) => { pick(place.host, folder); loadProjects(true); }} />
            </Panel>
            <div className="h-3" />
            <Panel title="Save & share">
              <GitPanel
                place={place}
                status={status}
                canChange={canChange}
                whyNot={whyNot}
                reload={() => void loadStatus()}
                onCompare={(b) => {
                  setBase(b);
                  setTab("changes");
                  setView("work");
                }}
                suggestedTitle={session?.title}
                checksNote={checksNote}
              />
            </Panel>
            <div className="h-3" />
            <Panel title="Proof">
              <ChecksPanel place={place} checks={checks} reload={() => void loadChecks()} canChange={canChange} diff={diff} jobs={jobs} reloadJobs={reloadJobs} onSend={sendToSession} hasSession={Boolean(session)} />
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
