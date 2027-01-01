"use client";

import HowItWorks from "@/components/ui/HowItWorks";
import { counted } from "@/lib/countWords";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Panel from "../ui/Panel";
import { setupSay } from "@/lib/fleetSaysRules";
import { hourText } from "@/lib/hourWords";
import { ACCENTS, type Accent } from "@/lib/accents";
import { ago } from "./common";
import { QWEN4_QUANTS, fitsRam, quantOf, suggestQuant } from "@/lib/llamaCppRules";
import { modelGroups, modelText, noProviderPicked, type HermesModel } from "@/lib/hermesModelRules";

interface SetupMcp {
  name: string;
  source: "user" | "plugin" | "mission-control";
  plugin?: string;
  kind: string;
  command?: string;
  enabled: boolean;
  parked?: boolean;
}
interface SetupPlugin {
  id: string;
  version?: string;
  enabled: boolean;
  mcp: string[];
  skills: string[];
}
interface Machine {
  host: string;
  label: string;
  at: number;
  self: boolean;
  acceptsReplies: string;
  clis: { name: string; version?: string }[];
  /** rule 202: the model Hermes and each of its Bots run there; missing = that machine doesn't say (an older version) */
  hermes?: HermesModel[];
  hermesAt?: number;
  mcp: SetupMcp[];
  skills: string[];
  skillHashes?: Record<string, string>;
  ollamaModels?: { name: string; gb: number }[];
  ollamaVersion?: string;
  modelPull?: { model: string; state: "running" | "done" | "failed"; completed?: number; total?: number; error?: string; at: number };
  /** rule 179: llama.cpp there; missing = not installed (or an older version) */
  llamacpp?: { version?: string; enabled: boolean; ref?: string; running: boolean; status?: string; pull?: { ref: string; state: "running" | "done" | "failed"; completed?: number; total?: number; error?: string; at: number } };
  ramGb?: number;
  warmModel?: string | null;
  modelUnloads?: { model: string; gb: number; pressure: number; at: number }[];
  /** rule 130: light mode; missing = an older version that doesn't have it */
  light?: boolean;
  /** rule 188: background level and night window (absent on older versions) */
  background?: { level: "full" | "gentle" | "light"; from: number; to: number; quietCpu: number };
  /** rule 273; missing = that version or system doesn't have it */
  giveWay?: boolean;
  voice?: { ok: boolean; model?: string; why?: string };
  plugins: SetupPlugin[];
  hooks: Record<string, number>;
  claudeMd?: { bytes: number; hash: string };
  codexAgentsMd?: { bytes: number; hash: string };
  winsec?: { at: number; sac: 0 | 1 | 2 | null; cfa: number | null; blocks: number; capped?: boolean; blocked: { file: string; count: number; lastAt?: number }[]; hints: string[] };
}
interface ChangeJob {
  id: string;
  host: string;
  hostLabel: string;
  action?: string;
  target?: string;
  status: string;
  reply?: string;
  error?: string;
  createdAt: number;
  finishedAt?: number;
}
interface SetupView {
  machines: Machine[];
  jobs: ChangeJob[];
  error?: string;
}

type Pending =
  | { kind: "change"; host: string; label: string; change: "mcp-off" | "mcp-on" | "plugin-off" | "plugin-on" | "panel-on" | "panel-off" | "hermes-update" | "winsec-allow" | "winsec-sac-off" | "ollama-update" | "model-add" | "model-test" | "model-warm" | "light-on" | "light-off" | "gentle-on" | "giveway-on" | "giveway-off" | "voice-setup" | "llamacpp-install" | "llamacpp-model" | "llamacpp-on" | "llamacpp-off" | "llamacpp-test" | "llamacpp-hermes" | "pi-install" | "hermes-glm"; target: string; what: string; warm?: string | null }
  | { kind: "copy"; from: string; fromLabel: string; to: string; label: string; name: string; replace: boolean; what: string };

const short = (id: string) => id.split("@")[0];

const HOURS = Array.from({ length: 24 }, (_, h) => h);

/** Rule 188: how much optional background work a machine does, and when. Applying it asks first, like every setup change. */
function BgControl({ m, disabled, title, ask }: { m: Machine; disabled: boolean; title?: string; ask: (m: Machine, change: "light-on" | "light-off" | "gentle-on", target: string, what: string) => void }) {
  const b = m.background!;
  const [level, setLevel] = useState(b.level);
  const [from, setFrom] = useState(b.from);
  const [to, setTo] = useState(b.to);
  const [quiet, setQuiet] = useState(b.quietCpu);
  const changed = level !== b.level || (level === "gentle" && (from !== b.from || to !== b.to || quiet !== b.quietCpu));
  const pad = (n: number) => String(n).padStart(2, "0");
  const apply = () => {
    if (level === "gentle") ask(m, "gentle-on", `night-${pad(from)}-${pad(to)}-${pad(quiet)}`, `Background work: Gentle (${hourText(from)} to ${hourText(to)}, or under ${quiet}% processor)`);
    else ask(m, level === "light" ? "light-on" : "light-off", "daedalus", level === "light" ? "Background work: Light (optional work off)" : "Background work: Full");
  };
  const sel = "rounded-md border border-line bg-transparent px-1 py-0.5 font-mono text-[10px] text-ink-dim disabled:opacity-40";
  const now = b.level === "gentle" ? `Gentle, ${hourText(b.from)}\u2013${hourText(b.to)}` : b.level === "light" ? "Light" : "Full";
  return (
    <span className="flex flex-wrap items-center gap-1 font-mono text-[10px] text-ink-dim" title={title ?? "Daedalus's optional background work here (session notes, transcript index, web-chat import, meaning-search building). Gentle runs it at night, and in the day only while the processor is quiet."}>
      <span style={b.level !== "full" ? { color: ACCENTS.amber.base } : undefined}>Background: {now}</span>
      <select className={sel} disabled={disabled} value={level} onChange={(e) => setLevel(e.target.value as typeof level)}>
        <option value="full">Full</option>
        <option value="gentle">Gentle</option>
        <option value="light">Light (off)</option>
      </select>
      {level === "gentle" && (
        <>
          <select className={sel} disabled={disabled} value={from} onChange={(e) => setFrom(Number(e.target.value))}>{HOURS.map((h) => <option key={h} value={h}>{hourText(h)}</option>)}</select>
          <span>to</span>
          <select className={sel} disabled={disabled} value={to} onChange={(e) => setTo(Number(e.target.value))}>{HOURS.filter((h) => h !== from).map((h) => <option key={h} value={h}>{hourText(h)}</option>)}</select>
          <span>or under</span>
          <select className={sel} disabled={disabled} value={quiet} onChange={(e) => setQuiet(Number(e.target.value))}>{[20, 30, 40, 50, 60].map((q) => <option key={q} value={q}>{q}%</option>)}</select>
        </>
      )}
      {changed && <button type="button" disabled={disabled} onClick={apply} className="rounded-md border px-1.5 py-0.5 disabled:opacity-40" style={{ borderColor: ACCENTS.amber.border, color: ACCENTS.amber.base }}>Apply</button>}
    </span>
  );
}
const fileName = (f: string) => f.split(/[\\/]/).pop() || f;
const SAC_TEXT: Record<string, string> = { "0": "off", "1": "on", "2": "evaluating" };
const HINTS: Record<string, string> = {
  "claude-mem": "claude-mem (a Claude Code memory add-on) is unsigned, so Smart App Control blocks it",
  nahimic: "Nahimic audio software tries to load into Claude; harmless, uninstall Nahimic to stop the notices",
  norton: "Norton and Windows disagree about a Norton file; not Claude",
};

