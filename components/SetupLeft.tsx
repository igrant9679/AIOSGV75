"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ACCENTS } from "@/lib/accents";
import { readAnswer } from "@/lib/apiAnswer";
import type { SetupItem } from "@/lib/setupLeftRules";
import { SmallButton } from "./hub/SessionPanel";
import Panel from "./ui/Panel";
import { setupLeftSays } from "@/lib/settingsSaysRules";

/**
 * Rule 229: what is left for the owner to set up, worked out from what is really set up (lib/setupLeftRules.ts). The
 * whole list is at the top of Settings; the Inbox shows one line, and only when something needs the owner now.
 */
interface View {
  items: SetupItem[];
  line: string;
  now: number;
  home?: { label: string };
  error?: string;
}

function Row({ i, busy, onSkip }: { i: SetupItem; busy: boolean; onSkip: (id: string, skip: boolean) => void }) {
  return (
    <li className="flex flex-col gap-1 border-b border-line py-3 last:border-b-0">
      <p className="text-[13px] font-semibold text-ink">{i.title}</p>
      <p className="text-[12px] leading-relaxed text-ink-dim">{i.why}</p>
      <p className="text-[12px] leading-relaxed text-ink">{i.how}</p>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Link href={i.href} className="rounded-md border border-line px-2.5 py-1 text-[12px] text-ink hover:bg-white/[0.06]">{i.link}</Link>
        <SmallButton disabled={busy} onClick={() => onSkip(i.id, true)}>Not for me</SmallButton>
        {i.atMachine && <span className="text-[11px] text-ink-faint">Done on one of your machines, not through the web front.</span>}
      </div>
    </li>
  );
}

export default function SetupLeftPanel() {
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (init?: RequestInit) => {
    const r = (await readAnswer(fetch("/api/setup-left", init), "The setup list")) as unknown as View;
    if (r.error) setErr(r.error);
    else {
      setErr("");
      setV(r);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const skip = async (id: string, on: boolean) => {
    setBusy(true);
    await load({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: on ? "skip" : "unskip", id }) });
    setBusy(false);
  };

  const of = (f: (i: SetupItem) => boolean) => (v?.items ?? []).filter(f);
  const now = of((i) => i.state === "todo" && i.when === "now");
  const later = of((i) => i.state === "todo" && i.when === "later");
  const unknown = of((i) => i.state === "unknown");
  const skipped = of((i) => i.state === "skipped");
  const done = of((i) => i.state === "done");
  return (
    <Panel title="Left to set up" says={err ? { text: err, bad: true } : setupLeftSays(v)}>
      <div className="flex flex-col gap-2 p-5">
        <p className="text-[13px] text-ink-dim">{v ? v.line : err ? "" : "Looking at what is set up…"}</p>
        {err && <p className="text-[12px]" style={{ color: ACCENTS.amber.base }}>{err}</p>}
        {now.length > 0 && <ul className="flex flex-col">{now.map((i) => <Row key={i.id} i={i} busy={busy} onSkip={(id, s) => void skip(id, s)} />)}</ul>}
        {later.length > 0 && (
          <details className="border-t border-line pt-2">
            <summary className="cursor-pointer text-[12px] font-medium text-ink">{`When you like: ${later.map((i) => i.title).slice(0, 3).join(", ")}${later.length > 3 ? ` and ${later.length - 3} more` : ""}`}</summary>
            <ul className="flex flex-col">{later.map((i) => <Row key={i.id} i={i} busy={busy} onSkip={(id, s) => void skip(id, s)} />)}</ul>
          </details>
        )}
        {unknown.length > 0 && <p className="text-[12px] text-ink-faint">{`Couldn't be checked just now: ${unknown.map((i) => i.title).join(", ")}.`}</p>}
        {(done.length > 0 || skipped.length > 0) && (
          <details className="border-t border-line pt-2">
            <summary className="cursor-pointer text-[12px] text-ink-dim">{[done.length ? `${done.length} set up` : "", skipped.length ? `${skipped.length} not for you` : ""].filter(Boolean).join(", ")}</summary>
            <ul className="flex flex-col gap-1 pt-2">
              {done.map((i) => (
                <li key={i.id} className="flex items-baseline gap-2 text-[12px] text-ink-dim">
                  <span style={{ color: ACCENTS.lime.base }}>✓</span>
                  <Link href={i.href} className="hover:underline">{i.title}</Link>
                </li>
              ))}
              {skipped.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-2 text-[12px] text-ink-faint">
                  <span>{i.title}</span>
                  <SmallButton disabled={busy} onClick={() => void skip(i.id, false)}>Put it back</SmallButton>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </Panel>
  );
}

/** The Inbox's one line: only when something needs the owner now, and only theirs (anyone else gets no answer). */
export function SetupLeftLine() {
  const [titles, setTitles] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void readAnswer(fetch("/api/setup-left"), "The setup list").then((r) => {
      const items = (r as unknown as View).items;
      if (live && Array.isArray(items)) setTitles(items.filter((i) => i.state === "todo" && i.when === "now").map((i) => i.title));
    }, () => {});
    return () => {
      live = false;
    };
  }, []);
  if (!titles.length) return null;
  return (
    <p className="rounded-2xl border border-line px-4 py-3 text-[13px] leading-relaxed text-ink-dim">
      {`Still to set up: ${titles.join("; ")}. `}
      <Link href="/settings#left-to-set-up" className="underline">See how</Link>
    </p>
  );
}
