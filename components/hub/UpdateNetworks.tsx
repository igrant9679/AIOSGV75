"use client";

import { useCallback, useEffect, useState } from "react";
import StatusOrb from "../ui/StatusOrb";
import { ACCENTS, type Accent } from "@/lib/accents";
import { AUTO_HELP } from "@/lib/autoUpdateRules";
import { networkLine, type UpdView } from "@/lib/updateAllRules";

/**
 * Rule 217: every network of the owner's in one place on Fleet → Versions, with one press that updates them all. Works on
 * the web front, where each request names its network (x-mc-net) and that network's own machine answers; on a machine
 * itself the other networks can't be reached, so it links to the web front. Shown only with more than one network.
 */
type Net = { id: string; name: string; view: UpdView | null; error?: string; said?: string };
const ACCENT: Record<ReturnType<typeof networkLine>["state"], Accent> = { ok: "lime", behind: "amber", live: "cyan", held: "rose" };

const ask = async (id: string, init?: RequestInit): Promise<UpdView & { said?: string }> => {
  const r = await fetch("/api/hub/updates", { ...init, cache: "no-store", headers: { ...(init?.headers ?? {}), "x-mc-net": id } });
  const j = (await r.json().catch(() => null)) as (UpdView & { said?: string; error?: string }) | null;
  if (!r.ok || !Array.isArray(j?.machines)) throw new Error(j?.error ?? `no answer (${r.status})`);
  return j;
};

export default function UpdateNetworks({ onStarted, onShown }: { onStarted?: () => void; onShown?: (shown: boolean) => void }) {
  const [nets, setNets] = useState<Net[] | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const st = await fetch("/_front/api/status", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (st && Array.isArray(st.envs)) {
      const envs = st.envs as { id: string; name: string }[];
      if (envs.length < 2) return setNets([]);
      const got = await Promise.all(envs.map((e) => ask(e.id).then((view) => ({ id: e.id, name: e.name || e.id, view }), (err: Error) => ({ id: e.id, name: e.name || e.id, view: null, error: err.message }))));
      setNets((old) => got.map((n) => ({ ...n, said: old?.find((o) => o.id === n.id)?.said })));
      return;
    }
    const v = await fetch("/api/environments", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    setLink(v?.frontUrl && Array.isArray(v.envs) && v.envs.length > 1 ? `${v.frontUrl}/_front/env/home?to=/fleet` : null);
  }, []);
  const working = nets?.some((n) => n.view && networkLine(n.view).state === "live") ?? false;
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), working ? 15_000 : 90_000);
    return () => clearInterval(t);
  }, [load, working]);

  const shown = Boolean(nets?.length);
  useEffect(() => onShown?.(shown), [shown, onShown]);

  /** rule 218: each network has its own switch, kept in its own vault */
  const setAuto = async (n: Net, on: boolean) => {
    setBusy(true);
    let next: Net;
    try {
      next = { ...n, view: await ask(n.id, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "auto", value: on }) }), error: undefined, said: on ? "Installs releases by itself from now on." : "Waits for Update all from now on." };
    } catch (e) {
      next = { ...n, said: `Not changed: ${(e as Error).message}` };
    }
    setNets((all) => all?.map((x) => (x.id === n.id ? next : x)) ?? null);
    setBusy(false);
  };

  const updateAll = async () => {
    setBusy(true);
    const body = JSON.stringify({ action: "update-all" });
    const done = await Promise.all(
      (nets ?? []).map(async (n): Promise<Net> => {
        try {
          const r = await ask(n.id, { method: "POST", headers: { "Content-Type": "application/json" }, body });
          return { ...n, view: r, error: undefined, said: r.said ?? "Asked." };
        } catch (e) {
          return { ...n, said: `Nothing was started there: ${(e as Error).message}` };
        }
      }),
    );
    setNets(done);
    setBusy(false);
    onStarted?.();
  };

  if (link && !nets?.length)
    return (
      <p className="text-[11px] text-ink-dim">
        This page updates this network. To update every network with one press,{" "}
        <a href={link} target="_blank" rel="noreferrer" className="underline hover:text-ink">
          open Versions on the web front ↗
        </a>
        .
      </p>
    );
  if (!nets?.length) return null;
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-line px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 text-xs font-semibold text-ink">Every network</span>
        <button
          type="button"
          onClick={() => void updateAll()}
          disabled={busy}
          title="Each network updates its biggest machine first and the rest once that one runs the new version"
          className="cursor-pointer rounded-md border px-2 py-0.5 font-mono text-[10px] hover:bg-white/[0.06] disabled:opacity-50"
          style={{ borderColor: ACCENTS.amber.border, color: ACCENTS.amber.base }}
        >
          {busy ? "Asking each network…" : "Update every network"}
        </button>
      </div>
      {nets.map((n) => {
        const l = n.view ? networkLine(n.view) : null;
        return (
          <div key={n.id} className="flex flex-wrap items-baseline gap-x-2 text-[11px] leading-4">
            <StatusOrb accent={l ? ACCENT[l.state] : "rose"} size={6} pulsing={l?.state === "live"} />
            <span className="text-ink">{n.name}</span>
            <span className="min-w-0 flex-1 text-ink-dim">{l ? l.text : `Can't be reached: ${n.error}`}</span>
            {n.view?.auto && (
              <button
                type="button"
                disabled={busy}
                aria-pressed={n.view.auto.on}
                onClick={() => void setAuto(n, !n.view?.auto?.on)}
                className="cursor-pointer rounded-md border px-2 py-0.5 font-mono text-[10px] hover:bg-white/[0.06] disabled:opacity-50"
                style={n.view.auto.on ? { borderColor: ACCENTS.lime.border, color: ACCENTS.lime.base } : { borderColor: "var(--color-line)", color: "var(--color-ink-dim)" }}
              >
                Installs releases by itself: {n.view.auto.on ? "on" : "off"}
              </button>
            )}
            {n.view?.auto?.line && <span className="basis-full pl-4 text-ink-faint">{n.view.auto.line}</span>}
            {n.said && <span className="basis-full pl-4 text-ink">{n.said}</span>}
          </div>
        );
      })}
      <span className="text-[10px] leading-4 text-ink-faint">{AUTO_HELP} You are told on your phone when each network has finished, or if one gets stuck.</span>
    </div>
  );
}
