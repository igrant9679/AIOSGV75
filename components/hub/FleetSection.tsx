"use client";

import { counted } from "@/lib/countWords";
import Link from "next/link";
import { useProductName } from "../useNetSettings";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Panel from "../ui/Panel";
import { InFolds } from "../ui/folds";
import StatusOrb from "../ui/StatusOrb";
import { ACCENTS, type Accent } from "@/lib/accents";
import type { SessionSummary, SubscriptionMeter } from "@/lib/sessions";
import type { MachineLoad } from "@/lib/machineLoad";
import { MEM_FULL, MEM_WARN } from "@/lib/runPlacement";
import { dropLine, linkLine, linkVerdict, ROUTER_FIX, sharedWith, type SharedDrop } from "@/lib/netLinkRules";
import { cpuText, quietLine, quietReason } from "@/lib/cpuRules";
import { cleanLook, LOOK_FRESH, lookText } from "@/lib/cpuLookRules";
import { useSort } from "./SortControl";
import { SESSION_SORTS } from "./sorts";
import SharingPanel from "./SharingPanel";
import CodingLimits from "./CodingLimits";
import PeoplePanel from "./PeoplePanel";
import BridgePanel from "./BridgePanel";
import VersionsPanel from "./VersionsPanel";
import WindowWatchPanel from "./WindowWatchPanel";
import WakePanel from "./WakePanel";
import SelfTestPanel from "./SelfTestPanel";
import SetupPanel from "./SetupPanel";
import AccountsPanel from "./AccountsPanel";
import RemoteLogPanel from "./RemoteLogPanel";
import WebFrontPanel from "./WebFrontPanel";
import OutputsPanel from "./OutputsPanel";
import MachineBackupPanel from "./MachineBackupPanel";
import SessionNotesPanel from "./SessionNotesPanel";
import VaultBackupPanel from "./VaultBackupPanel";
import { FrontNote } from "../FrontFlag";
import AgentsFallbackPanel from "./AgentsFallbackPanel";
import TalosPanel from "./TalosPanel";
import { useCallback } from "react";
import { AlertsPanel, NetworkPanel } from "./NetworkPanels";
import { ConversationButton, ConversationView } from "./Conversation";
import { useHub, SourcePill, HubError, IndexingNote, ago, fmtTokens, until } from "./common";
import { isShort } from "@/lib/workHoursRules";
import ShortRuns from "./ShortRuns";

/** As many of a program's small runs are listed at once (rule 336): a machine can have hundreds. */
const MOST_SHORT = 20;

interface ClusterNode {
  host: string;
  label: string;
  role: string;
  platform: string;
  ts: number;
  online: boolean;
  syncStalled?: boolean;
  self: boolean;
  isMaster: boolean;
  load?: MachineLoad;
}

interface ClusterView {
  self: string;
  config: { enabled: boolean; label: string; role: string };
  master: string | null;
  nodes: ClusterNode[];
  wifiDrops?: SharedDrop[];
}

const NO_DROPS: SharedDrop[] = [];
const TOOLS: SubscriptionMeter["tool"][] = ["claude", "codex", "gemini", "abacus", "hermes", "kimi"];

/**
 * Fleet — machines × subscriptions. This machine's cells are live (read from
 * its own session files); other machines show their cluster heartbeat until
 * session summaries are shared through the vault (roadmap phase 4).
 */
