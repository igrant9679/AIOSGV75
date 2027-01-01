"use client";

import HowItWorks from "@/components/ui/HowItWorks";
import { useCallback, useEffect, useState } from "react";
import Panel from "../ui/Panel";
import { wakeSay } from "@/lib/fleetSaysRules";
import StatusOrb from "../ui/StatusOrb";
import { SmallButton } from "./SessionPanel";

/**
 * Fleet → Wake & power cuts (rule 94). Every machine, whether Daedalus can wake it over the network and what happens
 * to it after a power cut, from each machine's own records; a Wake button for the ones that are off.
 */

type Machine = { host: string; label: string; online: boolean; self: boolean; recorded: boolean; canWake: boolean; level: "ok" | "info" | "warn"; wake: string; powerCut: string; fixes: string[]; sleep?: { level: "ok" | "info" | "warn"; text: string; mode: "auto" | "on" | "off" | null }; cutSleep?: { level: "info" | "warn"; text: string } | null; stopped?: { level: "info" | "warn"; text: string } | null };
const MODE_LABEL = { auto: "Auto", on: "Always awake", off: "Let it sleep" } as const;

export default function WakePanel() {
  const [machines, setMachines] = useState<Machine[]>([]);
  const [said, setSaid] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/wake").then((x) => x.json()).catch(() => null);
    if (r?.machines) setMachines(r.machines);
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 20_000);
    return () => clearInterval(t);
  }, [load]);

  const wake = async (m: Machine) => {
    setBusy(m.host);
    const r = await fetch("/api/wake", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ host: m.host }) })
      .then((x) => x.json())
      .catch((e: Error) => ({ ok: false, message: e.message }));
    setSaid((s) => ({ ...s, [m.host]: { ok: !!r.ok, text: String(r.message ?? r.error ?? "No answer.") } }));
    setBusy(null);
    void load();
  };

  const setMode = async (mode: "auto" | "on" | "off") => {
    setBusy("keep-awake");
    await fetch("/api/wake", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "keep-awake", mode }) }).catch(() => {});
    setBusy(null);
    void load();
  };

  const off = machines.filter((m) => !m.online).length;
  return (
    <Panel title={off ? `Wake & power cuts · ${off} off` : "Wake & power cuts"} says={wakeSay(machines)}>
      <div className="flex flex-col gap-2 p-4 text-[11px]">
        <HowItWorks>
          A machine that is off can be woken from here when it is plugged into the router with a cable and Wake-on-LAN is allowed in its BIOS. Each machine records its own network cards while it is on, so one that has never run this version can&apos;t be woken yet. The machines the fleet depends on (the Work home, the primary and the backup) are kept awake while plugged in; change that on each machine here.
        </HowItWorks>
        {machines.map((m) => (
          <div key={m.host} className="flex flex-col gap-1 rounded-lg border border-line px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <StatusOrb accent={m.online ? "lime" : "rose"} size={7} />
              <span className="font-semibold text-ink">
                {m.label}
                {m.self ? " (this PC)" : ""}
              </span>
              <span className="font-mono text-[10px] text-ink-faint">{m.online ? "on" : "off"}</span>
              <span className="flex-1" />
              {!m.online && (
                <SmallButton accent={m.canWake} disabled={busy === m.host || !m.recorded} onClick={() => void wake(m)} title={m.recorded ? "Sends the wake signal from a machine on its network" : "Its network cards were never recorded: switch it on by hand once"}>
                  {busy === m.host ? "Sending…" : "Wake"}
                </SmallButton>
              )}
            </div>
            <span className="text-ink-dim" style={m.level === "warn" ? { color: "var(--ac-amber)" } : undefined}>{m.wake}</span>
            <span className="text-ink-faint">{m.powerCut}</span>
            {m.sleep && (
              <span className="flex flex-wrap items-center gap-2" style={m.sleep.level === "warn" ? { color: "var(--ac-amber)" } : undefined}>
                <span className={m.sleep.level === "warn" ? "" : "text-ink-dim"}>{m.sleep.text}</span>
                {m.self && m.sleep.mode && (
                  <span className="studio-seg" role="group" aria-label="Keep this machine awake">
                    {(["auto", "on", "off"] as const).map((k) => (
                      <button key={k} type="button" aria-pressed={m.sleep?.mode === k} disabled={busy === "keep-awake"} onClick={() => void setMode(k)} title={k === "auto" ? "Kept awake when it is the Work home, the primary or the backup" : k === "on" ? "Kept awake while plugged in, and on battery down to 30% (a power cut)" : "Windows' own sleep settings apply"}>
                        {MODE_LABEL[k]}
                      </button>
                    ))}
                  </span>
                )}
              </span>
            )}
            {m.cutSleep && (
              <span className={m.cutSleep.level === "warn" ? "" : "text-ink-dim"} style={m.cutSleep.level === "warn" ? { color: "var(--ac-amber)" } : undefined}>
                {`Power cut: ${m.cutSleep.text}`}
              </span>
            )}
            {m.stopped && (
              <span className={m.stopped.level === "warn" ? "" : "text-ink-dim"} style={m.stopped.level === "warn" ? { color: "var(--ac-amber)" } : undefined}>
                {`Daedalus: ${m.stopped.text}`}
              </span>
            )}
            {said[m.host] && <span style={{ color: said[m.host].ok ? "var(--ac-lime)" : "var(--ac-rose)" }}>{said[m.host].text}</span>}
            {m.fixes.length > 0 && (
              <button type="button" onClick={() => setOpen((o) => (o === m.host ? null : m.host))} className="w-fit cursor-pointer font-mono text-[10px] text-ink-faint hover:text-ink">
                {open === m.host ? "▾" : "▸"} what to change ({m.fixes.length})
              </button>
            )}
            {open === m.host && (
              <ol className="ml-4 list-decimal text-ink-dim">
                {m.fixes.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ol>
            )}
          </div>
        ))}
      </div>
    </Panel>
  );
}
