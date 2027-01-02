"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { ACCENTS, type Accent } from "@/lib/accents";
import type { Mission, MissionStrategy } from "@/lib/missions";
import type { Schedule, Frequency, Delivery } from "@/lib/schedules";
import Panel from "./ui/Panel";
import NumberTicker from "./ui/NumberTicker";
import GlowTile from "./ui/GlowTile";
import EmptyState from "./ui/EmptyState";
import { celebrate } from "./ui/Celebration";
import Avatar, { type AvatarKind } from "./Avatar";
import MicButton, { type MicState } from "./MicButton";
import MissionLog from "./MissionLog";
import WatchersPanel from "./WatchersPanel";
import { useMission } from "./store";
import { useAgain } from "./hub/useAgain";
import { useParts } from "./hub/useParts";
import { missionsOf, type MissionsAnswer } from "@/lib/liveListRules";
import { IconRocket } from "./icons";
import Link from "next/link";
import { nextSays, otherClock, whenWords } from "@/lib/scheduleChangeRules";
import { lastRunFailed, lastRunText, shownAgain, shownSchedules, type SchedulesAnswer, type ShownSchedules } from "@/lib/scheduleRules";
import RemoveButton from "./ui/RemoveButton";

interface Candidate {
  id: string;
  name: string;
  accent: Accent;
  kind?: AvatarKind;
  online: boolean;
}

const STRATEGIES: { id: MissionStrategy; label: string; hint: string }[] = [
  { id: "moa", label: "Mixture of Agents", hint: "all agents answer in parallel, a synthesizer merges the best of each" },
  { id: "debate", label: "Debate", hint: "agents argue two rounds — openings then rebuttals — and a judge rules" },
  { id: "pipeline", label: "Pipeline", hint: "agents run in sequence, each improving the previous output" },
  { id: "single", label: "Single", hint: "one agent handles the task" },
];

const SCHED_BTN = "cursor-pointer rounded-lg border border-line px-2.5 py-1 text-[11px] text-ink-dim transition-colors hover:bg-white/[0.06] hover:text-ink";

