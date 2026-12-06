"use client";

import { useEffect, useRef, useState } from "react";
import { askBuild, pageBuild } from "@/lib/buildAsk";
import { crashSay, type CrashSay, type Where } from "@/lib/versionWatchRules";

/**
 * For the error screens (app/error.tsx, app/global-error.tsx): find out whether the page broke because Daedalus
 * changed under it, and if so load it again without anyone pressing anything (rule 90). The framework's own
 * error screen has a Reload button and nothing else, so a window that crashed during an update stayed crashed.
 */

const LAST = "mc-crash-reload";

function lastReload(): { key: string; at: number } | null {
  try {
    const j = JSON.parse(sessionStorage.getItem(LAST) ?? "null") as { key?: unknown; at?: unknown } | null;
    return j && typeof j.key === "string" && typeof j.at === "number" ? { key: j.key, at: j.at } : null;
  } catch {
    return null;
  }
}

export function useCrashRecover(error: Error): CrashSay {
  const [say, setSay] = useState<CrashSay>({ kind: "stay" });
  const misses = useRef(0);
  const where = useRef<Where | null>(null);
  const waited = useRef(false);
  const message = error?.message ?? "";

  useEffect(() => {
    let stop = false;
    let timer = 0;
    const tick = async () => {
      if (stop) return;
      const page = pageBuild();
      if (!where.current && page) where.current = page.where;
      const a = await askBuild(where.current);
      if (stop) return;
      if (a.where) where.current = a.where;
      // the sign-in ran out on the web front: loading the page again is what takes the person to the sign-in
      if (a.signedOut) return window.location.reload();
      misses.current = a.now ? 0 : misses.current + 1;
      const asked: Where = where.current ?? (document.documentElement.dataset.front ? "front" : "machine");
      const s = crashSay({ message, first: page?.first ?? null, now: a.now, misses: misses.current, nowMs: Date.now(), last: lastReload(), where: asked, waited: waited.current });
      waited.current = s.kind === "wait";
      if (s.kind === "reload") {
        try {
          sessionStorage.setItem(LAST, JSON.stringify({ key: s.key, at: Date.now() }));
        } catch {
          /* storage off: the next page starts from the new build, so it does not crash for this reason again */
        }
        setSay(s);
        window.location.reload();
        return;
      }
      setSay(s);
      // while waiting, ask often: the moment the new version answers is the moment to load it
      timer = window.setTimeout(() => void tick(), s.kind === "wait" ? 3_000 : 15_000);
    };
    void tick();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [message]);

  return say;
}
