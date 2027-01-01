"use client";

import { useCallback, useEffect, useState } from "react";
import { readAnswer } from "@/lib/apiAnswer";
import { useParts } from "./useParts";

/** Rules 143-146: the agents' pages share this: read every `every` ms, post actions, one busy key, one message. `query`: for the reads only.
 *  `failed`: for a button inside a list: why it didn't work stands beside it, not above the list, where nobody looks (rule 348). */
export function useAgentApi<V extends { error?: string }>(api: string, every = 15_000, what = "this agent", query = "") {
  const [v, setV] = useState<V | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const look = useParts<V>(query ? `${api}?${query}` : api, what);
  const load = useCallback(() => void look().then(setV), [look]);
  useEffect(() => {
    load();
    const t = setInterval(load, every);
    return () => clearInterval(t);
  }, [load, every]);
  const run = useCallback(
    async (key: string, body: unknown, done?: (j: Record<string, unknown>) => string, failed?: (why: string) => void): Promise<Record<string, unknown> | null> => {
      setBusy(key);
      setMsg(null);
      try {
        const j = await readAnswer(fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), what);
        if (typeof j.error === "string") throw new Error(j.error);
        setMsg(done ? done(j) : "Done.");
        load();
        return j;
      } catch (e) {
        (failed ?? setMsg)((e as Error).message);
        return null;
      } finally {
        setBusy(null);
      }
    },
    [api, load, what],
  );
  return { v, msg, setMsg, busy, run, load };
}

export const agentInput = "w-full rounded-md border border-line bg-transparent px-2 py-1.5 text-[13px] text-ink";
/** A number in the middle of a sentence ("At most [3] fixes a day"): its label is plain text that wraps, never a flex row,
 *  and never `agentInput` with a width of its own (w-full wins and the field takes the row). */
export const agentNumber = "mx-1.5 inline-block w-20 leading-5 rounded-md border border-line bg-transparent px-2 py-1.5 text-[13px] text-ink";
export const when = (t: number) => new Date(t).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
export const ROSE = { color: "var(--ac-rose)" };
export const AMBER = { color: "var(--ac-amber)" };
