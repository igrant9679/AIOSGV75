"use client";

import { useCallback, useEffect, useState } from "react";
import Panel from "../ui/Panel";
import { versionsSay } from "@/lib/fleetSaysRules";
import StatusOrb from "../ui/StatusOrb";
import { ACCENTS, type Accent } from "@/lib/accents";
import { ago } from "./common";
import { liveUpdateText, releaseNote } from "@/lib/versionRules";
import { AUTO_HELP } from "@/lib/autoUpdateRules";
import UpdateNetworks from "./UpdateNetworks";
import WhatsNew from "./WhatsNew";

interface Build {
  commit: string;
  short: string;
  subject: string;
  at: number;
  branch: string;
  dirty?: boolean;
  dirtyFiles?: string[];
  dirtyCount?: number;
  builtAt: number;
}

interface UpdateJob {
  id: string;
  status: "queued" | "sent" | "running" | "done" | "error" | "expired";
  /** it failed, but the machine updated itself since (lib/versionRules.ts updatedAnyway) */
  settled?: string;
  reply?: string;
  error?: string;
  createdAt: number;
  finishedAt?: number;
  steps: string[];
  requestedByLabel?: string;
  via?: "lan" | "vault";
  startedAt?: number;
}

interface Machine {
  host: string;
  label: string;
  self: boolean;
  online: boolean;
  via?: "lan" | "vault";
  build?: Build;
  /** rule 127: its build was left incomplete by an update that didn't finish */
  buildDamaged?: { since: number; note?: string };
  selfUpdate?: number;
  updatesAllowed?: boolean;
  acceptsReplies?: string;
  compare: { behind: number; ahead: number; docsOnly?: boolean } | null;
  job?: UpdateJob;
  /** "Update when it's back on": asked for while it was off */
  waiting?: { at: number; byLabel: string; sent: boolean; lastError?: string };
  lastSeen?: number;
}

interface VersionsView {
  product: string;
  origin: { branch: string; commit: string; short: string; subject: string; at: number; fetchedAt: number; error?: string; releaseAt?: number } | null;
  machines: Machine[];
  /** rule 128: the staged rollout started on this machine */
  rollout?: { state: "testing" | "rest" | "held" | "done"; commit: string; text: string | null; test?: string; rest: string[] } | null;
  self: { host: string; remoteUpdates: boolean; remoteReplies: string; pendingRestart: boolean; blockers: string[] };
  /** rule 218: this network installs releases by itself */
  auto?: { on: boolean; line: string | null };
  /** rule 217: what a press of Update all started, or why it started nothing */
  said?: string;
  error?: string;
}

const ACTIVE = ["queued", "sent", "running"];

/** Where a machine stands, in one line, and whether the Update button makes sense. */
function standing(m: Machine, product: string): { text: string; accent: Accent; canUpdate: boolean; why?: string } {
  if (!m.self && !m.selfUpdate) {
    return { text: `older ${product} — run update.cmd there once`, accent: "amber", canUpdate: false, why: "This version can't be updated from another machine yet." };
  }
  if (!m.self && m.acceptsReplies === "off") return { text: "takes no requests from other machines", accent: "amber", canUpdate: false, why: "Its Replies from my other machines setting is Off." };
  if (!m.self && m.updatesAllowed === false) return { text: "updates from other machines are off there", accent: "amber", canUpdate: false, why: "Its Updates from my other machines setting is off." };
  if (m.buildDamaged)
    return {
      text: `build left incomplete ${ago(m.buildDamaged.since)} ago by an update that didn't finish: it repairs itself${m.buildDamaged.note ? ` (${m.buildDamaged.note})` : ""}, or press Update`,
      accent: "rose",
      canUpdate: true,
      why: "Pages and requests that need code it hadn't loaded fail there until it is rebuilt. An update rebuilds it.",
    };
  if (!m.build) return { text: "version unknown (built before versions were recorded)", accent: "amber", canUpdate: true };
  if (!m.compare) return { text: `${m.build.short} — not on GitHub's ${m.build.branch || "branch"} (local commits?)`, accent: "violet", canUpdate: true };
  if (m.compare.behind === 0 && m.compare.ahead === 0) return { text: "up to date", accent: "lime", canUpdate: true };
  // behind only by the owner's documents: nothing a machine runs changed, so there is nothing to install
  if (m.compare.docsOnly) return { text: `up to date (${m.compare.behind} newer document-only change${m.compare.behind === 1 ? "" : "s"} on GitHub)`, accent: "lime", canUpdate: true };
  if (m.compare.ahead > 0) return { text: `${m.compare.ahead} local commit${m.compare.ahead === 1 ? "" : "s"} not on GitHub${m.compare.behind ? `, ${m.compare.behind} behind` : ""}`, accent: "violet", canUpdate: false, why: "It has commits of its own; update it by hand so nothing is lost." };
  return { text: `${m.compare.behind} commit${m.compare.behind === 1 ? "" : "s"} behind`, accent: "amber", canUpdate: true };
}