export default function FleetSection() {
  const product = useProductName(); // this network's product name
  const { hub, error, reload } = useHub();
  // The first answer after a restart can come before the other machines' shared files have been read (an empty
  // list). Absence is believed once some machine has been seen sharing, or after three answers.
  const [hubLoads, setHubLoads] = useState(0);
  const [sharingSeen, setSharingSeen] = useState(false);
  useEffect(() => {
    if (!hub) return;
    setHubLoads((n) => n + 1);
    if (hub.machines.length) setSharingSeen(true);
  }, [hub]);
  const sharingKnown = sharingSeen || hubLoads >= 3;
  const [reading, setReading] = useState<string | null>(null);
  const [cluster, setCluster] = useState<ClusterView | null>(null);
  const [pick, setPick] = useState<{ host: string; tool: SubscriptionMeter["tool"] } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [showShort, setShowShort] = useState(false);
  const sessionSort = useSort<SessionSummary>("fleet-sessions", SESSION_SORTS);

  useEffect(() => {
    const load = () =>
      fetch("/api/cluster")
        .then((r) => r.json())
        .then((b: ClusterView) => setCluster(b))
        .catch(() => {});
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, []);

  const machines = useMemo(() => {
    const self = hub?.host ?? cluster?.self ?? "this machine";
    const rows: { host: string; label: string; online: boolean; noSync?: boolean; self: boolean; role?: string; seen?: number; master?: boolean; load?: MachineLoad }[] = [
      {
        host: self,
        label: cluster?.config.enabled ? cluster.config.label : self,
        online: true,
        self: true,
        role: cluster?.config.enabled ? cluster.config.role : undefined,
        master: cluster?.master === self,
        load: cluster?.nodes.find((n) => n.self || n.host === self)?.load,
      },
    ];
    for (const n of cluster?.nodes ?? []) {
      if (n.self || n.host === self) continue;
      rows.push({ host: n.host, label: n.label, online: n.online, noSync: n.syncStalled, self: false, role: n.role, seen: n.ts, master: n.isMaster, load: n.load });
    }
    // machines that share sessions but aren't in this machine's node list (yet)
    for (const r of hub?.machines ?? []) {
      if (!rows.some((x) => x.host === r.host)) rows.push({ host: r.host, label: r.label, online: !r.stale, self: false, seen: r.publishedAt });
    }
    return rows.map((r) => {
      const shared = hub?.machines.find((x) => x.host === r.host);
      // until the sharing list has loaded, "not sharing yet" would be a false alarm on every machine
      return { ...r, shares: r.self || Boolean(shared), publishedAt: shared?.publishedAt, loading: !hub || !sharingKnown };
    });
  }, [hub, cluster, sharingKnown]);

  const labelOf = useCallback((host: string) => machines.find((m) => m.host === host)?.label ?? host, [machines]);

  const cell = (host: string, tool: SubscriptionMeter["tool"]) => {
    const meters = host === hub?.host ? hub?.subscriptions : hub?.machines.find((x) => x.host === host)?.subscriptions;
    const meter = meters?.find((m) => m.tool === tool);
    const all = (hub?.sessions ?? []).filter((s) => s.host === host && s.tool === tool && !s.indexing);
    const open = all.filter((s) => s.status !== "ended");
    return { meter, sessions: all.filter((s) => !isShort(s)), short: all.filter(isShort), open };
  };

  // rule 349: the sessions of a machine and a plan stand below once a square is pressed, and the page goes there
  const selected = pick;
  const detail = selected && hub ? cell(selected.host, selected.tool) : null;
  const below = useRef<HTMLDivElement>(null);
  const choose = (p: { host: string; tool: SubscriptionMeter["tool"] }) => {
    const same = pick?.host === p.host && pick.tool === p.tool;
    setPick(same ? null : p);
    setShowAll(false);
    setShowShort(false);
    if (!same) requestAnimationFrame(() => below.current?.scrollIntoView({ block: "nearest" }));
  };

  const line = (s: SessionSummary) => (
    <div key={s.key} className="border-b border-line last:border-b-0">
    <div className="flex items-center gap-2 py-2">
      <StatusOrb accent={s.status === "running" ? "amber" : s.status === "waiting" ? "rose" : s.status === "idle" ? "cyan" : "lime"} pulsing={s.status === "running"} size={7} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-semibold text-ink">{s.title}</span>
        <span className="block truncate font-mono text-[10px] text-ink-faint">
          {s.project} · changed {ago(s.updatedAt)} ago{s.lastOpenedAt ? ` · opened ${ago(s.lastOpenedAt)} ago` : ""} · {s.userTurns} {s.userTurns === 1 ? "prompt" : "prompts"} · {fmtTokens(s.tokensIn + s.tokensOut)} tokens
        </span>
      </span>
      <ConversationButton open={reading === s.key} onClick={() => setReading(reading === s.key ? null : s.key)} />
    </div>
    {reading === s.key && <ConversationView sessionKey={s.key} />}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <HubError error={error} />
      <IndexingNote hub={hub} />
      <Panel title="Machines and plans">
        <div className="p-4">
          <div className="fleet-box">
          <div className="fleet-cards">
            {machines.map((m) => (
              <FleetCard key={m.host} m={m} cell={cell} selected={selected} onPick={choose} drops={cluster?.wifiDrops ?? NO_DROPS} labelOf={(t) => hub?.subscriptions.find((x) => x.tool === t)?.label ?? t} />
            ))}
          </div>
          <div className="fleet-matrix overflow-x-auto">
          <div className="grid gap-2" style={{ gridTemplateColumns: `180px repeat(${TOOLS.length}, minmax(0, 1fr))`, minWidth: 188 + TOOLS.length * 106 }}>
            <span />
            {TOOLS.map((t) => (
              <span key={t} className="flex justify-center">
                <SourcePill source={t} label={hub?.subscriptions.find((m) => m.tool === t)?.label ?? t} />
              </span>
            ))}
            {machines.map((m) => (
              <FleetRow key={m.host} m={m} cell={cell} selected={selected} onPick={choose} drops={cluster?.wifiDrops ?? NO_DROPS} />
            ))}
          </div>
          </div>
          </div>
          {!selected && hub && <p className="pt-3 text-[11px] text-ink-faint">Press one to see its sessions.</p>}
          {!!cluster?.wifiDrops?.length && (
            <p className="pt-3 text-[11px] leading-4 text-ink-dim">
              <span style={{ color: ACCENTS.amber.base }}>{`The Wi-Fi dropped on several machines at once: ${cluster.wifiDrops.map((d) => dropLine(d, Date.now())).join("; ")}.`}</span>
              {` That points to the router or the Wi-Fi itself, not the PCs. ${ROUTER_FIX}`}
            </p>
          )}
          {!cluster?.config.enabled && (
            <p className="pt-3 text-[11px] text-ink-faint">
              Only this machine is shown. Turn on the machine group in{" "}
              <Link href="/settings" className="underline">
                Settings
              </Link>{" "}
              to see your other machines here.
            </p>
          )}
          {cluster?.config.enabled && machines.some((m) => !m.shares) && (
            <p className="pt-3 text-[11px] text-ink-faint">
              Dashed cells: that machine runs an older {product} that doesn't share its sessions yet. Run update.cmd there and it
              appears within 5 minutes.
            </p>
          )}
        </div>
      </Panel>

      <div ref={below} className={`scroll-mt-28 ${selected && detail ? "" : "hidden"}`}>
      {selected && detail && (
        <Panel title={`${machines.find((m) => m.host === selected.host)?.label ?? selected.host} · ${detail.meter?.label ?? selected.tool} · ${counted(detail.sessions.length, "session")}`} right={detail.sessions.length > 1 ? sessionSort.control : undefined}>
          <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_260px]">
            <div className="flex flex-col">
              {detail.sessions.length === 0 && (
                <p className="text-[11px] text-ink-faint">
                  {detail.meter?.status === "not_set_up" ? detail.meter.note : detail.short.length ? "No sessions of yours from this tool on this machine yet." : "No sessions from this tool on this machine yet."}
                </p>
              )}
              {(showAll ? sessionSort.apply(detail.sessions) : sessionSort.apply(detail.sessions).slice(0, 8)).map(line)}
              {detail.sessions.length > 8 && (
                <button type="button" onClick={() => setShowAll((v) => !v)} className="cursor-pointer pt-2 text-center font-mono text-[10px] text-ink-faint hover:text-ink">
                  {showAll ? "Show fewer" : `Show all ${detail.sessions.length}`}
                </button>
              )}
              <ShortRuns n={detail.short.length} open={showShort} onToggle={() => setShowShort((v) => !v)} className="-mx-2" />
              {showShort && sessionSort.apply(detail.short).slice(0, MOST_SHORT).map(line)}
              {showShort && detail.short.length > MOST_SHORT && <p className="pt-2 font-mono text-[10px] text-ink-faint">{`The first ${MOST_SHORT} of ${detail.short.length.toLocaleString()} are shown.`}</p>}
            </div>
            <div className="flex flex-col gap-2 rounded-xl border border-line p-3">
              <p className="panel-title">Send work here</p>
              <p className="text-[11px] leading-4 text-ink-faint">
                {`Write @${machines.find((m) => m.host === selected.host)?.label ?? selected.host} in front of what you want done, in the Hub. Or choose the machine and the AI yourself under Run somewhere.`}
              </p>
              <Link href="/" className="rounded-lg border border-line px-3 py-1.5 text-center font-mono text-[11px] text-ink-dim transition-colors hover:bg-white/[0.06]">
                Open the Hub
              </Link>
              <Link href="/command#run-somewhere" className="rounded-lg border border-line px-3 py-1.5 text-center font-mono text-[11px] text-ink-dim transition-colors hover:bg-white/[0.06]">
                Run somewhere
              </Link>
            </div>
          </div>
        </Panel>
      )}
      </div>

      <Group title="How they are doing">
        <VersionsPanel />
        <AccountsPanel hub={hub} labelOf={labelOf} />
        <WakePanel />
        <SelfTestPanel />
        <NetworkPanel />
        <RemoteLogPanel />
      </Group>
      <Group title="What runs on them" note={<FrontNote>Machine setup (MCP servers, plugins, skills), agent commands, sharing and the web front&apos;s own switch are set on each machine, not here.</FrontNote>}>
        <div className="machine-only contents">
          <SetupPanel />
          <AgentsFallbackPanel />
        </div>
        <CodingLimits />
        <WindowWatchPanel />
      </Group>
      <Group title="Notes and copies">
        <SessionNotesPanel />
        <OutputsPanel />
        <VaultBackupPanel />
        <MachineBackupPanel on={machines.filter((m) => m.online).map((m) => m.host)} />
        <div className="machine-only contents">
          <SharingPanel onShared={reload} />
        </div>
      </Group>
      <Group title="You and your people">
        <WebFrontPanel />
        <PeoplePanel />
        <TalosPanel />
        <AlertsPanel />
        <BridgePanel />
      </Group>
    </div>
  );
}

