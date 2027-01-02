"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { ACCENTS, type Accent } from "@/lib/accents";
import type { BoardTask, BoardStatus } from "@/lib/tasks";
import { counted } from "@/lib/countWords";
import { agoWords } from "@/lib/fleetSaysRules";
import Panel from "./ui/Panel";
import FewFirst from "./ui/FewFirst";
import { InFolds } from "./ui/folds";
import { askFor, untilAnswered } from "@/lib/askFor";
import RemoveButton from "./ui/RemoveButton";
import { celebrate } from "./ui/Celebration";
import OrchestratorPanel from "./OrchestratorPanel";
import { IconPlus } from "./icons";
import { useMission } from "./store";
import { shownSchedules, type SchedulesAnswer } from "@/lib/scheduleRules";

/** Scope the panel accent (top edge, title tick, hover glow) to one color. */
const accentVar = (a: Accent): CSSProperties => ({ "--page-accent": ACCENTS[a].base }) as CSSProperties;

const LANES: { status: BoardStatus; label: string; accent: Accent; empty: string }[] = [
  { status: "pending", label: "Pending", accent: "amber", empty: "Nothing to do. Add a task above, or give a goal to the Orchestrator below." },
  { status: "in_progress", label: "In Progress", accent: "cyan", empty: "Nothing started." },
  { status: "done", label: "Done", accent: "lime", empty: "Nothing done yet." },
];

/** the next step of a task, and the way back, in words */
const NEXT: Record<BoardStatus, { to: BoardStatus; say: string } | null> = { pending: { to: "in_progress", say: "Start" }, in_progress: { to: "done", say: "Done" }, done: null };
const PREV: Record<BoardStatus, { to: BoardStatus; say: string } | null> = { pending: null, in_progress: { to: "pending", say: "Not started" }, done: { to: "in_progress", say: "Open again" } };

interface ScheduleLite {
  id: string;
  title: string;
  enabled: boolean;
  nextRun: number;
}

/** What stands under a task in the note, without the signs it is written with. */
const underWords = (lines: string[]) => lines.map((l) => l.replace(/^\s*(?:[-*+]\s+)?(?:\[([ xX])\]\s*)?/, (_, x?: string) => (x === undefined ? (/^\s*[-*+]\s/.test(l) ? "· " : "") : x === " " ? "○ " : "✓ "))).join("\n");

