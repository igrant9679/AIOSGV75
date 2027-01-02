"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { accountUsage, usedByReset, windowGone, windowMinutes, windowWords, type AccountUsage } from "@/lib/accountUsage";
import type { HubSnapshot } from "@/lib/activity";
import { counted } from "@/lib/countWords";
import { accountsSay } from "@/lib/fleetSaysRules";
import { extraWords } from "@/lib/planUseRules";
import Panel from "../ui/Panel";
import { SOURCE_META, ago, until, useHub } from "./common";

/**
 * Rule 340: how full each plan is. On a subscription nobody is charged for a run; what runs out is the plan. A ring per
 * login (the same one on four machines is one ring, lib/accountUsage.ts) with a mark for how much of its period has
 * passed: used less than that is room to spare. Stands on Analytics; every login with its machines is on Fleet, Accounts.
 */
const R = 42;
const ROUND = 2 * Math.PI * R;
const told = (a: AccountUsage) => a.status === "limited" || a.usedPercent !== undefined;
const isFree = (a: AccountUsage) => !a.known && !!a.plan?.startsWith("free");
const toolName = (a: AccountUsage) => (a.tool === "codex" ? "ChatGPT" : SOURCE_META[a.tool]?.label ?? a.tool);
/** The tool and the plan, as far as the login's own name doesn't say them already ("Claude Max 20x"). */
const planWords = (a: AccountUsage) => [toolName(a), a.plan].filter((w) => w && !a.label.toLowerCase().includes(w.toLowerCase())).join(" · ");

export function usePlans(hub: HubSnapshot | null): { all: AccountUsage[] | null; now: number } {
  // the clock of the browser, not of the day the page was built (rule 337)
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const all = useMemo(
    () =>
      hub && now
        ? accountUsage([{ host: hub.host, label: "this machine", subs: hub.subscriptions }, ...hub.machines.map((m) => ({ host: m.host, label: m.label, stale: m.stale, subs: m.subscriptions }))], now)
        : null,
    [hub, now],
  );
  return { all, now };
}

export default function PlanRings({ delay = 0 }: { delay?: number }) {
  const { hub, error } = useHub(60_000);
  const { all, now } = usePlans(hub);
  const rings = (all ?? []).filter(told);
  const silent = new Map<string, Set<string>>();
  for (const a of all ?? []) {
    if (told(a) || isFree(a)) continue;
    const on = silent.get(toolName(a)) ?? new Set();
    for (const m of a.machines) on.add(m.host);
    silent.set(toolName(a), on);
  }
  return (
    <Panel title="How full your plans are" delay={delay} says={all ? accountsSay(all) : { text: error ? "Can't be said right now" : "Looking…" }}>
      <div className="flex flex-col gap-4 p-4 sm:p-5">
        {!all ? (
          <p className="text-[13px] text-ink-faint">{error ? `That can't be said right now: ${error}` : "Looking…"}</p>
        ) : rings.length ? (
          <>
            <div className="plans">
              {rings.map((a) => (
                <Ring key={a.key} a={a} now={now} />
              ))}
            </div>
            <p className="text-[12px] leading-relaxed text-ink-dim">
              <i className="plan-key" aria-hidden />
              shows how much of the period has passed. Color before the mark only means there is room to spare.
            </p>
          </>
        ) : (
          <p className="text-[13px] text-ink-dim">None of your plans has said how full it is yet. Claude and ChatGPT do once they have run on one of your machines.</p>
        )}
        {all && (
          <p className="text-[12px] leading-relaxed text-ink-faint">
            {silent.size > 0 && <>Can&apos;t be read for {[...silent].map(([name, on]) => `${name} (${counted(on.size, "machine")})`).join(", ")}: these don&apos;t tell. </>}
            Every login with its machines: <Link className="text-ink-dim underline underline-offset-2" href="/fleet#accounts">Fleet, Accounts</Link>.
          </p>
        )}
      </div>
    </Panel>
  );
}

