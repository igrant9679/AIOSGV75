"use client";

import { counted } from "@/lib/countWords";
import { useCallback, useEffect, useState } from "react";
import { hourText } from "@/lib/hourWords";
import Panel from "../ui/Panel";
import { machineBackupSay } from "@/lib/fleetSaysRules";
import { SmallButton } from "./SessionPanel";
import { ago } from "./common";

/** Machine backup (rule 65): each machine's sessions, Claude data and skills, copied nightly into one synced folder. */

type Cat = { id: string; label: string; what: string };
type CatResult = { files: number; copied: number; bytes: number };
type State = { running: boolean; startedAt?: number; finishedAt?: number; dest?: string; copied: number; unchanged: number; bytes: number; perCategory: Record<string, CatResult>; leftOut: string[]; errors: string[]; error?: string; restore?: { running: boolean; from: string; startedAt: number; finishedAt?: number; copied: number; kept: number; error?: string } };
type Other = { host: string; label?: string; finishedAt?: number; startedAt?: number; copied?: number; bytes?: number; errors?: number; error?: string; running?: boolean; off?: boolean };
type View = { host: string; config: { enabled: boolean; rel: string; hour: number; include: Record<string, boolean>; maxFileMB: number } | null; here: string | null; state: State; offHere: boolean; others: Other[]; machines: string[]; categories: Cat[]; error?: string };

const field = "rounded-md border border-line bg-transparent px-2 py-1 font-mono text-[11px] text-ink outline-none";
const mb = (b?: number) => (!b ? "0 MB" : b > 1073741824 ? `${(b / 1073741824).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1048576))} MB`);
const RESTORABLE = [
  ["skills", "Skills"],
  ["claudeSessions", "Claude Code sessions and memory"],
  ["claudeSetup", "Agents and commands"],
  ["codex", "Codex sessions"],
] as const;

