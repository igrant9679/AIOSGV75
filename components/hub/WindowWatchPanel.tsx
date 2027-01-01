"use client";

import { useCallback, useEffect, useState } from "react";
import Panel from "../ui/Panel";
import StatusOrb from "../ui/StatusOrb";
import { SmallButton } from "./SessionPanel";
import { ago } from "./common";
import type { Verdict, WatchReport } from "@/lib/windowWatchRules";

/**
 * Fleet → "Windows popping up?" (rules 89, 252). Says which boxes are on a machine's screen now and whose they are,
 * or records there, for a few minutes, every window that appears and what started at that moment. It only looks.
 */

type Line = { text: string; note: string };
type Screen = { host?: string; say?: { headline: string; lines: Line[]; windows?: string }; error?: string };

/** one line per box, with what is known about it underneath */
function Boxes({ lines }: { lines: Line[] }) {
  if (!lines.length) return null;
  return (
    <ul className="flex list-disc flex-col gap-1 pl-5 text-[12px] text-ink">
      {lines.map((l, i) => (
        <li key={i} className="break-words">
          {l.text}
          {l.note && <span className="block text-ink-dim">{l.note}</span>}
        </li>
      ))}
    </ul>
  );
}

type Machine = { host: string; label: string; online: boolean; self: boolean; windows: boolean };
type View = { host: string; supported: boolean; phase: "idle" | "running" | "lost" | "done" | "failed"; startedAt?: number; seconds?: number; by?: string; finishedAt?: number; report?: WatchReport; error?: string; verdict?: Verdict };
type Data = { machines?: Machine[]; view?: View; views?: Record<string, View & { error?: string }>; screen?: Screen; screens?: Record<string, Screen>; error?: string };