/** Has something to install (document-only changes don't count). */
const isBehind = (m: Machine) => Boolean(m.compare && m.compare.behind > 0 && !m.compare.docsOnly);

/** The tracked files that differed from the commit when that machine built: "a, b and 2 more". */
function localChanges(b?: Build): string | null {
  if (!b?.dirty) return null;
  const files = b.dirtyFiles ?? [];
  if (!files.length) return "built with local changes";
  const more = (b.dirtyCount ?? files.length) - Math.min(files.length, 3);
  return `local changes: ${files.slice(0, 3).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

/**
 * Fleet → Versions: what every machine runs, how far behind GitHub it is, and an Update button
 * that pulls, builds and restarts Mission Control there once nothing is running (lib/selfUpdate.ts).
 */
export default function VersionsPanel() {
  const [view, setView] = useState<VersionsView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  // with every network shown, each one's switch is on its own line there
  const [everyShown, setEveryShown] = useState(false);

  const load = useCallback(async (init?: RequestInit) => {
    try {
      const r = await fetch(`/api/hub/updates`, init);
      const b = (await r.json()) as VersionsView & { error?: string };
      if (!r.ok) setErr(b.error ?? `HTTP ${r.status}`);
      else {
        setErr(null);
        if (init) setSaid(b.said ?? null);
        setView(b);
      }
    } catch {
      // a refresh that fails is a server restarting: keep the last view. A press that fails must say so: on 24 Dec
      // the owner pressed "Update all" twice, no machine ever got it, and this page would have said nothing if it failed.
      if (init) setErr("That didn't reach Daedalus, so nothing was started. Check your connection and press it again.");
    }
  }, []);

  const working = view?.machines.some((m) => m.job && ACTIVE.includes(m.job.status)) ?? false;
  useEffect(() => {
    load();
    const t = setInterval(() => load(), working ? 5_000 : 60_000);
    return () => clearInterval(t);
  }, [load, working]);

  const post = async (key: string, body: object) => {
    setBusy(key);
    await load({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setBusy(null);
  };

  if (!view) return <Panel title="Versions" says={{ text: "Looking…" }}>{null}</Panel>;
  const product = view.product;
  const behind = view.machines.filter((m) => {
    const s = standing(m, product);
    return s.canUpdate && m.online && isBehind(m) && !(m.job && ACTIVE.includes(m.job.status));
  });
  // behind and switched off: they get the update by themselves when they are back on
  const behindOff = view.machines.filter((m) => !m.self && !m.online && !m.waiting && isBehind(m) && standing(m, product).canUpdate);
  // rule 128: one staged rollout, run by the server: the biggest machine first, the rest once it runs the new version
  const updateAll = () => post("all", { action: "update-all" });
  const ro = view.rollout;
  const rolling = ro?.state === "testing" || ro?.state === "rest";
  // rule 164: when the last release was, and that the next one waits until tomorrow
  const release = releaseNote(view.origin?.releaseAt, Date.now());

  return (
    <Panel
      title="Versions"
      says={versionsSay(view.machines, view.origin?.short, rolling)}
      right={
        <span className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-ink-faint">
          {view.origin?.commit ? (
            <span title={view.origin.subject}>
              GitHub {view.origin.branch}: {view.origin.short} · {ago(view.origin.at)} ago · checked {ago(view.origin.fetchedAt)} ago
            </span>
          ) : (
            <span>GitHub not checked yet</span>
          )}
          <button type="button" onClick={() => post("fetch", { action: "fetch" })} disabled={busy !== null} className="cursor-pointer rounded-md border border-line px-2 py-0.5 hover:bg-white/[0.06] disabled:opacity-50">
            {busy === "fetch" ? "Checking…" : "Check GitHub"}
          </button>
          {view.machines.length > 1 && (
            <button
              type="button"
              onClick={updateAll}
              disabled={busy !== null || rolling}
              title={behindOff.length ? `${behindOff.map((m) => m.label).join(", ")} ${behindOff.length === 1 ? "is" : "are"} off: ${behindOff.length === 1 ? "it gets" : "they get"} the update when back on` : "Looks at GitHub first, then updates every machine that is behind"}
              className="cursor-pointer rounded-md border px-2 py-0.5 hover:bg-white/[0.06] disabled:opacity-50"
              style={behind.length + behindOff.length ? { borderColor: ACCENTS.amber.border, color: ACCENTS.amber.base } : { borderColor: "var(--color-line)" }}
            >
              {busy === "all" ? "Asking…" : behind.length + behindOff.length ? `Update all ${behind.length + behindOff.length} behind${behindOff.length ? ` (${behindOff.length} when back on)` : ""}` : "Update all"}
            </button>
          )}
        </span>
      }
    >
      <div className="flex flex-col gap-2 p-4">
        {(err || view.origin?.error) && <p className="text-[11px]" style={{ color: ACCENTS.rose.base }}>{err ?? view.origin?.error}</p>}
        {said && <p className="text-[11px] text-ink" role="status">{said}</p>}
        <UpdateNetworks onStarted={() => void load()} onShown={setEveryShown} />
        {view.auto && !everyShown && (
          <div className="flex flex-col gap-1.5 rounded-xl border px-3 py-2" style={{ borderColor: view.auto.on ? ACCENTS.lime.border : "var(--color-line)" }}>
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-ink">Installs releases by itself</span>
              <button
                type="button"
                disabled={busy !== null}
                aria-pressed={view.auto.on}
                onClick={() => post("auto", { action: "auto", value: !view.auto?.on })}
                className="cursor-pointer rounded-md border px-2 py-0.5 font-mono text-[10px] hover:bg-white/[0.06] disabled:opacity-50"
                style={view.auto.on ? { borderColor: ACCENTS.lime.border, color: ACCENTS.lime.base } : { borderColor: "var(--color-line)", color: "var(--color-ink-dim)" }}
              >
                {view.auto.on ? "on" : "off"}
              </button>
            </span>
            {view.auto.line && <span className="text-[11px] text-ink-dim">{view.auto.line}</span>}
            <span className="text-[10px] leading-4 text-ink-faint">{AUTO_HELP} You are told on your phone when it has finished or got stuck.</span>
          </div>
        )}
        {release && (
          <p className="text-[11px] text-ink-dim" title="Changes are built and tested on a branch and released to every machine at most once a day (a repair of that day's release excepted).">
            {release.text}
          </p>
        )}
        <WhatsNew />
        {ro?.text && (
          <div className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: ACCENTS[ro.state === "held" ? "rose" : ro.state === "done" ? "lime" : "amber"].base }}>
            <span className="min-w-0 flex-1">{ro.text}</span>
            {ro.state === "held" && (
              <>
                <button type="button" disabled={busy !== null} onClick={() => post("ro-go", { action: "rollout-continue" })} className="cursor-pointer rounded-md border border-line px-2 py-0.5 hover:bg-white/[0.06] disabled:opacity-50">
                  Send to the rest anyway
                </button>
                <button type="button" disabled={busy !== null} onClick={() => post("ro-stop", { action: "rollout-cancel" })} className="cursor-pointer rounded-md border border-line px-2 py-0.5 hover:bg-white/[0.06] disabled:opacity-50">
                  Cancel
                </button>
              </>
            )}
            {rolling && (
              <button type="button" disabled={busy !== null} onClick={() => post("ro-stop", { action: "rollout-cancel" })} className="cursor-pointer rounded-md border border-line px-2 py-0.5 hover:bg-white/[0.06] disabled:opacity-50" title="Updates already sent carry on; nothing more is sent.">
                Stop the rollout
              </button>
            )}
          </div>
        )}
        {view.machines.map((m) => {
          const s = standing(m, product);
          const job = m.job;
          const live = job && ACTIVE.includes(job.status);
          const recent = job && !live && job.finishedAt && Date.now() - job.finishedAt < 24 * 60 * 60_000;
          const changes = localChanges(m.build);
          const off = !m.online && !m.self;
          // off and behind: the button asks for the update to be sent when it is back on
          const canWait = off && s.canUpdate && !m.waiting && isBehind(m);
          return (
            <div key={m.host} className="flex flex-col gap-1.5 rounded-xl border border-line px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <StatusOrb accent={!m.online ? "rose" : live ? "cyan" : s.accent} size={7} pulsing={Boolean(live)} />
                <span className="text-xs font-semibold text-ink">{m.label}</span>
                {m.self && <span className="font-mono text-[10px] text-ink-faint">this machine</span>}
                {!m.online && (
                  <span className="font-mono text-[10px]" style={{ color: ACCENTS.rose.base }}>
                    offline{m.lastSeen ? ` · last heard ${ago(m.lastSeen)} ago` : ""}
                  </span>
                )}
                <span className="min-w-0 flex-1 font-mono text-[10px] text-ink-faint">
                  {m.build ? (
                    <span title={`${m.build.subject}\nbuilt ${new Date(m.build.builtAt).toLocaleString()}${m.build.dirty ? "\nbuilt with uncommitted changes" : ""}`}>
                      {m.build.short} · {m.build.subject.slice(0, 60)}
                      {m.build.subject.length > 60 ? "…" : ""} · {ago(m.build.at)} ago ·{" "}
                    </span>
                  ) : null}
                  <span style={{ color: ACCENTS[s.accent].base }}>{s.text}</span>
                  {changes && (
                    <span style={{ color: ACCENTS.violet.base }} title={(m.build?.dirtyFiles ?? []).join("\n") || undefined}>
                      {" "}
                      · {changes}
                    </span>
                  )}
                  {m.self && view.self.pendingRestart && <span style={{ color: ACCENTS.amber.base }}> · a newer build is waiting for a restart</span>}
                </span>
                <button
                  type="button"
                  disabled={busy !== null || !s.canUpdate || Boolean(live) || (off && !canWait)}
                  title={
                    s.why ??
                    (canWait
                      ? "It is off. It will be updated by itself when it is back on (waits up to 30 days)."
                      : off
                        ? m.waiting
                          ? "It will be updated when it is back on"
                          : "It is off, and has nothing to install"
                        : !isBehind(m)
                          ? "Already up to date - runs anyway (rebuilds if the build is stale)"
                          : "Pull, build and restart once nothing is running there")
                  }
                  onClick={() => post(m.host, { action: canWait ? "update-when-back" : "update", host: m.host })}
                  className="cursor-pointer rounded-md border px-2 py-0.5 font-mono text-[10px] transition-colors hover:bg-white/[0.06] disabled:cursor-default disabled:opacity-40"
                  style={s.canUpdate && isBehind(m) ? { borderColor: ACCENTS.amber.border, color: ACCENTS.amber.base } : { borderColor: "var(--color-line)", color: "var(--color-ink-dim)" }}
                >
                  {busy === m.host ? "Asking…" : live ? "Updating…" : canWait ? "Update when it's back on" : "Update"}
                </button>
              </div>
              {m.waiting && !live && (
                <div className="flex flex-wrap items-center gap-x-2 pl-4 font-mono text-[10px] leading-4">
                  <span style={{ color: ACCENTS.cyan.base }}>{m.online ? "It is back on: the update is being sent" : "Will be updated by itself when it is back on"}</span>
                  <span className="text-ink-faint">
                    · asked {ago(m.waiting.at)} ago{m.waiting.byLabel ? ` on ${m.waiting.byLabel}` : ""}
                  </span>
                  {m.waiting.lastError && <span style={{ color: ACCENTS.amber.base }}>· last try: {m.waiting.lastError}</span>}
                  <button type="button" disabled={busy !== null} onClick={() => post(`wait:${m.host}`, { action: "cancel-wait", host: m.host })} className="cursor-pointer underline decoration-dotted hover:text-ink disabled:opacity-50">
                    Cancel
                  </button>
                </div>
              )}
              {(live || recent) && job && (
                <div className="pl-4 font-mono text-[10px] leading-4">
                  <span style={{ color: job.status === "done" || job.settled ? ACCENTS.lime.base : job.status === "error" || job.status === "expired" ? ACCENTS.rose.base : ACCENTS.cyan.base }}>
                    {live ? liveUpdateText(job, Date.now()).text : job.status === "done" ? job.reply : (job.settled ?? job.error)}
                  </span>
                  {live && liveUpdateText(job, Date.now()).slow && <span style={{ color: ACCENTS.amber.base }}> · {liveUpdateText(job, Date.now()).slow}</span>}
                  {job.requestedByLabel && <span className="text-ink-faint"> · asked by {job.requestedByLabel}</span>}
                  {!live && job.finishedAt && <span className="text-ink-faint"> · {ago(job.finishedAt)} ago</span>}
                  {live && job.steps.length > 1 && <span className="block text-ink-faint">{job.steps.slice(-4).join(" → ")}</span>}
                  {live && job.status === "running" && (m.self || (m.selfUpdate ?? 0) >= 2) && /^(Building|Looking for a machine)/.test(job.reply ?? "") && (
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => {
                        if (window.confirm(`Stop the update on ${m.label}? It keeps running the version it has, and repairs a part-written build by itself.`)) void post(`stop:${m.host}`, { action: "stop-update", host: m.host });
                      }}
                      className="mt-0.5 block cursor-pointer underline decoration-dotted hover:text-ink disabled:opacity-50"
                      style={{ color: ACCENTS.rose.base }}
                    >
                      {busy === `stop:${m.host}` ? "Stopping…" : "Stop update"}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
        <div className="flex flex-col gap-1.5 rounded-xl border px-3 py-2" style={{ borderColor: view.self.remoteUpdates ? ACCENTS.lime.border : "var(--color-line)" }}>
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-ink">Updates from my other machines</span>
            <button
              type="button"
              disabled={busy !== null}
              aria-pressed={view.self.remoteUpdates}
              onClick={() => post("allow", { action: "allow", value: !view.self.remoteUpdates })}
              className="cursor-pointer rounded-md border px-2 py-0.5 font-mono text-[10px] hover:bg-white/[0.06] disabled:opacity-50"
              style={view.self.remoteUpdates ? { borderColor: ACCENTS.lime.border, color: ACCENTS.lime.base } : { borderColor: "var(--color-line)", color: "var(--color-ink-dim)" }}
            >
              {view.self.remoteUpdates ? "on" : "off"}
            </button>
          </span>
          <span className="text-[10px] leading-4 text-ink-faint">
            Lets your other machines update {product}{" "}on this one. An update only installs what is already on this install&apos;s own GitHub branch, waits until
            nothing {product} started is running here{view.self.blockers.length ? ` (right now: ${view.self.blockers.join(", ")})` : ""}, and goes back to
            the previous version if the new one doesn&apos;t build. It also needs Replies from my other machines (Sharing, below) to be on.
          </span>
        </div>
      </div>
    </Panel>
  );
}
