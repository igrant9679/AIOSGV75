"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SessionSummary } from "@/lib/sessions";
import type { SessionJob } from "@/lib/sessionActions";
import { haveOf, mergeParts } from "@/lib/answerPartsRules";
import { threadOf, type LightThread } from "@/lib/threadPartsRules";
import { unreadOf } from "@/lib/liveReplyRules";
import { imageBase } from "./ThreadImages";
import { sessionsPost } from "./sessionsPost";

/**
 * A session's thread, kept current: on this machine read from its file, on another over the LAN, or fetched through the vault. The list
 * (SessionPanel.tsx) and the session's own page show the same.
 */
export function useThread({ s, local, refresh, jobs, reloadJobs }: { s: SessionSummary; local: boolean; refresh: number; jobs: SessionJob[]; reloadJobs: () => void }) {
  const [thread, setThread] = useState<LightThread | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);

  // a full thread fetched from another machine
  const fetched = useMemo(
    () => jobs.filter((j) => j.mode === "thread" && j.key === s.key).sort((a, b) => b.createdAt - a.createdAt)[0],
    [jobs, s.key],
  );

  // another machine's session: read it straight over the LAN when that works (live)
  const [lan, setLan] = useState<"unknown" | "up" | "down">("unknown");
  useEffect(() => setLan("unknown"), [s.key]);

  /** which thread is on the page: asked with it, only its blocks that changed are sent (rule 318; a machine on an older version
   *  sends the whole of it with a `tag`, or "the same": rule 258) */
  const have = useRef<{ of: string; answer: Record<string, unknown> } | null>(null);
  const showing = useRef("");
  showing.current = `${s.key}|${all}`;
  const load = useCallback(async () => {
    setLoading(true);
    const page = `${s.key}|${all}`;
    const look = (of: string) => {
      const base = have.current?.of === of ? have.current : null;
      return {
        known: `&light=1&have=${encodeURIComponent(typeof base?.answer.tag === "string" ? base.answer.tag : haveOf(base?.answer))}`,
        take: (b: Record<string, unknown>) => {
          // the page shows another session by now, or another look came in first and these are changes to what it no longer has
          if (b.same || showing.current !== page || (base && have.current !== base)) return;
          const answer = mergeParts<Record<string, unknown>>(base?.answer ?? null, b);
          if (answer === base?.answer) return;
          have.current = { of, answer };
          setThread(threadOf(answer));
        },
      };
    };
    try {
      if (!local && lan !== "down") {
        const { known, take } = look(`${page}|lan`);
        const r = await fetch(`/api/hub/sessions?lanThread=${encodeURIComponent(s.key)}&host=${encodeURIComponent(s.host)}&limit=${all ? 0 : 600}${known}`);
        if (r.ok) {
          take((await r.json()) as Record<string, unknown>);
          setError(null);
          setLan("up");
          return;
        }
        setLan("down");
      }
      const { known, take } = look(local ? page : `${page}|${fetched?.id}`);
      const url = local
        ? `/api/hub/sessions?thread=${encodeURIComponent(s.key)}&limit=${all ? 0 : 600}${known}`
        : fetched?.status === "done"
          ? `/api/hub/sessions?jobThread=${encodeURIComponent(fetched.id)}${known}`
          : null;
      if (!url) {
        setThread(null);
        setError(null);
        have.current = null;
        return;
      }
      const r = await fetch(url);
      const b = (await r.json()) as Record<string, unknown> & { error?: string };
      if (r.ok) {
        take(b);
        setError(null);
      } else setError(b.error ?? `HTTP ${r.status}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [local, lan, s.key, s.host, all, fetched?.id, fetched?.status]);

  useEffect(() => {
    load();
  }, [load, refresh]);
  // live sessions - on this machine, or another one over the LAN: keep the thread current
  const live = s.status !== "ended" && (local || lan === "up");
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 4_000);
    return () => clearInterval(t);
  }, [live, load]);
  // rule 293: sent into its window, and not read yet (another machine's session shows the message itself, below)
  const unread = local && thread ? unreadOf(jobs, s.key, thread.entries.filter((e) => e.kind === "user").map((e) => ({ ts: e.ts, text: e.text })), s.status === "running", Date.now(), thread.truncated ? thread.entries[0]?.ts : 0) : [];
  const askRemote = async () => {
    setAsking("Asking…");
    const r = await sessionsPost({ action: "thread", key: s.key });
    setAsking(r.error ?? null);
    reloadJobs();
  };

  const tools = thread?.entries.filter((e) => e.kind === "tool").length ?? 0;
  const msgs = thread ? thread.entries.length - tools : 0;
  // pictures are read where the session lives: here, or over the LAN; a thread fetched through the vault has none
  const imgBase = local ? imageBase(s.key) : lan === "up" ? imageBase(s.key, s.host) : null;
  const step = local
    ? `/api/hub/sessions?thread=${encodeURIComponent(s.key)}`
    : lan === "up"
      ? `/api/hub/sessions?lanThread=${encodeURIComponent(s.key)}&host=${encodeURIComponent(s.host)}`
      : fetched ? `/api/hub/sessions?jobThread=${encodeURIComponent(fetched.id)}` : null;

  return { thread, error, loading, live, lan, fetched, unread, asking, askRemote, load, loadAll: () => setAll(true), all, tools, msgs, imgBase, step };
}