/** /tasks: the to-do board. What there is to do stands first (rule 357); the Orchestrator and the schedules are a line each below it. */
export default function TasksSection() {
  const { addEvent } = useMission();
  const [tasks, setTasks] = useState<BoardTask[] | null>(null);
  const [schedules, setSchedules] = useState<ScheduleLite[]>([]);
  const [title, setTitle] = useState("");
  const [why, setWhy] = useState(""); // what the board said when a change, or the look at it, didn't work
  const [now, setNow] = useState(0);
  const [dragOver, setDragOver] = useState<BoardStatus | null>(null);

  const load = useCallback(async () => {
    const { data } = await askFor<{ tasks: BoardTask[] }>("/api/tasks");
    if (data) {
      setTasks(data.tasks ?? []);
      setNow(Date.now());
    }
    return !!data;
  }, []);
  const change = useCallback(async (url: string, method: string, body?: object) => {
    const { why } = await askFor(url, { method, ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
    setWhy(why ?? "");
    return !why;
  }, []);

  useEffect(() => {
    const stop = untilAnswered(load);
    const t = setInterval(load, 10_000);
    fetch("/api/schedules")
      .then((r) => r.json())
      // the schedules that run: the master's when this machine isn't it (rule 91)
      .then((j: SchedulesAnswer<ScheduleLite>) => setSchedules(shownSchedules(j).list))
      .catch(() => {});
    return () => {
      stop();
      clearInterval(t);
    };
  }, [load]);

  const add = async () => {
    const t = title.trim();
    if (!t) return;
    if (!(await change("/api/tasks", "POST", { title: t }))) return; // the words stay in the box
    setTitle("");
    addEvent("TASKS", `Task added: ${t.slice(0, 60)}`, "amber");
    void load();
  };

  const move = async (task: BoardTask, status: BoardStatus) => {
    setTasks((prev) => (prev ?? []).map((x) => (x.id === task.id ? { ...x, status, updatedAt: Date.now() } : x)));
    const ok = await change("/api/tasks", "PATCH", { id: task.id, status });
    if (ok && status === "done") {
      addEvent("TASKS", `Task done: ${task.title.slice(0, 60)}`, "lime");
      celebrate("lime");
    }
    void load();
  };

  const dropOn = (status: BoardStatus) => (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(null);
    const id = e.dataTransfer.getData("text/plain");
    const task = tasks?.find((t) => t.id === id);
    if (task && task.status !== status) void move(task, status);
  };

  const remove = async (task: BoardTask) => {
    setTasks((prev) => (prev ?? []).filter((x) => x.id !== task.id));
    await change(`/api/tasks?id=${encodeURIComponent(task.id)}`, "DELETE");
    void load();
  };

  const on = schedules.filter((s) => s.enabled).length;
  const nextRun = useMemo(() => {
    const coming = schedules.filter((s) => s.enabled && s.nextRun > now);
    return coming.length ? coming.reduce((a, b) => (a.nextRun < b.nextRun ? a : b)) : null;
  }, [schedules, now]);

  const card = (task: BoardTask, accent: Accent) => {
    const lc = ACCENTS[accent];
    const back = PREV[task.status];
    const next = NEXT[task.status];
    return (
      <div
        key={task.id}
        draggable
        onDragStart={(e) => e.dataTransfer.setData("text/plain", task.id)}
        onDragEnd={() => setDragOver(null)}
        className="group cursor-grab rounded-xl border border-line px-3 py-2 transition-[transform,border-color] hover:-translate-y-0.5 hover:border-line-bright active:cursor-grabbing"
        style={{ borderLeft: `3px solid ${lc.base}`, background: `radial-gradient(140px 60px at 0% 0%, ${lc.soft}, transparent 75%)` }}
      >
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 text-[13.5px] leading-5 text-ink [overflow-wrap:anywhere]">{task.title}</p>
          <RemoveButton what={`the task “${task.title}”${task.under ? " and the lines under it" : ""}`} onRemove={() => remove(task)} size={12} />
        </div>
        {task.under && <p className="whitespace-pre-line pt-0.5 text-[12px] leading-5 text-ink-dim [overflow-wrap:anywhere]">{underWords(task.under)}</p>}
        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="text-[11px] text-ink-faint">{agoWords(task.updatedAt, now)}</span>
          <span className="flex gap-1.5">
            {[back, next].map(
              (step, i) =>
                step && (
                  <button key={step.to} type="button" onClick={() => move(task, step.to)} className={`small-btn cursor-pointer rounded-md border border-line px-2 py-0.5 font-mono text-[10px] transition-colors hover:bg-white/[0.06] ${i ? "font-semibold text-ink" : "uncovered text-ink-faint"}`}>
                    {step.say}
                  </button>
                ),
            )}
          </span>
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) void add();
          }}
          placeholder="Add a task…"
          aria-label="New task title"
          className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-panel-2 px-3 text-[13px] text-ink outline-none placeholder:text-ink-faint focus:border-line-bright sm:max-w-md"
        />
        <button type="button" onClick={() => void add()} disabled={!title.trim()} className="flex h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-4 text-[13px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40" style={{ background: "var(--ac-violet)" }}>
          <IconPlus width={15} height={15} /> Add
        </button>
      </div>
      {why && (
        <p role="alert" className="text-[12.5px] text-neon-rose">
          {why}
        </p>
      )}

      {!tasks ? (
        <p className="py-6 text-[13px] text-ink-faint">Looking…</p>
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-3">
          {LANES.map((lane, i) => {
            const own = tasks.filter((t) => t.status === lane.status).sort((a, b) => (lane.status === "done" ? b.updatedAt - a.updatedAt : 0));
            const lc = ACCENTS[lane.accent];
            return (
              <div key={lane.status} style={accentVar(lane.accent)}>
                <Panel
                  title={lane.label}
                  right={
                    <span className="rounded-full px-2 py-0.5 font-mono text-[10px] font-bold" style={{ background: lc.soft, color: lc.base }}>
                      {own.length}
                    </span>
                  }
                  delay={i * 0.04}
                >
                  <div
                    className="flex flex-col gap-2 rounded-b-[inherit] p-3 transition-colors xl:min-h-24"
                    style={dragOver === lane.status ? { background: lc.soft } : undefined}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (dragOver !== lane.status) setDragOver(lane.status);
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(null);
                    }}
                    onDrop={dropOn(lane.status)}
                  >
                    {!own.length && <p className="px-1 py-1 text-[12.5px] leading-5 text-ink-faint">{dragOver === lane.status ? "Drop it here" : lane.empty}</p>}
                    {lane.status === "done" ? <FewFirst of={own} few={4} step={20} draw={(t) => card(t, lane.accent)} /> : own.map((t) => card(t, lane.accent))}
                  </div>
                </Panel>
              </div>
            );
          })}
        </div>
      )}

      <InFolds.Provider value>
        <OrchestratorPanel />
      </InFolds.Provider>

      {on > 0 && (
        <p className="px-1 text-[12.5px] leading-5 text-ink-faint">
          {counted(on, "schedule")} {on === 1 ? "runs" : "run"} by {on === 1 ? "itself" : "themselves"}
          {nextRun && now > 0 && `, next “${nextRun.title}” ${inWords(nextRun.nextRun - now)}`}.{" "}
          <Link href="/schedule" className="underline hover:text-ink">
            See the schedule
          </Link>
        </p>
      )}
    </div>
  );
}

/** "in 40 min", "in 3 h", "in 2 days" */
function inWords(ms: number): string {
  if (ms < 90 * 60_000) return `in ${Math.max(1, Math.round(ms / 60_000))} min`;
  if (ms < 36 * 3_600_000) return `in ${Math.round(ms / 3_600_000)} h`;
  return `in ${counted(Math.round(ms / 86_400_000), "day")}`;
}
