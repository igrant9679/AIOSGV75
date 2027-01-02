"use client";

import Product from "@/components/Product";
import { sessionHref } from "@/lib/sessionAddress";
import { dayTime } from "@/lib/hourWords";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import AccountPin from "./AccountPin";
import OutputsPanel from "./OutputsPanel";
import { FrontNote } from "../FrontFlag";
import Panel from "../ui/Panel";
import FoldPanel from "../ui/FoldPanel";
import Markdown from "../Markdown";
import { ACCENTS } from "@/lib/accents";
import { counted } from "@/lib/countWords";
import type { Assignee, FleetBot, Place, RepoTask, TaskStatus, WorkSettings } from "@/lib/repoTasks";
import { isLive, splitStep } from "@/lib/workStepRules";
import { FIRST, MOST, awaitsYes, board, counts, emptyLine, firstOf, isWho, wideOnes, type Who } from "@/lib/workBoardRules";
import { WorkRouting } from "./WorkRouting";
import { Chip, ago } from "./common";
import { SmallButton } from "./SessionPanel";
import { useParts } from "./useParts";
import RemoveButton from "../ui/RemoveButton";

interface View {
  tasks: RepoTask[];
  settings: WorkSettings;
  places: Record<string, Place[]>;
  /** Hermes Bots on the machines Work can use (for "Coding jobs go to") */
  bots?: FleetBot[];
  /** the last background Smart assign (a Hermes picker): started at, done at, what it changed */
  smartLast?: { at: number; done?: number; picker?: string; changed?: number; asked?: number; error?: string } | null;
  teammates: { id: string; name: string; host: string; folder: string }[];
  levelup?: {
    connected: boolean;
    url: string | null;
    connectedAt: number | null;
    status: { ok: boolean; at: number; error?: string; items?: number; open?: number; outboxAt?: number; outboxCount?: number; overviewAt?: number; overviewError?: string } | null;
    areas: { names: string[]; clients: string[]; repos: Record<string, string>; folders: Record<string, { host: string; hostLabel: string; folder: string; tool: string; agent?: string; agentLabel?: string }> };
    repoAreas: Record<string, string | null>;
  };
  /** the Work home (lib/workHome.ts): Work is kept on one machine; elsewhere this page shows its list */
  home?: { host: string; label: string; here: boolean; unreachable?: boolean } | null;
  /** when the documents and GitHub were last looked at (rule 231) */
  sourcesAt?: number | null;
  error?: string;
}

/** A project's own list runs through these in order. */
const COLUMNS: { status: TaskStatus; label: string }[] = [
  { status: "review", label: "To review" },
  { status: "doing", label: "In progress" },
  { status: "inbox", label: "New" },
  { status: "todo", label: "To do" },
  { status: "done", label: "Done" },
];
const PRIORITY_COLOR: Record<number, string> = { 1: ACCENTS.rose.base, 2: ACCENTS.amber.base, 3: ACCENTS.cyan.base };

