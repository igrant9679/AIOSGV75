"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ACCENTS } from "@/lib/accents";
import { counted } from "@/lib/countWords";
import { lineWords, linesIn, type FileAt, type FileSpot } from "@/lib/fileLinkRules";
import { benchPlaces, changesStand, firstPlace, isReview, latelyIn, nameIn, normFolder, placeName, saveStand, sessionStand, sessionsIn, type Stand } from "@/lib/workbenchRules";
import Panel from "../ui/Panel";
import { HubError, ago, useHub } from "../hub/common";
import { NewSessionPanel, SessionDetail, SmallButton, machineInfo, sessionsPost, useSessionJobs } from "../hub/SessionPanel";
import { DiffView } from "./DiffView";
import { PreviewView, TerminalView } from "./TerminalView";
import { useMe } from "../hub/PeoplePanel";
import { FilesView, type WantedFile } from "./FilesView";
import { GitPanel } from "./GitPanel";
import { ChecksPanel } from "./ChecksPanel";
import { AutopilotPanel } from "./AutopilotPanel";
import { CopiesPanel } from "./CopiesPanel";
import type { ChecksView } from "@/lib/codeChecks";
import { codeGet, codePost, notesPrompt, placeKey, type CodeDiff, type CodeStatus, type LineNote, type Place } from "./api";