/** Rule 349: parts that belong together, a line each that says how it stands; a pressed one opens across the page. */
function Group({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 pt-1" aria-label={title}>
      <p className="text-[13px] font-semibold text-ink-dim">{title}</p>
      {note}
      <div className="fold-rows">
        <InFolds.Provider value>{children}</InFolds.Provider>
      </div>
    </section>
  );
}

/** CPU · memory · GPU under a machine's name; memory turns amber / rose as it nears the limit that crashes it. */
function LoadLine({ load, host, drops }: { load?: MachineLoad; host: string; drops: SharedDrop[] }) {
  if (!load || Date.now() - load.at > 5 * 60_000) return null;
  const mem = typeof load.commitUsed === "number" ? load.commitUsed : load.memUsed;
  const accent: Accent | null = mem >= MEM_FULL ? "rose" : mem >= MEM_WARN ? "amber" : null;
  const gpu = load.gpus?.[0];
  const link = linkVerdict(load.link, sharedWith(drops, host, Date.now()));
  // rule 272: who uses the processor, from the last exact look, else from the last minute
  const look = cleanLook(load.look);
  const uses = look && Date.now() - look.at < LOOK_FRESH ? lookText(look) : cpuText(load.cpuTop);
  const title = [
    `RAM ${load.memUsed}% of ${load.memTotalGb} GB`,
    typeof load.commitUsed === "number" ? `Commit ${load.commitUsed}% of ${load.commitLimitGb} GB (RAM + page file; Windows refuses memory at 100%)` : "",
    ...(load.gpus ?? []).map((g, i) => `GPU${load.gpus!.length > 1 ? ` ${i + 1}` : ""} ${g.util}% · ${(g.memUsedMb / 1024).toFixed(1)} of ${(g.memTotalMb / 1024).toFixed(0)} GB`),
    load.link ? `Network: ${linkLine(load.link)}${load.link.cableFree && load.link.kind === "wifi" ? " (cable port free)" : ""}` : "",
    load.top.length ? `Biggest: ${load.top.map((p) => `${p.name}${p.count > 1 ? ` ×${p.count}` : ""} ${p.gb.toFixed(1)} GB`).join(", ")}` : "",
    uses ? `Processor: ${uses}` : "",
    `sampled ${ago(load.at)} ago`,
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <span className="block truncate font-mono text-[10px] text-ink-faint" title={title}>
      {typeof load.cpu === "number" ? `CPU ${load.cpu}% · ` : ""}
      <span style={accent ? { color: ACCENTS[accent].base } : undefined}>
        {typeof load.commitUsed === "number" ? `mem ${load.commitUsed}%` : `RAM ${load.memUsed}%`}
      </span>
      {gpu ? ` · GPU ${gpu.util}%` : ""}
      {link && link.level !== "ok" ? (
        <span style={{ color: ACCENTS[link.level === "warn" ? "rose" : "amber"].base }}>{` · ${linkLine(load.link)}`}</span>
      ) : null}
      {(load.cpu ?? 0) >= 60 && uses ? <span className="line-clamp-3 whitespace-normal">{uses}</span> : null}
    </span>
  );
}

