"use client";

import Link from "next/link";
import { useState } from "react";
import { agentOrder, needsStart } from "@/lib/agentListRules";
import { agentGlyph } from "@/lib/glyphRules";
import { askHref } from "@/lib/inboxRules";
import { afterSent } from "@/lib/keptWords";
import Markdown from "../Markdown";
import Glyph from "../ui/Glyph";
import { useWords } from "../ui/useWords";
import WriteBox, { CameBack } from "../ui/WriteBox";
import { useAgentApi } from "./useAgentApi";

/**
 * Rule 148: the owner's built-in agents as agents (Agents page). Rule 348: a row each, those with something for the owner first. Eleven cards with a
 * paragraph, a field and three buttons were 2,500 pixels on a phone, and what an agent waited for stood nowhere. What it is for, Ask, Run now and the
 * switch are behind "more".
 */
type Agent = { id: string; module: string; name: string; icon: string; role: string; href: string; on: boolean; status: string; setup?: string; waiting: number; /** the first of them (not from a home on an older version) */ first?: { id: string; title: string }[]; canRun: boolean; runLabel?: string };
type View = { error?: string; home?: { label: string; isThis: boolean }; agents?: Agent[] };
type Run = ReturnType<typeof useAgentApi<View>>["run"];

const ghost = "min-h-[34px] cursor-pointer rounded-lg border border-line px-3 text-[12px] text-ink-dim hover:text-ink disabled:cursor-default disabled:opacity-40";
const ROSE = { color: "var(--ac-rose)" };

function More({ a, busy, run, reload }: { a: Agent; busy: string | null; run: Run; reload: () => void }) {
  const [q, setQ, back] = useWords(`agent-ask:${a.id}`);
  const [answer, setAnswer] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const [switching, setSwitching] = useState(false);
  const toggle = async (on: boolean) => {
    setSwitching(true);
    try {
      const r = await fetch("/api/modules", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: a.module, on }) });
      const j = await r.json().catch(() => ({}));
      setSaid(r.ok && !j.error ? { text: on ? "Switched on." : "Switched off: nothing is deleted." } : { text: j.error || "Couldn't switch it.", bad: true });
      reload();
    } catch {
      setSaid({ text: "Couldn't switch it: Daedalus doesn't answer.", bad: true });
    } finally {
      setSwitching(false);
    }
  };
  const failed = (why: string) => setSaid({ text: why, bad: true });
  const runNow = async () => {
    setSaid(null);
    const j = await run(`run-${a.id}`, { action: "run", id: a.id }, () => "", failed);
    if (j?.said) setSaid({ text: String(j.said) });
  };
  const ask = async () => {
    if (!a.on || !q.trim() || busy) return;
    setSaid(null);
    const sent = q;
    const j = await run(`ask-${a.id}`, { action: "ask", id: a.id, question: sent }, () => "", failed);
    if (!j?.answer) return;
    setAnswer(String(j.answer));
    setQ(afterSent(sent)); // what was written on while it thought stays
  };
  const rest = (a.first ?? []).slice(1);
  const unseen = a.waiting - 1 - rest.length;
  return (
    <div className="flex flex-col gap-2.5 border-t border-line pt-2.5">
      {rest.length > 0 && (
        <ul className="flex flex-col gap-1 text-[12px]">
          {rest.map((i) => (
            <li key={i.id}>
              <Link href={askHref(i)} className="text-ink underline decoration-[color:var(--tone-line-bright)] underline-offset-2 [overflow-wrap:anywhere]">{i.title}</Link>
            </li>
          ))}
          {unseen > 0 && (
            <li>
              <Link href="/inbox" className="text-ink-faint underline">and {unseen} more in the Inbox</Link>
            </li>
          )}
        </ul>
      )}
      <p className="text-[12px] leading-5 text-ink-dim">{a.role}</p>
      {a.setup && !needsStart(a) && <p className="text-[12px] text-ink-faint">{a.setup}</p>}
      {answer && (
        <div className="max-h-72 overflow-y-auto rounded-lg border border-line px-3 py-2 text-[12px] text-ink">
          <Markdown>{answer}</Markdown>
        </div>
      )}
      {a.on && (
        <div className="flex items-start gap-2">
          <WriteBox
            value={q}
            onText={setQ}
            onSend={() => void ask()}
            rows={1}
            placeholder={`Ask ${a.name.toLowerCase()}…`}
            aria-label={`Ask ${a.name}`}
            className="min-h-[36px] w-full min-w-0 flex-1 resize-none rounded-lg border border-line bg-transparent px-2.5 py-1.5 text-[13px] leading-5 text-ink outline-none focus:border-[color:var(--ac-violet)]"
          />
          <button type="button" className="min-h-[36px] shrink-0 cursor-pointer rounded-lg px-3 text-[12px] font-semibold text-white disabled:cursor-default disabled:opacity-40" style={{ background: "var(--ac-violet)" }} disabled={!q.trim() || busy !== null} onClick={() => void ask()}>
            {busy === `ask-${a.id}` ? "Thinking…" : "Ask"}
          </button>
        </div>
      )}
      <CameBack at={back} clear={() => setQ("")} />
      <div className="flex items-center gap-2">
        {a.canRun && (
          <button
            type="button"
            className={ghost}
            disabled={busy !== null}
            onClick={() => void runNow()}
          >
            {busy === `run-${a.id}` ? "Working…" : a.runLabel}
          </button>
        )}
        <label className="ml-auto flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 text-[12px] text-ink-dim" title="Switch this agent on or off. Nothing is deleted.">
          <input type="checkbox" checked={a.on} disabled={switching} onChange={(e) => void toggle(e.target.checked)} /> Switched on
        </label>
      </div>
      {said && <p className="text-[12px] text-ink" style={said.bad ? ROSE : undefined}>{said.text}</p>}
    </div>
  );
}

