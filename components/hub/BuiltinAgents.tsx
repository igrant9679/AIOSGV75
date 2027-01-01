"use client";

import Link from "next/link";
import { useState } from "react";
import { agentGlyph } from "@/lib/glyphRules";
import Markdown from "../Markdown";
import Glyph from "../ui/Glyph";
import { useAgentApi } from "./useAgentApi";

/** Rule 148: the owner's built-in agents as agents (Agents page): status, what waits on you, on/off, Run now, Ask. */
type Agent = { id: string; module: string; name: string; icon: string; role: string; href: string; on: boolean; status: string; setup?: string; waiting: number; canRun: boolean; runLabel?: string };
type View = { error?: string; home?: { label: string; isThis: boolean }; agents?: Agent[] };

const primary = "cursor-pointer rounded-lg px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-40";
const ghost = "cursor-pointer rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink-dim disabled:opacity-40";

function Card({ a, busy, run, reload }: { a: Agent; busy: string | null; run: ReturnType<typeof useAgentApi<View>>["run"]; reload: () => void }) {
  const [q, setQ] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const toggle = async (on: boolean) => {
    setSwitching(true);
    try {
      const r = await fetch("/api/modules", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: a.module, on }) });
      const j = await r.json().catch(() => ({}));
      setSaid(r.ok && !j.error ? (on ? "Switched on." : "Switched off: nothing is deleted.") : j.error || "Couldn't switch it.");
      reload();
    } finally {
      setSwitching(false);
    }
  };
  return (
    <div className="panel flex flex-col gap-2 p-4" style={{ opacity: a.on ? 1 : 0.6 }}>
      <div className="flex items-center gap-2">
        <Glyph of={agentGlyph(a.id)} size="lg" calm={<span className="text-xl">{a.icon}</span>} />
        <span className="min-w-0 flex-1">
          <b className="block truncate text-[14px] text-ink">{a.name}</b>
          <span className="block truncate text-[11px] text-ink-faint">{a.status}</span>
        </span>
        {a.waiting > 0 && (
          <Link href="/inbox" className="rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: "var(--ac-amber)", color: "var(--on-accent)" }} title="Waiting on you (also on the Board and Inbox)">
            {a.waiting} for you
          </Link>
        )}
        <label className="flex cursor-pointer items-center gap-1 text-[11px] text-ink-faint" title="Switch this agent on or off (nothing is deleted)">
          <input type="checkbox" checked={a.on} disabled={switching} onChange={(e) => void toggle(e.target.checked)} /> on
        </label>
      </div>
      <p className="text-[12px] leading-5 text-ink-dim">{a.role}</p>
      {a.setup && <p className="text-[12px]" style={{ color: "var(--ac-amber)" }}>To start: {a.setup}</p>}
      {answer && (
        <div className="max-h-72 overflow-y-auto rounded-lg border border-line px-3 py-2 text-[12px] text-ink">
          <Markdown>{answer}</Markdown>
        </div>
      )}
      {said && <p className="text-[12px] text-ink">{said}</p>}
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
        <input
          value={q}
          disabled={!a.on}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && q.trim()) (e.currentTarget.nextElementSibling as HTMLButtonElement | null)?.click();
          }}
          placeholder={`Ask ${a.name.toLowerCase()}…`}
          aria-label={`Ask ${a.name}`}
          className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-transparent px-2 text-[12px] text-ink outline-none"
        />
        <button
          type="button"
          className={primary}
          style={{ background: "var(--ac-violet)" }}
          disabled={!a.on || !q.trim() || busy === `ask-${a.id}`}
          onClick={() => void run(`ask-${a.id}`, { action: "ask", id: a.id, question: q }, () => "").then((j) => { if (j?.answer) { setAnswer(String(j.answer)); setSaid(null); } })}
        >
          {busy === `ask-${a.id}` ? "Thinking…" : "Ask"}
        </button>
        {a.canRun && (
          <button type="button" className={ghost} disabled={busy === `run-${a.id}`} onClick={() => void run(`run-${a.id}`, { action: "run", id: a.id }, () => "").then((j) => j?.said && setSaid(String(j.said)))}>
            {busy === `run-${a.id}` ? "Working…" : a.runLabel}
          </button>
        )}
        <Link href={a.href} className={ghost}>Open</Link>
      </div>
    </div>
  );
}

export default function BuiltinAgents() {
  const { v, msg, busy, run, load } = useAgentApi<View>("/api/builtin-agents", 20_000, "the agents page");
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-2">
        <p className="text-[14px] font-semibold text-ink">Your standing agents</p>
        <p className="text-[12px] text-ink-faint">Always on, each with its own job{v?.home && !v.home.isThis ? `; they run on ${v.home.label}, so they keep going when this machine is off` : ""}. What they need from you is also on the Board and in the Inbox.</p>
      </div>
      {v?.error && <p className="text-[12px]" style={{ color: "var(--ac-rose)" }}>{v.error}</p>}
      {msg && <p className="text-[12px]" style={{ color: "var(--ac-rose)" }}>{msg}</p>}
      <div className="grid gap-3 lg:grid-cols-2">
        {(v?.agents ?? []).map((a) => <Card key={a.id} a={a} busy={busy} run={run} reload={load} />)}
      </div>
    </div>
  );
}