/** Rule 123: an offline machine's last report, when it was strained: "still on, too busy" is a different fix from "switched off". */
function QuietLine({ load }: { load?: MachineLoad }) {
  const r = quietReason(load);
  if (!r.said) return null;
  return (
    <span className="block truncate font-mono text-[10px]" style={{ color: ACCENTS.rose.base }} title={`${quietLine(load)}${load ? ` (reported ${ago(load.at)} ago)` : ""}`}>
      last report: {r.said}
    </span>
  );
}

type RowProps = {
  m: Row;
  cell: (host: string, tool: SubscriptionMeter["tool"]) => { meter?: SubscriptionMeter; sessions: unknown[]; short: unknown[]; open: unknown[] };
  selected: { host: string; tool: SubscriptionMeter["tool"] } | null;
  onPick: (p: { host: string; tool: SubscriptionMeter["tool"] }) => void;
  drops: SharedDrop[];
};
type Row = { host: string; label: string; online: boolean; noSync?: boolean; self: boolean; role?: string; seen?: number; master?: boolean; shares: boolean; publishedAt?: number; loading?: boolean; load?: MachineLoad };

/** A machine on a phone (rule 349): the table of machines and plans is 820 pixels wide, so there each one is a card with the plans it has. */
function FleetCard({ m, cell, selected, onPick, drops, labelOf }: RowProps & { labelOf: (tool: SubscriptionMeter["tool"]) => string }) {
  const tools = m.shares ? TOOLS.map((t) => ({ t, ...cell(m.host, t) })).filter((c) => (c.meter ? c.meter.status !== "not_set_up" : c.sessions.length + c.short.length > 0)) : [];
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line p-3">
      <div className="min-w-0">
        <MachineName m={m} drops={drops} />
      </div>
      {!m.shares && m.online && !m.loading && <p className="text-[11px] text-ink-faint">Doesn&apos;t share its sessions yet: update it first.</p>}
      {tools.length > 0 && (
        <div className="grid grid-cols-2 gap-1.5">
          {tools.map(({ t, meter, open }) => {
            const accent: Accent = meter?.status === "limited" ? "rose" : meter?.status === "near" ? "amber" : "lime";
            const isSel = selected?.host === m.host && selected?.tool === t;
            return (
              <button key={t} type="button" aria-pressed={isSel} onClick={() => onPick({ host: m.host, tool: t })} className="flex min-h-[44px] min-w-0 cursor-pointer flex-col justify-center gap-1 rounded-lg border px-2.5 py-1.5 text-left" style={{ borderColor: isSel ? "var(--page-accent)" : "var(--color-line)" }}>
                <span className="flex items-baseline justify-between gap-2 text-[12px]">
                  <span className="min-w-0 truncate text-ink">{meter?.label ?? labelOf(t)}</span>
                  <span className="shrink-0 text-[11px] text-ink-faint">{open.length > 0 ? `${open.length} open` : meter?.usedPercent !== undefined ? `${meter.usedPercent}%` : "idle"}</span>
                </span>
                {meter?.usedPercent !== undefined && (
                  <span className="block h-1 overflow-hidden rounded-full" style={{ background: "var(--color-line)" }}>
                    <span className="block h-full rounded-full" style={{ width: `${meter.usedPercent}%`, background: ACCENTS[accent].base }} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Who it is, what it is for and how loaded it is: the same words in the table and on a phone's card. */
function MachineName({ m, drops }: { m: Row; drops: SharedDrop[] }) {
  return (
    <span className="flex min-w-0 items-center gap-2 self-center">
      <StatusOrb accent={m.noSync ? "amber" : m.online ? "lime" : "rose"} size={7} />
      <span className="min-w-0">
        <span className="block truncate text-xs font-semibold text-ink">
          {m.label}
          {m.self ? (
            <>
              {/* on the web front "this PC" is the machine answering it, not the phone in your hand */}
              <span className="machine-only"> (this PC)</span>
              <span className="front-only"> (answering the web front)</span>
            </>
          ) : null}
        </span>
        <span className="block truncate font-mono text-[10px] text-ink-faint">
          {[m.role, m.master ? "master" : "", m.noSync ? "on, but OneDrive isn't syncing there" : "", !m.self && m.seen ? `${m.noSync ? "last synced" : "seen"} ${ago(m.seen)} ago` : "", !m.self && m.publishedAt ? `shared ${ago(m.publishedAt)} ago` : ""]
            .filter(Boolean)
            .join(" · ") || "standalone"}
        </span>
        <LoadLine load={m.online ? m.load : undefined} host={m.host} drops={drops} />
        {!m.online && !m.self && !m.noSync ? <QuietLine load={m.load} /> : null}
      </span>
    </span>
  );
}

function FleetRow({ m, cell, selected, onPick, drops }: RowProps) {
  const product = useProductName(); // this network's product name
  return (
    <>
      <MachineName m={m} drops={drops} />
      {TOOLS.map((t) => {
        const isSel = selected?.host === m.host && selected?.tool === t;
        if (!m.shares) {
          return (
            <div key={t} className="rounded-xl border border-dashed border-line px-3 py-2 text-center font-mono text-[10px] text-ink-faint">
              {!m.online ? "offline" : m.loading ? "loading…" : `not sharing yet — update ${product} there`}
            </div>
          );
        }
        const { meter, sessions, short, open } = cell(m.host, t);
        // No meter at all = that machine runs a version that doesn't report this tool yet.
        // Showing "idle · 0 total" there would claim the tool is installed and unused.
        const noData = !meter && sessions.length + short.length === 0;
        const notSetUp = meter?.status === "not_set_up" || noData;
        const accent: Accent = meter?.status === "limited" ? "rose" : meter?.status === "near" ? "amber" : "lime";
        return (
          <button
            key={t}
            type="button"
            onClick={() => onPick({ host: m.host, tool: t })}
            className="cursor-pointer rounded-xl border px-2 py-2 text-left transition-colors hover:bg-white/[0.04]"
            style={{ borderColor: isSel ? "var(--page-accent)" : "var(--color-line)" }}
          >
            {notSetUp ? (
              <span className="font-mono text-[10px] text-ink-faint">{noData ? "no data yet" : "not set up"}</span>
            ) : (
              <>
                <span className="flex flex-wrap justify-between gap-x-2 whitespace-nowrap font-mono text-[10px]">
                  <span className="text-ink">{open.length > 0 ? `${open.length} open` : "idle"}</span>
                  <span className="text-ink-faint">{sessions.length} total</span>
                </span>
                {meter?.usedPercent !== undefined ? (
                  <>
                    <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full" style={{ background: "var(--color-line)" }}>
                      <span className="block h-full rounded-full" style={{ width: `${meter.usedPercent}%`, background: ACCENTS[accent].base }} />
                    </span>
                    <span className="block pt-1 font-mono text-[10px] text-ink-faint">
                      {meter.usedPercent}% {meter.windowLabel}
                      {meter.resetsAt ? ` · ${until(meter.resetsAt)}` : ""}
                    </span>
                  </>
                ) : (
                  <span className="block pt-1 font-mono text-[10px] text-ink-faint">{fmtTokens(meter?.tokens5h ?? 0)} tokens · 5h</span>
                )}
              </>
            )}
          </button>
        );
      })}
    </>
  );
}