/**
 * The Workbench (rule 80): one project folder on one machine, with the three things a coding session needs side
 * by side: the conversation, what it changed (a real diff, with notes you can send back), and saving the work
 * (branch, commit, push, pull request, undo). Everything it shows comes from /api/code and the session APIs the
 * other pages already use. What it opens on, and what the parts say of themselves: rule 347, lib/workbenchRules.ts.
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
const norm = normFolder;
const ACTIVE = ["running", "waiting"];

type Tab = "changes" | "files" | "terminal" | "preview";
const TABS: [Tab, string][] = [["changes", "Changes"], ["files", "Files"], ["terminal", "Terminal"], ["preview", "Preview"]];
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
  // a phone opens on the conversation; at a desk that stands beside the code anyway
  const [view, setView] = useState<View>("session");
  const [notes, setNotes] = useState<LineNote[]>([]);
  const [overall, setOverall] = useState("");
  const [sendMsg, setSendMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [discardAsk, setDiscardAsk] = useState<string | null>(null);
  const [checks, setChecks] = useState<ChecksView | null>(null);
  const fromUrl = useRef<{ folder?: string; host?: string; session?: string } | null>(null);
  // a file named in the address or in the session's words (rule 364), and the one the Files tab shows, for the address
  const [want, setWant] = useState<WantedFile | null>(null);
  const [shown, setShown] = useState<FileSpot | null>(null);
  const presses = useRef(0);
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

  const showFile = useCallback((f: FileSpot) => {
    const spot = { file: f.file, line: f.line, to: f.to };
    setWant({ ...spot, n: ++presses.current });
    setShown(spot);
    setTab("files");
    setView("work");
  }, []);
  /** another one was picked from the list: that is the one the part opens with when somebody comes back to it */
  const onShow = useCallback((f: FileSpot | null) => {
    setShown(f);
    setWant((w) => (f ? { ...f, n: w?.n ?? 0 } : null));
  }, []);

  // /workbench?folder=&host=&session=&file=&line=
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    fromUrl.current = { folder: q.get("folder") ?? undefined, host: q.get("host") ?? undefined, session: q.get("session") ?? undefined };
    if (fromUrl.current.session) setOpenKey(fromUrl.current.session);
    const file = q.get("file");
    if (file) showFile({ file, ...linesIn(q.get("line")) });
    loadProjects();
  }, [loadProjects, showFile]);

  // every project folder the fleet knows: where sessions ran, and projects made from Daedalus
  const places = useMemo(() => {
    if (!hub) return [];
    const there = (host: string) => hub.machines.find((m) => m.host === host);
    return benchPlaces({
      sessions: hub.sessions,
      // task copies are places of their own (rule 134)
      made: [
        ...[...(projects?.folders ?? []), ...(projects?.copies ?? [])].map((f) => ({ host: hub.host, folder: f.path })),
        ...(projects?.machines ?? []).flatMap((m) => [...m.folders, ...(m.copies ?? [])].map((folder) => ({ host: m.host, folder }))),
      ],
      gone: new Set([...gone, ...(projects?.gone ?? []).map((f) => `${hub.host}|${norm(f)}`)]),
      here: hub.host,
      label: (host) => (host === hub.host ? (projects?.label ?? "This machine") : (there(host)?.label ?? host)),
      away: (host) => host !== hub.host && Boolean(there(host)?.stale),
      closed: (host) => host !== hub.host && there(host)?.acceptsReplies === "off",
    });
  }, [hub, projects, gone]);

  // first choice: the address, else the session named in it, else the last place used here, else where somebody worked last (rule 347)
  useEffect(() => {
    if (sel || !hub || !places.length) return;
    const u = fromUrl.current;
    const bySession = u?.session ? hub.sessions.find((s) => s.key === u.session) : undefined;
    if (bySession) return setSel({ host: bySession.host, folder: bySession.cwd });
    if (u?.folder) return setSel({ host: u.host || hub.host, folder: u.folder });
    let last = null as { host: string; folder: string } | null;
    try {
      last = JSON.parse(localStorage.getItem(PLACE_KEY) ?? "null") as typeof last;
    } catch {
      /* private window */
    }
    const first = firstPlace(places, last && typeof last.folder === "string" ? last : null);
    if (!first) return;
    autoPick.current = true;
    setSel({ host: first.host, folder: first.folder });
  }, [hub, places, sel]);

  const place = useMemo<Place | null>(() => {
    if (!sel || !hub) return null;
    const known = places.find((p) => p.host === sel.host && norm(p.folder) === norm(sel.folder));
    return known ?? { host: sel.host, folder: sel.folder, name: placeName(sel.folder), local: sel.host === hub.host, label: sel.host === hub.host ? (projects?.label ?? "This machine") : (hub.machines.find((m) => m.host === sel.host)?.label ?? sel.host) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel?.host, sel?.folder, hub?.host, places.length]);
  const pk = place ? placeKey(place) : "";
  // the project on the page: an answer about another one (it came late, after a switch) is let go
  const onPage = useRef(pk);
  useEffect(() => {
    onPage.current = pk;
  }, [pk]);

  const pick = (host: string, folder: string) => {
    autoPick.current = false;
    onPage.current = placeKey({ host, folder });
    setDiscardAsk(null);
    setStatusErr(null);
    setDiffErr(null);
    setOverall("");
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
    setWant(null);
    setShown(null);
    try {
      localStorage.setItem(PLACE_KEY, JSON.stringify({ host, folder }));
    } catch {
      /* private window */
    }
  };

  /** A file pressed in the conversation: beside it where it is this project's, else in the project it belongs to. */
  const openFile = (a: FileAt) => {
    if (!place || a.host !== place.host || norm(a.folder) !== norm(place.folder)) pick(a.host, a.folder);
    showFile(a);
  };
  const latest = useRef(openFile);
  useEffect(() => {
    latest.current = openFile;
  });
  const onFile = useCallback((a: FileAt) => latest.current(a), []);

  // this folder's sessions, newest first
  const { real, short, first: newest } = useMemo(() => (place && hub ? sessionsIn(hub.sessions, place) : { real: [], short: [], first: undefined }), [hub, place]);
  const sessions = useMemo(() => [...real, ...short], [real, short]);
  const session = !wantNew ? (sessions.find((s) => s.key === openKey) ?? (openKey ? undefined : newest)) : undefined;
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
    if (tab === "files" && shown) {
      q.set("file", shown.file);
      if (shown.line) q.set("line", lineWords(shown));
    }
    window.history.replaceState(null, "", `/workbench?${q}`);
  }, [place, session, tab, shown]);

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
      const st = await codeGet<CodeStatus>("status", place);
      if (onPage.current !== pk) return;
      setStatus(st);
      setStatusErr(null);
    } catch (e) {
      if (onPage.current !== pk) return;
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
      const c = await codeGet<ChecksView>("checks", place);
      if (onPage.current === pk) setChecks(c);
    } catch {
      /* an older version on that machine, or it can't be reached */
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
  const diffAsk = useRef(0);
  const loadDiff = useCallback(async () => {
    const ask = ++diffAsk.current; // only the last one asked counts: another project, another undo point, another file
    if (!place || !status?.git) return setDiff(null);
    try {
      const d = await codeGet<CodeDiff>("diff", place, { base, path: onlyPath || undefined });
      if (ask !== diffAsk.current) return;
      setDiff(d);
      setDiffErr(null);
    } catch (e) {
      if (ask === diffAsk.current) setDiffErr((e as Error).message);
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

  /** Words for the session that is open: continues it. One at work reads them at its next step (rule 293), or in its turn. */
  const sendToSession = async (prompt: string): Promise<string | undefined> => {
    if (!session || !m) return "Open or start a session first.";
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
    const from = pk;
    const e = await sendToSession(notesPrompt(notes, overall));
    setSending(false);
    if (onPage.current !== from) return; // the notes on the page are another project's now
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
    const from = pk;
    let said: { ok: boolean; text: string };
    try {
      const r = await codePost("discard", place, { path });
      said = { ok: true, text: r.reply ?? "Put back." };
    } catch (e) {
      said = { ok: false, text: (e as Error).message };
    }
    if (onPage.current !== from) return;
    setSendMsg(said);
    void loadStatus();
  };

  const changedSet = useMemo(() => new Set(status?.files.map((f) => f.path) ?? []), [status]);
  const totals = useMemo(() => (diff ? diff.files.reduce((t, f) => ({ a: t.a + (f.added ?? 0), r: t.r + (f.removed ?? 0) }), { a: 0, r: 0 }) : null), [diff]);
  const projectNames = useMemo(() => [...new Set(hub?.sessions.map((s) => s.project) ?? [])].sort(), [hub]);
  // a group per machine, the one somebody worked on last first; what is no project in a group at the end
  const byHost = useMemo(() => {
    const g = new Map<string, typeof places>();
    for (const p of places) if (!p.other) g.set(p.host, [...(g.get(p.host) ?? []), p]);
    return [...g.entries()].sort((a, b) => Number(a[1][0].away) - Number(b[1][0].away));
  }, [places]);
  const others = useMemo(() => places.filter((p) => p.other), [places]);
  const lately = useMemo(() => latelyIn(places, 5), [places]);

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
  const code = status && diff && base === "work" && !onlyPath ? { ...status, files: diff.files } : status;
  const parts: [View, string, Stand][] = [
    ["session", "Session", sessionStand(session, ago)],
    ["work", "Changes", changesStand(code, Boolean(statusErr))],
    ["save", "Save & share", saveStand(status, failing, Boolean(statusErr))],
  ];
  const option = { background: "var(--color-panel)" };
  return (
    <div className="flex flex-col gap-3">
      <HubError error={error} />
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <select
            value={pk && place ? `${place.host}|${place.folder}` : ""}
            onChange={(e) => {
              const i = e.target.value.indexOf("|");
              pick(e.target.value.slice(0, i), e.target.value.slice(i + 1));
            }}
            aria-label="Project"
            className="min-w-0 flex-1 rounded-lg border border-line bg-transparent px-2.5 py-1.5 text-sm font-semibold text-ink sm:max-w-[26rem]"
          >
            {!place && <option value="">{hub ? "Choose a project…" : "Looking for your projects…"}</option>}
            {place && !places.some((p) => placeKey(p) === pk) && <option value={`${place.host}|${place.folder}`}>{place.name}</option>}
            {byHost.map(([host, list]) => (
              <optgroup key={host} label={list[0].away ? `${list[0].label} (doesn't answer now)` : list[0].label} style={option}>
                {list.slice(0, 60).map((p) => (
                  <option key={placeKey(p)} value={`${p.host}|${p.folder}`} style={option}>
                    {nameIn(list, p)} · {p.working ? "at work now" : p.at ? `${ago(p.at)} ago` : "new"}
                  </option>
                ))}
              </optgroup>
            ))}
            {others.length > 0 && (
              <optgroup label="Other folders, no projects" style={option}>
                {others.slice(0, 80).map((p) => (
                  <option key={placeKey(p)} value={`${p.host}|${p.folder}`} style={option}>
                    {p.name} · {p.label}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <a href="/projects" className="small-btn shrink-0 whitespace-nowrap rounded-md border border-line px-2.5 py-1.5 text-[12px] text-ink-dim hover:text-ink">
            + New project
          </a>
        </div>
        {lately.length > 1 && (
          <div className="wb-lately" role="group" aria-label="Worked in lately">
            {lately.map((p) => (
              <button key={placeKey(p)} type="button" aria-pressed={placeKey(p) === pk} title={`${p.label} · ${p.folder}`} onClick={() => placeKey(p) !== pk && pick(p.host, p.folder)}>
                {p.working && <i aria-hidden />}
                <span>{p.say}</span>
                <small className="text-ink-faint">{p.working ? "at work" : ago(p.at)}</small>
              </button>
            ))}
          </div>
        )}
        {place && (
          <p className="flex min-w-0 items-center gap-3 text-[11px] text-ink-faint">
            <span className="min-w-0 truncate" title={place.folder}>
              {place.label} · {place.folder}
            </span>
            {isOwner && madeName && !busyHere && !removeAsk && !removing && (
              <button type="button" className="shrink-0 cursor-pointer underline" title="Take this project off the list. Its folder is moved to a holding folder on that machine, not deleted, and can be put back." onClick={() => setRemoveAsk(true)}>
                Remove project
              </button>
            )}
          </p>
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

      {!place && hub && places.length === 0 && (
        <Panel>
          <p className="px-5 py-8 text-center text-sm text-ink-dim">
            No project folders yet. Make one in <a className="underline" href="/projects">Projects → + New project</a>, then come back here.
          </p>
        </Panel>
      )}

      {/* said above the parts: it holds for each of them */}
      {place && statusErr && <p className="text-xs" style={{ color: ACCENTS.rose.base }}>{statusErr}</p>}
      {place && (
        <div className="wb" data-view={view}>
          {/* a phone shows one part at a time, a desk the session beside one of the others, a wide screen all three: app/workbench.css */}
          <div className="wb-tabs" data-view={view} role="group" aria-label="Parts of the Workbench">
            {parts.map(([v, name, at]) => (
              <button key={v} type="button" data-tab={v} aria-pressed={view === v} onClick={() => setView(v)}>
                <b>{name}</b>
                <small data-tone={at.tone || undefined}>
                  {at.tone && <i aria-hidden />}
                  {at.say}
                </small>
              </button>
            ))}
          </div>

          {/* the conversation */}
          <div className="wb-session">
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
                  className="min-w-0 max-w-[230px] rounded-md border border-line bg-transparent px-1.5 py-1 font-mono text-[10px] text-ink"
                >
                  <option value="new" style={{ background: "var(--color-panel)" }}>
                    + New session here
                  </option>
                  {real.slice(0, 40).map((s) => (
                    <option key={s.key} value={s.key} style={option}>
                      {ACTIVE.includes(s.status) ? "● " : ""}
                      {isReview(s) ? "Review of the changes" : s.title.slice(0, 48)} · {ago(s.updatedAt)}
                    </option>
                  ))}
                  {short.length > 0 && (
                    <optgroup label="Small runs of programs" style={option}>
                      {short.slice(0, 20).map((s) => (
                        <option key={s.key} value={s.key} style={option}>
                          {s.title.slice(0, 48)} · {ago(s.updatedAt)}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              }
            >
              <div className="p-3">
                {session ? (
                  <SessionDetail
                    key={session.key}
                    brief
                    onFile={onFile}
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
          <div className="wb-code">
            <Panel>
              <div className="wb-code-head">
                <div className="studio-seg">
                  {/* the terminal: on the web front too when the machine allows it (rule 136; the machine decides); the preview is the machine's own (rule 85) */}
                  {TABS.map(([v, name]) => (
                    <button key={v} type="button" className={v === "preview" ? "machine-only" : undefined} aria-pressed={tab === v} onClick={() => setTab(v)}>
                      {name}
                    </button>
                  ))}
                </div>
                <span className="flex shrink-0 items-center gap-3">
                  {tab === "changes" && totals && diff && diff.files.length > 0 && (
                    <span className="hidden whitespace-nowrap text-[11px] text-ink-faint sm:inline">
                      {counted(diff.files.length, "file")} <span style={{ color: ACCENTS.lime.base }}>+{totals.a}</span> <span style={{ color: ACCENTS.rose.base }}>−{totals.r}</span>
                    </span>
                  )}
                  <button type="button" className="wb-again" onClick={() => void loadStatus().then(loadDiff)} title="Read the folder again" aria-label="Read the folder again">
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4" />
                    </svg>
                  </button>
                </span>
              </div>
              <div className="flex flex-col gap-3 p-3">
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
                      {diff && diff.files.length > 0 && <span className="text-ink-faint">Press a line number to leave a note for the session.</span>}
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
                          <SmallButton accent disabled={!session || sending} onClick={() => void sendNotes()} title={session ? "Send the notes to the session as one message" : "Open or start a session first"}>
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
                {tab === "files" && <FilesView place={place} changed={changedSet} refreshKey={sig} want={want} onShow={onShow} />}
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

          {/* save and share: what most work ends with first, what is seldom used folded */}
          <div className="wb-save">
            <Panel title="Save & share">
              <GitPanel
                place={place}
                status={status}
                canChange={canChange}
                whyNot={whyNot}
                unread={Boolean(statusErr)}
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
            <div className="flex min-w-0 flex-col gap-3">
              <Panel title="Proof">
                <ChecksPanel place={place} checks={checks} unread={Boolean(statusErr)} reload={() => void loadChecks()} canChange={canChange} diff={diff} jobs={jobs} reloadJobs={reloadJobs} onSend={sendToSession} hasSession={Boolean(session)} />
              </Panel>
              <AutopilotPanel place={place} sessionKey={session?.key} sessionTitle={session?.title} canChange={canChange && isOwner} whyNot={!isOwner ? "Autopilot is started by the owner." : whyNot} refreshKey={sig} />
              <CopiesPanel place={place} canChange={canChange} whyNot={whyNot} refreshKey={sig} onOpen={(folder) => { pick(place.host, folder); loadProjects(true); }} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