function Ring({ a, now }: { a: AccountUsage; now: number }) {
  const limited = a.status === "limited";
  const used = limited ? 100 : Math.min(100, Math.round(a.usedPercent ?? 0));
  const gone = windowGone(a.windowLabel, a.resetsAt, now);
  const min = windowMinutes(a.windowLabel);
  const early = !limited && !!a.projectedFullAt && a.projectedFullAt > now;
  const by = !limited && a.resetsAt && min && a.observedAt ? usedByReset(used, a.observedAt, a.resetsAt, min) : undefined;
  // seen days ago: the moment it would be full may have gone by, and the pace still says that it runs out first
  const over = !early && by !== undefined && by >= 100;
  const tone = limited ? "var(--ac-rose)" : early || over || used >= 80 ? "var(--ac-amber)" : "var(--ac-lime)";
  const period = a.windowLabel ? windowWords(a.windowLabel) : "its limit";
  const usedIn = a.windowLabel?.startsWith("weekly") ? `Used this week${a.windowLabel.slice(6)}` : a.windowLabel?.startsWith("daily") ? "Used today" : min ? `Used in these ${period}` : "Used so far";
  const others = a.windows.filter((w) => w.label !== a.windowLabel && w.label);
  const turn = (gone ?? 0) * 2 * Math.PI;
  const at = (r: number) => ({ x: 50 + r * Math.sin(turn), y: 50 - r * Math.cos(turn) });
  const [from, to] = [at(R - 7.5), at(R + 7.5)];
  const line = { x1: from.x, y1: from.y, x2: to.x, y2: to.y };
  return (
    <div className="plan" title={a.observedAt ? `Seen ${ago(a.observedAt)} ago on ${a.observedOn}` : undefined}>
      <span className="plan-ring">
        <svg viewBox="0 0 100 100" role="img" aria-label={`${a.label}: ${used}% of ${period} used${gone === undefined ? "" : `, ${Math.round(gone * 100)}% of it has passed`}`}>
          <circle className="plan-way" cx="50" cy="50" r={R} />
          {used > 0 && <circle className="plan-used" cx="50" cy="50" r={R} style={{ stroke: tone }} strokeDasharray={`${(used / 100) * ROUND} ${ROUND}`} transform="rotate(-90 50 50)" />}
          {gone !== undefined && (
            <>
              <line className="plan-now-edge" {...line} />
              <line className="plan-now" {...line} />
            </>
          )}
        </svg>
        <b aria-hidden>
          {used}
          <small>%</small>
        </b>
      </span>
      <div className="plan-says">
        <strong>
          {a.label} {planWords(a) && <span>{planWords(a)}</span>}
        </strong>
        {limited ? (
          <span className="text-neon-rose">Full{a.windowLabel ? ` (${period})` : ""}. {a.resetsAt ? `Starts again in ${until(a.resetsAt)}.` : "It didn't say when it starts again."}</span>
        ) : (
          <span>
            {usedIn}
            {a.resetsAt ? `. Starts again in ${until(a.resetsAt)}.` : "."}
          </span>
        )}
        {early ? (
          <span className="text-neon-amber">At this pace it is full in {until(a.projectedFullAt)}.</span>
        ) : over ? (
          <span className="text-neon-amber">At this pace it is full before then.</span>
        ) : by !== undefined && by > used ? (
          <span>At this pace about {by}% by then.</span>
        ) : null}
        {others.length > 0 && <span>{others.map((w) => `${windowWords(w.label).replace(/^./, (c) => c.toUpperCase())}: ${Math.round(w.used)}%`).join(" · ")}</span>}
        {(a.extra?.says === "using" || a.extra?.says === "on") && <span className={a.extra.says === "using" ? "text-neon-rose" : "text-neon-amber"}>{extraWords(a.extra)}</span>}
        <span title={a.machines.map((m) => m.label).join(", ")}>{a.machines.length > 1 ? `One plan for ${a.machines.length} machines` : `Used on ${a.machines[0].label}`}</span>
      </div>
    </div>
  );
}
