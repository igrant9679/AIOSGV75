"use client";

import { counted } from "@/lib/countWords";
import { useCallback, useEffect, useState } from "react";
import Panel from "../ui/Panel";
import { outputsSay } from "@/lib/fleetSaysRules";
import { SmallButton } from "./SessionPanel";
import { ago } from "./common";

/** Project outputs (rule 60): the one SharePoint folder where every machine copies what the fleet produces. */

type View = { backfill?: { running: boolean; startedAt: number; finishedAt?: number; copied: number; files: number; error?: string } | null; config: { enabled: boolean; rel: string; limits: { files: number; fileMB: number; totalMB: number } } | null; here: string | null; check: { ok: boolean; detail: string } | null; recent: { at: number; title: string; folder: string; files: number }[]; error?: string };
const field = "rounded-md border border-line bg-transparent px-2 py-1 font-mono text-[11px] text-ink outline-none";

/** `bare`: what stands inside a part that already has its title (Work, rule 333). */
export default function OutputsPanel({ bare }: { bare?: boolean } = {}) {
  const [v, setV] = useState<View | null>(null);
  const [folder, setFolder] = useState("");
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [lim, setLim] = useState<{ files: string; fileMB: string; totalMB: string } | null>(null);
  const load = useCallback(() => {
    fetch("/api/outputs").then((r) => r.json()).then((j: View) => !j.error && setV(j)).catch(() => {});
  }, []);
  useEffect(() => load(), [load]);
  const post = async (body: object, ok: (r: Record<string, unknown>) => string) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await (await fetch("/api/outputs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
      setMsg(r.error ? { text: r.error, bad: true } : { text: ok(r) });
      load();
    } catch (e) {
      setMsg({ text: (e as Error).message, bad: true });
    }
    setBusy(false);
  };
  const inside = (
      <div className="flex flex-col gap-3 p-4 text-[12px] text-ink-dim">
        <p className="max-w-3xl leading-relaxed">
          One folder for everything the fleet makes for you. When a Work task, a LevelUp hand-off, an agent or a Hub agent job finishes, the machine that did it copies the answer and the files it wrote into this folder, in a folder per client or project. Pick a folder in your synced SharePoint library: every machine writes into its own copy and SharePoint brings it to the others.
        </p>
        {v?.config ? (
          <div className="flex flex-col gap-1 font-mono text-[11px]">
            <span>
              <span className="inline-block h-2 w-2 rounded-full align-middle" style={{ background: v.config.enabled && v.check?.ok ? "#22c55e" : "#94a3b8" }} />{" "}
              <span className="text-ink">{v.config.enabled ? "Copying to" : "Switched off. Folder:"}</span> {v.here}
            </span>
            {v.check && <span className={v.check.ok ? "" : "text-neon-rose"}>{v.check.detail}</span>}
          </div>
        ) : (
          <span className="font-mono text-[11px]">Not set: nothing is copied yet.</span>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 font-mono text-[10px]">
            The folder, as it is on this machine
            <input className={`${field} w-[28rem] max-w-full`} placeholder="D:\Your company\Documents\Fleet Outputs" value={folder} onChange={(e) => setFolder(e.target.value)} />
          </label>
          <SmallButton disabled={busy || !folder.trim()} onClick={() => void post({ action: "check", folder }, (r) => String(r.detail ?? ""))}>
            Check
          </SmallButton>
          <SmallButton accent disabled={busy || !folder.trim()} onClick={() => void post({ action: "save", folder }, () => (setFolder(""), "Saved for every machine. Each one finds the same folder in its own copy of the library."))}>
            {v?.config ? "Change" : "Use this folder"}
          </SmallButton>
          {v?.config && (
            <SmallButton disabled={busy} onClick={() => void post({ action: "enabled", enabled: !v.config!.enabled }, () => (v.config!.enabled ? "Switched off on every machine." : "Switched on."))}>
              {v.config.enabled ? "Switch off" : "Switch on"}
            </SmallButton>
          )}
        </div>
        {v?.config && (
          <div className="flex flex-wrap items-end gap-2 font-mono text-[10px]">
            <span className="self-center uppercase tracking-wide">Limits for one job</span>
            {(["files", "fileMB", "totalMB"] as const).map((k) => (
              <label key={k} className="flex flex-col gap-1">
                {k === "files" ? "files at most" : k === "fileMB" ? "MB per file" : "MB per job"}
                <input
                  className={`${field} w-24`}
                  type="number"
                  min={1}
                  max={k === "totalMB" ? 5000 : 500}
                  value={lim ? lim[k] : String(v.config!.limits[k])}
                  onChange={(e) => setLim({ ...(lim ?? { files: String(v.config!.limits.files), fileMB: String(v.config!.limits.fileMB), totalMB: String(v.config!.limits.totalMB) }), [k]: e.target.value })}
                />
              </label>
            ))}
            <SmallButton disabled={busy || !lim} onClick={() => void post({ action: "limits", ...lim }, (r) => { setLim(null); const l = (r.config as View["config"])?.limits; return l ? `Saved for every machine: up to ${counted(l.files, "file")}, ${l.fileMB} MB each, ${l.totalMB} MB per job. Anything over is listed in the job's README as not copied.` : "Saved."; })}>
              Save limits
            </SmallButton>
          </div>
        )}
        {v?.config?.enabled && (
          <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
            <SmallButton disabled={busy || v.backfill?.running} title="Copies (never moves) the documents your Claude sessions wrote lately on every machine: Markdown, Word, PDF, slides, spreadsheets, HTML and images. Code is skipped. Each session is copied once, so it is safe to run again." onClick={() => void post({ action: "backfill-all", days: 80 }, (r) => `Started on ${(r.started as string[]).join(", ")}.${(r.failed as string[])?.length ? ` Not reached: ${(r.failed as string[]).join("; ")}` : ""}`)}>
              Copy the last 80 days' documents (every machine)
            </SmallButton>
            {v.backfill && (
              <span>
                {v.backfill.running ? "Copying here now…" : `Last run here ${ago(v.backfill.finishedAt ?? v.backfill.startedAt)} ago`}: {v.backfill.copied} session{v.backfill.copied === 1 ? "" : "s"}, {v.backfill.files} file{v.backfill.files === 1 ? "" : "s"}
                {v.backfill.error ? ` · ${v.backfill.error}` : ""}
              </span>
            )}
          </div>
        )}
        {v?.recent?.length ? (
          <div className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase tracking-wide">Copied from this machine lately</span>
            {v.recent.slice(0, 8).map((r, i) => (
              <span key={i} className="font-mono text-[11px]">
                {ago(r.at)} ago · {r.folder}
                {r.files ? ` · ${r.files} file${r.files === 1 ? "" : "s"}` : ""}
              </span>
            ))}
          </div>
        ) : null}
        {msg && <div className={`font-mono text-[11px] ${msg.bad ? "text-neon-rose" : "text-ink"}`}>{msg.text}</div>}
      </div>
  );
  return bare ? inside : <Panel title="Project outputs" says={v ? outputsSay(v) : { text: "Looking…" }}>{inside}</Panel>;
}