/** `on`: the machines that are on, for what the folded line calls late (rule 349). */
export default function MachineBackupPanel({ on = [] }: { on?: string[] }) {
  const [v, setV] = useState<View | null>(null);
  const [folder, setFolder] = useState("");
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState("");
  const [what, setWhat] = useState<string[]>(["skills"]);
  const load = useCallback(() => {
    fetch("/api/machine-backup").then((r) => r.json()).then((j: View) => !j.error && setV(j)).catch(() => {});
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);
  const post = async (body: object, ok: (r: Record<string, unknown>) => string) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await (await fetch("/api/machine-backup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
      setMsg(r.error ? { text: r.error, bad: true } : { text: ok(r) });
      load();
    } catch (e) {
      setMsg({ text: (e as Error).message, bad: true });
    }
    setBusy(false);
  };
  const c = v?.config;
  const s = v?.state;
  return (
    <Panel title="Machine backup" says={v ? machineBackupSay(c, [...v.others, { host: v.host, label: "this machine", finishedAt: v.state.finishedAt, error: v.state.error, running: v.state.running, off: v.offHere }], on, Date.now()) : { text: "Looking…" }}>
      <div className="flex flex-col gap-3 p-4 text-[12px] text-ink-dim">
        <p className="max-w-3xl leading-relaxed">
          Each machine copies its own Claude Code sessions and memory, the Claude app&apos;s sessions, its Claude setup, skills, Codex sessions and its Daedalus data into one folder in your synced SharePoint library, every night after the hour you pick. Only new or changed files are copied, and nothing in the backup is deleted. Sign-in files are never copied, and keys in settings files are blanked.
        </p>
        {c ? (
          <span className="font-mono text-[11px]">
            <span className="inline-block h-2 w-2 rounded-full align-middle" style={{ background: c.enabled && !v?.offHere ? "#22c55e" : "#94a3b8" }} /> <span className="text-ink">{!c.enabled ? "Switched off. Folder:" : v?.offHere ? "This machine is left out. Folder:" : `Nightly after ${hourText(c.hour)} into`}</span> {v?.here}
          </span>
        ) : (
          <span className="font-mono text-[11px]">Not set: no machine is backed up yet.</span>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 font-mono text-[10px]">
            The folder, as it is on this machine (made if it isn&apos;t there)
            <input className={`${field} w-[28rem] max-w-full`} placeholder="D:\Your company\Documents\Machine Backups" value={folder} onChange={(e) => setFolder(e.target.value)} />
          </label>
          <SmallButton accent disabled={busy || !folder.trim()} onClick={() => void post({ action: "settings", folder }, () => (setFolder(""), "Saved for every machine. Each one backs up into the same folder in its own copy of the library."))}>
            {c ? "Change" : "Use this folder"}
          </SmallButton>
          {c && (
            <SmallButton disabled={busy} onClick={() => void post({ action: "settings", enabled: !c.enabled }, () => (c.enabled ? "Switched off on every machine." : "Switched on."))}>
              {c.enabled ? "Switch off" : "Switch on"}
            </SmallButton>
          )}
        </div>
        {c && (
          <>
            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
              {v!.categories.map((k) => (
                <label key={k.id} className="flex items-center gap-1" title={k.what}>
                  <input type="checkbox" checked={c.include[k.id] !== false} disabled={busy} onChange={(e) => void post({ action: "settings", include: { [k.id]: e.target.checked } }, () => `${k.label}: ${e.target.checked ? "included" : "left out"} on every machine.`)} />
                  {k.label}
                </label>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
              <label className="flex items-center gap-1">
                Nightly after
                <select className={field} value={c.hour} disabled={busy} onChange={(e) => void post({ action: "settings", hour: Number(e.target.value) }, () => `Each machine backs up after ${hourText(e.target.value)} its time.`)}>
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      {hourText(h)}
                    </option>
                  ))}
                </select>
              </label>
              <SmallButton disabled={busy || s?.running} onClick={() => void post({ action: "run" }, () => "Starting here within half a minute.")}>
                Back up this machine now
              </SmallButton>
              <SmallButton disabled={busy} onClick={() => void post({ action: "run-all" }, (r) => `Asked: ${(r.started as string[]).join(", ")}.${(r.failed as string[])?.length ? ` Not reached: ${(r.failed as string[]).join("; ")}` : ""}`)}>
                Back up every machine now
              </SmallButton>
              <SmallButton disabled={busy} onClick={() => void post({ action: "off-here", off: !v!.offHere }, () => (v!.offHere ? "This machine is backed up again." : "This machine is left out of the nightly backup."))}>
                {v!.offHere ? "Include this machine" : "Leave this machine out"}
              </SmallButton>
            </div>
            {s && (s.startedAt || s.running) && (
              <div className="flex flex-col gap-1 font-mono text-[11px]">
                <span className="text-ink">
                  This machine: {s.running ? `backing up now (started ${ago(s.startedAt ?? Date.now())} ago)` : `last backup ${ago(s.finishedAt ?? s.startedAt ?? Date.now())} ago`} · {s.copied} copied ({mb(s.bytes)}), {s.unchanged} unchanged
                  {s.error ? ` · ${s.error}` : ""}
                </span>
                <span>
                  {Object.entries(s.perCategory ?? {})
                    .map(([k, r]) => `${v!.categories.find((x) => x.id === k)?.label ?? k}: ${counted(r.files, "file")}${r.copied ? `, ${r.copied} copied` : ""}`)
                    .join(" · ")}
                </span>
                {s.leftOut?.length ? <span title={s.leftOut.join("\n")}>Left out on purpose: {s.leftOut.length} (hover to see)</span> : null}
                {s.errors?.length ? <span className="text-neon-rose" title={s.errors.join("\n")}>Couldn&apos;t copy: {s.errors.length} (hover to see)</span> : null}
              </div>
            )}
            {v!.others.length > 0 && (
              <div className="flex flex-col gap-1 font-mono text-[11px]">
                <span className="text-[10px] uppercase tracking-wide">Other machines</span>
                {v!.others.map((o) => (
                  <span key={o.host}>
                    {o.label || o.host}: {o.off ? "left out, " : ""}{o.running ? "backing up now" : o.finishedAt ? `last backup ${ago(o.finishedAt)} ago, ${o.copied ?? 0} copied (${mb(o.bytes)})` : "not yet"}
                    {o.errors ? `, ${o.errors} couldn't be copied` : ""}
                    {o.error ? ` · ${o.error}` : ""}
                  </span>
                ))}
              </div>
            )}
            <div className="machine-only flex flex-col gap-2 border-t border-line pt-3">
              <span className="font-mono text-[10px] uppercase tracking-wide">Restore onto this machine</span>
              <p className="max-w-3xl">Copies from a machine&apos;s backup only the files this machine doesn&apos;t have, never over one it has. Use it to set up a new or rebuilt PC. Start a new Claude session afterwards to see restored skills.</p>
              <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
                <select className={field} value={from} onChange={(e) => setFrom(e.target.value)}>
                  <option value="">From which machine?</option>
                  {v!.machines.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                {RESTORABLE.map(([id, l]) => (
                  <label key={id} className="flex items-center gap-1">
                    <input type="checkbox" checked={what.includes(id)} onChange={(e) => setWhat(e.target.checked ? [...what, id] : what.filter((x) => x !== id))} />
                    {l}
                  </label>
                ))}
                <SmallButton disabled={busy || !from || !what.length || s?.restore?.running} onClick={() => void post({ action: "restore", from, what }, () => `Restoring from ${from}…`)}>
                  Restore
                </SmallButton>
              </div>
              {s?.restore && (
                <span className="font-mono text-[11px]">
                  {s.restore.running ? `Restoring from ${s.restore.from}…` : `Restored from ${s.restore.from} ${ago(s.restore.finishedAt ?? s.restore.startedAt)} ago`}: {s.restore.copied} added, {s.restore.kept} already here
                  {s.restore.error ? ` · ${s.restore.error}` : ""}
                </span>
              )}
            </div>
          </>
        )}
        {msg && <div className={`font-mono text-[11px] ${msg.bad ? "text-neon-rose" : "text-ink"}`}>{msg.text}</div>}
      </div>
    </Panel>
  );
}
