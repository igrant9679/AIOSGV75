"use client";

import { useEffect, useRef, useState } from "react";
import StatusOrb from "./ui/StatusOrb";
import { mayReload, versionSay, type BuildPoint, type VersionSay } from "@/lib/versionWatchRules";

/**
 * Says so when this machine is updating or restarting Daedalus, and reloads the page once the new version is
 * up (rule 90). At a machine only: on the web front the pages come from the front's own build, and the build
 * a machine answers with is not this page's.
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

export default function VersionWatch() {
  const [say, setSay] = useState<VersionSay>({ kind: "none" });
  const first = useRef<BuildPoint | null>(null);
  const misses = useRef(0);
  const lastInput = useRef(0);
  const was = useRef<VersionSay["kind"]>("none");

  useEffect(() => {
    let stop = false;
    let timer = 0;
    const onInput = () => {
      lastInput.current = Date.now();
    };
    window.addEventListener("input", onInput, true);
    const tick = async () => {
      if (stop) return;
      let s: VersionSay = { kind: "none" };
      if (!document.documentElement.dataset.front) {
        let now: BuildPoint | null = null;
        try {
          const r = await fetch("/api/build", { cache: "no-store" });
          if (r.ok) now = (await r.json()) as BuildPoint;
        } catch {
          /* no answer: counted below */
        }
        if (stop) return;
        if (now) {
          misses.current = 0;
          if (!first.current) first.current = now;
        } else misses.current++;
        s = versionSay(first.current, now, misses.current, Date.now(), was.current);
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
      }
      was.current = s.kind;
      setSay(s);
      timer = window.setTimeout(() => void tick(), s.kind === "none" ? 20_000 : 4_000);
    };
    timer = window.setTimeout(() => void tick(), 4_000);
    return () => {
      stop = true;
      window.clearTimeout(timer);
      window.removeEventListener("input", onInput, true);
    };
  }, []);

  if (say.kind === "none") return null;
  return (
    <div role="status" className="machine-only pointer-events-none fixed inset-x-0 bottom-4 z-[70] flex justify-center px-4">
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
