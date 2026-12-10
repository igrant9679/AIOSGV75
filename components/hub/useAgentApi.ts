"use client";

import { useCallback, useEffect, useState } from "react";

/** Rules 143-146: the agents' pages share this: read every `every` ms, post actions, one busy key, one message. */
export function useAgentApi<V extends { error?: string }>(api: string, every = 15_000) {
  const [v, setV] = useState<V | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => {
    fetch(api)
      .then((r) => r.json())
      .then((j: V) => setV(j))
      .catch((e) => setV({ error: String(e) } as V));
  }, [api]);
  useEffect(() => {
    load();
    const t = setInterval(load, every);
    return () => clearInterval(t);
  }, [load, every]);
  const run = useCallback(
    async (key: string, body: unknown, done?: (j: Record<string, unknown>) => string): Promise<Record<string, unknown> | null> => {
      setBusy(key);
      setMsg(null);
      try {
        const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || j.error) throw new Error(j.error || `failed (${r.status})`);
        setMsg(done ? done(j) : "Done.");
        load();
        return j;
      } catch (e) {
        setMsg((e as Error).message);
        return null;
      } finally {
        setBusy(null);
      }
    },
    [api, load],
  );
  return { v, msg, setMsg, busy, run, load };
}

export const agentInput = "w-full rounded-md border border-line bg-transparent px-2 py-1.5 text-[13px] text-ink";
export const when = (t: number) => new Date(t).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
export const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
export const ROSE = { color: "var(--ac-rose)" };
export const AMBER = { color: "var(--ac-amber)" };
