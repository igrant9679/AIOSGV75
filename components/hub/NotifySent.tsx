"use client";

import { useCallback, useEffect, useState } from "react";
import { ACCENTS } from "@/lib/accents";
import { sentShort, toldSays, type NotifyEntry, type NotifyView } from "@/lib/notifyLogRules";
import { FoldCard } from "../InboxParts";
import FewFirst from "../ui/FewFirst";
import { ago } from "./common";

const SPANS: [string, string, string][] = [
  ["24h", "Last day", "in the last day"],
  ["7d", "7 days", "in the last 7 days"],
  ["30d", "30 days", "in the last 30 days"],
];

/** One of them: what it said, when, and how far it got. A tap shows all of it: the whole text, who sent it, every device. */
function Told({ e }: { e: NotifyEntry }) {
  const [open, setOpen] = useState(false);
  const well = e.ok || Boolean(e.passed);
  const day = new Date(e.at).toDateString() === new Date().toDateString();
  const time = new Date(e.at).toLocaleString([], { ...(day && !open ? {} : { month: "short", day: "numeric" }), hour: "numeric", minute: "2-digit" });
  return (
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full cursor-pointer gap-2 border-t border-line py-2 text-left text-[12px]">
      <span className="shrink-0" style={{ color: e.ok || e.passed === "home" ? ACCENTS.lime.base : e.passed ? "var(--color-ink-faint)" : ACCENTS.rose.base }} title={e.ok ? "got through" : e.passed ? e.detail : "didn't get through"}>
        {e.ok ? "✓" : e.passed === "home" ? "→" : e.passed ? "·" : "✕"}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block break-words text-ink ${open ? "" : "line-clamp-2"}`}>{e.what || "(no text)"}</span>
        <span className="block break-words pt-0.5 text-[11px] text-ink-faint">
          {open ? `${time} (${ago(e.at)} ago) · from ${e.label || e.host}${e.passed ? "" : e.channel === "phone" ? " · phone notification" : " · Telegram"} · ` : `${time} · `}
          <span style={{ color: well ? undefined : ACCENTS.rose.base }}>{open ? e.detail : sentShort(e)}</span>
        </span>
      </span>
    </button>
  );
}

/**
 * What you were told (rule 113): every phone notification and Telegram message the network's machines sent, and
 * whether it got through. The owner's: GET /api/notify-log refuses everyone else. Folded (rule 350): one line says it all
 * got through, which is what is looked for here on most days.
 */
export function NotifySent() {
  const [span, setSpan] = useState("24h");
  const [view, setView] = useState<NotifyView | null>(null);
  const [err, setErr] = useState<string | null>(null);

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

  const stale = view?.machines.filter((m) => !m.self && Date.now() - m.publishedAt > 7 * 3_600_000) ?? [];
  const when = SPANS.find(([v]) => v === span)![2];
  const says = toldSays(view ? (view.told ?? { alerts: view.counts.phone + view.counts.telegram, failed: view.counts.failed }) : null, when);
  return (
    <FoldCard title="What you were told" says={err && !view ? { text: err, bad: true } : says}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="studio-seg flex gap-1">
          {SPANS.map(([v, l]) => (
            <button
              key={v}
              type="button"
              aria-pressed={span === v}
              onClick={() => {
                setSpan(v);
                setView(null);
              }}
              className={`min-h-[32px] cursor-pointer rounded-md px-2.5 text-[12px] ${span === v ? "bg-[var(--color-panel-2)] text-ink" : "text-ink-faint"}`}
            >
              {l}
            </button>
          ))}
        </div>
        {view && view.counts.phone > 0 && view.counts.telegram > 0 && (
          <span className="text-[12px] text-ink-faint">
            {view.counts.phone} to phones, {view.counts.telegram} on Telegram
          </span>
        )}
      </div>
      <p className="mt-2 text-[12px] leading-relaxed text-ink-dim">
        {says.text} Every phone notification and Telegram message of your machines is here; a tap shows the whole text, which machine sent it and to which devices.
      </p>
      {err && <p className="mt-2 text-[12px]" style={{ color: ACCENTS.amber.base }}>{err}</p>}
      {view && view.entries.length > 0 && (
        <div className="mt-2">
          <FewFirst key={span} of={view.entries} few={8} draw={(e) => <Told key={`${e.host}-${e.at}-${e.channel}-${e.what.slice(0, 20)}`} e={e} />} />
        </div>
      )}
      {stale.length > 0 && (
        <p className="mt-2 text-[11px] text-ink-faint">
          Not shared for a while (off, or on an older version): {stale.map((m) => `${m.label} ${m.publishedAt ? `${ago(m.publishedAt)} ago` : ""}`.trim()).join(", ")}.
        </p>
      )}
    </FoldCard>
  );
}
