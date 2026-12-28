"use client";

import { useCallback, useEffect, useState } from "react";
import { ACCENTS } from "@/lib/accents";
import type { NotifyView } from "@/lib/notifyLogRules";
import { ago } from "./common";

const SPANS: [string, string][] = [
  ["24h", "Last day"],
  ["7d", "Last 7 days"],
  ["30d", "Last 30 days"],
];

/**
 * What you were told (rule 113): every phone notification and Telegram message the network's machines sent, and
 * whether it got through. The owner's: GET /api/notify-log refuses everyone else.
 */
export function NotifySent() {
  const [span, setSpan] = useState("24h");
  const [view, setView] = useState<NotifyView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [all, setAll] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/notify-log?span=${span}`, { cache: "no-store" });
      const j = (await r.json()) as NotifyView & { error?: string };
      if (j.error) setErr(j.error);
      else {
        setView(j);
        setErr(null);
      }
    } catch {
      setErr("Couldn't read the notifications log.");
    }
  }, [span]);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 60_000);
    return () => clearInterval(id);
  }, [load]);

  const shown = view ? (all ? view.entries : view.entries.slice(0, 12)) : [];
  const stale = view?.machines.filter((m) => !m.self && Date.now() - m.publishedAt > 7 * 3_600_000) ?? [];
  return (
    <div className="rounded-2xl border border-line px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex-1 text-[13px] font-medium text-ink">What you were told</p>
        <div className="studio-seg flex gap-1">
          {SPANS.map(([v, l]) => (
            <button
              key={v}
              type="button"
              onClick={() => setSpan(v)}
              className={`cursor-pointer rounded-md px-2 py-0.5 text-[11px] ${span === v ? "bg-[var(--color-panel-2)] text-ink" : "text-ink-faint"}`}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-1 text-[12px] leading-relaxed text-ink-dim">
        Every phone notification and Telegram message your machines sent, which machine sent it, and whether it got through.
        {view && ` ${view.counts.phone} to phones, ${view.counts.telegram} on Telegram${view.counts.failed ? `, ${view.counts.failed} didn't get through` : ""}.`}
      </p>
      {err && <p className="mt-2 text-[12px]" style={{ color: ACCENTS.amber.base }}>{err}</p>}
      {view && !view.entries.length && <p className="mt-2 text-[12px] text-ink-faint">Nothing was sent in this time.</p>}
      {shown.map((e, i) => (
        <div key={`${e.host}-${e.at}-${i}`} className="mt-2 flex gap-2 border-t border-line pt-2 text-[12px]">
          <span className="shrink-0" style={{ color: e.ok || e.passed === "home" ? ACCENTS.lime.base : e.passed ? "var(--color-ink-faint)" : ACCENTS.rose.base }} title={e.ok ? "got through" : e.passed ? e.detail : "didn't get through"}>
            {e.ok ? "✓" : e.passed === "home" ? "→" : e.passed ? "·" : "✕"}
          </span>
          <div className="min-w-0 flex-1">
            <p className="break-words text-ink">{e.what || "(no text)"}</p>
            <p className="mt-0.5 text-[11px] text-ink-faint">
              {e.passed ? "" : e.channel === "phone" ? "Phone · " : "Telegram · "}from {e.label || e.host} · {new Date(e.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })} ({ago(e.at)} ago) ·{" "}
              <span style={{ color: e.ok || e.passed ? undefined : ACCENTS.rose.base }}>{e.detail}</span>
            </p>
          </div>
        </div>
      ))}
      {view && view.entries.length > 12 && (
        <button type="button" className="mt-2 cursor-pointer text-[11px] text-ink-faint underline" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${view.entries.length}`}
        </button>
      )}
      {stale.length > 0 && (
        <p className="mt-2 text-[11px] text-ink-faint">
          Not shared for a while (off, or on an older version): {stale.map((m) => `${m.label} ${m.publishedAt ? `${ago(m.publishedAt)} ago` : ""}`.trim()).join(", ")}.
        </p>
      )}
    </div>
  );
}
