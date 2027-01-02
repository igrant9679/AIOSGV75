"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useNetSettings } from "./useNetSettings";
import { useModules } from "./useModules";
import { pageNet, pickNet } from "@/lib/pageNet";
import { keepNets, type Net, type NetState as State } from "./netList";

/**
 * The network switcher at the top left, under the logo (rule 62: the owner's word for an environment is a
 * NETWORK). It says which network these pages are showing and lists the others:
 *  - on the web front, picking one switches the whole interface to it (cookie mcenv, POST /_front/api/env);
 *  - on a machine (127.0.0.1), another network is reachable only through the web front, so picking one opens
 *    the front on it in a new tab (/_front/env/<id>; sign in there).
 * Hidden when the "environments" module is off.
 */
const HOME = "home";

export default function NetworkSwitcher() {
  const netSettings = useNetSettings();
  const { hidden } = useModules();
  const [s, setS] = useState<State | null>(null);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const homeName = netSettings?.networkName || "My network";

  useEffect(() => {
    let live = true;
    const load = async () => {
      // the web front answers this; a machine doesn't have it
      const st = await fetch("/_front/api/status", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      if (st && Array.isArray(st.envs)) {
        const mine = await pageNet();
        if (live)
          setS({
            front: true,
            // the network this page belongs to; another tab may have switched to another one since (rule 320)
            current: mine ?? st.env ?? HOME,
            frontUrl: location.origin,
            // names come from the front: while another network is showing, this page's settings are ITS settings
            nets: st.envs.map((e: { id: string; name: string; machines: number }) => ({ id: e.id, name: e.name || (e.id === HOME ? homeName : e.id), machines: e.machines })),
          });
        return;
      }
      const v = await fetch("/api/environments", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      if (!live) return;
      const envs: { id: string; name: string; connected: number | null }[] = Array.isArray(v?.envs) ? v.envs : [];
      setS({
        front: false,
        current: HOME,
        frontUrl: v?.frontUrl ?? null,
        // the list already holds this network's own row ("<name> (your network)"); add one only if it doesn't
        nets: [
          ...(envs.some((e) => e.id === HOME) ? [] : [{ id: HOME, name: homeName, machines: null }]),
          ...envs.map((e) => ({ id: e.id, name: e.id === HOME ? netSettings?.networkName || e.name.replace(/\s*\((this fleet|your network)\)$/, "") || homeName : e.name, machines: e.id === HOME ? null : e.connected })),
        ].sort((x, y) => (x.id === HOME ? -1 : y.id === HOME ? 1 : 0)),
      });
    };
    void load();
    const t = setInterval(load, 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [homeName]);

  // the searches know the networks by name from here (rule 393)
  useEffect(() => keepNets(hidden.has("/environments") ? null : s), [s, hidden]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  if (hidden.has("/environments") || !s) return null;
  const current = s.nets.find((n) => n.id === s.current) ?? { id: s.current, name: s.current, machines: null };
  const away = s.current !== HOME;

  const pick = (n: Net) => {
    setOpen(false);
    if (n.id === s.current) return;
    if (s.front) {
      void fetch("/_front/api/env", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ env: n.id }) }).then((r) => {
        if (r.ok) pickNet(n.id);
        location.assign("/");
      });
    } else if (s.frontUrl) {
      window.open(`${s.frontUrl}/_front/env/${n.id}`, "_blank", "noopener");
    } else {
      location.assign("/environments");
    }
  };
  const note = (n: Net) => {
    if (n.id === s.current) return "showing now";
    if (n.id === HOME) return s.front ? "your machines" : "";
    if (n.machines === 0) return "no machine connected";
    if (!s.front) return s.frontUrl ? "opens on the web front ↗" : "connect a web front first";
    return n.machines ? `${n.machines} machine${n.machines === 1 ? "" : "s"}` : "";
  };

  return (
    <div ref={box} className="sb-net relative px-2 pb-2">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        title="Switch network"
        className="flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[12px] transition-colors"
        style={{
          background: away ? "#b45309" : "var(--surface-panel)",
          color: away ? "#fff" : "var(--color-ink)",
          borderColor: away ? "#b45309" : "var(--tone-line)",
        }}
      >
        <span className="font-mono text-[10px] uppercase tracking-wide opacity-75">Network</span>
        <span className="min-w-0 flex-1 truncate font-semibold">{current.name}</span>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" style={{ transform: open ? "rotate(180deg)" : undefined }}>
          <path d="M1.5 3.5 5 7l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div role="menu" className="absolute left-2 right-2 top-full z-[70] mt-1 overflow-hidden rounded-lg border shadow-lg" style={{ background: "var(--surface-panel)", borderColor: "var(--tone-line)" }}>
          {s.nets.map((n) => (
            <button
              key={n.id}
              type="button"
              role="menuitemradio"
              aria-checked={n.id === s.current}
              onClick={() => pick(n)}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] text-ink hover:bg-white/[0.06]"
            >
              <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: n.id === s.current ? "var(--ac-violet)" : "transparent", border: n.id === s.current ? "none" : "1px solid var(--tone-line-bright)" }} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{n.name}</span>
                {note(n) && <span className="block truncate text-[10px] text-ink-faint">{note(n)}</span>}
              </span>
            </button>
          ))}
          <Link
            href="/environments"
            onClick={(e) => {
              setOpen(false);
              // networks are managed from YOUR network: switch back to it first
              if (s.front && away) {
                e.preventDefault();
                void fetch("/_front/api/env", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ env: HOME }) }).then((r) => {
                  if (r.ok) pickNet(HOME);
                  location.assign("/environments");
                });
              }
            }}
            role="menuitem" className="block border-t px-3 py-2 text-[11px] text-ink-dim hover:bg-white/[0.06] hover:text-ink" style={{ borderColor: "var(--tone-line)" }}>
            Manage networks…
          </Link>
        </div>
      )}
    </div>
  );
}