/** the Machine choice that means every Windows machine that is on */
const ALL = "*";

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
  const [views, setViews] = useState<Record<string, View & { error?: string }>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [screens, setScreens] = useState<Record<string, Screen>>({});
  const [looking, setLooking] = useState(false);
  const [, tick] = useState(0);

  const self = machines.find((m) => m.self);
  const all = host === ALL;
  const target = host || self?.host || "";
  const other = !all && !!target && !!self && target !== self.host;

  const load = useCallback(async () => {
    try {
      const j = (await (await fetch(`/api/window-watch${all ? "?all=1" : other ? `?host=${encodeURIComponent(target)}` : ""}`)).json()) as Data;
      if (j.machines) setMachines(j.machines);
      if (all) setViews(j.views ?? {});
      setView(all ? null : (j.view ?? null));
      setMsg(j.view || j.views ? null : (j.error ?? null));
    } catch (e) {
      setMsg((e as Error).message);
    }
  }, [all, other, target]);

  const running = all ? Object.values(views).some((v) => v.phase === "running") : view?.phase === "running";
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
      const j = (await (await fetch("/api/window-watch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "run", seconds, host: other ? target : undefined, all: all || undefined }) })).json()) as Data;
      if (j.view) setView(j.view);
      if (j.views) setViews(j.views);
      if (j.error) setMsg(j.error);
    } catch (e) {
      setMsg((e as Error).message);
    }
    setBusy(false);
  };

  const look = async () => {
    setLooking(true);
    setMsg(null);
    setScreens({});
    try {
      const j = (await (await fetch(`/api/window-watch?look=1${all ? "&all=1" : other ? `&host=${encodeURIComponent(target)}` : ""}`)).json()) as Data;
      if (j.screens) setScreens(j.screens);
      else if (j.screen) setScreens({ [target]: j.screen });
      else setMsg(j.error ?? "No answer came back.");
    } catch (e) {
      setMsg((e as Error).message);
    }
    setLooking(false);
  };
  const pick = (h: string) => (setView(null), setScreens({}), setHost(h));
  const seen = all ? undefined : screens[target];

  const label = machines.find((m) => m.host === target)?.label ?? "this machine";
  /** who asked: a machine is named by its computer name on arrival, shown by its label */
  const asker = (b?: string) => (b && b !== "here" ? (machines.find((m) => m.host === b)?.label ?? b) : "");
  const leftOf = (w?: View | null) => (w?.phase === "running" && w.startedAt ? Math.max(0, Math.ceil((w.startedAt + (w.seconds ?? 180) * 1000 - Date.now()) / 1000)) : 0);
  const left = leftOf(view);
  const done = running && view?.startedAt ? Math.min(100, Math.round(((Date.now() - view.startedAt) / ((view.seconds ?? 180) * 1000)) * 100)) : 0;
  const v = view?.verdict;
  const r = view?.report;

  return (
    <Panel title="Windows popping up?" says={{ text: running ? "Recording now" : "Names the program behind a box on a screen" }}>
      <div className="flex flex-col gap-3 p-4 text-[12px] text-ink-dim">
        <p className="max-w-3xl leading-relaxed">
          A box on the screen that you can&apos;t place, perhaps an empty one? <b>What is on screen now</b> says whose it is. If windows come and go, <b>Record</b>: for a few minutes Daedalus notes every window and box that appears and, for terminal windows and message boxes, what started them. It only looks: names, sizes and places, never what is in a window. Nothing on the machine is changed, and a recording stays there.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 font-mono text-[10px]">
            Machine
            <select className={field} value={target} disabled={busy || looking} onChange={(e) => pick(e.target.value)}>
              {machines.filter((m) => m.online && m.windows).length > 1 && <option value={ALL}>Every machine that is on</option>}
              {machines.map((m) => (
                <option key={m.host} value={m.host} disabled={!m.online || !m.windows}>
                  {m.label}
                  {m.self ? " (this)" : ""}
                  {!m.online ? " · off" : !m.windows ? " · not Windows" : ""}
                </option>
              ))}
            </select>
          </label>
          <SmallButton disabled={looking || !target || view?.supported === false} onClick={() => void look()} title="Names every box that is on that machine's screen at this moment, and the program it belongs to. Takes a few seconds.">
            {looking ? "Looking…" : "What is on screen now"}
          </SmallButton>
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

        {seen?.say && (
          <div className="flex flex-col gap-2 rounded-xl border border-line px-3 py-2.5">
            <span className="flex items-baseline gap-2 text-[13px] text-ink">
              <StatusOrb accent={seen.say.lines.length ? "amber" : "lime"} size={7} />
              <span className="min-w-0">{`${label}: ${seen.say.headline}`}</span>
            </span>
            <Boxes lines={seen.say.lines} />
            {seen.say.windows && <span className="break-words font-mono text-[10px] text-ink-faint">{seen.say.windows}</span>}
          </div>
        )}

        {all && (
          <ul className="flex flex-col divide-y divide-line rounded-xl border border-line">
            {machines.map((m) => {
              const w = views[m.host];
              const state = !m.online ? "off" : !m.windows ? "not Windows" : !w ? "…" : w.error ? w.error : w.phase === "running" ? `Recording: ${clock(leftOf(w))} left` : w.phase === "done" && w.verdict ? w.verdict.headline : w.phase === "failed" ? `Failed: ${w.error ?? ""}` : w.phase === "lost" ? "Didn't finish: Daedalus was restarted there. Record again." : "Nothing recorded yet.";
              const found = w?.phase === "done" && w.verdict?.level === "found";
              const quiet = w?.phase === "done" && w.verdict?.level === "quiet";
              const cause = w?.verdict?.causes[0] ?? w?.verdict?.boxes?.[0]?.text;
              const screen = screens[m.host];
              return (
                <li key={m.host} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2">
                  <span className="flex min-w-[9rem] items-center gap-2 font-mono text-[11px] text-ink">
                    {found || quiet || w?.phase === "running" ? <StatusOrb accent={found ? "amber" : quiet ? "lime" : "cyan"} pulsing={w?.phase === "running"} size={7} /> : <span className="inline-block h-[7px] w-[7px] rounded-full" style={{ background: "var(--color-line)" }} />} {m.label}
                  </span>
                  <span className="min-w-0 flex-1 basis-56 text-[12px] text-ink">
                    {state}
                    {found && cause && <span className="block break-words text-ink-dim">{cause}</span>}
                    {w?.phase === "done" && <span className="block font-mono text-[10px] text-ink-faint">finished {ago(w.finishedAt ?? 0)} ago</span>}
                    {screen && (
                      <span className="mt-1 flex flex-col gap-1">
                        <span>{screen.say ? `Now: ${screen.say.headline}` : screen.error}</span>
                        <Boxes lines={screen.say?.lines ?? []} />
                      </span>
                    )}
                  </span>
                  {w?.phase === "done" && (
                    <button type="button" onClick={() => pick(m.host)} className="cursor-pointer font-mono text-[10px] text-ink-faint hover:text-ink">
                      Detail
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {!all && running && (
          <div className="flex flex-col gap-1.5">
            <span className="flex items-center gap-2 font-mono text-[11px] text-ink">
              <StatusOrb accent="cyan" pulsing size={7} /> Recording on {label}: {clock(left)} left{asker(view?.by) ? ` (asked from ${asker(view?.by)})` : ""}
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
            <span className="flex items-baseline gap-2 text-[13px] text-ink">
              <StatusOrb accent={v.level === "quiet" ? "lime" : "amber"} size={7} />
              <span className="min-w-0">{v.headline}</span>
            </span>
            <span className="font-mono text-[10px] text-ink-faint">
              {label} · finished {ago(view.finishedAt ?? 0)} ago · {r.programs} programs started meanwhile{asker(view.by) ? ` · asked from ${asker(view.by)}` : ""}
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
            <Boxes lines={v.boxes ?? []} />
            {r.terminals > 0 && v.causes.length === 0 && <p className="text-[12px]">No program start was seen at those moments, so the cause can&apos;t be named from this recording. Record again for longer.</p>}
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
