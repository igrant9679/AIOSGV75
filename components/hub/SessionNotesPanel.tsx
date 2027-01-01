"use client";

import HowItWorks from "@/components/ui/HowItWorks";
import { useCallback, useEffect, useState } from "react";
import Panel from "../ui/Panel";
import { notesSay } from "@/lib/fleetSaysRules";
import { SmallButton } from "./SessionPanel";
import { ago } from "./common";

/** Session record and notes (rule 66): every machine's complete session list, and a short note of each session. */

type Settings = { enabled: boolean; perDay: number; idleMinutes: number; model: "haiku" | "sonnet" | "opus"; startContext?: boolean; startContextOthers?: boolean };
type Machine = { host: string; label: string; updatedAt: number; sessions: number; gone: number; noted: number; waiting: number; open: number };
type View = {
  settings: Settings;
  here: { host: string; today: number; lastAt?: number; lastTitle?: string; lastError?: string; pausedUntil?: number; pausedWhy?: string; fromBackups: number };
  machines: Machine[];
  /** rule 362: how it stands in Codex, Gemini CLI and ZCode; null = couldn't be read */
  memory?: { on?: boolean; waiting?: string[]; lines: { id: string; label: string; says: string; yours: boolean }[]; asked: { id: string; at: number; told: boolean }[] } | null;
  semantic?: { model?: string; passages: number; pending: number; updatedAt?: number } | null;
  error?: string;
};

/** Rule 362: the same memory for sessions started in Codex, Gemini CLI or ZCode, by a line in their own settings files. */
function OtherPrograms({ on, memory, busy, press }: { on: boolean; memory: NonNullable<View["memory"]>; busy: boolean; press: (on: boolean) => void }) {
  const names = memory.lines.map((l) => l.label);
  const all = names.length < 2 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="min-w-0 flex-1 text-ink">{on ? `New sessions in ${all} are told past work too` : `New sessions in ${all} aren't told yet`}</span>
        <SmallButton disabled={busy} onClick={() => press(!on)}>
          {on ? "Switch off" : "Switch on"}
        </SmallButton>
      </div>
      {on ? (
        <ul className="flex flex-col gap-1">
          {memory.lines.map((l) => {
            const asked = memory.asked.find((a) => a.id === l.id);
            return (
              <li key={l.id} style={l.yours ? { color: "var(--ac-amber)" } : undefined}>
                <span className="font-semibold">{l.label}</span>: {l.says}
                {asked ? ` · last asked on this machine ${ago(asked.at)} ago${asked.told ? "" : ", nothing to tell yet in that folder"}` : ""}
              </li>
            );
          })}
        </ul>
      ) : (
        <p>
          This puts one line into each program&apos;s own settings file, on every machine of this network; switching it off takes the line out again. Each new session then starts with a short text (about 1,500 tokens at most) from the notes of its project.
          {names.includes("Codex") ? " Codex asks you once on each machine to approve it." : ""}
        </p>
      )}
      {on && memory.lines.some((l) => l.yours) && <p>Codex runs a new hook only after you have approved it, once on each machine. In the Codex app press Review hooks (or Settings → Hooks); in its terminal window type /hooks.</p>}
    </div>
  );
}