const post = async (body: object): Promise<Record<string, unknown> & { error?: string }> => {
  try {
    const r = await fetch("/api/work", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return await r.json();
  } catch (e) {
    return { error: (e as Error).message };
  }
};

const assigneeText = (a: Assignee) => (a.kind === "me" ? "You" : a.kind === "teammate" ? a.name : a.kind === "machine" ? `${a.hostLabel} · ${a.agentLabel ?? (a.tool === "claude" ? "Claude Code" : a.tool === "codex" ? "Codex" : a.tool)}` : "Nobody");
const assigneeValue = (a: Assignee, places: Place[]): string => {
  if (a.kind === "me" || a.kind === "none") return a.kind;
  if (a.kind === "teammate") return `teammate:${a.id}`;
  const p = places.find((x) => x.kind === "machine" && x.host === a.host && x.tool === a.tool && (x.agent ?? "") === (a.agent ?? "") && x.folder === a.folder);
  return p ? `place:${p.key}` : "custom";
};

/**
 * /work: the tasks your repositories mention (lib/repoTasks.ts), assigned to you or to the fleet,
 * started from here and followed until they're done. The tasks come first (rule 333): how they are assigned and
 * started, LevelUp and Project outputs stand folded below them.
 */
export default function WorkSection() {
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [mode, setMode] = useState<"board" | "projects">("board");
  const [repo, setRepo] = useState("");
  const [who, setWho] = useState<Who>("");
  const [source, setSource] = useState("");
  const [q, setQ] = useState("");
  const [showClosed, setShowClosed] = useState(false);
  const [area, setArea] = useState("");
  const [showArchive, setShowArchive] = useState(false);
  const [filters, setFilters] = useState(false);

  const look = useParts<View>("/api/work", "Work");
  const load = useCallback(() => {
    void look().then((b) => {
      if (b.error) setMsg({ text: b.error, bad: true });
      if (b.tasks) setView(b);
      else if (b.home) setView((v) => (v ? { ...v, home: b.home } : v));
    });
  }, [look]);
  const doing = view?.tasks.some((t) => t.status === "doing");
  useEffect(() => {
    load();
    const t = setInterval(load, doing ? 5_000 : 30_000);
    return () => clearInterval(t);
  }, [load, doing]);
  // what a press did stands at the foot of the window, wherever on the page it was pressed; good news leaves by itself
  useEffect(() => {
    if (!msg || msg.bad) return;
    const t = setTimeout(() => setMsg(null), 12_000);
    return () => clearTimeout(t);
  }, [msg]);

  const act = async (name: string, body: object, done: (r: Record<string, unknown>) => string) => {
    setBusy(name);
    setMsg(null);
    const r = await post(body);
    setBusy(null);
    setMsg(r.error ? { text: r.error, bad: true } : { text: done(r) });
    load();
  };

  const tasks = useMemo(() => view?.tasks ?? [], [view]);
  const repos = useMemo(() => [...new Set(tasks.map((t) => t.repo))].sort(), [tasks]);
  const repoAreas = view?.levelup?.repoAreas;
  const areaOf = useCallback((t: RepoTask) => (t.area ?? repoAreas?.[t.repo] ?? "").replace(/ · .*$/, ""), [repoAreas]);
  const areas = useMemo(() => [...new Set(tasks.map(areaOf).filter(Boolean))].sort(), [tasks, areaOf]);
  const allPlaces = useMemo(() => {
    const m = new Map<string, Place>();
    for (const list of Object.values(view?.places ?? {})) for (const p of list) if (!m.has(p.key)) m.set(p.key, p);
    return [...m.values()];
  }, [view]);
  const placesFor = (t: RepoTask) => (t.origin ? allPlaces : (view?.places[t.repo.toLowerCase()] ?? []));
  const within = tasks.filter((t) => {
    if (!showClosed && t.status === "dismissed") return false;
    if (repo && t.repo !== repo) return false;
    if (source && t.source.kind !== source) return false;
    if (area && areaOf(t) !== area) return false;
    if (q && !`${t.full ?? t.title} ${t.repo} ${t.source.label} ${t.notes ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())) return false;
    return true;
  });
  const shown = within.filter((t) => isWho(t, who));
  const all = counts(tasks);
  // the numbers on "yours", "the fleet's"… are of what the other filters leave
  const n = counts(within);
  const { lanes, empty, done, dismissed } = board(shown);
  const wide = wideOnes(lanes);
  const narrowed = Boolean(repo || who || source || area || q);
  const clear = () => {
    setRepo("");
    setWho("");
    setSource("");
    setArea("");
    setQ("");
  };
  const set = [source, area, showClosed, showArchive].filter(Boolean).length;
  const card = (t: RepoTask) => <TaskCard key={t.id} t={t} places={placesFor(t)} act={act} busy={busy} area={areaOf(t)} />;
  const smart = view?.smartLast;
  const smartNow = smart && (smart.done ? Date.now() - smart.done < 2 * 3_600_000 : Date.now() - smart.at < 24 * 3_600_000) ? smart : null;
  const askedOf = view?.settings.picker ? `Hermes · ${view.settings.picker.bot}` : "Claude";
  const select = "min-w-0 rounded-md border border-line bg-transparent px-1.5 py-1 font-mono text-[10px] text-ink";

  return (
    <div className="flex flex-col gap-4">
      <Panel
        title="Work"
        right={
          <span className="font-mono text-[10px] text-ink-faint">
            {view ? `${all.open ? `${all.open} open in ${counted(all.projects, "project")}` : "nothing open"}${all.optional ? ` · ${all.optional} when you like` : ""}` : "reading the list…"}
          </span>
        }
      >
        <div className="flex flex-col gap-2.5 p-4">
          {view?.home?.unreachable && (
            <p className="text-[11px]" style={{ color: ACCENTS.rose.base }}>
              Work lives on {view.home.label}, which can&apos;t be reached right now.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["", "everyone", n.open],
                ["me", "yours", n.me],
                ["fleet", "the fleet's", n.fleet],
                ["none", "nobody's yet", n.none],
              ] as const
            ).map(([w, label, count]) => (
              <Chip key={w || "all"} active={who === w} onClick={() => setWho(w)}>
                {label} {view ? <b>{count}</b> : null}
              </Chip>
            ))}
            <span className="hidden flex-1 sm:block" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="search tasks" aria-label="Search tasks" className="min-w-[150px] flex-1 rounded-md border border-line bg-transparent px-2 py-1 font-mono text-[10px] text-ink outline-none sm:max-w-[240px]" />
            <select value={repo} onChange={(e) => setRepo(e.target.value)} aria-label="Project" className={`${select} max-w-[190px]`}>
              <option value="" style={{ background: "var(--color-panel)" }}>every project</option>
              {repos.map((r) => (
                <option key={r} value={r} style={{ background: "var(--color-panel)" }}>
                  {r}
                </option>
              ))}
            </select>
            <Chip active={mode === "projects"} onClick={() => setMode(mode === "projects" ? "board" : "projects")} title="One row per project instead of one list">
              by project
            </Chip>
            <button type="button" onClick={() => setFilters(!filters)} aria-expanded={filters} className="cursor-pointer rounded-md border border-line px-2 py-1 font-mono text-[10px] text-ink-dim transition-colors hover:bg-white/[0.06]">
              more filters{set ? ` · ${set}` : ""} {filters ? "▴" : "▾"}
            </button>
          </div>
          {filters && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line px-2.5 py-2">
              {(["", "doc", "issue", "github", "levelup"] as const).map((s) => (
                <Chip key={s || "any"} active={source === s} onClick={() => setSource(s)}>
                  {s === "" ? "any source" : s === "doc" ? "documents" : s === "issue" ? "issues" : s === "github" ? "GitHub signals" : "LevelUp"}
                </Chip>
              ))}
              {areas.length > 0 && (
                <select value={area} onChange={(e) => setArea(e.target.value)} aria-label="Area" className={select}>
                  <option value="" style={{ background: "var(--color-panel)" }}>every area</option>
                  {areas.map((a) => (
                    <option key={a} value={a} style={{ background: "var(--color-panel)" }}>
                      {a}
                    </option>
                  ))}
                </select>
              )}
              <label className="flex cursor-pointer items-center gap-1 font-mono text-[10px] text-ink-dim">
                <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> show dismissed
              </label>
              <label className="flex cursor-pointer items-center gap-1 font-mono text-[10px] text-ink-dim">
                <input type="checkbox" checked={showArchive} onChange={(e) => setShowArchive(e.target.checked)} /> archive
              </label>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-ink-faint">
            {all.ready > 0 && (
              <SmallButton accent onClick={() => void act("all", { action: "start-all" }, (r) => `Started ${r.started}.${(r.failed as string[])?.length ? ` Couldn't start: ${(r.failed as string[]).join("; ")}` : ""}`)} disabled={!!busy} title="Start every task assigned to a machine or teammate that isn't started yet">
                {busy === "all" ? "Starting…" : `Start all assigned (${all.ready})`}
              </SmallButton>
            )}
            {all.none > 0 && <AssignButtons act={act} busy={busy} asked={askedOf} />}
            <SmallButton onClick={() => void act("sync", { action: "sync" }, (r) => `Read the documents and GitHub: ${[`${r.added} new`, r.reworded ? `${r.reworded} reworded` : "", `${r.closed} closed`, r.back ? `${r.back} open again` : "", r.gone ? `${r.gone} just left their document (they close by themselves if they stay away)` : ""].filter(Boolean).join(", ")}.`)} disabled={!!busy} title="Read the documents and GitHub again now. It also happens every three hours and when you open this page">
              {busy === "sync" ? "Reading…" : "Read the sources now"}
            </SmallButton>
            {view?.sourcesAt ? <span>read {ago(view.sourcesAt)} ago</span> : null}
            {smartNow && <span className="basis-full">{smartText(smartNow)}</span>}
          </div>
          {view && !tasks.length && <p className="text-[12px] text-ink-faint">No tasks yet. Make a GitHub report (GitHub → Refresh); its tasks come in here, or press Read the sources now.</p>}
        </div>
      </Panel>

      {showArchive && <ArchivePanel act={act} busy={busy} />}

      {view && mode === "board" && (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {lanes.map((l, i) => (
            <Panel key={l.status} title={`${l.label} · ${l.main.length}`} className={wide[i] ? "lg:col-span-2" : ""}>
              <div className="flex flex-col gap-2 p-3">
                {l.hint && <p className="font-mono text-[9px] text-ink-faint">{l.hint}</p>}
                <Cards list={l.main} card={card} all={!!q.trim()} half={!wide[i]} />
                {(
                  [
                    ["when you like", "their document calls these optional", l.later],
                    ["left their document", "done or removed there; each closes by itself if it stays away, unless you press Keep", l.left],
                  ] as const
                )
                  .filter(([, , list]) => list.length > 0)
                  .map(([label, why, list]) => (
                    <details key={label} className="rounded-lg border border-line px-2.5 py-2">
                      <summary className="cursor-pointer font-mono text-[10px] text-ink-dim">
                        {label} · {list.length} <span className="text-ink-faint">({why})</span>
                      </summary>
                      <div className="mt-2">
                        <Cards list={list} card={card} all={!!q.trim()} />
                      </div>
                    </details>
                  ))}
              </div>
            </Panel>
          ))}
          </div>
          {tasks.length > 0 && empty.length > 0 && (
            <p className="flex flex-wrap items-center gap-2 px-1 font-mono text-[10px] text-ink-faint">
              {narrowed && !lanes.length ? "Nothing open matches what you chose above." : `${emptyLine(empty)}${narrowed ? " (of what you chose above)" : ""}`}
              {narrowed && <SmallButton onClick={clear}>Show everything</SmallButton>}
            </p>
          )}
          {done.length > 0 && <PutAway title="Done" list={done} card={card} act={act} busy={busy} narrowed={narrowed} open={!!q.trim()} />}
          {dismissed.length > 0 && <PutAway title="Dismissed" list={dismissed} card={card} act={act} busy={busy} narrowed={narrowed} open />}
        </>
      )}

      {view && mode === "projects" && <ByProject tasks={shown} places={view.places} allPlaces={allPlaces} act={act} busy={busy} />}

      {view && (
        <FoldPanel title="Assigning and starting" says={[view.settings.autoAssign ? "assigns by itself" : "assigns when you ask", view.settings.autoStart ? "starts by itself" : "you start them"].join(" · ")}>
          <Settings view={view} areas={areas} act={act} busy={busy} asked={askedOf} />
        </FoldPanel>
      )}
      {view?.levelup && (
        <FoldPanel key={view.levelup.connected ? "on" : "off"} title="LevelUp" always says={<LevelupState lu={view.levelup} />}>
          <LevelupPanel lu={view.levelup} places={view.places} act={act} busy={busy} note={msg} />
        </FoldPanel>
      )}
      <FoldPanel title="Project outputs" says="one folder for what the fleet makes">
        <OutputsPanel bare />
      </FoldPanel>

      {msg && (
        <div role="status" className="work-said sticky z-20 flex items-start gap-3 rounded-xl border px-3.5 py-2.5 text-[12px] shadow-xl" style={{ borderColor: msg.bad ? ACCENTS.rose.border : ACCENTS.lime.border, background: "var(--color-panel)" }}>
          <span className="min-w-0 flex-1" style={{ color: msg.bad ? ACCENTS.rose.base : "var(--color-ink)" }}>
            {msg.text}
          </span>
          <button type="button" onClick={() => setMsg(null)} aria-label="Close this message" className="cursor-pointer text-ink-faint hover:text-ink">
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

const smartText = (s: NonNullable<View["smartLast"]>): string => {
  const by = s.picker ?? "Claude";
  if (!s.done) return `Smart assign is running (${by}, since ${dayTime(s.at, Date.now())})…`;
  const head = `Last Smart assign (${by}, ${dayTime(s.done, Date.now())}):`;
  return s.error ? `${head} couldn't finish: ${s.error}` : `${head} looked at ${s.asked ?? 0} tasks, changed ${s.changed ?? 0}.`;
};

/** A section's cards: the first of them, and the rest a press away. */
function Cards({ list, card, all, half }: { list: RepoTask[]; card: (t: RepoTask) => ReactNode; all: boolean; half?: boolean }) {
  const [open, setOpen] = useState(false);
  const { shown, more } = firstOf(list, open || all);
  return (
    <>
      <div className={`grid grid-cols-1 gap-2 ${half ? "" : "lg:grid-cols-2 2xl:grid-cols-3"}`}>{shown.map(card)}</div>
      {more > 0 && (
        <button type="button" onClick={() => setOpen(true)} className="cursor-pointer rounded-lg border border-line px-3 py-2 text-[11px] text-ink-dim transition-colors hover:bg-white/[0.06]">
          Show the other {more}
        </button>
      )}
      {open && list.length > FIRST + 1 && !all && (
        <button type="button" onClick={() => setOpen(false)} className="cursor-pointer self-start font-mono text-[10px] text-ink-faint underline">
          show only the first {FIRST}
        </button>
      )}
      {list.length > MOST && (open || all) && <p className="font-mono text-[10px] text-ink-faint">+ {list.length - MOST} more: narrow it with the filters</p>}
    </>
  );
}

/** Done and dismissed ones: one line until it is opened, with what can be done to all of them at once. */
function PutAway({ title, list, card, act, busy, narrowed, open }: { title: string; list: RepoTask[]; card: (t: RepoTask) => ReactNode; act: Act; busy: string | null; narrowed: boolean; open: boolean }) {
  const [ask, setAsk] = useState(false);
  const key = title.toLowerCase();
  const ids = list.map((t) => t.id);
  return (
    <FoldPanel key={open ? "open" : "shut"} title={`${title} · ${list.length}`} start={open} says={title === "Done" ? `last one ${ago(list[0].updatedAt)} ago` : undefined}>
      <div className="flex flex-col gap-2 p-3">
        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-ink-dim">
          <SmallButton disabled={!!busy} onClick={() => void act(`arch-${key}`, { action: "archive", ids }, (r) => `Archived ${r.archived ?? 0}. More filters → archive shows and restores them.`)} title="Out of Work into the archive; restore any time">
            Archive all {list.length}
          </SmallButton>
          {ask ? (
            <>
              <span>Delete {list.length} for good?</span>
              <SmallButton
                disabled={!!busy}
                onClick={() => {
                  setAsk(false);
                  void act(`del-${key}`, { action: "delete", ids }, (r) => `Deleted ${r.deleted ?? 0} for good.`);
                }}
              >
                Yes, delete
              </SmallButton>
              <SmallButton onClick={() => setAsk(false)}>No</SmallButton>
            </>
          ) : (
            <SmallButton onClick={() => setAsk(true)} title="Removed for good; a GitHub sync never brings them back">
              Delete all…
            </SmallButton>
          )}
          {narrowed && <span>(the ones you chose above)</span>}
        </div>
        <Cards list={list} card={card} all={false} />
      </div>
    </FoldPanel>
  );
}

type Act = (name: string, body: object, done: (r: Record<string, unknown>) => string) => Promise<void>;

function AssignButtons({ act, busy, asked }: { act: Act; busy: string | null; asked: string }) {
  return (
    <>
      <SmallButton onClick={() => void act("auto", { action: "auto-assign" }, (r) => `Assigned ${r.me} to you and ${r.ai} to the fleet${r.nobody ? `; ${r.nobody} have nowhere to go (no machine has that repository)` : ""}.`)} disabled={!!busy} title="Daedalus assigns every unassigned task by rules">
        {busy === "auto" ? "Assigning…" : "Assign for me"}
      </SmallButton>
      <SmallButton
        onClick={() => void act("smart", { action: "smart-assign" }, (r) => (r.error ? `${(r.picker as string) || "Claude"} couldn't help: ${r.error}` : r.started ? `${r.picker} is looking at the tasks (it can take a few minutes); its picks appear on each task, and the result shows here.` : `${(r.picker as string) || "Claude"} looked at ${r.asked} tasks and changed ${r.changed} assignments.`))}
        disabled={!!busy}
        title={`Ask ${asked} (no tools) who should do the unclear ones, how hard they are and whether files must change`}
      >
        {busy === "smart" ? `Asking ${asked}…` : "Smart assign"}
      </SmallButton>
    </>
  );
}

/** How Work assigns and starts tasks, and where it lives: set once, below the tasks. */
function Settings({ view, areas, act, busy, asked }: { view: View; areas: string[]; act: Act; busy: string | null; asked: string }) {
  return (
    <div className="flex flex-col gap-3 p-4 font-mono text-[10px] text-ink-dim">
      <p className="max-w-3xl font-sans text-[11px] leading-4 text-ink-faint">
        Every task your repositories mention (to-do lists, next steps, “waiting on you” sections, open issues) plus what GitHub says needs you, in one place. Assign each to yourself, a Team teammate, or a machine and tool in the fleet that has the project&apos;s folder, or let <Product />{" "}assign them. <b>Start</b> hands a task to its AI and follows it here.
      </p>
      <label className="flex cursor-pointer items-center gap-1.5">
        <input type="checkbox" checked={view.settings.autoAssign} onChange={(e) => void act("set", { action: "settings", autoAssign: e.target.checked }, () => "Saved.")} /> assign new tasks automatically after each GitHub report
      </label>
      <label className="flex cursor-pointer items-center gap-1.5" title="Starts one assigned task at a time (two at most running), never while the fleet is paused. Answer-only unless a task is set to allow edits.">
        <input type="checkbox" checked={view.settings.autoStart} onChange={(e) => void act("set", { action: "settings", autoStart: e.target.checked }, () => "Saved.")} /> start assigned tasks automatically
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <AssignButtons act={act} busy={busy} asked={asked} />
        <span className="text-ink-faint">Again for every open task you didn&apos;t assign yourself: by rules, or by asking {asked}.</span>
      </div>
      {view.smartLast && <p className="text-ink-faint">{smartText(view.smartLast)}</p>}
      <label className="flex min-w-0 max-w-full items-center gap-1" title="Work's coding jobs (GitHub tasks and LevelUp hand-offs with a repository) go to this Hermes Bot on any machine that has it and the project's folder. Where none has the folder, the usual rules pick Claude Code or Codex.">
        <span className="shrink-0">coding jobs go to</span>
        <select
          className="min-w-0 max-w-full flex-1 rounded border border-line bg-transparent px-1 py-0.5 text-[10px] text-ink sm:flex-none"
          value={view.settings.coder?.bot ?? ""}
          onChange={(e) => {
            const bot = e.target.value;
            const b = view.bots?.find((x) => x.name === bot);
            void act("set", { action: "settings", coder: bot ? { tool: "hermes", bot } : null }, () => (bot ? `Saved. Coding jobs now go to Hermes · ${bot}${b ? ` (on ${b.machines.join(", ")})` : ""} where that machine has the project's folder. Press Assign for me to move tasks already assigned by Daedalus.` : "Saved. Coding jobs are assigned by the usual rules again."));
          }}
        >
          <option value="">Claude Code / Codex (usual rules)</option>
          {(view.bots ?? []).map((b) => (
            <option key={b.name} value={b.name}>
              {`Hermes · ${b.name}${b.model ? ` (${b.model})` : ""} on ${b.machines.join(", ")}`}
            </option>
          ))}
          {view.settings.coder && !(view.bots ?? []).some((b) => b.name === view.settings.coder!.bot) && <option value={view.settings.coder.bot}>{`Hermes · ${view.settings.coder.bot} (on no machine right now)`}</option>}
        </select>
      </label>
      {(() => {
        // rule 72: the chosen Bot's Google AI Ultra sign-in on each machine (7 days, renewed in Settings: rule 222)
        const ins = view.bots?.find((b) => b.name === view.settings.coder?.bot)?.signIns;
        if (!ins?.length) return null;
        const word = (x: { state: string; left: string }) => (x.state === "expired" ? "sign-in ran out: sign in again" : x.state === "out" ? "not signed in" : x.state === "soon" ? `sign in again soon (${x.left || "under 2 days"} left)` : x.state === "unknown" ? "not checked yet" : `signed in${x.left ? `, ${x.left} left` : ""}`);
        return (
          <span className="text-[10px] text-ink-faint" title="Google's sign-in lasts 7 days and isn't renewed by itself. Renew it in Settings → Models & settings: Sign in again. A machine whose sign-in ran out gets no coding jobs until then.">
            {ins.map((x, i) => (
              <span key={x.machine} className={x.state === "expired" || x.state === "out" ? "text-neon-rose" : x.state === "soon" ? "text-neon-amber" : undefined}>
                {`${i ? " · " : "Google sign-in: "}${x.machine} ${word(x)}`}
              </span>
            ))}
          </span>
        );
      })()}
      <WorkRouting settings={view.settings} bots={view.bots ?? []} places={view.places} areas={[...new Set([...(view.levelup?.areas.names ?? []), ...areas])].sort()} act={act} busy={busy} />
      <AccountPin label="Keep Work on" value={view.settings.accounts} onChange={(accounts) => void act("set", { action: "settings", accounts }, () => "Saved. Automatic assigning now uses only machines on that account, and a task assigned to another one won't start.")} />
      <HomeBar home={view.home ?? null} act={act} busy={busy} />
    </div>
  );
}

/** The archive: dismissed and done tasks put away. Restore brings one back into Work; Delete removes it for good. */
function ArchivePanel({ act, busy }: { act: Act; busy: string | null }) {
  const [list, setList] = useState<(RepoTask & { archivedAt: number })[] | null>(null);
  const [q, setQ] = useState("");
  const [ask, setAsk] = useState<string | null>(null);
  const load = useCallback(() => {
    post({ action: "list-archived" }).then((r) => setList(Array.isArray(r.archived) ? (r.archived as (RepoTask & { archivedAt: number })[]) : [])).catch(() => setList([]));
  }, []);
  useEffect(() => load(), [load, busy]);
  const shown = (list ?? []).filter((t) => !q || `${t.title} ${t.repo}`.toLowerCase().includes(q.toLowerCase()));
  const run = (name: string, body: object, done: (r: Record<string, unknown>) => string) => void act(name, body, done).then(load);
  return (
    <Panel title={`Archive · ${list?.length ?? "…"}`}>
      <div className="flex flex-col gap-2 p-4">
        <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-ink-dim">
          <span>Dismissed and done tasks you put away. A GitHub sync never brings them back; Restore does.</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="search the archive" aria-label="Search the archive" className="ml-auto rounded-md border border-line bg-transparent px-2 py-1 font-mono text-[10px] text-ink outline-none" />
          {shown.length > 1 &&
            (ask === "all" ? (
              <>
                <span>Delete {shown.length} for good?</span>
                <SmallButton disabled={!!busy} onClick={() => { setAsk(null); run("del-archive", { action: "delete", ids: shown.map((t) => t.id) }, (r) => `Deleted ${r.deleted ?? 0} for good.`); }}>
                  Yes, delete
                </SmallButton>
                <SmallButton onClick={() => setAsk(null)}>No</SmallButton>
              </>
            ) : (
              <SmallButton onClick={() => setAsk("all")}>Delete all {shown.length}…</SmallButton>
            ))}
        </div>
        {list && !list.length && <p className="text-[12px] text-ink-faint">Nothing archived yet.</p>}
        {shown.slice(0, 200).map((t) => (
          <div key={t.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-[12px]">
            <span className="min-w-0 flex-1 text-ink">{t.title}</span>
            <span className="font-mono text-[10px] text-ink-faint">{t.repo.split("/")[1] ?? t.repo} · {t.status} · archived {new Date(t.archivedAt).toLocaleDateString()}</span>
            <SmallButton disabled={!!busy} onClick={() => run(`rest-${t.id}`, { action: "restore", ids: [t.id] }, () => "Restored to Work.")}>
              Restore
            </SmallButton>
            {ask === t.id ? (
              <SmallButton disabled={!!busy} onClick={() => { setAsk(null); run(`del-${t.id}`, { action: "delete", ids: [t.id] }, () => "Deleted for good."); }}>
                Sure?
              </SmallButton>
            ) : (
              <SmallButton onClick={() => setAsk(t.id)}>Delete</SmallButton>
            )}
          </div>
        ))}
        {shown.length > 200 && <p className="font-mono text-[10px] text-ink-faint">+ {shown.length - 200} more: search to narrow it</p>}
      </div>
    </Panel>
  );
}

function ByProject({ tasks, places, allPlaces, act, busy }: { tasks: RepoTask[]; places: Record<string, Place[]>; allPlaces: Place[]; act: Act; busy: string | null }) {
  const [open, setOpen] = useState<string | null>(null);
  const groups = [...new Set(tasks.map((t) => t.repo))].map((repo) => ({ repo, list: tasks.filter((t) => t.repo === repo) }));
  groups.sort((a, b) => b.list.filter(isLive).length - a.list.filter(isLive).length);
  return (
    <Panel title="By project">
      <div className="flex flex-col gap-2 p-4">
        {groups.map(({ repo, list }) => {
          const o = list.filter(isLive);
          const c = counts(list);
          const where = places[repo.toLowerCase()] ?? [];
          return (
            <div key={repo} className="rounded-xl border border-line">
              <button type="button" onClick={() => setOpen(open === repo ? null : repo)} className="flex w-full cursor-pointer flex-wrap items-center gap-3 px-3 py-2 text-left">
                <span className="text-[13px] font-semibold text-ink">{repo}</span>
                <span className="font-mono text-[10px] text-ink-dim">
                  {c.open} open{c.optional ? ` · ${c.optional} when you like` : ""} · yours {c.me} · fleet {c.fleet} · in progress {o.filter((t) => t.status === "doing").length} · review {o.filter((t) => t.status === "review").length} · done {list.filter((t) => t.status === "done").length}
                </span>
                <span className="flex-1" />
                <span className="font-mono text-[10px] text-ink-faint">{where.length ? `in the fleet: ${[...new Set(where.map((p) => p.hostLabel))].join(", ")}` : "no machine has its folder"}</span>
              </button>
              {open === repo && (
                <div className="grid gap-2 border-t border-line p-3 lg:grid-cols-2">
                  {list
                    .sort((a, b) => COLUMNS.findIndex((c) => c.status === a.status) - COLUMNS.findIndex((c) => c.status === b.status) || a.priority - b.priority)
                    .map((t) => (
                      <TaskCard key={t.id} t={t} places={t.origin ? allPlaces : where} act={act} busy={busy} showStatus area={t.area ?? undefined} />
                    ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

function TaskCard({ t, places, act, busy, showStatus, area }: { t: RepoTask; places: Place[]; act: Act; busy: string | null; showStatus?: boolean; area?: string }) {
  const lu = t.origin?.kind === "levelup";
  const waiting = awaitsYes(t);
  const [more, setMore] = useState(false);
  const [notes, setNotes] = useState(t.notes ?? "");
  const [askDel, setAskDel] = useState(false);
  const fleet = t.assignee.kind === "machine" || t.assignee.kind === "teammate";
  const value = assigneeValue(t.assignee, places);
  const setAssignee = (v: string) => {
    let a: Assignee = { kind: "none" };
    if (v === "me") a = { kind: "me" };
    else if (v.startsWith("place:")) {
      const p = places.find((x) => x.key === v.slice(6));
      if (!p) return;
      a = p.kind === "teammate" ? { kind: "teammate", id: p.teammateId!, name: p.label.replace(/ \(teammate\)$/, "") } : { kind: "machine", host: p.host, hostLabel: p.hostLabel, tool: p.tool!, agent: p.agent, agentLabel: p.agentLabel, ...(p.bot ? { bot: p.bot } : {}), folder: p.folder };
    }
    void act(`a-${t.id}`, { action: "update", id: t.id, assignee: a }, () => `Assigned to ${assigneeText(a)}.`);
  };
  const status = (s: TaskStatus, label: string) => void act(`s-${t.id}`, { action: "update", id: t.id, status: s }, () => label);
  const place = places.find((p) => `place:${p.key}` === value);
  // a document's row is a name, a tag, and why and how; anything else is all name
  const step = t.source.kind === "doc" ? splitStep(t.full ?? t.title) : { name: t.title };
  return (
    <div className={`flex min-w-0 flex-col gap-1.5 rounded-lg border border-line p-2.5 ${more ? "col-span-full" : ""}`}>
      <div className="flex items-start gap-2">
        <span className="mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: PRIORITY_COLOR[t.priority] }} title={t.priority === 1 ? "do soon" : t.priority === 2 ? "this week" : "when you can"} />
        <div className="min-w-0 flex-1 text-[12px] leading-5 text-ink">
          {/* the whole text is a press away: a board of paragraphs can't be looked over */}
          <p className={more ? undefined : "line-clamp-2"}>
          <span className={step.detail ? "font-semibold" : undefined}>{step.name}</span>
          {step.tag && (
            <span className="ml-1.5 rounded border border-line px-1 py-px font-mono text-[9px]" style={{ color: step.tag === "decision" ? ACCENTS.magenta.base : ACCENTS.cyan.base }}>
              {step.tag === "decision" ? "your decision" : "optional"}
            </span>
          )}
          </p>
          {step.detail && !more && <p className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-ink-dim">{step.detail}</p>}
          {more &&
            step.detail?.split(" — ").map((d, i) => (
              <p key={i} className="mt-0.5 text-[11px] leading-4 text-ink-dim">
                {d}
              </p>
            ))}
        </div>
      </div>
      <p className={`font-mono text-[10px] leading-4 text-ink-faint ${more ? "" : "truncate"}`}>
        {area && <span style={{ color: ACCENTS.cyan.base }}>{t.area ?? area} · </span>}
        {!lu && (
          <>
            <span style={{ color: ACCENTS.violet.base }}>{t.repo.replace(/^igrant9679\//, "")}</span> ·{" "}
          </>
        )}
        {t.source.url ? (
          <a href={t.source.url} target="_blank" rel="noreferrer" className="hover:underline">
            {t.source.label}
          </a>
        ) : (
          t.source.label
        )}
        {showStatus ? ` · ${COLUMNS.find((c) => c.status === t.status)?.label ?? t.status}` : ""}
        {t.status === "done" && t.closedBy === "source" ? (
          <span> · closed by itself: its source stopped listing it</span>
        ) : (
          t.goneFromSource && t.status !== "done" && t.status !== "dismissed" && <span style={{ color: ACCENTS.amber.base }}> · no longer in its source{t.kept ? " (kept open by you)" : ": done there?"}</span>
        )}
        {lu && t.when && t.status === "todo" && <span> · starts {t.when}</span>}
      </p>
      {waiting && (
        <div className="flex flex-wrap items-center gap-2 rounded-md px-2 py-1.5" style={{ background: "color-mix(in srgb, var(--ac-amber) 8%, transparent)" }}>
          <span className="flex-1 text-[11px]" style={{ color: ACCENTS.amber.base }}>
            Waiting for your approval (here or in LevelUp){t.luProposed ? `: ${t.luProposed}${t.assignee.kind === "machine" && t.assignee.folder === "~" ? " in the home folder" : ""}, ${t.access === "edit" ? "may change files" : "answer only"}` : ""}. Change who does it below before approving if you like.
          </span>
          <SmallButton accent onClick={() => void act(`ap-${t.id}`, { action: "approve", id: t.id }, () => "Approved: it starts within a minute (or on its day).")} disabled={busy === `ap-${t.id}`}>
            Approve
          </SmallButton>
        </div>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-1.5">
        <select value={value} onChange={(e) => setAssignee(e.target.value)} disabled={t.status === "doing"} aria-label="Who does it" className="w-[124px] min-w-0 rounded-md sm:w-auto sm:max-w-[230px] border border-line bg-transparent px-1.5 py-0.5 font-mono text-[10px] text-ink">
          <option value="none" style={{ background: "var(--color-panel)" }}>Nobody yet</option>
          <option value="me" style={{ background: "var(--color-panel)" }}>You</option>
          {value === "custom" && <option value="custom" style={{ background: "var(--color-panel)" }}>{assigneeText(t.assignee)}</option>}
          {places.map((p) => (
            <option key={p.key} value={`place:${p.key}`} style={{ background: "var(--color-panel)" }}>
              {p.label}
            </option>
          ))}
        </select>
        {fleet && (
          <select value={t.access} onChange={(e) => void act(`x-${t.id}`, { action: "update", id: t.id, access: e.target.value }, () => "Saved.")} disabled={t.status === "doing"} aria-label="What it may do" className="rounded-md border border-line bg-transparent px-1.5 py-0.5 font-mono text-[10px] text-ink">
            <option value="answer" style={{ background: "var(--color-panel)" }}>answer only</option>
            <option value="edit" disabled={place ? !place.edit : false} style={{ background: "var(--color-panel)" }}>
              may edit files{place && !place.edit ? " (not allowed there)" : ""}
            </option>
          </select>
        )}
        {t.assignedBy && t.assignedBy !== "you" && <span className="hidden font-mono text-[9px] text-ink-faint sm:inline" title={t.assignReason}>{t.assignedBy === "smart" ? "Claude's pick" : "auto"}</span>}
        <span className="flex-1" />
        {fleet && !lu && ["inbox", "todo", "review"].includes(t.status) && (
          <SmallButton accent onClick={() => void act(`st-${t.id}`, { action: "start", id: t.id }, () => `Started with ${assigneeText(t.assignee)}.`)} disabled={busy === `st-${t.id}`} title={`Send it to ${assigneeText(t.assignee)} with its context`}>
            {t.status === "review" ? "Again" : "Start"}
          </SmallButton>
        )}
        {t.status === "doing" && (
          <span className="flex items-center gap-1 font-mono text-[10px]" title={assigneeText(t.assignee)} style={{ color: ACCENTS.amber.base }}>
            <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full" style={{ background: ACCENTS.amber.base }} /> on it{t.job ? ` · ${ago(t.job.startedAt)}` : ""}
          </span>
        )}
        {!isLive(t) && t.status !== "done" && t.status !== "dismissed" && (
          <SmallButton onClick={() => void act(`k-${t.id}`, { action: "update", id: t.id, keep: true }, () => "Kept: it stays open until you close it.")} title="Its source no longer lists it, but it is still needed">
            Keep
          </SmallButton>
        )}
        {t.status !== "done" && t.status !== "doing" && (
          <SmallButton onClick={() => status("done", "Marked done.")} title="Mark done">
            Done
          </SmallButton>
        )}
        {lu ? null : t.status === "done" || t.status === "dismissed" ? (
          <SmallButton onClick={() => status("todo", "Back in To do.")} title="Reopen">
            Reopen
          </SmallButton>
        ) : t.status !== "doing" ? (
          <SmallButton onClick={() => status("dismissed", "Dismissed (it won't come back while its source is unchanged).")} title="Not a real task, or not for now">
            ✕
          </SmallButton>
        ) : null}
        {(t.status === "done" || t.status === "dismissed") && (
          <>
            <SmallButton onClick={() => void act(`arch-${t.id}`, { action: "archive", ids: [t.id] }, () => "Archived.")} title="Out of Work into the archive; restore any time">
              Archive
            </SmallButton>
            {askDel ? (
              <SmallButton onClick={() => { setAskDel(false); void act(`del-${t.id}`, { action: "delete", ids: [t.id] }, () => "Deleted for good."); }} title="Click again to delete for good">
                Sure?
              </SmallButton>
            ) : (
              <SmallButton onClick={() => setAskDel(true)} title="Delete for good (asks once more)">
                Delete
              </SmallButton>
            )}
          </>
        )}
        <button type="button" onClick={() => setMore(!more)} aria-expanded={more} className="cursor-pointer font-mono text-[10px] text-ink-faint underline">
          {more ? "less" : "more"}
        </button>
      </div>
      {t.result && (t.status === "review" || more) && (
        <div className="rounded-md px-2 py-1.5" style={{ background: "color-mix(in srgb, var(--ac-magenta) 6%, transparent)" }}>
          {t.result.error ? (
            <p className="text-[11px]" style={{ color: ACCENTS.rose.base }}>
              Didn&apos;t finish: {t.result.error}
            </p>
          ) : (
            <div className="max-h-56 overflow-y-auto text-[11.5px]">
              <Markdown>{t.result.text || "(no text reply)"}</Markdown>
            </div>
          )}
          {t.result.key && (
            <a href={sessionHref(t.result.key)} className="font-mono text-[10px] underline" style={{ color: ACCENTS.magenta.base }}>
              open the session
            </a>
          )}
        </div>
      )}
      {more && (
        <div className="flex flex-col gap-1.5">
          {t.assignReason && <p className="font-mono text-[10px] text-ink-faint">why: {t.assignReason}</p>}
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={() => notes !== (t.notes ?? "") && void act(`n-${t.id}`, { action: "update", id: t.id, notes }, () => "Notes saved.")}
            rows={2}
            placeholder="Your notes (sent along when you Start it)"
            aria-label="Notes"
            className="w-full resize-y rounded-md border border-line bg-transparent px-2 py-1 text-[11px] text-ink outline-none"
          />
          <div className="flex flex-col">
            {[...t.history].reverse().slice(0, 8).map((h, i) => (
              <p key={i} className="font-mono text-[9px] text-ink-faint">
                {ago(h.at)} ago · {h.what}
              </p>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

type LuView = NonNullable<View["levelup"]>;
type FolderPlace = { host: string; hostLabel: string; folder: string; tool: string; agent?: string; agentLabel?: string };

/** LevelUp (rule 46): the connection, and the areas (client / personal) work is filed under. */
function LevelupPanel({ lu, places, act, busy, note }: { lu: LuView; places: Record<string, Place[]>; act: Act; busy: string | null; note?: { text: string; bad?: boolean } | null }) {
  const [url, setUrl] = useState(lu.url ?? "https://levelupnow.tools");
  const [key, setKey] = useState("");
  const [open, setOpen] = useState(false);
  const [clients, setClients] = useState(lu.areas.clients.join(", "));
  const st = lu.status;
  const machines = useMemo(() => {
    const m = new Map<string, Place>();
    for (const list of Object.values(places)) for (const p of list) if (p.kind === "machine" && !m.has(p.key)) m.set(p.key, p);
    return [...m.values()].sort((a, b) => a.label.localeCompare(b.label) || a.folder.localeCompare(b.folder));
  }, [places]);
  const folderValue = (f?: FolderPlace) => (f ? (machines.find((p) => p.host === f.host && p.folder === f.folder && (p.tool ?? "") === f.tool && (p.agent ?? "") === (f.agent ?? ""))?.key ?? "custom") : "");
  const repos = Object.keys(lu.repoAreas).sort();
  return (
      <div className="flex flex-col gap-3 p-4">
        <p className="text-[11px] leading-4 text-ink-faint">
          Hand tasks and projects to the fleet from LevelUp, your planning app. <Product />{" "}checks LevelUp every minute (it never accepts connections), proposes who does each one and where, and starts it only after you approve, in LevelUp or here. What is waiting on you here is listed in LevelUp&apos;s Fleet panel.
        </p>
        {lu.connected ? (
          <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-ink-dim">
            <span>{lu.url}</span>
            {st && (
              <span style={{ color: st.ok ? undefined : ACCENTS.rose.base }}>
                {st.ok ? `checked ${ago(st.at)} ago · ${st.open ?? 0} open hand-off${st.open === 1 ? "" : "s"}${st.outboxCount != null ? ` · told LevelUp about ${st.outboxCount} waiting on you` : ""}${st.overviewAt ? ` · Overview sent ${ago(st.overviewAt)} ago` : ""}${st.overviewError ? ` · Overview not sent: ${st.overviewError}` : ""}` : `last try ${ago(st.at)} ago: ${st.error}`}
              </span>
            )}
            <span className="flex-1" />
            <SmallButton onClick={() => void act("lu-sync", { action: "levelup-sync" }, () => "Checked LevelUp.")} disabled={!!busy}>
              {busy === "lu-sync" ? "Checking…" : "Check now"}
            </SmallButton>
            <SmallButton onClick={() => setOpen(!open)}>{open ? "Hide areas" : "Areas"}</SmallButton>
            <RemoveButton words verb="Disconnect" ask="Forget the key?" what="LevelUp" disabled={!!busy} onRemove={() => act("lu-off", { action: "levelup-disconnect" }, () => "Disconnected from LevelUp. Make a new key there to connect again.")} title="Forget the key on this machine" />
          </div>
        ) : (
          <>
          <FrontNote>Connecting LevelUp takes its key, so do it on one of your machines (Work, LevelUp).</FrontNote>
          <div className="machine-only flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-0.5 font-mono text-[10px] text-ink-dim">
              LevelUp address
              <input value={url} onChange={(e) => setUrl(e.target.value)} className="w-64 rounded-md border border-line bg-transparent px-2 py-1 text-[11px] text-ink outline-none" />
            </label>
            <label className="flex flex-col gap-0.5 font-mono text-[10px] text-ink-dim">
              Key (LevelUp → Fleet → Make a key)
              <input type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" placeholder="luf_…" className="w-72 rounded-md border border-line bg-transparent px-2 py-1 text-[11px] text-ink outline-none" />
            </label>
            <SmallButton accent onClick={() => void act("lu-on", { action: "levelup-connect", url, key }, () => "Connected to LevelUp.").then(() => setKey(""))} disabled={!!busy || !key}>
              {busy === "lu-on" ? "Connecting…" : "Connect"}
            </SmallButton>
            <span className="font-mono text-[9px] text-ink-faint">Connect on the machine whose Work page you use; the key stays on this machine.</span>
          </div>
          </>
        )}
        {open && (
          <div className="flex flex-col gap-3 rounded-lg border border-line p-3">
            <div>
              <p className="text-[12px] font-semibold text-ink">Areas</p>
              <p className="text-[11px] text-ink-faint">Client work (LSI Media, CommunityForce, MeYouSocial, and any you add) and Personal. LevelUp hand-offs carry their area; repositories get one here.</p>
            </div>
            <label className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-ink-dim">
              more clients
              <input value={clients} onChange={(e) => setClients(e.target.value)} onBlur={() => clients !== lu.areas.clients.join(", ") && void act("lu-cl", { action: "area-clients", clients: clients.split(",") }, () => "Saved.")} placeholder="comma separated" className="w-72 rounded-md border border-line bg-transparent px-2 py-1 text-[11px] text-ink outline-none" />
            </label>
            <div className="flex flex-col gap-1">
              <p className="font-mono text-[10px] text-ink-dim">Work folder per area: where a hand-off that names no repository runs, and may change files once approved. Without one it answers in writing only.</p>
              {lu.areas.names.map((n) => (
                <label key={n} className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-ink">
                  <span className="w-32">{n}</span>
                  <select
                    value={folderValue(lu.areas.folders[n])}
                    onChange={(e) => {
                      const p = machines.find((x) => x.key === e.target.value);
                      void act(`lu-f-${n}`, { action: "area-folder", area: n, place: p ? { host: p.host, hostLabel: p.hostLabel, folder: p.folder, tool: p.tool, agent: p.agent, agentLabel: p.agentLabel } : null }, () => (p ? `${n}: ${p.label} in ${p.folder}.` : `${n}: no work folder (answers only).`));
                    }}
                    aria-label={`Work folder for ${n}`}
                    className="max-w-[420px] rounded-md border border-line bg-transparent px-1.5 py-0.5 font-mono text-[10px] text-ink"
                  >
                    <option value="" style={{ background: "var(--color-panel)" }}>none: answer in writing</option>
                    {folderValue(lu.areas.folders[n]) === "custom" && (
                      <option value="custom" style={{ background: "var(--color-panel)" }}>
                        {lu.areas.folders[n].hostLabel} · {lu.areas.folders[n].folder}
                      </option>
                    )}
                    {machines.map((p) => (
                      <option key={p.key} value={p.key} style={{ background: "var(--color-panel)" }}>
                        {p.label} · {p.folder}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            {/* what the last change here did, next to where it was made (it used to show only at the top of Work) */}
            {note && <p role="status" className={`font-mono text-[11px] ${note.bad ? "text-neon-rose" : "text-ink"}`}>{note.text}</p>}
            {repos.length > 0 && (
              <details>
                <summary className="cursor-pointer font-mono text-[10px] text-ink-dim">
                  Repositories by area ({repos.filter((r) => lu.repoAreas[r]).length} of {repos.length} have one)
                </summary>
                <div className="mt-2 grid gap-1 md:grid-cols-2">
                  {repos.map((r) => (
                    <label key={r} className="flex items-center gap-2 font-mono text-[10px] text-ink">
                      <span className="min-w-0 flex-1 truncate">{r}</span>
                      <select value={lu.repoAreas[r] ?? ""} onChange={(e) => void act(`lu-r-${r}`, { action: "area-repo", repo: r, area: e.target.value || null }, () => `${r}: ${e.target.value || "no area"}.`)} aria-label={`Area for ${r}`} className="rounded-md border border-line bg-transparent px-1.5 py-0.5 font-mono text-[10px] text-ink">
                        <option value="" style={{ background: "var(--color-panel)" }}>no area</option>
                        {lu.areas.names.map((n) => (
                          <option key={n} value={n} style={{ background: "var(--color-panel)" }}>
                            {n}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </details>
            )}
          </div>
        )}
      </div>
  );
}

function LevelupState({ lu }: { lu: LuView }) {
  const st = lu.status;
  const bad = lu.connected && st?.ok === false;
  return <span style={{ color: !lu.connected ? undefined : bad ? ACCENTS.rose.base : ACCENTS.lime.base }}>{!lu.connected ? "not connected" : bad ? "can't reach LevelUp" : st?.open ? `connected · ${counted(st.open, "open hand-off")}` : "connected"}</span>;
}

/** Where Work lives (rule 48), and moving it to another machine. */
function HomeBar({ home, act, busy }: { home: View["home"] | null; act: Act; busy: string | null }) {
  const [machines, setMachines] = useState<{ host: string; label: string; online: boolean }[]>([]);
  const [pick, setPick] = useState("");
  useEffect(() => {
    fetch("/api/cluster")
      .then((r) => r.json())
      .then((j) => setMachines((j.nodes ?? []).map((n: { host: string; label?: string; online?: boolean }) => ({ host: n.host, label: n.label ?? n.host, online: !!n.online }))))
      .catch(() => {});
  }, []);
  const canMove = !home || home.here;
  return (
    <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-ink-dim">
      <span style={{ color: home?.unreachable ? ACCENTS.rose.base : undefined }}>
        {!home ? "Work is kept on each machine separately (no Work home chosen)." : home.here ? `This machine (${home.label}) is the Work home: Work is kept and run here for the whole fleet.` : home.unreachable ? `Work lives on ${home.label}, which can't be reached right now.` : `Work lives on ${home.label}; you're seeing its list over the LAN, and every button acts there.`}
      </span>
      {canMove && (
        <>
          <span className="flex-1" />
          <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Move Work to" className="rounded-md border border-line bg-transparent px-1.5 py-0.5 font-mono text-[10px] text-ink">
            <option value="" style={{ background: "var(--color-panel)" }}>{home ? "move Work to…" : "keep Work on one machine…"}</option>
            {machines.filter((m) => m.host !== home?.host).map((m) => (
              <option key={m.host} value={m.host} disabled={!m.online} style={{ background: "var(--color-panel)" }}>
                {m.label}{m.online ? "" : " (offline)"}
              </option>
            ))}
          </select>
          <SmallButton onClick={() => pick && void act("home", { action: "move-home", host: pick }, (r) => `Work now lives on ${r.home}.${(r.moved as { written?: string[] })?.written?.length ? ` Moved: ${(r.moved as { written: string[] }).written.join(", ")}.` : ""}`)} disabled={!pick || !!busy}>
            {busy === "home" ? "Moving…" : "Move"}
          </SmallButton>
        </>
      )}
    </div>
  );
}