function Row({ a, busy, run, reload }: { a: Agent; busy: string | null; run: Run; reload: () => void }) {
  const [more, setMore] = useState(false);
  const [opened, setOpened] = useState(false); // closed again it stays there: an answer may be on its way
  const next = a.first?.[0];
  return (
    <div className="panel flex flex-col gap-2.5 p-3">
      <div className="relative flex items-start gap-3" style={a.on ? undefined : { opacity: 0.6 }}>
        <Glyph of={agentGlyph(a.id)} size="lg" calm={<span className="text-xl">{a.icon}</span>} />
        <div className="min-w-0 flex-1">
          {/* the whole row leads to the agent's page; what stands on top of it leads elsewhere */}
          <Link href={a.href} className="text-[14px] font-semibold text-ink after:absolute after:inset-0">{a.name}</Link>
          {/* floating, so a long line goes on under the buttons as wide as the row: beside them a phone had seven lines of three words */}
          <div className="relative z-10 float-right ml-3 flex items-center gap-2">
            {a.waiting > 0 && (
              <Link href="/inbox" className="whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: "var(--ac-amber)", color: "var(--on-accent)" }} title="Waiting on you (also on the Board and in the Inbox)">
                {a.waiting} for you
              </Link>
            )}
            <button type="button" aria-expanded={more} aria-label={`${more ? "Less" : "More"} about ${a.name}`} onClick={() => { setMore(!more); setOpened(true); }} className="small-btn cursor-pointer rounded-md border border-line px-2 py-1 font-mono text-[10px] text-ink-dim hover:text-ink">
              {more ? "less" : "more"}
            </button>
          </div>
          <p className="text-[12px] leading-[1.45] text-ink-faint [overflow-wrap:anywhere]">{a.status}</p>
          {needsStart(a) && <p className="pt-0.5 text-[12px] leading-[1.45]" style={{ color: "var(--ac-amber)" }}>To start: {a.setup}</p>}
        </div>
      </div>
      {/* under the name, as wide as the row: beside the buttons a phone had room for three words of it */}
      {next && (
        <Link href={askHref(next)} className="-mt-1.5 ml-[3.25rem] flex items-baseline gap-1.5 text-[12px] leading-[1.45] text-ink hover:underline">
          <i aria-hidden className="h-1.5 w-1.5 shrink-0 -translate-y-px rounded-full" style={{ background: "var(--ac-amber)" }} />
          <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{next.title}</span>
        </Link>
      )}
      {opened && (
        <div hidden={!more}>
          <More a={a} busy={busy} run={run} reload={reload} />
        </div>
      )}
    </div>
  );
}

export default function BuiltinAgents() {
  const { v, msg, busy, run, load } = useAgentApi<View>("/api/builtin-agents", 20_000, "the agents page");
  const list = agentOrder(v?.agents ?? []);
  return (
    <section className="flex flex-col gap-2" aria-label="Your standing agents">
      <h2 className="text-[15px] font-semibold text-ink">Your standing agents</h2>
      {v?.error && <p className="text-[12px]" style={ROSE}>{v.error}</p>}
      {msg && <p className="text-[12px]" style={ROSE}>{msg}</p>}
      {!v && !msg && <p className="text-[12px] text-ink-faint">Looking…</p>}
      <div className="grid items-start gap-2.5 lg:grid-cols-2">
        {list.map((a) => <Row key={a.id} a={a} busy={busy} run={run} reload={load} />)}
      </div>
      {v?.home && !v.home.isThis && <p className="text-[12px] text-ink-faint">They run on {v.home.label}, so they keep going when this machine is off.</p>}
    </section>
  );
}
