"use client";

import { useCallback, useEffect, useState } from "react";
import Panel from "../ui/Panel";
import StatusOrb from "../ui/StatusOrb";
import { SmallButton } from "./SessionPanel";
import { ago } from "./common";
import type { Verdict, WatchReport } from "@/lib/windowWatchRules";

/**
 * Fleet → "Windows popping up?" (rule 89). Records on one machine, for a few minutes, every window that appears
 * and what started at that moment, then says in plain words what opened them. It only looks.
 */

type Machine = { host: string; label: string; online: boolean; self: boolean; windows: boolean };
type View = { host: string; supported: boolean; phase: "idle" | "running" | "lost" | "done" | "failed"; startedAt?: number; seconds?: number; by?: string; finishedAt?: number; report?: WatchReport; error?: string; verdict?: Verdict };
type Data = { machines?: Machine[]; view?: View; error?: string };

const field = "rounded-md border border-line bg-transparent px-2 py-1 font-mono text-[11px] text-ink outline-none";
const LENGTHS = [
  [60, "1 minute"],
  [180, "3 minutes"],
  [300, "5 minutes"],
  [600, "10 minutes"],
] as const;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export default function WindowWatchPanel() {
  const [machines, setMachines] = useState<Machine[]>([]);
  const [host, setHost] = useState("");
  const [seconds, setSeconds] = useState(180);
  const [view, setView] = useState<View | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [, tick] = useState(0);

  const self = machines.find((m) => m.self);
  const target = host || self?.host || "";
  const other = !!target && !!self && target !== self.host;

  const load = useCallback(async () => {
    try {
      const j = (await (await fetch(`/api/window-watch${other ? `?host=${encodeURIComponent(target)}` : ""}`)).json()) as Data;
      if (j.machines) setMachines(j.machines);
      setView(j.view ?? null);
      setMsg(j.view ? null : (j.error ?? null));
    } catch (e) {
      setMsg((e as Error).message);
    }
  }, [other, target]);

  const running = view?.phase === "running";
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), running ? 5_000 : 30_000);
    return () => clearInterval(t);
  }, [load, running]);
  // the countdown moves every second without asking the machine again
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [running]);

  const run = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const j = (await (await fetch("/api/window-watch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "run", seconds, host: other ? target : undefined }) })).json()) as Data;
      if (j.view) setView(j.view);
      if (j.error) setMsg(j.error);
    } catch (e) {
      setMsg((e as Error).message);
    }
    setBusy(false);
  };

  const label = machines.find((m) => m.host === target)?.label ?? "this machine";
  const left = running && view?.startedAt ? Math.max(0, Math.ceil((view.startedAt + (view.seconds ?? 180) * 1000 - Date.now()) / 1000)) : 0;
  const done = running && view?.startedAt ? Math.min(100, Math.round(((Date.now() - view.startedAt) / ((view.seconds ?? 180) * 1000)) * 100)) : 0;
  const v = view?.verdict;
  const r = view?.report;

  return (
    <Panel title="Windows popping up?">
      <div className="flex flex-col gap-3 p-4 text-[12px] text-ink-dim">
        <p className="max-w-3xl leading-relaxed">
          If windows flash up on a machine, record what opens them. For a few minutes Daedalus notes every window that appears there and, for terminal windows and message boxes, the programs that started at that moment and what started them. It only looks: nothing on the machine is changed, and the result stays on that machine.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 font-mono text-[10px]">
            Machine
            <select className={field} value={target} disabled={busy} onChange={(e) => (setView(null), setHost(e.target.value))}>
              {machines.map((m) => (
                <option key={m.host} value={m.host} disabled={!m.online || !m.windows}>
                  {m.label}
                  {m.self ? " (this)" : ""}
                  {!m.online ? " · off" : !m.windows ? " · not Windows" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 font-mono text-[10px]">
            For
            <select className={field} value={seconds} disabled={busy || running} onChange={(e) => setSeconds(Number(e.target.value))}>
              {LENGTHS.map(([s, name]) => (
                <option key={s} value={s}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <SmallButton accent disabled={busy || running || !target || view?.supported === false} onClick={() => void run()} title="Starts the recording on that machine. Use the machine as usual meanwhile: the windows have to appear for it to see them.">
            {running ? "Recording…" : "Record"}
          </SmallButton>
        </div>

        {msg && <p className="rounded-lg border border-line px-3 py-2 text-[12px] text-ink">{msg}</p>}
        {view?.supported === false && <p className="font-mono text-[11px]">The recorder is a Windows script; {label} isn&apos;t Windows.</p>}

        {running && (
          <div className="flex flex-col gap-1.5">
            <span className="flex items-center gap-2 font-mono text-[11px] text-ink">
              <StatusOrb accent="cyan" pulsing size={7} /> Recording on {label}: {clock(left)} left{view?.by && view.by !== "here" ? ` (asked from ${view.by})` : ""}
            </span>
            <div className="h-1 w-full max-w-md overflow-hidden rounded-full" style={{ background: "var(--color-line)" }}>
              <div className="h-full rounded-full" style={{ width: `${done}%`, background: "var(--page-accent)" }} />
            </div>
          </div>
        )}

        {view?.phase === "failed" && <p className="font-mono text-[11px] text-ink">The last recording on {label} failed: {view.error}</p>}
        {view?.phase === "lost" && <p className="font-mono text-[11px] text-ink">The last recording on {label} didn&apos;t finish: Daedalus was restarted there while it ran. Record again.</p>}

        {view?.phase === "done" && v && r && (
          <div className="flex flex-col gap-2 rounded-xl border border-line px-3 py-2.5">
            <span className="flex flex-wrap items-center gap-2 text-[13px] text-ink">
              <StatusOrb accent={v.level === "quiet" ? "lime" : "amber"} size={7} /> {v.headline}
            </span>
            <span className="font-mono text-[10px] text-ink-faint">
              {label} · finished {ago(view.finishedAt ?? 0)} ago · {r.programs} programs started meanwhile{view.by && view.by !== "here" ? ` · asked from ${view.by}` : ""}
            </span>
            {v.lead && <p className="text-[12px]">{v.lead}</p>}
            {v.causes.length > 0 && (
              <ul className="flex list-disc flex-col gap-1 pl-5 text-[12px] text-ink">
                {v.causes.map((c, i) => (
                  <li key={i} className="break-words">
                    {c}
                  </li>
                ))}
              </ul>
            )}
            {v.level === "found" && v.causes.length === 0 && <p className="text-[12px]">No program start was seen at those moments, so the cause can&apos;t be named from this recording. Record again for longer.</p>}
            {(r.noted.length > 0 || r.others.length > 0) && (
              <button type="button" onClick={() => setOpen((o) => !o)} className="w-fit cursor-pointer font-mono text-[10px] text-ink-faint hover:text-ink">
                {open ? "Hide the detail" : "Show every window"}
              </button>
            )}
            {open && (
              <div className="flex flex-col gap-2 overflow-x-auto font-mono text-[10px]">
                {r.noted.map((w, i) => (
                  <div key={i} className="flex flex-col gap-0.5">
                    <span className="text-ink">
                      {w.at} · {w.kind === "box" ? "message box" : "terminal window"}
                      {w.title ? ` “${w.title}”` : ""} · {w.size} · {w.owner}
                    </span>
                    {w.started.length === 0 && <span className="pl-4 text-ink-faint">no program start seen at that moment</span>}
                    {w.started.map((s, k) => (
                      <span key={k} className="whitespace-pre-wrap break-all pl-4 text-ink-dim">
                        {s.chain}
                        {s.cmd ? ` | ${s.cmd}` : ""}
                      </span>
                    ))}
                  </div>
                ))}
                {r.others.length > 0 && <span className="text-ink-faint">Ordinary app windows: {r.others.map((o) => `${o.count} × ${o.name}`).join(", ")}</span>}
              </div>
            )}
          </div>
        )}
        {view?.phase === "idle" && view.supported !== false && <p className="font-mono text-[11px] text-ink-faint">Nothing recorded on {label} yet.</p>}
      </div>
    </Panel>
  );
}
