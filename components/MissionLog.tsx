"use client";

import type { ReactNode } from "react";
import { motion } from "framer-motion";
import { ACCENTS, type Accent } from "@/lib/accents";
import type { Mission } from "@/lib/missions";
import { missionFault, missionSay } from "@/lib/missionLogRules";
import Avatar, { type AvatarKind } from "./Avatar";
import Markdown from "./Markdown";
import EmptyState from "./ui/EmptyState";
import FewFirst from "./ui/FewFirst";
import Panel from "./ui/Panel";
import StatusOrb from "./ui/StatusOrb";

interface Who {
  name: string;
  accent: Accent;
  kind?: AvatarKind;
}

function statusAccent(s: string): Accent {
  if (s === "done") return "lime";
  if (s === "error") return "rose";
  if (s === "running") return "amber";
  return "cyan";
}

/** The missions of this machine, newest first: when each ran, what came of it, and why it failed (rule 368). */
export default function MissionLog({ missions, whoIs, expanded, onExpand, note }: { missions: Mission[]; whoIs: (id: string) => Who | undefined; expanded: string | null; onExpand: (id: string | null) => void; note?: ReactNode }) {
  const now = Date.now();
  const nameOf = (id: string) => whoIs(id)?.name ?? id;
  return (
    <Panel title="Mission Log" delay={0.05}>
      <div className="flex flex-col gap-2 p-4">
        {note}
        {missions.length === 0 && <EmptyState accent="cyan" title="No missions flown" hint="Pick 2+ agents, describe a task, and launch." />}
        <FewFirst
          of={missions}
          few={6}
          step={20}
          draw={(m) => {
            const open = expanded === m.id;
            const fault = missionFault(m, nameOf);
            return (
              <motion.div key={m.id} layout initial={false} className={`overflow-hidden rounded-xl border border-line bg-white/[0.02] ${m.status === "running" ? "mission-running" : ""}`}>
                <button
                  type="button"
                  onClick={() => onExpand(open ? null : m.id)}
                  aria-expanded={open}
                  className="flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-white/[0.02]"
                >
                  <StatusOrb accent={statusAccent(m.status)} pulsing={m.status === "running"} size={9} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink">{m.title}</p>
                    <p className="text-[12px] text-ink-faint">{missionSay(m, now)}</p>
                    {fault && !open && <p className="line-clamp-2 break-words text-[12px]" style={{ color: m.status === "error" ? "var(--ac-rose)" : "var(--ac-amber)" }}>{fault}</p>}
                  </div>
                  <div className="flex -space-x-1.5">
                    {m.results.map((r, i) => {
                      const c = whoIs(r.agentId);
                      return (
                        <span key={`${r.agentId}-${i}`} title={`${nameOf(r.agentId)}: ${r.status}`} className="relative">
                          <Avatar kind={c?.kind} name={c?.name ?? r.agentId} accent={c?.accent ?? "cyan"} size={24} busy={r.status === "running"} />
                          <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border border-void" style={{ background: ACCENTS[statusAccent(r.status)].base }} />
                        </span>
                      );
                    })}
                  </div>
                </button>

                {/* one piece for each agent, and the synthesis: with a single one the dot says it */}
                {(m.results.length > 1 || m.strategy !== "single") && <Rail m={m} nameOf={nameOf} />}
                {open && <Whole m={m} whoIs={whoIs} />}
              </motion.div>
            );
          }}
        />
      </div>
    </Panel>
  );
}

function Rail({ m, nameOf }: { m: Mission; nameOf: (id: string) => string }) {
  return (
    <div className="flex items-center gap-1 px-4 pb-2.5" aria-label="mission progress">
      {m.results.map((r, i) => (
        <span
          key={`${r.agentId}-${i}`}
          title={`${nameOf(r.agentId)}: ${r.status}`}
          className={`h-1 flex-1 rounded-full ${r.status === "running" ? "animate-pulse" : ""}`}
          style={{ background: r.status === "pending" ? "var(--color-line)" : ACCENTS[statusAccent(r.status)].base, opacity: r.status === "pending" ? 0.7 : 0.9 }}
        />
      ))}
      {m.strategy !== "single" && (
        <span
          title={`synthesis: ${m.synthesis ? "done" : m.synthesisError ? "error" : m.status === "running" ? "waiting" : "pending"}`}
          className={`h-1 w-8 shrink-0 rounded-full ${m.status === "running" && !m.synthesis ? "animate-pulse" : ""}`}
          style={{ background: m.synthesis ? ACCENTS.violet.base : m.synthesisError ? ACCENTS.rose.base : "var(--color-line)" }}
        />
      )}
    </div>
  );
}

function Whole({ m, whoIs }: { m: Mission; whoIs: (id: string) => Who | undefined }) {
  return (
    <div className="flex flex-col gap-3 border-t border-line px-4 py-3">
      <p className="whitespace-pre-wrap break-words rounded-lg bg-white/[0.02] px-3 py-2 font-mono text-[11px] leading-5 text-ink-dim">{m.prompt}</p>
      {m.results.map((r, i) => {
        const c = whoIs(r.agentId);
        return (
          <div key={`${r.agentId}-${i}`} className="rounded-xl border border-line p-3">
            <div className="mb-1.5 flex items-center gap-2">
              <Avatar kind={c?.kind} name={c?.name ?? r.agentId} accent={c?.accent ?? "cyan"} size={20} />
              <span className="text-xs font-semibold" style={{ color: ACCENTS[c?.accent ?? "cyan"].base }}>
                {c?.name ?? r.agentId}
              </span>
              <span className="font-mono text-[9.5px] text-ink-faint">
                {r.routedTo ? `→ ${r.routedTo} · ` : ""}
                {r.status === "done" ? `${(r.ms / 1000).toFixed(1)}s` : r.status}
              </span>
            </div>
            <div className="max-h-56 overflow-y-auto break-words text-[12.5px] leading-6 text-ink">
              {r.error ? <span className="whitespace-pre-wrap text-neon-rose">{r.error}</span> : r.text ? <Markdown>{r.text}</Markdown> : "…"}
            </div>
          </div>
        );
      })}
      {m.synthesis && m.strategy !== "single" && (
        <div className="rounded-xl border border-neon-violet/40 bg-neon-violet/[0.07] p-3">
          <p className="mb-1.5 font-mono text-[10px] tracking-[0.18em] text-neon-violet">{m.strategy === "moa" ? "✦ SYNTHESIS" : m.strategy === "debate" ? "⚖ VERDICT" : "✦ FINAL OUTPUT"}</p>
          <div className="max-h-72 overflow-y-auto break-words text-[13px] leading-6 text-ink">
            <Markdown>{m.synthesis}</Markdown>
          </div>
        </div>
      )}
      {m.synthesisError && <p className="font-mono text-[11px] text-neon-rose">synthesizer failed: {m.synthesisError}</p>}
      {m.vaultFile && <p className="font-mono text-[10px] text-ink-faint">saved to vault · Agentic OS/Missions</p>}
    </div>
  );
}