/** "1.2.10" > "1.2.9": compares the numeric parts. */
function newer(a: string, b: string): boolean {
  const pa = a.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = b.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
}

function Chip({ accent, dim, title, onClick, children }: { accent?: Accent; dim?: boolean; title?: string; onClick?: () => void; children: React.ReactNode }) {
  const style = accent ? { borderColor: ACCENTS[accent].border, color: ACCENTS[accent].base } : { borderColor: "var(--color-line)", color: dim ? "var(--color-ink-faint)" : "var(--color-ink-dim)" };
  return onClick ? (
    <button type="button" title={title} onClick={onClick} className="cursor-pointer rounded-md border px-1.5 py-0.5 font-mono text-[10px] transition-colors hover:bg-white/[0.06]" style={style}>
      {children}
    </button>
  ) : (
    <span title={title} className="rounded-md border px-1.5 py-0.5 font-mono text-[10px]" style={style}>
      {children}
    </span>
  );
}

/**
 * Fleet → Setup: each machine's AI tools side by side (CLI versions, MCP servers, plugins, skills,
 * hooks, CLAUDE.md), what differs between them, and MCP servers / plugins turned off or on per
 * machine (lib/machineSetup.ts). Every change is confirmed here first.
 */
export default function SetupPanel() {
  const [view, setView] = useState<SetupView | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [err, setErr] = useState<string | null>(null);
  /** the machine whose "Add a model" box is open, and what is typed in it */
  const [adding, setAdding] = useState<{ host: string; name: string } | null>(null);
  /** rule 179: the machine whose Qwen 4 size picker is open, and the size picked */
  const [qwenPick, setQwenPick] = useState<{ host: string; quant: string } | null>(null);

  const load = useCallback(async (init?: RequestInit) => {
    try {
      const r = await fetch("/api/hub/setup", init);
      const b = (await r.json()) as SetupView;
      if (b.machines) setView(b);
      setErr(r.ok ? null : (b.error ?? `HTTP ${r.status}`));
    } catch {
      /* keep the last view */
    }
  }, []);
  // while a change is under way, follow it closely (a model test answers in seconds to minutes)
  const underWay = !!view?.jobs.some((j) => j.status === "running" || j.status === "queued");
  useEffect(() => {
    load();
    const t = setInterval(() => load(), underWay ? 10_000 : 120_000);
    return () => clearInterval(t);
  }, [load, underWay]);

  const post = async (body: object) => {
    setBusy(true);
    await load({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setBusy(false);
  };

  // what differs: newest CLI versions, skills others have, the usual CLAUDE.md
  const fleet = useMemo(() => {
    const ms = view?.machines ?? [];
    const newest = new Map<string, string>();
    for (const m of ms) for (const c of m.clis) if (c.version && (!newest.has(c.name) || newer(c.version, newest.get(c.name)!))) newest.set(c.name, c.version);
    const allSkills = new Set(ms.flatMap((m) => m.skills));
    const mdCount = new Map<string, number>();
    for (const m of ms) if (m.claudeMd) mdCount.set(m.claudeMd.hash, (mdCount.get(m.claudeMd.hash) ?? 0) + 1);
    const usualMd = [...mdCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    // rule 202: only machines that have Hermes (a profile folder can outlive an uninstall)
    const hermes = modelGroups(ms.filter((m) => m.clis.some((c) => c.name === "Hermes" && c.version)));
    return { newest, allSkills, usualMd, hermes };
  }, [view]);

  if (!view) return <Panel title="Setup" says={{ text: "Looking…" }}>{null}</Panel>;

  const ask = (m: Machine, change: Extract<Pending, { kind: "change" }>["change"], target: string, what: string) => {
    if (!m.self && m.acceptsReplies !== "edit") return;
    setPending({ kind: "change", host: m.host, label: m.label, change, target, what, warm: m.warmModel ?? null });
  };
  const sameModel = (a?: string | null, b?: string | null) => !!a && !!b && (a.includes(":") ? a : `${a}:latest`).toLowerCase() === (b.includes(":") ? b : `${b}:latest`).toLowerCase();
  // a skill comes from this machine when it has it, else from the first machine that does
  const sourceFor = (name: string, not: string) => view.machines.find((o) => o.self && o.skills.includes(name) && o.host !== not) ?? view.machines.find((o) => o.host !== not && o.skills.includes(name));
  const askCopy = (to: Machine, name: string, replace: boolean, from?: Machine) => {
    const src = from ?? sourceFor(name, to.host);
    if (!src || (!to.self && to.acceptsReplies !== "edit")) return;
    setPending({ kind: "copy", from: src.host, fromLabel: src.label, to: to.host, label: to.label, name, replace, what: replace ? `Replace the skill ${name} with ${src.label}'s copy` : `Copy the skill ${name} from ${src.label}` });
  };

  return (
    <Panel
      title="Setup"
      says={setupSay(view.machines, view.jobs)}
      right={
        <span className="flex items-center gap-2 font-mono text-[10px] text-ink-faint">
          <span>MCP servers, plugins, skills and CLI versions per machine</span>
          <button type="button" onClick={() => post({ action: "refresh" })} disabled={busy} className="cursor-pointer rounded-md border border-line px-2 py-0.5 hover:bg-white/[0.06] disabled:opacity-50">
            {busy ? "Reading…" : "Re-read this machine"}
          </button>
        </span>
      }
    >
      <div className="flex flex-col gap-2 p-4">
        <datalist id="mc-model-ideas">
          <option value="qwen4">Qwen 4 (35B, 3B active; about 37 GB)</option>
          <option value="gpt-oss:20b">gpt-oss 20B (about 14 GB)</option>
          <option value="inkling-2-mini">Inkling 2 Mini (about 18 GB)</option>
          <option value="nomic-embed-text">nomic-embed-text (for search by meaning)</option>
        </datalist>
        {err && (
          <p className="text-[11px]" style={{ color: ACCENTS.rose.base }}>
            {err}
          </p>
        )}
        {pending && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2" style={{ borderColor: ACCENTS.amber.border }}>
            <span className="min-w-0 flex-1 text-xs text-ink">
              {pending.what} {pending.kind === "copy" ? "to" : "on"} <b>{pending.label}</b>?{" "}
              {pending.kind === "change" && pending.change.startsWith("winsec-")
                ? `Windows asks for administrator approval on ${pending.label}'s own screen: someone there has to press Yes within 5 minutes, or nothing changes.`
                : pending.kind === "change" && pending.change === "model-add"
                  ? "It downloads from Ollama's library while the machine carries on as usual; Fleet → Setup shows how far it has got, and when it's done it is an agent you can pick."
                  : pending.kind === "change" && pending.change === "model-test"
                    ? `It asks the model one short question there and shows the answer and its speed under Recent changes. A model that isn't loaded can take a few minutes to load, and is unloaded again straight after. Or keep it loaded on ${pending.label}, so it answers without that wait (it is unloaded if memory gets nearly full while it is idle).`
                  : pending.kind === "change" && pending.change === "light-on"
                    ? "Session notes, the transcript index, web-chat import and building the meaning-search index stop on that machine, load is checked every 2 minutes instead of every minute, and its sessions are shared every 10 minutes instead of 5. Updates, replies, jobs, Health and backups carry on as before. Its sessions get no new notes until it is switched off again; searches there use another machine's meaning index."
                  : pending.kind === "change" && pending.change === "giveway-on"
                    ? "Coding sessions there, and the tests and builds they start, run one step below normal priority. They still use whatever is free; when the processor is full, Daedalus, remote control and your own programs go first."
                  : pending.kind === "change" && pending.change === "giveway-off"
                    ? "Coding sessions there run at normal priority again. When their tests fill the processor, everything else on that machine waits as long as they do."
                  : pending.kind === "change" && pending.change === "light-off"
                    ? "Session notes, the transcript index, web-chat import and meaning search start again there, whenever there is work; notes catch up on the sessions they missed, a few at a time."
                  : pending.kind === "change" && pending.change === "gentle-on"
                    ? "Session notes, the transcript index, web-chat import and building the meaning-search index run there in the night window, and during the day only while its processor is quiet. Outside the window load is checked every 2 minutes and sessions are shared every 10. Replies, jobs, updates, Health and backups never wait, and Daedalus itself keeps normal priority so it still answers quickly."
                  : pending.kind === "change" && pending.change === "voice-setup"
                    ? "Python's own installer adds faster-whisper there, then the small English speech model (about 0.5 GB) is downloaded once. Afterwards the microphone on any page turns speech into text on that machine, never through a speech service; your other machines send it their recordings."
                  : pending.kind === "change" && pending.change === "llamacpp-install"
                    ? "Windows' package manager (winget) installs llama.cpp there from ggml-org's official releases (the Vulkan build: it uses the graphics card if there is one). No administrator prompt. A running llama.cpp server is stopped for an update and started again."
                  : pending.kind === "change" && pending.change === "llamacpp-model"
                    ? "llama.cpp downloads Unsloth's file from Hugging Face there (tens of GB: it can take hours on a slow line; an interrupted download keeps its parts). It is then served at 127.0.0.1:9931 on that machine: it loads when Hermes, Pi or Daedalus asks for it and unloads after 15 minutes idle. Ollama's models are untouched."
                  : pending.kind === "change" && pending.change === "llamacpp-test"
                    ? "It asks the model one short question with one tool on offer, the way an agent would, and reports how long it took (loading the model included, which can take a few minutes), its speed, and whether it made the tool call. Hermes and Pi need that."
                  : pending.kind === "change" && pending.change === "llamacpp-hermes"
                    ? "Hermes's own CLI makes (or sets) a Bot named qwen there whose model is this machine's Qwen 4 on llama.cpp: no account, no key, nothing leaves the machine. Your other Hermes Bots and Hermes's own settings are untouched. Afterwards pick \"Hermes · qwen\" wherever you choose a tool."
                  : pending.kind === "change" && pending.change === "hermes-glm"
                    ? "Hermes's own CLI makes (or sets) a Bot named glm there that runs GLM-5.4 on your GLM Coding Plan. It uses the GLM key that machine already has in Daedalus (it never travels in this request) and adds it to that Bot only, so your other Hermes Bots and Hermes's own settings are untouched. Afterwards pick \"Hermes · glm\" wherever you choose a tool, or run hermes -p glm on that machine."
                  : pending.kind === "change" && pending.change === "pi-install"
                    ? "npm installs Pi there from its official package (@earendil-works/pi-coding-agent, about 25 MB with its parts), for this user only, no administrator prompt. Pi is a small coding agent: it reads, edits and runs commands in a project folder, using this machine's Qwen 4 through llama.cpp. Nothing else changes."
                  : pending.kind === "change" && pending.change === "llamacpp-off"
                    ? "llama.cpp's server stops there and stays off when Daedalus starts; the model stays downloaded. Hermes or Pi set to use it there will get no answer until it is on again."
                  : pending.kind === "change" && pending.change === "llamacpp-on"
                    ? "llama.cpp's server starts there and with Daedalus from now on. The model loads only when something asks for it."
                  : pending.kind === "change" && pending.change === "ollama-update"
                    ? "Ollama stops for a minute or two while its own installer runs (through Windows' package manager); its models are kept."
                    : "New Claude sessions there get the change; sessions already open keep what they started with."}
              {pending.kind === "change" && pending.change === "winsec-sac-off" && (
                <b style={{ color: ACCENTS.rose.base }}> Windows only lets you switch Smart App Control back on by resetting that PC. Defender and SmartScreen keep protecting it.</b>
              )}
              {pending.kind === "copy" && " A skill can include scripts Claude may run, so copy only skills you trust."}
              {pending.kind === "copy" && pending.replace && " The copy it replaces is kept in ~/.claude/skills-replaced there."}
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                const p = pending;
                setPending(null);
                if (p.kind === "copy") await post({ action: "copy-skill", from: p.from, to: p.to, name: p.name, replace: p.replace });
                else await post({ action: "change", host: p.host, change: p.change, target: p.target });
              }}
              className="cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-bold text-black disabled:opacity-50"
              style={{ background: ACCENTS.amber.base }}
            >
              {pending.kind === "copy"
                ? pending.replace
                  ? "Replace"
                  : "Copy"
                : pending.change === "model-test" || pending.change === "llamacpp-test"
                  ? "Test"
                  : pending.change === "llamacpp-install"
                  ? "Install"
                  : pending.change === "llamacpp-model"
                  ? "Download"
                  : pending.change === "llamacpp-hermes"
                  ? "Set it up"
                  : pending.change === "pi-install"
                  ? "Install"
                  : pending.change === "hermes-glm"
                  ? "Set it up"
                  : pending.change === "winsec-sac-off"
                  ? "Switch it off for good"
                  : pending.change === "winsec-allow"
                    ? "Allow"
                    : pending.change.endsWith("-off")
                      ? "Turn off"
                      : "Turn on"}
            </button>
            {pending.kind === "change" && pending.change === "model-test" && (
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const p = pending;
                  setPending(null);
                  await post({ action: "change", host: p.host, change: "model-warm", target: sameModel(p.warm, p.target) ? "off" : p.target });
                }}
                className="cursor-pointer rounded-md border border-line px-2.5 py-1 text-[11px] text-ink hover:bg-white/[0.06] disabled:opacity-50"
              >
                {sameModel(pending.warm, pending.target) ? "Stop keeping it loaded" : "Keep it loaded"}
              </button>
            )}
            <button type="button" onClick={() => setPending(null)} className="cursor-pointer rounded-md border border-line px-2.5 py-1 text-[11px] text-ink-dim hover:bg-white/[0.06]">
              Cancel
            </button>
          </div>
        )}
        {fleet.hermes.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-line px-3 py-2">
            <span className="mr-1 text-[10px] text-ink-faint" title="The model Hermes itself runs on each machine. Its Bots have their own: see each machine's Hermes line below.">
              Hermes runs
            </span>
            {fleet.hermes.map((g) => (
              <Chip key={g.text} accent={g.attention ? "amber" : undefined} title={g.attention ? "Hermes has no model or no provider picked there. It is left like this after signing out, and before the first sign-in: run hermes portal on that machine." : undefined}>
                {g.text}: {g.on.join(", ")}
              </Chip>
            ))}
            <Link href="/settings#models-settings" className="ml-1 text-[11px] text-ink-dim underline">
              Change models and settings
            </Link>
          </div>
        )}
        {view.machines.map((m) => {
          const canChange = m.self || m.acceptsReplies === "edit";
          const missing = [...fleet.allSkills].filter((s) => !m.skills.includes(s)).sort();
          const only = m.skills.filter((s) => view.machines.every((o) => o.host === m.host || !o.skills.includes(s)));
          const mdDiffers = m.claudeMd && fleet.usualMd && m.claudeMd.hash !== fleet.usualMd && view.machines.length > 1;
          // skills this machine has in a different version from this one (when both report fingerprints)
          const here = view.machines.find((o) => o.self);
          const differs = m.self || !here?.skillHashes || !m.skillHashes ? [] : m.skills.filter((s) => here.skillHashes![s] && m.skillHashes![s] && here.skillHashes![s] !== m.skillHashes![s]);
          const lockTitle = canChange ? undefined : `${m.label} allows answers only from other machines. To change its setup from here, set its Replies from my other machines to "Answers + file edits" (Fleet → Sharing on that machine).`;
          return (
            <div key={m.host} className="flex flex-col gap-1.5 rounded-xl border border-line px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-ink">{m.label}</span>
                {m.self && <span className="font-mono text-[10px] text-ink-faint">this machine</span>}
                <span className="font-mono text-[10px] text-ink-faint">as of {ago(m.at)} ago</span>
                {(() => {
                  // the panel for the Claude app (claude-mods/, rule 58): installed from that machine's own copy
                  const has = m.plugins.some((p) => p.id === "daedalus@daedalus-local");
                  return (
                    <button
                      type="button"
                      disabled={!canChange || busy}
                      title={canChange ? "A panel beside the chat in the Claude desktop app on that machine: what the fleet is running and what waits on you, with the buttons. Shows the next time the Claude app starts there." : lockTitle}
                      onClick={() => ask(m, has ? "panel-off" : "panel-on", "daedalus", has ? "Remove the panel from the Claude app" : "Install the panel in the Claude app")}
                      className="rounded-md border border-line px-1.5 py-0.5 font-mono text-[10px] text-ink-dim disabled:opacity-40"
                    >
                      {has ? "Claude app panel: installed (remove)" : "Install the Claude app panel"}
                    </button>
                  );
                })()}
                {typeof m.giveWay === "boolean" && (
                  // rule 273
                  <button
                    type="button"
                    disabled={!canChange || busy}
                    title={canChange ? (m.giveWay ? "On: when coding sessions' tests and builds fill the processor, Daedalus, remote control and your own programs go first. Click to switch it off." : "Off: coding sessions' tests and builds take the processor like any other program. Click to have them give way.") : lockTitle}
                    onClick={() => ask(m, m.giveWay ? "giveway-off" : "giveway-on", "daedalus", m.giveWay ? "Let coding sessions run at normal priority" : "Let coding sessions give way")}
                    className="rounded-md border border-line px-1.5 py-0.5 font-mono text-[10px] text-ink-dim disabled:opacity-40"
                    style={m.giveWay ? undefined : { borderColor: ACCENTS.amber.border, color: ACCENTS.amber.base }}
                  >
                    {m.giveWay ? "Sessions give way: on" : "Sessions give way: off"}
                  </button>
                )}
                {m.background ? (
                  // rule 188: full / gentle (night window, or a quiet processor) / light
                  <BgControl m={m} disabled={!canChange || busy} title={canChange ? undefined : lockTitle} ask={ask} />
                ) : typeof m.light === "boolean" && (
                  // rule 130: a small machine's optional background work off; shown only where that version has it
                  <button
                    type="button"
                    disabled={!canChange || busy}
                    title={canChange ? (m.light ? "Light mode is on: session notes, the transcript index, web-chat import and meaning-search building are off here, and load is checked every 2 minutes. Click to switch it off." : "For a small or busy PC: switch off Daedalus's optional background work here (session notes, transcript index, web-chat import, meaning-search building) and check load every 2 minutes instead of 1.") : lockTitle}
                    onClick={() => ask(m, m.light ? "light-off" : "light-on", "daedalus", m.light ? "Switch light mode off" : "Switch light mode on")}
                    className="rounded-md border px-1.5 py-0.5 font-mono text-[10px] disabled:opacity-40"
                    style={m.light ? { borderColor: ACCENTS.amber.border, color: ACCENTS.amber.base } : undefined}
                  >
                    {m.light ? "Light mode: on (switch off)" : "Light mode: off"}
                  </button>
                )}
                {m.voice && (
                  // rule 135: speech to text on this machine
                  <button
                    type="button"
                    disabled={m.voice.ok || !canChange || busy}
                    title={m.voice.ok ? `Voice input works here: the microphone's recordings are turned into text on this machine (faster-whisper, ${m.voice.model}).` : canChange ? `Voice input isn't set up here (${m.voice.why ?? "no speech model"}). Click to install faster-whisper and its small English model on this machine.` : lockTitle}
                    onClick={() => ask(m, "voice-setup", "voice", "Set up voice input")}
                    className="rounded-md border px-1.5 py-0.5 font-mono text-[10px] disabled:opacity-60"
                    style={m.voice.ok ? { borderColor: ACCENTS.lime.border, color: ACCENTS.lime.base } : undefined}
                  >
                    {m.voice.ok ? `Voice: ready (${m.voice.model})` : "Set up voice"}
                  </button>
                )}
                {!canChange && (
                  <span className="font-mono text-[10px] text-ink-faint" title={lockTitle}>
                    · view only (answers-only machine)
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <span className="w-16 shrink-0 text-[10px] text-ink-faint">Tools</span>
                {m.clis.map((c) => {
                  const behind = c.version && fleet.newest.get(c.name) && newer(fleet.newest.get(c.name)!, c.version);
                  // Hermes updates itself through its own CLI (`hermes update --yes`), from here or another machine
                  const hermesUp =
                    c.name === "Hermes" && c.version && canChange && !busy
                      ? () => ask(m, "hermes-update", "hermes", `Update Hermes on ${m.label} (hermes update; profiles, memory and sign-ins are kept)`)
                      : c.name === "Ollama" && c.version && canChange && !busy
                        ? () => ask(m, "ollama-update", "ollama", `Update Ollama`)
                        : undefined;
                  return (
                    <Chip key={c.name} accent={behind ? "amber" : undefined} dim={!c.version} onClick={hermesUp} title={`${behind ? `Newest in the fleet: ${fleet.newest.get(c.name)}` : ""}${hermesUp ? `${behind ? "\n" : ""}${c.name === "Ollama" ? "Click to update Ollama here (its own installer, through winget; models are kept)" : "Click to update Hermes here (hermes update)"}` : ""}` || undefined}>
                      {c.name} {c.version ?? "—"}
                      {hermesUp ? " ↻" : ""}
                    </Chip>
                  );
                })}
                {canChange && !busy && m.clis.some((c) => c.name === "Hermes" && c.version) && (
                  <Chip onClick={() => ask(m, "hermes-glm", "hermes", "Give Hermes a Bot on the GLM Coding Plan")} title="Make (or set) the Hermes Bot glm here, on your GLM Coding Plan with the key this machine already has">
                    Hermes · glm
                  </Chip>
                )}
              </div>
              {m.clis.some((c) => c.name === "Hermes" && c.version) && (
                // rule 202: which model Hermes and each of its Bots run here
                <div className="flex flex-wrap items-center gap-1">
                  <span className="w-16 shrink-0 text-[10px] text-ink-faint">Hermes</span>
                  {!m.hermes?.length && <span className="font-mono text-[10px] text-ink-faint">model not shared yet (shows after that machine shares its summary, a few minutes)</span>}
                  {m.hermes?.map((h) => {
                    const own = h.bot === "default";
                    const none = noProviderPicked(h.provider) || (own && !h.model);
                    return (
                      <Chip
                        key={h.bot}
                        accent={none ? "amber" : undefined}
                        title={`${own ? "Hermes itself (its default model)" : `The Hermes Bot ${h.bot}${h.title ? ` (${h.title})` : ""}`}${none ? "\nNo provider or model is picked: run hermes portal on that machine to sign in and pick one." : ""}${m.hermesAt && !m.self ? `\nAs of ${ago(m.hermesAt)} ago` : ""}`}
                      >
                        {own ? "" : `${h.bot}: `}
                        {modelText(h)}
                      </Chip>
                    );
                  })}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-1">
                <span className="w-16 shrink-0 text-[10px] text-ink-faint">MCP</span>
                {m.mcp.length === 0 && <span className="font-mono text-[10px] text-ink-faint">none</span>}
                {m.mcp.map((s) => {
                  const fromPlugin = s.source === "plugin";
                  const title = `${s.name}: ${s.kind}${s.command ? ` · ${s.command}` : ""}${fromPlugin ? ` · comes with plugin ${s.plugin}` : s.source === "mission-control" ? " · Mission Control's own (Settings)" : " · your own (~/.claude.json)"}${s.parked ? " · turned off from here" : ""}${lockTitle ? `\n${lockTitle}` : canChange && s.source !== "mission-control" ? "\nClick to turn it " + (s.enabled ? "off" : "on") : ""}`;
                  const click =
                    !canChange || s.source === "mission-control"
                      ? undefined
                      : fromPlugin
                        ? () => ask(m, s.enabled ? "plugin-off" : "plugin-on", s.plugin!, `Turn ${s.enabled ? "off" : "on"} the plugin ${short(s.plugin!)} (it brings ${s.name})`)
                        : () => ask(m, s.enabled ? "mcp-off" : "mcp-on", s.name, `Turn ${s.enabled ? "off" : "on"} the MCP server ${s.name}`);
                  return (
                    <Chip key={`${s.source}:${s.plugin ?? ""}:${s.name}`} accent={s.enabled ? "lime" : undefined} dim={!s.enabled} title={title} onClick={click}>
                      {s.enabled ? "●" : "○"} {s.name}
                      {fromPlugin ? ` (${short(s.plugin!)})` : ""}
                    </Chip>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <span className="w-16 shrink-0 text-[10px] text-ink-faint">Plugins</span>
                {m.plugins.length === 0 && <span className="font-mono text-[10px] text-ink-faint">none</span>}
                {m.plugins.map((p) => (
                  <Chip
                    key={p.id}
                    accent={p.enabled ? "lime" : undefined}
                    dim={!p.enabled}
                    title={`${p.id}${p.version ? ` ${p.version}` : ""}${p.mcp.length ? ` · MCP: ${p.mcp.join(", ")}` : ""}${p.skills.length ? ` · skills: ${p.skills.join(", ")}` : ""}${lockTitle ? `\n${lockTitle}` : `\nClick to turn it ${p.enabled ? "off" : "on"}`}`}
                    onClick={canChange ? () => ask(m, p.enabled ? "plugin-off" : "plugin-on", p.id, `Turn ${p.enabled ? "off" : "on"} the plugin ${short(p.id)}${p.mcp.length || p.skills.length ? ` (${[p.mcp.length ? `MCP ${p.mcp.join(", ")}` : "", p.skills.length ? counted(p.skills.length, "skill") : ""].filter(Boolean).join(", ")})` : ""}`) : undefined}
                  >
                    {p.enabled ? "●" : "○"} {short(p.id)}
                  </Chip>
                ))}
              </div>
              <div className="flex flex-wrap items-baseline gap-1 text-[10px] leading-4">
                <span className="w-16 shrink-0 text-ink-faint">Skills</span>
                <span className="font-mono text-ink-dim">{m.skills.length}</span>
                {missing.length > 0 && (
                  <>
                    <span className="font-mono" style={{ color: ACCENTS.amber.base }} title={missing.join(", ")}>
                      · missing {missing.length} the others have{canChange ? " (click one to copy it here):" : ":"}
                    </span>
                    {missing.slice(0, 14).map((s) => (
                      <Chip key={s} accent="amber" title={canChange ? `Copy ${s} here from ${sourceFor(s, m.host)?.label ?? "another machine"}` : lockTitle} onClick={canChange ? () => askCopy(m, s, false) : undefined}>
                        + {s}
                      </Chip>
                    ))}
                    {missing.length > 14 && <span className="font-mono text-ink-faint">+{missing.length - 14} more</span>}
                  </>
                )}
                {differs.length > 0 && (
                  <>
                    <span className="font-mono" style={{ color: ACCENTS.amber.base }}>
                      · {differs.length}{" "}differ from this machine&apos;s:
                    </span>
                    {differs.slice(0, 10).map((s) => (
                      <Chip key={s} title={canChange ? `${m.label}'s ${s} isn't the same as this machine's. Click to replace it with this machine's copy (theirs is kept).` : lockTitle} onClick={canChange && here ? () => askCopy(m, s, true, here) : undefined}>
                        ≠ {s}
                      </Chip>
                    ))}
                  </>
                )}
                {only.length > 0 && view.machines.length > 1 && (
                  <span className="font-mono text-ink-faint" title={only.join(", ")}>
                    · only here: {only.slice(0, 6).join(", ")}
                    {only.length > 6 ? "…" : ""}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1 text-[10px] leading-4">
                <span className="w-16 shrink-0 text-ink-faint">Local AI</span>
                {m.ollamaModels === undefined ? (
                  <span className="font-mono text-ink-faint">Ollama not running{m.self ? "" : " (or an older version)"}</span>
                ) : m.ollamaModels.length === 0 ? (
                  <span className="font-mono text-ink-faint">Ollama running, no models</span>
                ) : (
                  m.ollamaModels.map((o) => (
                    <Chip
                      key={o.name}
                      accent={sameModel(m.warmModel, o.name) ? "cyan" : undefined}
                      title={`${o.name} · ${o.gb} GB on disk · in this machine's Ollama${sameModel(m.warmModel, o.name) ? " · kept loaded" : ""}${canChange ? " · click to test it or keep it loaded" : ""}`}
                      onClick={canChange ? () => ask(m, "model-test", o.name, `Test ${o.name}`) : undefined}
                    >
                      {o.name} {o.gb ? `${o.gb} GB` : ""}
                      {sameModel(m.warmModel, o.name) ? " · kept loaded" : ""}
                    </Chip>
                  ))
                )}
                {(m.modelUnloads ?? []).slice(-1).map((u) => (
                  <span key={u.at} className="font-mono text-ink-faint" title="The memory guard unloads the biggest idle model when memory gets nearly full (rule 96).">
                    · unloaded {u.model} {ago(u.at)} ago at {u.pressure}% memory
                  </span>
                ))}
                {m.modelPull && (
                  <Chip
                    accent={m.modelPull.state === "failed" ? "rose" : m.modelPull.state === "running" ? "amber" : "lime"}
                    title={m.modelPull.error ?? (m.self ? "" : "As of this machine's last report; it reports every few minutes while downloading.")}
                  >
                    {m.modelPull.state === "running"
                      ? `${m.modelPull.model} downloading${m.modelPull.total ? ` ${Math.floor(((m.modelPull.completed ?? 0) / m.modelPull.total) * 100)}% of ${Math.round(m.modelPull.total / 1e9)} GB` : "…"}`
                      : m.modelPull.state === "failed"
                        ? `${m.modelPull.model} didn't finish`
                        : `${m.modelPull.model} added`}
                  </Chip>
                )}
                {canChange && m.ollamaModels !== undefined && m.modelPull?.state !== "running" && (
                  adding?.host === m.host ? (
                    <form
                      className="flex items-center gap-1"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const name = adding.name.trim().toLowerCase();
                        if (!/^[a-z0-9][a-z0-9._-]{0,60}(:[a-z0-9][a-z0-9._-]{0,60})?$/.test(name)) return setErr("Type a model name from Ollama's library, for example qwen4 or gpt-oss:20b.");
                        setErr(null);
                        setAdding(null);
                        ask(m, "model-add", name, `Add ${name} to Ollama`);
                      }}
                    >
                      <input
                        autoFocus
                        value={adding.name}
                        onChange={(e) => setAdding({ host: m.host, name: e.target.value })}
                        onKeyDown={(e) => e.key === "Escape" && setAdding(null)}
                        placeholder="qwen4"
                        aria-label={`Model to add on ${m.label}`}
                        list="mc-model-ideas"
                        className="w-32 rounded-md border border-line bg-transparent px-1.5 py-0.5 font-mono text-[10px] text-ink outline-none focus:border-ink-faint"
                      />
                      <button type="submit" className="cursor-pointer rounded-md border border-line px-1.5 py-0.5 font-mono text-[10px] text-ink-dim hover:bg-white/[0.06]">
                        Add
                      </button>
                    </form>
                  ) : (
                    <Chip title="Download a model from Ollama's library (ollama.com/library) into this machine's Ollama and add it as an agent" onClick={() => setAdding({ host: m.host, name: "" })}>
                      + Add a model
                    </Chip>
                  )
                )}
                {m.ollamaVersion && <span className="font-mono text-ink-faint">· Ollama {m.ollamaVersion}</span>}
              </div>
              <div className="flex flex-wrap items-center gap-1 text-[10px] leading-4">
                <span className="w-16 shrink-0 text-ink-faint" title="llama.cpp, a second local engine for Unsloth's Qwen 4 35B-A3B (rule 179): one copy per machine, shared by Hermes, Pi and Daedalus">
                  llama.cpp
                </span>
                {(() => {
                  const l = m.llamacpp;
                  const suggested = suggestQuant(m.ramGb);
                  const pulling = l?.pull?.state === "running";
                  return (
                    <>
                      {!l?.version ? (
                        <Chip onClick={canChange && !busy ? () => ask(m, "llamacpp-install", "llamacpp", "Install llama.cpp") : undefined} title={canChange ? "Install llama.cpp here through winget (ggml-org's official releases)" : lockTitle}>
                          {l === undefined && !m.self ? "not installed (or an older version) · Install" : "+ Install llama.cpp"}
                        </Chip>
                      ) : (
                        <Chip onClick={canChange && !busy && !pulling ? () => ask(m, "llamacpp-install", "llamacpp", "Update llama.cpp") : undefined} title={canChange ? "Click to update llama.cpp here (winget)" : lockTitle}>
                          llama.cpp {l.version}
                          {canChange ? " ↻" : ""}
                        </Chip>
                      )}
                      {l?.ref && (
                        <Chip
                          accent={l.enabled ? (l.status === "loaded" ? "cyan" : "lime") : undefined}
                          dim={!l.enabled}
                          onClick={canChange && !busy ? () => ask(m, "llamacpp-test", "llamacpp", `Test ${quantOf(l.ref) ?? "Qwen 4"}`) : undefined}
                          title={`${l.ref} · server ${l.enabled ? (l.running ? "on" : "on but not answering") : "off"}${l.status ? ` · model ${l.status}` : ""}${canChange ? " · click to test it (speed and tool calls)" : ""}`}
                        >
                          Qwen 4 {quantOf(l.ref)}
                          {l.status === "loaded" ? " · loaded" : l.status === "sleeping" ? " · asleep" : ""}
                        </Chip>
                      )}
                      {l?.ref && canChange && !busy && (
                        <Chip onClick={() => ask(m, "pi-install", "pi", m.clis?.find((c) => c.name === "Pi")?.version ? "Update Pi" : "Install Pi")} title="Pi, a small coding agent that works on this machine's Qwen 4 (npm's official package)">
                          {m.clis?.find((c) => c.name === "Pi")?.version ? `Pi ${m.clis.find((c) => c.name === "Pi")!.version} ↻` : "+ Install Pi"}
                        </Chip>
                      )}
                      {l?.ref && canChange && !busy && m.clis?.some((c) => c.name === "Hermes" && c.version) && (
                        <Chip onClick={() => ask(m, "llamacpp-hermes", "llamacpp", "Give Hermes a Bot on Qwen 4")} title="Make (or set) the Hermes Bot qwen here, running this machine's Qwen 4 through llama.cpp">
                          Hermes · qwen
                        </Chip>
                      )}
                      {l?.ref && canChange && !busy && (
                        <Chip onClick={() => ask(m, l.enabled ? "llamacpp-off" : "llamacpp-on", "llamacpp", l.enabled ? "Stop llama.cpp's server" : "Start llama.cpp's server")} title="Switch llama.cpp's server on or off here (the model stays downloaded)">
                          {l.enabled ? "Stop server" : "Start server"}
                        </Chip>
                      )}
                      {l?.pull && (
                        <Chip accent={l.pull.state === "failed" ? "rose" : l.pull.state === "running" ? "amber" : "lime"} title={l.pull.error ?? (m.self ? "" : "As of this machine's last report.")}>
                          {l.pull.state === "running"
                            ? `${quantOf(l.pull.ref)} downloading${l.pull.total ? ` ${Math.floor(((l.pull.completed ?? 0) / l.pull.total) * 100)}% of ${Math.round(l.pull.total / 1e9)} GB` : "…"}`
                            : l.pull.state === "failed"
                              ? `${quantOf(l.pull.ref)} didn't finish`
                              : `${quantOf(l.pull.ref)} downloaded`}
                        </Chip>
                      )}
                      {l?.version && canChange && !pulling && (
                        qwenPick?.host === m.host ? (
                          <span className="flex items-center gap-1">
                            <select
                              value={qwenPick.quant}
                              onChange={(e) => setQwenPick({ host: m.host, quant: e.target.value })}
                              aria-label={`Qwen 4 size for ${m.label}`}
                              className="rounded-md border border-line bg-transparent px-1 py-0.5 font-mono text-[10px] text-ink"
                            >
                              {QWEN4_QUANTS.map((q) => (
                                <option key={q.quant} value={q.quant} disabled={!!m.ramGb && !fitsRam(q.quant, m.ramGb)}>
                                  {q.quant} · {q.gb} GB{q.quant === suggested ? " (suggested)" : ""}
                                </option>
                              ))}
                            </select>
                            <Chip
                              onClick={() => {
                                const q = qwenPick.quant;
                                setQwenPick(null);
                                ask(m, "llamacpp-model", q, `Download Qwen 4 35B-A3B ${q}`);
                              }}
                            >
                              Download
                            </Chip>
                            <Chip onClick={() => setQwenPick(null)}>Cancel</Chip>
                          </span>
                        ) : (
                          <Chip
                            onClick={() => setQwenPick({ host: m.host, quant: quantOf(l.ref) ?? suggested ?? "UD-IQ3_XXS" })}
                            title={suggested ? `Unsloth's Qwen 4 35B-A3B; ${suggested} suggested for ${m.ramGb} GB of RAM` : m.ramGb ? `${m.ramGb} GB of RAM is too little for Qwen 4 35B-A3B` : "Unsloth's Qwen 4 35B-A3B"}
                          >
                            {l.ref ? "Change size" : "+ Qwen 4"}
                          </Chip>
                        )
                      )}
                    </>
                  );
                })()}
              </div>
              <div className="flex flex-wrap items-center gap-1 text-[10px] leading-4">
                <span className="w-16 shrink-0 text-ink-faint" title="Windows Security as it affects Claude and Daedalus (scripts/windows-security-allow.ps1)">
                  Windows
                </span>
                {!m.winsec ? (
                  <span className="font-mono text-ink-faint">not checked yet{m.self ? " (within 2 minutes of a start)" : " (an older version, or not checked yet)"}</span>
                ) : (
                  <>
                    <Chip accent={m.winsec.sac === 1 ? "amber" : undefined} title="Smart App Control blocks every unsigned program; it can't allow one file. Off = Defender and SmartScreen still protect the PC.">
                      Smart App Control {m.winsec.sac === null ? "—" : SAC_TEXT[String(m.winsec.sac)]}
                    </Chip>
                    {m.winsec.cfa !== null && m.winsec.cfa !== 0 && <Chip title="Controlled folder access (ransomware protection) is on: Allow Claude lets Claude and its tools write to protected folders.">Folder protection on</Chip>}
                    {m.winsec.blocked.length === 0 ? (
                      <span className="font-mono text-ink-faint">no blocks in 7 days</span>
                    ) : (
                      m.winsec.blocked.slice(0, 3).map((b) => (
                        <Chip key={b.file} accent="rose" title={`${b.file}\nblocked ${m.winsec!.capped ? "at least " : ""}${counted(b.count, "time")} in the last 7 days${b.lastAt ? `, last ${ago(b.lastAt)} ago` : ""}${m.winsec!.capped ? "\n(Windows logged more than the 200 blocks read, so the counts are at least these)" : ""}`}>
                          ⊘ {fileName(b.file)} ×{b.count}
                          {m.winsec!.capped || b.count >= 200 ? "+" : ""}
                        </Chip>
                      ))
                    )}
                    {m.winsec.hints.map((h) =>
                      HINTS[h] ? (
                        <span key={h} className="font-mono text-ink-faint">
                          · {HINTS[h]}
                        </span>
                      ) : null,
                    )}
                    <span className="font-mono text-ink-faint">· checked {ago(m.winsec.at)} ago</span>
                  </>
                )}
                <button
                  type="button"
                  disabled={!canChange || busy}
                  title={canChange ? "Lets Claude, Node, Git, Codex and Ollama write to protected folders, stops Defender scanning the Daedalus folder, and removes downloaded marks. Never switches any protection off. Needs a Yes on that machine's screen." : lockTitle}
                  onClick={() => ask(m, "winsec-allow", "windows", "Allow Claude and its tools past Windows Security")}
                  className="rounded-md border border-line px-1.5 py-0.5 font-mono text-[10px] text-ink-dim disabled:opacity-40"
                >
                  Allow Claude
                </button>
                {m.winsec && m.winsec.sac !== 0 && m.winsec.sac !== null && (
                  <button
                    type="button"
                    disabled={!canChange || busy}
                    title={canChange ? "The only way to let an unsigned tool (like claude-mem) run. Windows only lets you switch it back on by resetting the PC." : lockTitle}
                    onClick={() => ask(m, "winsec-sac-off", "windows", "Switch Smart App Control off")}
                    className="rounded-md border px-1.5 py-0.5 font-mono text-[10px] disabled:opacity-40"
                    style={{ borderColor: ACCENTS.rose.border, color: ACCENTS.rose.base }}
                  >
                    Switch Smart App Control off…
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-baseline gap-1 font-mono text-[10px] leading-4 text-ink-faint">
                <span className="w-16 shrink-0 font-sans">Other</span>
                <span>hooks: {Object.keys(m.hooks).length ? Object.entries(m.hooks).map(([k, n]) => `${k}${n > 1 ? ` ×${n}` : ""}`).join(", ") : "none"}</span>
                <span>
                  · CLAUDE.md:{" "}
                  {m.claudeMd ? (
                    <span style={mdDiffers ? { color: ACCENTS.amber.base } : undefined}>
                      {(m.claudeMd.bytes / 1024).toFixed(1)} KB{mdDiffers ? " (differs from most machines)" : ""}
                    </span>
                  ) : (
                    "none"
                  )}
                </span>
                {m.codexAgentsMd && <span>· Codex AGENTS.md {(m.codexAgentsMd.bytes / 1024).toFixed(1)} KB</span>}
              </div>
            </div>
          );
        })}
        {view.jobs.length > 0 && (
          <div className="flex flex-col gap-0.5 pt-1">
            <p className="panel-title">Recent changes</p>
            {view.jobs.slice(0, 6).map((j) => (
              <p key={j.id} className="font-mono text-[10px] leading-4">
                <span style={{ color: j.status === "done" ? ACCENTS.lime.base : j.status === "error" || j.status === "expired" ? ACCENTS.rose.base : ACCENTS.cyan.base }}>
                  {j.status}
                </span>{" "}
                <span className="text-ink-dim">
                  {j.hostLabel}: {j.action} {j.target}
                </span>{" "}
                <span className="text-ink-faint">
                  · {j.reply ?? j.error ?? ""} · {ago(j.finishedAt ?? j.createdAt)} ago
                </span>
              </p>
            ))}
          </div>
        )}
        <HowItWorks>
          Each machine shares names and versions only, every 15 minutes (never an MCP server&apos;s settings or keys). A machine on an older version
          isn&apos;t listed until it is updated. Copying a skill sends its folder directly over the LAN, and the receiving machine must allow
          &quot;Answers + file edits&quot;. Turning off one of your own MCP servers keeps its settings on that machine, so turning it back on restores it
          exactly; a server that comes with a plugin is turned off with its plugin.
        </HowItWorks>
      </div>
    </Panel>
  );
}
