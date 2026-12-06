"use client";

import { useEffect, useRef, useState } from "react";
import StatusOrb from "./ui/StatusOrb";
import { mayReload, versionSay, type BuildPoint, type VersionSay, type Where } from "@/lib/versionWatchRules";

/**
 * Says so when Daedalus is updating or restarting where this page came from, and reloads the page once the new
 * version is up (rule 90). A page open at a machine asks that machine (GET /api/build). A page open on the web
 * front asks the FRONT (GET /_front/api/build): its pages are the front's own build, redeployed on every push,
 * and the build a machine answers with is not this page's.
 */

const RELOADED_FOR = "mc-reloaded-for";

function inField(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA") return !!(el as HTMLTextAreaElement).value;
  if (el.tagName === "INPUT") return !!(el as HTMLInputElement).value && !["checkbox", "radio", "button", "submit", "range"].includes((el as HTMLInputElement).type);
  return false;
}

const isPoint = (j: unknown): j is BuildPoint => !!j && typeof j === "object" && "running" in (j as object);

export default function VersionWatch() {
  const [say, setSay] = useState<VersionSay>({ kind: "none" });
  const first = useRef<BuildPoint | null>(null);
  const misses = useRef(0);
  const lastInput = useRef(0);
  const was = useRef<VersionSay["kind"]>("none");
  /** who answers for this page's build; not known until one of them has answered */
  const where = useRef<Where | null>(null);

  useEffect(() => {
    let stop = false;
    let busy = false;
    let timer = 0;
    const onInput = () => {
      lastInput.current = Date.now();
    };
    window.addEventListener("input", onInput, true);
    const again = (s: VersionSay) => {
      was.current = s.kind;
      setSay(s);
      window.clearTimeout(timer);
      // after a missed answer ask again soon: the second miss is what gets said, and 20 s more is a long time to press dead buttons
      timer = window.setTimeout(() => void tick(), s.kind === "none" && misses.current === 0 ? 20_000 : 4_000);
    };
    const tick = async () => {
      if (stop || busy) return;
      // the browser itself says there is no network: nothing to learn by asking, and nothing to blame
      if (navigator.onLine === false) return again({ kind: "none" });
      busy = true;
      let now: BuildPoint | null = null;
      let signedOut = false;
      // FrontFlag has usually found out by now which of the two serves this page
      const told = document.documentElement.dataset.where;
      if (!where.current && (told === "front" || told === "machine")) where.current = told;
      try {
        if (where.current !== "machine") {
          // only the web front answers under /_front: a machine has no such page
          const r = await fetch("/_front/api/build", { cache: "no-store" });
          if (r.status === 401) {
            where.current = "front";
            signedOut = true; // the sign-in ran out: the next thing the page asks for sends it to the sign-in
          } else if (r.ok) {
            const j: unknown = await r.json();
            if (isPoint(j)) {
              where.current = "front";
              now = j;
            }
          } else if (r.status === 404 && !where.current) where.current = "machine";
        }
        if (where.current === "machine") {
          const r = await fetch("/api/build", { cache: "no-store" });
          if (r.ok) {
            const j: unknown = await r.json();
            if (isPoint(j)) now = j;
          }
        }
      } catch {
        /* no answer: counted below */
      }
      busy = false;
      if (stop) return;
      if (signedOut) return again({ kind: "none" });
      if (now) {
        misses.current = 0;
        if (!first.current) first.current = now;
      } else misses.current++;
      // nobody has answered yet: word it for where the page says it is (FrontFlag)
      const asked: Where = where.current ?? (document.documentElement.dataset.front ? "front" : "machine");
      const s = versionSay(first.current, now, misses.current, Date.now(), was.current, asked);
      let reloadedFor: string | null = null;
      try {
        reloadedFor = sessionStorage.getItem(RELOADED_FOR);
      } catch {
        /* storage off: the page still reloads once, because the next page starts from the new build */
      }
      if (s.kind === "reload" && mayReload(s, { lastInputAt: lastInput.current, inField: inField(), reloadedFor, nowMs: Date.now() })) {
        try {
          sessionStorage.setItem(RELOADED_FOR, s.key);
        } catch {
          /* as above */
        }
        window.location.reload();
        return;
      }
      again(s);
    };
    // a phone stops a page's timers while it is in the background: ask the moment the page is looked at again
    const onShow = () => {
      if (!document.hidden) void tick();
    };
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("online", onShow);
    timer = window.setTimeout(() => void tick(), 4_000);
    return () => {
      stop = true;
      window.clearTimeout(timer);
      window.removeEventListener("input", onInput, true);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("online", onShow);
    };
  }, []);

  if (say.kind === "none") return null;
  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 bottom-4 z-[70] flex justify-center px-4">
      <div className="pointer-events-auto flex max-w-xl items-start gap-3 rounded-xl border border-line px-4 py-3 text-[12px] leading-relaxed text-ink shadow-lg" style={{ background: "var(--color-panel)" }}>
        <span className="mt-1 shrink-0">
          <StatusOrb accent="amber" pulsing={say.kind !== "reload"} size={7} />
        </span>
        <span className="min-w-0">{say.text}</span>
        {say.kind === "reload" && (
          <button type="button" onClick={() => window.location.reload()} className="shrink-0 cursor-pointer rounded-md border border-line px-2 py-0.5 font-mono text-[11px] text-ink hover:border-line-bright">
            Reload
          </button>
        )}
      </div>
    </div>
  );
}
