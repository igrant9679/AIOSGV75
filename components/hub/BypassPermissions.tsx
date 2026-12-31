"use client";

import { useCallback, useEffect, useState } from "react";

type Level = "off" | "reads" | "runs" | "all";
interface MachineBypass {
  host: string;
  label: string;
  self: boolean;
  level?: Level;
  changeable: boolean;
}

const LABEL: Record<Level, string> = {
  off: "Off - every prompt waits for you",
  reads: "Reading is allowed, the rest waits for you",
  runs: "Daedalus's own runs answer themselves",
  all: "Every session answers itself",
};

/**
 * Bypass permissions (rule 111): per machine, off by default. Changed at a machine; another machine only when it allows
 * changes from the fleet. On the web front it is shown, not changed.
 */
export function BypassPermissions() {
  const [machines, setMachines] = useState<MachineBypass[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/hub/permissions?bypass=1", { cache: "no-store" });
      const j = (await r.json()) as { machines?: MachineBypass[]; error?: string };
      if (j.machines) setMachines(j.machines);
      else setMsg(j.error ?? "Couldn't read the setting.");
    } catch {
      setMsg("Couldn't read the setting.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const change = async (m: MachineBypass, level: Level) => {
    if (level === "reads" && !window.confirm(`Let Daedalus's own runs on ${m.label} read without asking?\n\nThey may read, list and search files outside their own folder. Nothing is written or started by it. Files that may hold keys or sign-ins, and searches for them, still ask, and so does everything else.`)) return;
    if (level !== "off" && level !== "reads" && !window.confirm(`Turn on Bypass permissions on ${m.label}?\n\n${LABEL[level]}: Claude's requests to run commands and change files there are allowed without asking you. A few destructive commands still ask (deleting a drive or home folder, formatting, force-pushing, hard resets, shutting down).`)) return;
    setBusy(m.host);
    setMsg(null);
    try {
      const r = await fetch("/api/hub/permissions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "bypass", host: m.self ? undefined : m.host, level }) });
      const j = (await r.json()) as { ok?: boolean; error?: string };
      if (!j.ok) setMsg(j.error ?? "Not changed.");
      await load();
    } catch {
      setMsg("Not changed: the request didn't go through.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-line px-3 py-2 text-[11px] text-ink-dim">
      <p className="font-semibold text-ink">Bypass permissions</p>
      <p className="leading-4 text-ink-faint">
        Per machine, off by default. <b className="font-semibold text-ink-dim">Reading is allowed</b>{" "}lets Daedalus&apos;s own runs look at files outside their folder without asking (never
        ones that may hold keys or sign-ins); whatever changes something, or isn&apos;t sure to be only a look, still waits for you. The other two allow every request. What a
        run may do is still what you started it with (answer only stays answer only). Deleting a drive or home folder, formatting, force-pushing, hard resets and shutting
        down always ask.
        <span className="front-only"> Change it at one of your machines.</span>
      </p>
      {msg && <p className="text-[11px] text-neon-amber">{msg}</p>}
      {!machines && !msg && <p className="text-ink-faint">loading…</p>}
      {machines?.map((m) => (
        <div key={m.host} className="flex flex-wrap items-center gap-2">
          <span className="min-w-[9rem] font-mono text-[11px] text-ink">
            {m.label}
            {m.self && <span className="text-ink-faint"> (this PC)</span>}
          </span>
          {m.level === undefined ? (
            <span className="text-ink-faint">needs an update first</span>
          ) : (
            <>
              <select
                value={m.level}
                onChange={(e) => void change(m, e.target.value as Level)}
                aria-label={`Bypass permissions on ${m.label}`}
                className="machine-only rounded-md border border-line bg-transparent px-1.5 py-0.5 font-mono text-[11px] text-ink disabled:opacity-50"
                disabled={busy !== null || (!m.self && !m.changeable)}
                title={!m.self && !m.changeable ? `${m.label} doesn't allow changes from your other machines: change it there.` : undefined}
              >
                {(Object.keys(LABEL) as Level[]).map((l) => (
                  <option key={l} value={l} style={{ background: "var(--color-panel)" }}>
                    {LABEL[l]}
                  </option>
                ))}
              </select>
              <span className={`front-only ${m.level === "off" || m.level === "reads" ? "text-ink-faint" : "text-neon-amber"}`}>{LABEL[m.level]}</span>
              {(m.level === "runs" || m.level === "all") && <span className="machine-only text-neon-amber">on</span>}
              {!m.self && !m.changeable && <span className="machine-only text-ink-faint">change it there</span>}
            </>
          )}
        </div>
      ))}
    </div>
  );
}
