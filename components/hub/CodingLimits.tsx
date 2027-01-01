"use client";

import { useEffect, useState } from "react";
import Panel from "../ui/Panel";
import { limitsSay } from "@/lib/fleetSaysRules";

/**
 * This machine's limits for unattended coding work (rule 81): how many replies / new sessions run at once, how
 * long one may run, and whether a job may run commands by itself. Changed at the machine only: the web front
 * can't (a machine's guard rails), so the controls are hidden there.
 */
interface Limits {
  maxRunning: number;
  timeoutMin: number;
  commands: boolean;
  autoChecks: boolean;
}

export default function CodingLimits() {
  const [v, setV] = useState<Limits | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/hub/limits")
      .then((r) => (r.ok ? (r.json() as Promise<Limits>) : null))
      .then((x) => x && setV(x))
      .catch(() => {});
  }, []);
  const save = async (patch: Partial<Limits>) => {
    setMsg(null);
    try {
      const r = await fetch("/api/hub/limits", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
      const b = (await r.json()) as Limits & { error?: string };
      if (!r.ok) throw new Error(b.error ?? `HTTP ${r.status}`);
      setV(b);
      setMsg("Saved. It applies to the next job that starts.");
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  if (!v) return null;
  const sel = "rounded-md border border-line bg-transparent px-1.5 py-1 font-mono text-[11px] text-ink";
  return (
    <Panel title="Coding sessions on this machine" says={limitsSay(v)}>
      <div className="flex flex-col gap-3 p-4 text-[11.5px] leading-5 text-ink-dim">
        <p className="text-ink-faint">How much unattended work this computer takes when you (or another of your machines) send it a reply or start a session from Daedalus.</p>
        <div className="machine-only flex flex-wrap items-center gap-x-6 gap-y-3">
          <label className="flex items-center gap-2">
            At once
            <select value={v.maxRunning} onChange={(e) => void save({ maxRunning: Number(e.target.value) })} className={sel} title="Replies and new sessions running at the same time. Each one starts its own copy of Claude Code, so memory is the limit.">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n} style={{ background: "var(--color-panel)" }}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2">
            Stop a run after
            <select value={v.timeoutMin} onChange={(e) => void save({ timeoutMin: Number(e.target.value) })} className={sel} title="A run still going after this long is stopped. Building an app can take a while; a question never should.">
              {[...new Set([20, 30, 60, 90, 120, 180, 240, v.timeoutMin])].sort((a, b) => a - b).map((n) => (
                <option key={n} value={n} style={{ background: "var(--color-panel)" }}>
                  {n >= 60 ? `${n / 60} h${n % 60 ? ` ${n % 60} min` : ""}` : `${n} min`}
                </option>
              ))}
            </select>
          </label>
          <label className="flex cursor-pointer items-center gap-2" title={'When on, a message sent with "Edit files and run commands" lets Claude run installs, builds, tests and git by itself here; Claude\'s own safety check judges each command and stops risky ones. Off: such a message only edits files, and commands wait for your approval.'}>
            <input type="checkbox" checked={v.commands} onChange={(e) => void save({ commands: e.target.checked })} />
            Jobs may run commands by themselves when asked to
          </label>
          <label className="flex cursor-pointer items-center gap-2" title="After a message that changed a project's files, run that project's checks (its tests, lint, build: set per project in the Workbench) and show the result there.">
            <input type="checkbox" checked={v.autoChecks} onChange={(e) => void save({ autoChecks: e.target.checked })} />
            Run a project&apos;s checks after each turn that changed files
          </label>
        </div>
        <p className="hidden text-ink-faint [:root[data-front]_&]:block">
          Now: {v.maxRunning} at once, stopped after {v.timeoutMin} minutes, commands {v.commands ? "allowed" : "not allowed"}, checks after each turn {v.autoChecks ? "on" : "off"}. These are changed on the machine itself, not through the web front.
        </p>
        {msg && <p className="font-mono text-[10.5px] text-ink-faint">{msg}</p>}
      </div>
    </Panel>
  );
}