export default function SessionNotesPanel() {
  const [v, setV] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    fetch("/api/session-index").then((r) => r.json()).then((j: View) => !j.error && setV(j)).catch(() => {});
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);
  const save = async (patch: Partial<Settings>) => {
    setBusy(true);
    await fetch("/api/session-index", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "settings", ...patch }) }).catch(() => {});
    setBusy(false);
    load();
  };
  if (!v) return <Panel title="Session notes" says={{ text: "Looking…" }}>{null}</Panel>;
  const s = v.settings;
  const total = v.machines.reduce((n, m) => n + m.sessions, 0);
  const noted = v.machines.reduce((n, m) => n + m.noted, 0);
  return (
    <Panel title="Session notes" says={notesSay(s, total, noted, v.here.pausedUntil && v.here.pausedUntil > Date.now() ? v.here.pausedWhy : undefined, v.memory?.on ? v.memory.waiting : [])}>
      <div className="flex flex-col gap-3 p-4 text-[12px] text-ink-dim">
        <HowItWorks>
          Every machine keeps a complete list of its sessions in the vault, kept even after a session is deleted, and writes a short note of each one once it has been quiet for {s.idleMinutes} minutes: what was asked, what was done, what is still open, files and commits. Notes are written by Claude with no tools, at most {s.perDay}{" "}a day per machine; the master also notes a switched-off machine&apos;s sessions from its backup. Ask the Hub about past work, or to continue a session.
        </HowItWorks>
        <div className="flex flex-wrap items-center gap-2">
          <SmallButton disabled={busy} onClick={() => void save({ enabled: !s.enabled })}>
            {s.enabled ? "Notes on: switch off" : "Notes off: switch on"}
          </SmallButton>
          <SmallButton
            disabled={busy}
            onClick={() => void save({ startContext: s.startContext === false })}
            title="When a Claude Code session starts in a project folder on any of your machines, it is told what earlier sessions did in that project (their notes and the project page), as claude-mem did on one machine."
          >
            {s.startContext === false ? "New Claude Code sessions aren't told: switch on" : "New Claude Code sessions are told past work: switch off"}
          </SmallButton>
          <label className="flex items-center gap-1.5">
            <span className="text-ink-faint">a day per machine</span>
            <select value={s.perDay} disabled={busy} onChange={(e) => void save({ perDay: Number(e.target.value) })} className="rounded-md border border-line bg-transparent px-2 py-1 font-mono text-[11px] text-ink">
              {[10, 20, 40, 80, 150].map((n) => (
                <option key={n} value={n} style={{ background: "var(--color-panel)" }}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <span className="text-ink-faint">
            {noted} of {total} sessions noted · this machine today: {v.here.today}
            {v.here.lastAt ? ` · last ${ago(v.here.lastAt)} ago` : ""}
            {v.here.fromBackups ? ` · ${v.here.fromBackups} from backups` : ""}
          </span>
        </div>
        {Boolean(v.memory?.lines.length) && <OtherPrograms on={s.startContextOthers === true} memory={v.memory!} busy={busy} press={(on) => void save({ startContextOthers: on })} />}
        {v.here.pausedUntil && (
          <p style={{ color: "var(--ac-amber)" }}>
            Waiting until {new Date(v.here.pausedUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}: {v.here.pausedWhy}.
          </p>
        )}
        {v.here.lastError && !v.here.pausedUntil && <p className="text-ink-faint">Last attempt here: {v.here.lastError}</p>}
        <p className="text-ink-faint">
          Search by meaning on this machine:{" "}
          {v.semantic?.passages
            ? `${v.semantic.passages.toLocaleString("en-US")} passages indexed with ${v.semantic.model}${v.semantic.pending ? `, ${v.semantic.pending.toLocaleString("en-US")} still to do` : ", up to date"}`
            : "no local embedding model here, so it asks a machine that has one (Legion7, Raider18 or Area51)"}
          .
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-[12px]">
            <thead className="text-ink-faint">
              <tr>
                <th className="py-1 pr-3 font-normal">Machine</th>
                <th className="py-1 pr-3 font-normal">Sessions</th>
                <th className="py-1 pr-3 font-normal">Noted</th>
                <th className="py-1 pr-3 font-normal">Waiting</th>
                <th className="py-1 pr-3 font-normal">Something open</th>
                <th className="py-1 pr-3 font-normal">No longer on disk</th>
                <th className="py-1 font-normal">Record updated</th>
              </tr>
            </thead>
            <tbody>
              {v.machines.map((m) => (
                <tr key={m.host} className="border-t border-line">
                  <td className="py-1 pr-3 text-ink">{m.label}</td>
                  <td className="py-1 pr-3">{m.sessions}</td>
                  <td className="py-1 pr-3">{m.noted}</td>
                  <td className="py-1 pr-3">{m.waiting}</td>
                  <td className="py-1 pr-3">{m.open}</td>
                  <td className="py-1 pr-3">{m.gone}</td>
                  <td className="py-1">{ago(m.updatedAt)} ago</td>
                </tr>
              ))}
              {!v.machines.length && (
                <tr>
                  <td colSpan={7} className="py-2 text-ink-faint">
                    No records yet: each machine writes its own within five minutes of running this version.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </Panel>
  );
}