export default function MissionsSection() {
  const { system, agents, registry, addEvent } = useMission();
  const [missions, setMissions] = useState<Mission[]>([]);
  const [prompt, setPrompt] = useState("");
  const [strategy, setStrategy] = useState<MissionStrategy>("moa");
  const [selected, setSelected] = useState<string[]>([]);
  const [chosenSynth, setSynthesizer] = useState("");
  const [launching, setLaunching] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [mic, setMic] = useState<MicState>({ listening: false, interim: "" });

  // scheduling
  const [mode, setMode] = useState<"now" | "schedule">("now");
  const [freq, setFreq] = useState<Frequency>("daily");
  const [time, setTime] = useState("09:00");
  const [weekday, setWeekday] = useState(1);
  const [deliver, setDeliver] = useState<Delivery>("telegram");
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  // schedules run on the master: on any other machine this is the master's list, and changes go there (rule 91)
  const [schedOn, setSchedOn] = useState<{ host: string; label: string } | null>(null);
  const [schedNote, setSchedNote] = useState<string | null>(null);
  /** whose time theirs is, when it isn't the reader's own (rule 359) */
  const [schedClock, setSchedClock] = useState<string | null>(null);
  const lastShown = useRef<ShownSchedules<Schedule> | null>(null);

  const pollSchedules = useCallback(async () => {
    try {
      const res = await fetch("/api/schedules");
      if (res.ok) {
        const answer = shownSchedules((await res.json()) as SchedulesAnswer<Schedule>);
        const v = (lastShown.current = lastShown.current ? shownAgain(lastShown.current, answer) : answer);
        setSchedClock(otherClock(v.zone, Date.now()));
        setSchedules(v.list);
        setSchedOn(v.on);
        setSchedNote(v.note);
      }
    } catch {
      /* server restarting */
    }
  }, []);
  useEffect(() => {
    pollSchedules();
    const iv = setInterval(pollSchedules, 15_000);
    return () => clearInterval(iv);
  }, [pollSchedules]);

  const candidates: Candidate[] = useMemo(
    () => [
      { id: "auto", name: "Auto", accent: "cyan", kind: undefined, online: true },
      { id: "claude", name: "Claude", accent: "violet", kind: "claude" as AvatarKind, online: Boolean(system?.claudeVersion) },
      ...agents.map((a) => ({
        id: a.id,
        name: a.name,
        accent: a.accent,
        kind: (a.id === "openclaw" || a.id === "hermes" ? a.id : undefined) as AvatarKind | undefined,
        online: a.available,
      })),
      ...registry.llms.map((l) => ({ id: l.id, name: l.name, accent: l.accent, kind: undefined, online: l.hasKey })),
    ],
    [system, agents, registry],
  );

  const candidateById = useCallback((id: string) => candidates.find((c) => c.id === id), [candidates]);

  // Who merges, until the owner picks somebody: Claude, else Auto. It used to be the first model that was known, so when the list of
  // models came before Claude's version, one that is paid per word was chosen and stayed (rules 20, 368).
  const synthesizer = chosenSynth || (candidateById("claude")?.online ? "claude" : "auto");

  // Fire a celebration when a mission we saw running lands as done.
  const prevStatuses = useRef<Map<string, string>>(new Map());
  const look = useParts<MissionsAnswer>("/api/missions", "the missions");
  const poll = useCallback(async () => {
    try {
      const a = await look();
      if (a.error) return;
      const list = missionsOf(a);
      for (const m of list) {
        if (prevStatuses.current.get(m.id) === "running" && m.status === "done") celebrate("cyan");
      }
      prevStatuses.current = new Map(list.map((m) => [m.id, m.status]));
      setMissions(list);
    } catch {
      /* server restarting */
    }
  }, [look]);

  const anyRunning = missions.some((m) => m.status === "running");
  useAgain(poll, anyRunning ? 2000 : 8000);

  const toggleAgent = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(-6)));

  const launch = async () => {
    setErr("");
    setLaunching(true);
    const payload = {
      prompt,
      strategy,
      agentIds: strategy === "single" ? selected.slice(0, 1) : selected,
      synthesizerId: strategy === "moa" || strategy === "debate" ? synthesizer : undefined,
    };
    try {
      if (mode === "schedule") {
        const res = await fetch("/api/schedules", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, freq, time, weekday: freq === "weekly" ? weekday : undefined, deliver, ...(schedOn ? { host: schedOn.host } : {}) }),
        });
        const json = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !json.ok) setErr(json.error ?? "schedule failed");
        else {
          addEvent("MISSIONS", `Schedule created${schedOn ? ` on ${schedOn.label}` : ""} — ${freq} ${freq === "hourly" ? "" : time}`, "lime");
          setPrompt("");
          pollSchedules();
        }
      } else {
        const res = await fetch("/api/missions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const json = (await res.json()) as { ok?: boolean; id?: string; error?: string };
        if (!res.ok || !json.ok) {
          setErr(json.error ?? "launch failed");
        } else {
          addEvent("MISSIONS", `Mission launched — ${strategy} with ${selected.length} agent(s)`, "cyan");
          setPrompt("");
          setExpanded(json.id ?? null);
          poll();
        }
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLaunching(false);
    }
  };

  const patchSchedule = async (body: Record<string, unknown>) => {
    try {
      const res = await fetch("/api/schedules", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, ...(schedOn ? { host: schedOn.host } : {}) }),
      });
      setErr(res.ok ? "" : (((await res.json().catch(() => ({}))) as { error?: string }).error ?? "That didn't work."));
    } catch (e) {
      setErr((e as Error).message);
    }
    pollSchedules();
    poll();
  };
  const deleteSchedule = async (id: string) => {
    try {
      const res = await fetch(`/api/schedules?id=${encodeURIComponent(id)}${schedOn ? `&host=${encodeURIComponent(schedOn.host)}` : ""}`, { method: "DELETE" });
      setErr(res.ok ? "" : (((await res.json().catch(() => ({}))) as { error?: string }).error ?? "That didn't work."));
    } catch (e) {
      setErr((e as Error).message);
    }
    pollSchedules();
  };

  const canLaunch =
    prompt.trim().length > 0 &&
    selected.length >= (strategy === "single" ? 1 : 2) &&
    (strategy !== "moa" && strategy !== "debate" ? true : Boolean(synthesizer)) &&
    !launching;

  const doneCount = missions.filter((m) => m.status === "done").length;

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_300px]">
      <div className="flex flex-col gap-4">
        {/* launcher */}
        <Panel title="New Mission">
          <div className="flex flex-col gap-3 p-4">
            <div
              className="rounded-2xl border border-line bg-panel-2 p-1.5 transition-colors focus-within:border-line-bright"
              style={mic.listening ? { borderColor: "rgba(251,113,133,0.4)" } : undefined}
            >
              <div className="flex items-end gap-1.5">
                <textarea
                  value={mic.listening && mic.interim ? `${prompt ? prompt + " " : ""}${mic.interim}` : prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  rows={3}
                  placeholder={mic.listening ? "Listening…" : "Describe the task for your agent fleet…"}
                  aria-label="Mission task"
                  className="min-h-16 flex-1 resize-none bg-transparent px-3 py-2 text-[13.5px] leading-6 text-ink outline-none placeholder:text-ink-faint"
                />
                <MicButton onFinal={(t) => setPrompt((p) => (p ? `${p.replace(/\s+$/, "")} ${t}` : t))} onState={setMic} />
              </div>
            </div>

            {/* strategy */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="panel-title">Strategy</span>
              <div className="flex overflow-hidden rounded-lg border border-line" role="radiogroup" aria-label="Strategy">
                {STRATEGIES.map((s) => (
                  <button
                    key={s.id}
                    role="radio"
                    aria-checked={strategy === s.id}
                    title={s.hint}
                    onClick={() => setStrategy(s.id)}
                    className={`cursor-pointer px-3 py-1.5 font-mono text-[10.5px] tracking-wide transition-colors ${
                      strategy === s.id ? "bg-neon-cyan/15 text-neon-cyan" : "text-ink-faint hover:bg-white/[0.04]"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <span className="text-[10.5px] text-ink-faint">{STRATEGIES.find((s) => s.id === strategy)?.hint}</span>
            </div>

            {/* agent picker */}
            <div>
              <span className="panel-title">
                {strategy === "pipeline" ? "Agents (runs in selection order)" : "Agents"}
              </span>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {candidates.map((c) => {
                  const on = selected.includes(c.id);
                  const idx = selected.indexOf(c.id);
                  const col = ACCENTS[c.accent];
                  return (
                    <button
                      key={c.id}
                      onClick={() => c.online && toggleAgent(c.id)}
                      disabled={!c.online}
                      aria-pressed={on}
                      title={c.online ? c.name : `${c.name} is offline`}
                      className="flex cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-all disabled:cursor-not-allowed disabled:opacity-30"
                      style={{
                        borderColor: on ? col.border : "var(--color-line)",
                        background: on ? col.soft : "transparent",
                        color: on ? col.base : "var(--color-ink-dim)",
                      }}
                    >
                      <Avatar kind={c.kind} name={c.name} accent={c.accent} size={20} />
                      {c.name}
                      {on && strategy === "pipeline" && (
                        <span className="rounded bg-white/10 px-1 font-mono text-[9px]">{idx + 1}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* run mode */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="panel-title">When</span>
              <div className="flex overflow-hidden rounded-lg border border-line" role="radiogroup" aria-label="Run mode">
                {(["now", "schedule"] as const).map((m) => (
                  <button
                    key={m}
                    role="radio"
                    aria-checked={mode === m}
                    onClick={() => setMode(m)}
                    className={`cursor-pointer px-3 py-1.5 font-mono text-[10.5px] tracking-wide transition-colors ${
                      mode === m ? "bg-neon-lime/15 text-neon-lime" : "text-ink-faint hover:bg-white/[0.04]"
                    }`}
                  >
                    {m === "now" ? "Run now" : "On a schedule"}
                  </button>
                ))}
              </div>
              {mode === "schedule" && (
                <>
                  <select
                    value={freq}
                    onChange={(e) => setFreq(e.target.value as Frequency)}
                    aria-label="Frequency"
                    className="cursor-pointer rounded-lg border border-line bg-panel-2 px-2 py-1.5 font-mono text-[11px] text-ink-dim outline-none"
                  >
                    <option value="hourly">Hourly</option>
                    <option value="daily">Daily</option>
                    <option value="weekdays">Weekdays (Mon–Fri)</option>
                    <option value="weekly">Weekly</option>
                  </select>
                  {freq === "weekly" && (
                    <select
                      value={weekday}
                      onChange={(e) => setWeekday(Number(e.target.value))}
                      aria-label="Weekday"
                      className="cursor-pointer rounded-lg border border-line bg-panel-2 px-2 py-1.5 font-mono text-[11px] text-ink-dim outline-none"
                    >
                      {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d, i) => (
                        <option key={d} value={i}>
                          {d}
                        </option>
                      ))}
                    </select>
                  )}
                  {freq !== "hourly" && (
                    <input
                      type="time"
                      value={time}
                      onChange={(e) => setTime(e.target.value)}
                      aria-label="Time"
                      className="rounded-lg border border-line bg-panel-2 px-2 py-1 font-mono text-[11px] text-ink-dim outline-none"
                    />
                  )}
                  <select
                    value={deliver}
                    onChange={(e) => setDeliver(e.target.value as Delivery)}
                    aria-label="Delivery"
                    className="cursor-pointer rounded-lg border border-line bg-panel-2 px-2 py-1.5 font-mono text-[11px] text-ink-dim outline-none"
                  >
                    <option value="telegram">→ Telegram (via OpenClaw)</option>
                    <option value="vault">→ Vault only</option>
                  </select>
                </>
              )}
            </div>

            {/* synthesizer + launch */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              {strategy === "moa" || strategy === "debate" ? (
                <label className="flex items-center gap-2 font-mono text-[10.5px] text-ink-faint">
                  {strategy === "debate" ? "JUDGE" : "SYNTHESIZER"}
                  <select
                    value={synthesizer}
                    onChange={(e) => setSynthesizer(e.target.value)}
                    className="cursor-pointer rounded-lg border border-line bg-panel-2 px-2 py-1.5 font-mono text-[11px] text-ink-dim outline-none focus:border-line-bright"
                  >
                    {candidates
                      .filter((c) => c.online)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </label>
              ) : (
                <span />
              )}
              <motion.button
                whileTap={{ scale: 0.96 }}
                onClick={launch}
                disabled={!canLaunch}
                className="flex cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-br from-cyan-600 to-neon-cyan px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-cyan-500/20 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <IconRocket width={16} height={16} />
                {launching ? "Working…" : mode === "schedule" ? "Create Schedule" : "Launch Mission"}
              </motion.button>
            </div>
            {err && (
              <p role="alert" className="rounded-lg border border-neon-rose/30 bg-neon-rose/10 px-3 py-2 font-mono text-[11px] text-neon-rose">
                {err}
              </p>
            )}
          </div>
        </Panel>

        <MissionLog
          missions={missions}
          whoIs={candidateById}
          expanded={expanded}
          onExpand={setExpanded}
          note={schedOn && missions.length > 0 && <p className="text-[12px] text-ink-faint">Schedules run on {schedOn.label} now: what they bring stands in its log, not in this one.</p>}
        />
      </div>

      <div className="flex flex-col gap-4">
        <Panel title="Fleet Status" delay={0.05}>
          <div className="grid grid-cols-2 gap-3 p-4">
            <GlowTile accent="cyan" label="Missions done" value={<NumberTicker value={doneCount} />} />
            <GlowTile accent="lime" label="Agents Ready" value={<NumberTicker value={candidates.filter((c) => c.online).length} />} />
          </div>
        </Panel>

        <Panel title="Schedules" delay={0.08}>
          <div className="flex flex-col gap-2 p-3">
            {schedNote && <p className="rounded-lg border border-dashed border-line px-3 py-2 text-[11px] leading-relaxed text-ink-dim">{schedNote}</p>}
            {schedules.length === 0 && (
              <EmptyState
                compact
                accent="lime"
                title="No schedules"
                hint='Switch the launcher to "On a schedule" to run missions hourly, daily, weekdays, or weekly.'
              />
            )}
            {schedules.map((s) => (
              <div key={s.id} className="rounded-xl border border-line bg-white/[0.02] p-3">
                <div className="group flex items-center gap-2">
                  <p className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">{s.title}</p>
                  <button
                    onClick={() => patchSchedule({ id: s.id, enabled: !s.enabled })}
                    className={`cursor-pointer rounded px-1.5 py-0.5 font-mono text-[9px] tracking-wide transition-colors ${
                      s.enabled ? "bg-neon-lime/15 text-neon-lime" : "bg-white/5 text-ink-faint"
                    }`}
                    aria-pressed={s.enabled}
                  >
                    {s.enabled ? "ON" : "OFF"}
                  </button>
                  <RemoveButton what={`the schedule ${s.title}`} onRemove={() => deleteSchedule(s.id)} size={12} />
                </div>
                <p className="mt-1 text-[11px] leading-4 text-ink-dim">
                  {whenWords(s)}{schedClock && s.freq !== "hourly" ? ` ${schedClock}` : ""}, {s.deliver === "telegram" ? "to Telegram" : "to the vault"}
                  {s.enabled ? `. ${nextSays(s.nextRun, Date.now())}${schedClock ? " in your time" : ""}.` : "."}
                </p>
                {s.lastStatus && <p className={`mt-0.5 text-[11px] leading-4 [overflow-wrap:anywhere] ${lastRunFailed(s) ? "text-neon-rose" : "text-ink-faint"}`}>{lastRunText(s, Date.now())}</p>}
                <div className="mt-2 flex items-center gap-2">
                  <button type="button" onClick={() => patchSchedule({ id: s.id, runNow: true })} className={SCHED_BTN}>
                    Run now
                  </button>
                  <Link href={`/schedule#change-${s.id}`} aria-label={`Change ${s.title}`} className={SCHED_BTN}>
                    Change
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </Panel>

        <WatchersPanel delay={0.09} />

        <Panel title="Strategies" delay={0.1}>
          <div className="flex flex-col gap-3 p-4 text-[11.5px] leading-5 text-ink-dim">
            <p>
              <span className="font-semibold text-neon-cyan">Mixture of Agents</span> — every selected agent answers
              independently; the synthesizer merges strengths and fixes disagreements. Best for hard questions.
            </p>
            <p>
              <span className="font-semibold text-neon-magenta">Pipeline</span> — draft → improve → polish, in your
              selection order. Best for writing and code.
            </p>
            <p>
              Each agent gets relevant shared memory injected, and results are archived to{" "}
              <span className="font-mono">Agentic OS/Missions/</span> in your vault.
            </p>
          </div>
        </Panel>
      </div>
    </div>
  );
}
