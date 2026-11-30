"use client";

import { useEffect, useState } from "react";

/**
 * Marks the page when it is being served by the hosted web front (rule 55): <html data-front="1">.
 * CSS then hides what only works at a machine (.machine-only: settings that take keys, buttons that open a
 * window there) and shows the notes that say so (.front-note). Hiding is a courtesy: the machine refuses
 * those requests whatever the page shows (lib/webFrontRules.ts).
 */
export default function FrontFlag() {
  const [envs, setEnvs] = useState<{ env: string; envName: string; envs: { id: string; name: string; machines: number }[] } | null>(null);
  useEffect(() => {
    fetch("/_front/api/state")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j || typeof j.machines !== "number") return;
        document.documentElement.dataset.front = "1";
        // environments (rule 62): which fleet these pages are showing, and a way to switch
        return fetch("/_front/api/status").then((r) => (r.ok ? r.json() : null)).then((s) => {
          if (s && Array.isArray(s.envs) && s.envs.length > 1) setEnvs(s);
        });
      })
      .catch(() => {});
  }, []);
  if (!envs) return null;
  const away = envs.env !== "home";
  const pick = (id: string) => {
    void fetch("/_front/api/env", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ env: id }) }).then(() => location.assign("/"));
  };
  return (
    <div className="fixed bottom-3 left-3 z-[60] flex items-center gap-2 rounded-full border px-3 py-1.5 font-mono text-[11px] shadow-lg" style={{ background: away ? "#b45309" : "var(--color-panel)", color: away ? "#fff" : "var(--color-ink)", borderColor: away ? "#b45309" : "var(--color-line)" }}>
      <span>{away ? "Environment:" : "Fleet:"}</span>
      <select aria-label="Environment" value={envs.env} onChange={(e) => pick(e.target.value)} className="cursor-pointer bg-transparent font-semibold outline-none">
        {envs.envs.map((e) => (
          <option key={e.id} value={e.id} style={{ background: "var(--color-panel)", color: "var(--color-ink)" }}>
            {e.name}
            {e.machines ? "" : " (no machine connected)"}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Shown only on the web front, where the thing beside it is hidden. */
export function FrontNote({ children }: { children: React.ReactNode }) {
  return <p className="front-note rounded-lg border border-dashed border-line px-3 py-2 text-[12px] text-ink-dim">{children}</p>;
}
