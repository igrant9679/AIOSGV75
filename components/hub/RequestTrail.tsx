"use client";

import { useEffect, useState } from "react";
import { sessionHref } from "@/lib/sessionAddress";
import { dayTime } from "@/lib/hourWords";
import { plainText } from "@/lib/plainAlertRules";
import Link from "next/link";
import type { FlowRequest, FlowStage, StepState } from "@/lib/flowRules";

/** Colours of a request's stage, shared by Flow and the Board tracker. */
export const STAGE_COLOR: Record<FlowStage, string> = {
  held: "var(--ac-amber)",
  queued: "var(--color-ink-dim)",
  running: "var(--ac-lime)",
  done: "var(--ac-violet)",
  failed: "var(--ac-rose)",
};
export const STAGE_LABEL: Record<FlowStage, string> = { held: "held", queued: "queued", running: "running", done: "done", failed: "failed" };

const STEP_COLOR: Record<StepState, string> = { done: "var(--ac-violet)", now: "var(--ac-lime)", todo: "var(--color-line)", failed: "var(--ac-rose)" };

const when = (at?: number) => (at ? dayTime(at, Date.now()) : "");

/**
 * One request's trail: asked → routed (and why) → held / queued (its place in line) → running (the live step) →
 * result, like a parcel's tracking, with the result and links to the thread and Work.
 */
export function RequestTrail({ r, compact }: { r: FlowRequest; compact?: boolean }) {
  const steps = r.steps.filter((s) => s.detail || s.state !== "todo" || s.name === "Result");
  const stage = r.needsYou ? "needs you" : r.stopped ? "stopped" : STAGE_LABEL[r.stage];
  return (
    <div className="flex flex-col gap-2">
      {!compact && (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <p className="text-[14px] font-semibold text-ink">{r.title}</p>
          <span className="font-mono text-[11px] text-ink-faint">
            {r.source}
            {r.machine ? ` → ${r.machine}` : ""}
            {r.engine ? ` · ${r.engine}` : ""}
          </span>
          <span className="ml-auto rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold" style={{ color: r.needsYou ? "var(--ac-amber)" : STAGE_COLOR[r.stage], border: `1px solid color-mix(in srgb, ${r.needsYou ? "var(--ac-amber)" : STAGE_COLOR[r.stage]} 45%, transparent)` }}>
            {stage}
            {r.position ? ` · #${r.position} in line` : ""}
          </span>
        </div>
      )}
      <ol className={`grid gap-1.5 ${compact ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-6"}`} aria-label="Where this request is">
        {steps.map((s) => (
          <li key={s.name} className="min-w-0 px-2 py-1.5" style={{ borderTop: `3px solid ${STEP_COLOR[s.state]}` }}>
            <p className="flex items-baseline gap-1.5 text-[11px] font-semibold" style={{ color: s.state === "todo" ? "var(--color-ink-faint)" : "var(--color-ink)" }}>
              {s.name}
              {s.state === "now" && <span className="font-mono text-[9px]" style={{ color: "var(--ac-lime)" }}>now</span>}
              <span className="ml-auto font-mono text-[10px] font-normal text-ink-faint">{when(s.at)}</span>
            </p>
            <p className="break-words text-[11px] leading-4 text-ink-dim">{s.detail || "—"}</p>
          </li>
        ))}
      </ol>
      {(r.result?.text || r.result?.error) && (
        <p className="line-clamp-4 whitespace-pre-line text-[12px] leading-4" style={{ color: r.result.error && r.stage === "failed" ? "var(--ac-rose)" : "var(--color-ink-dim)" }}>
          <span className="text-ink-faint">{r.result.error && r.stage === "failed" ? "Error: " : "Result: "}</span>
          {plainText((r.stage === "failed" && r.result.error ? r.result.error : r.result.text) ?? "")}
        </p>
      )}
      <div className="flex flex-wrap gap-3 text-[11px]">
        {r.result?.sessionKey && (
          <Link href={sessionHref(r.result.sessionKey)} className="text-ink-dim underline hover:text-ink">
            Open the thread
          </Link>
        )}
        {r.workId && (
          <Link href="/work" className="text-ink-dim underline hover:text-ink">
            {r.source === "LevelUp hand-off" ? "Open in Work (LevelUp hand-off)" : "Open in Work"}
          </Link>
        )}
        {r.why && <span className="text-ink-faint">Why {r.machine ?? "this machine"}: {r.why}</span>}
        {r.group && (
          <Link href={`/flow?track=${encodeURIComponent(r.id)}`} className="text-ink-faint underline hover:text-ink">
            Part of one request to {r.groupSize ?? "several"} machines
          </Link>
        )}
      </div>
    </div>
  );
}

/** The Board's "Track": fetch one request's trail by the Board item's id (job:<id> or work:<id>). */
export function TrackRequest({ id }: { id: string }) {
  const [r, setR] = useState<FlowRequest | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    const load = () =>
      fetch(`/api/flow?track=${encodeURIComponent(id)}`)
        .then((x) => x.json())
        .then((j) => {
          if (!on) return;
          if (j.error) setErr(j.error);
          else setR(j.request ?? null);
        })
        .catch((e) => on && setErr(String(e)));
    load();
    const t = setInterval(load, 15_000);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [id]);
  if (err) return <p className="text-[11px]" style={{ color: "var(--ac-rose)" }}>Couldn&apos;t load its trail: {err}</p>;
  if (r === undefined) return <p className="font-mono text-[11px] text-ink-faint">Finding where it is…</p>;
  if (!r) return <p className="text-[11px] text-ink-faint">No trail for this one: it isn&apos;t a fleet request, or it ended more than a day ago.</p>;
  return <RequestTrail r={r} compact />;
}
