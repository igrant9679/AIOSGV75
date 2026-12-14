"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import Panel from "../ui/Panel";
import StatusOrb from "../ui/StatusOrb";
import { SmallButton } from "./SessionPanel";
import { useMe } from "./PeoplePanel";
import type { PartResult, SelfTestRun } from "@/lib/selfTestRules";

/**
 * The daily self-test (rule 167). On Fleet it is one line and four dots with a link; on its own page (/selftest,
 * `full`) it shows each of the four parts with what every machine answered, the last 30 days, Run it now and the hour.
 */

type View = {
  settings: { on: boolean; hour: number };
  current?: SelfTestRun;
  last?: SelfTestRun;
  history: { id: string; at: number; ok: boolean; failed: string[] }[];
  parts: { id: string; title: string; what: string }[];
  summary: { level: "ok" | "info" | "warn"; text: string };
  master: string | null;
  masterLabel: string | null;
  paused: boolean;
};

const accentOf = (state: PartResult["state"] | undefined) => (state === "ok" ? "lime" : state === "failed" ? "rose" : state === "running" ? "amber" : "cyan");
const stateWord = (state: PartResult["state"] | undefined) => (state === "ok" ? "passed" : state === "failed" ? "failed" : state === "running" ? "running" : state === "skipped" ? "not judged" : "not run yet");
const when = (ts: number) => new Date(ts).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function SelfTestPanel({ full = false }: { full?: boolean }) {
  const [v, setV] = useState<View | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const me = useMe();
  const owner = !me || me.role === "owner";

  const load = useCallback(async () => {
    const r = await fetch("/api/selftest").then((x) => x.json()).catch(() => null);
    if (r?.settings) setV(r as View);
  }, []);
  const running = !!v?.current;
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), running ? 10_000 : 60_000);
    return () => clearInterval(t);
  }, [load, running]);

  const post = async (body: Record<string, unknown>) => {
    setBusy(true);
    const r = await fetch("/api/selftest", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      .then((x) => x.json())
      .catch((e: Error) => ({ ok: false, error: e.message }));
    if (body.action === "run" || r.error) setSaid({ ok: !!r.ok, text: String(r.message ?? r.error ?? "No answer.") });
    setBusy(false);
    void load();
  };

  if (!v) return null;
  const run = v.current ?? v.last;
  const partOf = (id: string) => run?.parts.find((p) => p.id === id);
  const tone = v.summary.level === "ok" ? "var(--ac-lime)" : v.summary.level === "warn" ? "var(--ac-rose)" : "var(--color-ink-dim)";

  const dots = (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {v.parts.map((p) => {
        const r = partOf(p.id);
        return (
          <span key={p.id} className="flex items-center gap-1.5" title={`${p.what}${r?.detail ? ` ${r.detail}` : ""}`}>
            <StatusOrb accent={accentOf(r?.state)} size={7} />
            <span className="text-ink-dim">{p.title}</span>
            <span className="font-mono text-[10px] text-ink-faint">{stateWord(r?.state)}</span>
          </span>
        );
      })}
    </div>
  );

  if (!full) {
    return (
      <Panel
        title="Daily self-test"
        right={
          <Link href="/selftest" className="font-mono text-[10px] text-ink-faint hover:text-ink">
            Details →
          </Link>
        }
      >
        <div className="flex flex-col gap-2 p-4 text-[11px]">
          <span style={{ color: tone }}>{v.current ? `Running now (started ${when(v.current.startedAt)}).` : v.summary.text}</span>
          {run && dots}
        </div>
      </Panel>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Panel
        title="Daily self-test"
        right={
          owner ? (
            <SmallButton accent disabled={busy || running} onClick={() => void post({ action: "run" })} title="The master starts it within a minute; it takes 5 to 20 minutes">
              {running ? "Running…" : "Run it now"}
            </SmallButton>
          ) : undefined
        }
      >
        <div className="flex flex-col gap-3 p-4 text-[11px]">
          <p className="text-ink-faint">
            Once a day {v.masterLabel ?? "the master"} proves the four things Daedalus is for, on every machine that is on. You are told on your phone and Telegram only when one of them fails; a pass says nothing.
          </p>
          <span className="text-[12px]" style={{ color: tone }}>
            {v.current ? `Running now (started ${when(v.current.startedAt)}).` : v.summary.text}
          </span>
          {said && <span style={{ color: said.ok ? "var(--ac-lime)" : "var(--ac-rose)" }}>{said.text}</span>}
          {v.paused && <span style={{ color: "var(--ac-amber)" }}>The fleet is paused, so the test waits until the pause is lifted.</span>}
          {!v.master && <span style={{ color: "var(--ac-amber)" }}>No machine is the master right now, so nothing runs the test.</span>}
          {run && (
            <span className="font-mono text-[10px] text-ink-faint">
              {v.current ? "This run" : "Last run"}: {when(run.startedAt)} on {run.byLabel}, {run.asked === "owner" ? "asked by you" : "the daily run"}, {run.expected.length} machine{run.expected.length === 1 ? "" : "s"} on
              {run.finishedAt ? `, took ${Math.max(1, Math.round((run.finishedAt - run.startedAt) / 60_000))} min` : ""}.
            </span>
          )}
          {owner && (
            <div className="flex flex-wrap items-center gap-2 text-ink-dim">
              <SmallButton disabled={busy} onClick={() => void post({ action: "settings", on: !v.settings.on })}>
                {v.settings.on ? "Switch the daily run off" : "Switch the daily run on"}
              </SmallButton>
              <label className="flex items-center gap-1.5">
                runs after
                <select
                  value={v.settings.hour}
                  disabled={busy || !v.settings.on}
                  onChange={(e) => void post({ action: "settings", hour: Number(e.target.value) })}
                  className="rounded-md border border-line bg-transparent px-1.5 py-1 font-mono text-[10px] text-ink"
                >
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, "0")}:00
                    </option>
                  ))}
                </select>
                on the master&apos;s clock
              </label>
            </div>
          )}
        </div>
      </Panel>

      {v.parts.map((p) => {
        const r = partOf(p.id);
        return (
          <Panel key={p.id} title={`${p.title} · ${stateWord(r?.state)}`}>
            <div className="flex flex-col gap-2 p-4 text-[11px]">
              <p className="text-ink-faint">{p.what}</p>
              {r?.detail && <span style={{ color: r.state === "failed" ? "var(--ac-rose)" : r.state === "ok" ? "var(--ac-lime)" : "var(--color-ink-dim)" }}>{r.detail}</span>}
              {p.id === "context" && run?.probe && (
                <span className="break-all font-mono text-[10px] text-ink-faint">
                  Asked about: {run.probe.folder} (a session noted on {run.probe.from})
                </span>
              )}
              {(r?.machines ?? []).map((m) => (
                <div key={m.host} className="flex flex-wrap items-baseline gap-2 rounded-lg border border-line px-3 py-1.5">
                  <StatusOrb accent={m.ok === true ? "lime" : m.ok === false ? "rose" : "amber"} size={7} />
                  <span className="font-semibold text-ink">{m.label}</span>
                  <span className="min-w-0 flex-1 text-ink-dim" style={m.ok === false ? { color: "var(--ac-rose)" } : undefined}>
                    {m.detail}
                  </span>
                </div>
              ))}
            </div>
          </Panel>
        );
      })}

      <Panel title={`The last ${v.history.length || 0} runs`}>
        <div className="flex flex-col gap-2 p-4 text-[11px]">
          {v.history.length === 0 ? (
            <span className="text-ink-faint">No run has finished yet.</span>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {v.history.map((h) => (
                <span
                  key={h.id}
                  title={`${when(h.at)}: ${h.ok ? "all passed" : `failed: ${h.failed.join(", ")}`}`}
                  className="h-4 w-4 rounded-[4px]"
                  style={{ background: h.ok ? "var(--ac-lime)" : "var(--ac-rose)", opacity: 0.85 }}
                />
              ))}
            </div>
          )}
          <span className="text-ink-faint">Green passed, red had a failure; hover for the day. The oldest is on the left.</span>
        </div>
      </Panel>
    </div>
  );
}
