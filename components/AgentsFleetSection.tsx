"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { sessionHref } from "@/lib/sessionAddress";
import Link from "next/link";
import BuiltinAgents from "./hub/BuiltinAgents";
import Markdown from "./Markdown";
import { hueOf } from "@/lib/glyphRules";
import FoldPanel from "./ui/FoldPanel";
import { GlyphOf } from "./ui/Glyph";
import HowItWorks from "./ui/HowItWorks";
import RemoveButton from "./ui/RemoveButton";
import { scheduleText, type FleetAgent, type AgentSchedule, type AgentTool } from "@/lib/fleetAgentRules";

/** /agents: the built-in agents (rules 148, 348), then the owner's own (rule 50): make one, run it, schedule it, see how it went. */

type Template = Pick<FleetAgent, "name" | "icon" | "persona" | "task" | "tool" | "access" | "web" | "subAgents" | "schedule"> & { does: string };
type Draft = Partial<FleetAgent> & { name: string; task: string };
interface View { agents: FleetAgent[]; templates: Template[]; machines: { host: string; label: string; ok: boolean; why?: string }[]; accounts?: { key: string; tool: string; account: string; name: string; machines: string[] }[]; error?: string }

const EMPTY: Draft = { name: "", icon: "🤖", persona: "", task: "", tool: "claude", machine: "auto", folder: "~", access: "answer", web: true, subAgents: 0, mayFiles: true, mayCommands: true, schedule: null, enabled: true };
const TOOL_NAME: Record<AgentTool, string> = { claude: "Claude Code", codex: "Codex", hermes: "Hermes", abacus: "Abacus AI", glm: "GLM (Claude Code)", pi: "Pi (Qwen 4)" };
const field = "w-full rounded-lg border border-line bg-transparent px-3 py-2 text-[13px] font-normal text-ink outline-none focus:border-[color:var(--ac-violet)]";
const primary = "cursor-pointer rounded-lg px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-40";
const ghost = "cursor-pointer rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink-dim disabled:opacity-40";
const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

export default function AgentsFleetSection() {
  const [view, setView] = useState<View | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<Record<string, string>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const [personas, setPersonas] = useState<string[]>([]);
  const [personaMsg, setPersonaMsg] = useState<string | null>(null);
  // Hermes Bots (profiles) across the fleet, by machine, for the Bot picker (rule 72)
  const [bots, setBots] = useState<{ host: string; label: string; bots: { name: string; title?: string }[] }[]>([]);
  useEffect(() => {
    if (draft?.tool !== "hermes") return;
    fetch("/api/hub/dispatch?tool=hermes")
      .then((r) => r.json())
      .then((j) => setBots(((j.candidates ?? []) as { host: string; label: string; bots?: { name: string; title?: string }[] }[]).map((c) => ({ host: c.host, label: c.label, bots: (c.bots ?? []).filter((b) => b.name !== "default") }))))
      .catch(() => {});
  }, [draft?.tool]);
  const botNames = [...new Map(bots.flatMap((m) => m.bots.map((b) => [b.name, b] as const))).values()];

  const load = useCallback(() => {
    fetch("/api/fleet-agents").then((r) => r.json()).then((v: View) => (v.error ? setMsg({ text: v.error, bad: true }) : (setView(v), setPersonas((v as View & { personas?: string[] }).personas ?? [])))).catch((e: Error) => setMsg({ text: e.message, bad: true }));
  }, []);
  const running = view?.agents.some((a) => a.runs?.[0]?.status === "started");
  useEffect(() => {
    load();
    const t = setInterval(load, running ? 6000 : 30_000);
    return () => clearInterval(t);
  }, [load, running]);
  const call = async (name: string, body: object, ok: string) => {
    setBusy(name);
    setMsg(null);
    try {
      const r = await (await fetch("/api/fleet-agents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
      setMsg(r.error ? { text: r.error, bad: true } : { text: ok });
      if (!r.error) load();
      return !r.error;
    } catch (e) {
      setMsg({ text: (e as Error).message, bad: true });
      return false;
    } finally {
      setBusy(null);
    }
  };
  // the form stands above the list: whoever pressed Edit or + Add further down is taken to it
  const form = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState(0);
  const edit = (d: Draft) => {
    setDraft(d);
    setOpened((n) => n + 1);
  };
  useEffect(() => {
    if (opened) form.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [opened]);
  const set = (p: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const sched = draft?.schedule ?? null;
  const setSched = (p: Partial<AgentSchedule> | null) => set({ schedule: p === null ? null : { freq: "daily", time: "08:00", ...(sched ?? {}), ...p } });

  return (
    <div className="flex flex-col gap-4">
      <HowItWorks>
        <p>The standing agents come with Daedalus and work by themselves: tap one for its page, <b className="text-ink">more</b> to ask it something, run it now or switch it off. What one needs from you is also on the Board and in your Inbox.</p>
        <p className="pt-2">An agent you make is a job you give once: who it is, what to do, with which tool, on which machine and when. Each run is an ordinary session on a machine, so it follows that machine&apos;s own rules and shows on the Board.</p>
      </HowItWorks>
      <BuiltinAgents />
      <div className="flex flex-wrap items-center gap-2 pt-2">
        <h2 className="mr-auto text-[15px] font-semibold text-ink">Agents you made</h2>
        <Link href="/city" className="studio-chip" style={{ display: "inline-flex" }} title="See them at work">On the Board</Link>
        <button type="button" className={primary} style={{ background: "var(--ac-violet)" }} onClick={() => edit({ ...EMPTY })}>+ New agent</button>
      </div>
      {view && view.agents.length === 0 && !draft && <p className="text-[12px] text-ink-faint">None yet. Make one, or start from a ready-made one below.</p>}
      {msg && <p className="text-[12px]" style={{ color: msg.bad ? "var(--ac-rose)" : "var(--ac-lime)" }}>{msg.text}</p>}

      {draft && (
        <div ref={form} className="panel grid scroll-mt-24 gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex flex-col gap-3">
            <p className="text-[15px] font-semibold text-ink">{draft.id ? `Edit ${draft.name}` : "New agent"}</p>
            <div className="flex gap-2">
              <input value={draft.icon ?? ""} onChange={(e) => set({ icon: e.target.value })} aria-label="Icon (an emoji)" className={`${field} !w-16 shrink-0 text-center`} maxLength={4} />
              <input value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="Name, e.g. Morning Brief" aria-label="Name" className={field} />
            </div>
            <label className="flex flex-col gap-1 text-[12px] font-semibold text-ink-dim">
              <span className="flex flex-wrap items-center gap-2">
                Persona (who it is and how it works)
                <button type="button" className="font-normal underline" onClick={() => fileRef.current?.click()}>load a .md file</button>
                <select
                  aria-label="Persona kept as a note"
                  title="A persona kept as a note in your vault (Agentic OS/Agents/Personas). Several agents can share one, and editing the note changes every agent that uses it from its next run."
                  className="rounded border border-line bg-transparent px-1 py-0.5 text-[11px] font-normal text-ink"
                  value={draft.personaFile ?? ""}
                  onChange={async (e) => {
                    const name = e.target.value;
                    if (!name) return set({ personaFile: undefined });
                    const r = await (await fetch("/api/fleet-agents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "persona-read", name }) })).json();
                    set({ personaFile: name, persona: r.text || draft.persona });
                  }}
                >
                  <option value="">its own text (below)</option>
                  {personas.map((n) => (
                    <option key={n} value={n}>note: {n}</option>
                  ))}
                </select>
                <button
                  type="button"
                  className="font-normal underline"
                  title="Keep this text as a note in your vault, to reuse on other agents and edit in Obsidian"
                  onClick={async () => {
                    const name = (window.prompt("Name for this persona note", draft.personaFile || draft.name || "") ?? "").trim();
                    if (!name) return;
                    const r = await (await fetch("/api/fleet-agents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "persona-save", name, text: draft.persona ?? "" }) })).json();
                    if (r.error) return setPersonaMsg(r.error);
                    setPersonas(r.personas ?? []);
                    set({ personaFile: name });
                    setPersonaMsg(`Saved as the note “${name}”. This agent now reads it at each run.`);
                  }}
                >
                  save as a note
                </button>
              </span>
              {personaMsg && <span className="font-normal text-ink-faint">{personaMsg}</span>}
              {draft.personaFile && <span className="font-normal text-ink-faint">Uses the note “{draft.personaFile}”: edit it in Obsidian (Agentic OS/Agents/Personas) and every agent using it follows. The text below is its copy from when you chose it.</span>}
              <textarea value={draft.persona ?? ""} onChange={(e) => set({ persona: e.target.value })} rows={3} placeholder="You are a patient scout. You only keep leads that match the niche, and you say plainly why each one made the list." className={field} />
              <input ref={fileRef} type="file" accept=".md,.txt,text/markdown,text/plain" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) set({ persona: (await f.text()).slice(0, 6000) }); }} />
            </label>
            <label className="flex flex-col gap-1 text-[12px] font-semibold text-ink-dim">
              Standing task (say the whole job; you can add a note for each run)
              <textarea value={draft.task} onChange={(e) => set({ task: e.target.value })} rows={4} placeholder="Every morning, read the new issues in my shop’s repository and list the ones that need me, most urgent first." className={field} />
              <span className="self-end font-normal text-ink-faint">{draft.task.length} of 4,000</span>
            </label>
            <div className="flex flex-wrap items-center gap-4 text-[12px] text-ink-dim">
              <label className="flex items-center gap-2">
                Sub agents
                <button type="button" className={ghost} onClick={() => set({ subAgents: Math.max(0, (draft.subAgents ?? 0) - 1) })} aria-label="Fewer">−</button>
                <b className="w-4 text-center text-ink">{draft.subAgents ?? 0}</b>
                <button type="button" className={ghost} onClick={() => set({ subAgents: Math.min(5, (draft.subAgents ?? 0) + 1) })} aria-label="More">+</button>
                <span className="text-ink-faint">{draft.subAgents ? "the most helpers in one run" : "0 = it works alone"}</span>
              </label>
            </div>
            <p className="text-[12px] font-semibold text-ink-dim">What it may use <span className="font-normal text-ink-faint">(with Claude Code these are real limits: a tool that is off is refused, not just discouraged)</span></p>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-line p-2.5 text-[12px] text-ink">
                <input type="checkbox" checked={draft.mayFiles !== false} onChange={(e) => set({ mayFiles: e.target.checked })} className="mt-0.5" />
                <span><b>Read files</b><br /><span className="text-ink-faint">The files in its folder. Off = a research-only agent.</span></span>
              </label>
              <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-line p-2.5 text-[12px] text-ink">
                <input type="checkbox" checked={draft.mayCommands !== false} onChange={(e) => set({ mayCommands: e.target.checked })} className="mt-0.5" />
                <span><b>Run commands</b><br /><span className="text-ink-faint">Off = it never tries, so it never stops to ask permission.</span></span>
              </label>
              <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-line p-2.5 text-[12px] text-ink">
                <input type="checkbox" checked={draft.web !== false} onChange={(e) => set({ web: e.target.checked })} className="mt-0.5" />
                <span><b>Web</b><br /><span className="text-ink-faint">Look things up and read pages</span></span>
              </label>
              <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-line p-2.5 text-[12px] text-ink">
                <input type="checkbox" checked={draft.access === "edit"} onChange={(e) => set({ access: e.target.checked ? "edit" : "answer" })} className="mt-0.5" />
                <span><b>Change files</b><br /><span className="text-ink-faint">Off = it answers in writing only. The machine must allow it too.</span></span>
              </label>
            </div>
          </div>
          <div className="flex flex-col gap-3">
            <p className="text-[13px] font-semibold text-ink">Where it runs</p>
            {(["claude", "codex", "hermes", "abacus", "glm", "pi"] as const).map((t) => (
              <label key={t} className="flex cursor-pointer items-center gap-2 rounded-lg border p-2.5 text-[13px] text-ink" style={{ borderColor: draft.tool === t ? "var(--ac-violet)" : "var(--tone-line)" }}>
                <input type="radio" name="ag-tool" checked={draft.tool === t} onChange={() => set({ tool: t })} /> <b>{TOOL_NAME[t]}</b>
                <span className="text-[11px] text-ink-faint">{t === "claude" ? "best for builds and careful work" : t === "codex" ? "your ChatGPT plan" : t === "hermes" ? "free models, good for research" : t === "glm" ? "your GLM Coding Plan" : t === "pi" ? "free, on the machine's own Qwen 4" : "uses your Abacus credits"}</span>
              </label>
            ))}
            <label className="flex flex-col gap-1 text-[12px] font-semibold text-ink-dim">
              Machine
              <select value={draft.machine ?? "auto"} onChange={(e) => set({ machine: e.target.value })} className={field}>
                <option value="auto" style={{ background: "var(--color-panel)" }}>Auto: the best machine at the time</option>
                {(view?.machines ?? []).map((m) => (
                  <option key={m.host} value={m.host} style={{ background: "var(--color-panel)" }}>{m.label}{m.why ? ` · ${m.why}` : ""}</option>
                ))}
              </select>
            </label>
            {draft.tool === "hermes" && (
              <label className="flex flex-col gap-1 text-[12px] font-semibold text-ink-dim">
                Hermes Bot
                <select value={draft.bot ?? ""} onChange={(e) => set({ bot: e.target.value || undefined })} className={field}>
                  <option value="" style={{ background: "var(--color-panel)" }}>Hermes (default profile)</option>
                  {botNames.map((b) => (
                    <option key={b.name} value={b.name} style={{ background: "var(--color-panel)" }}>
                      {b.title ? `${b.title} (${b.name})` : b.name} · on {bots.filter((m) => m.bots.some((x) => x.name === b.name)).map((m) => m.label).join(", ")}
                    </option>
                  ))}
                </select>
                <span className="font-normal text-ink-faint">A Bot is a Hermes profile with its own model, persona, memory and skills. With Machine on Auto, only machines that have it are picked.</span>
              </label>
            )}
            {(draft.machine ?? "auto") === "auto" && (view?.accounts ?? []).filter((a) => a.tool === draft.tool).length > 1 && (
              <label className="flex flex-col gap-1 text-[12px] font-semibold text-ink-dim">
                Account
                <select value={draft.account ?? ""} onChange={(e) => set({ account: e.target.value || undefined })} className={field}>
                  <option value="" style={{ background: "var(--color-panel)" }}>Any account (whichever has room)</option>
                  {(view?.accounts ?? []).filter((a) => a.tool === draft.tool).map((a) => (
                    <option key={a.key} value={a.account} style={{ background: "var(--color-panel)" }}>{a.name} · {a.machines.join(", ")}</option>
                  ))}
                </select>
              </label>
            )}
            <label className="flex flex-col gap-1 text-[12px] font-semibold text-ink-dim">
              Folder
              <input value={draft.folder ?? "~"} onChange={(e) => set({ folder: e.target.value })} className={field} />
              <span className="font-normal text-ink-faint">~ is the home folder. A project folder must be one that machine&apos;s sessions already use.</span>
            </label>
            <label className="flex flex-col gap-1 text-[12px] font-semibold text-ink-dim">
              Schedule
              <span className="flex gap-2">
                <select value={sched?.freq ?? ""} onChange={(e) => setSched(e.target.value ? { freq: e.target.value as AgentSchedule["freq"] } : null)} className={field}>
                  <option value="" style={{ background: "var(--color-panel)" }}>Only when I press Run</option>
                  <option value="hourly" style={{ background: "var(--color-panel)" }}>Every hour</option>
                  <option value="daily" style={{ background: "var(--color-panel)" }}>Every day</option>
                  <option value="weekdays" style={{ background: "var(--color-panel)" }}>Weekdays</option>
                  <option value="weekly" style={{ background: "var(--color-panel)" }}>Weekly</option>
                </select>
                {sched && sched.freq !== "hourly" && <input type="time" value={sched.time} onChange={(e) => setSched({ time: e.target.value })} className={`${field} !w-32`} aria-label="Time" />}
              </span>
              {sched?.freq === "weekly" && (
                <select value={sched.weekday ?? 1} onChange={(e) => setSched({ weekday: Number(e.target.value) })} className={field} aria-label="Day">
                  {["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((d, i) => (
                    <option key={d} value={i} style={{ background: "var(--color-panel)" }}>{d}</option>
                  ))}
                </select>
              )}
              <span className="font-normal text-ink-faint">Scheduled runs are started by the master machine and wait while the fleet is paused.</span>
            </label>
            <div className="flex gap-2 pt-1">
              <button type="button" className={primary} style={{ background: "var(--ac-violet)" }} disabled={busy === "save"} onClick={async () => { if (await call("save", { action: "save", agent: draft }, `${draft.name} saved.`)) setDraft(null); }}>
                {busy === "save" ? "Saving…" : draft.id ? "Save" : "Create agent"}
              </button>
              <button type="button" className={ghost} onClick={() => setDraft(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {view && view.agents.length > 0 && (
        <div className="grid gap-3 lg:grid-cols-2">
          {view.agents.map((a) => {
            const last = a.runs?.[0];
            const machine = a.machine === "auto" ? "best machine" : (view.machines.find((m) => m.host === a.machine)?.label ?? a.machine);
            return (
              <div key={a.id} className="group panel flex flex-col gap-2 p-4" style={{ opacity: a.enabled ? 1 : 0.6 }}>
                <div className="flex items-center gap-2">
                  <GlyphOf hue={hueOf(a.name)} size="lg" calm={<span className="text-xl">{a.icon}</span>}>{a.icon}</GlyphOf>
                  <span className="min-w-0 flex-1">
                    <b className="block truncate text-[14px] text-ink">{a.name}</b>
                    <span className="block truncate text-[11px] text-ink-faint">{TOOL_NAME[a.tool]}{a.tool === "hermes" && a.bot ? ` · ${a.bot}` : ""} · {machine} · {a.access === "edit" ? "may change files" : "answer only"} · {scheduleText(a.schedule)}</span>
                  </span>
                  <label className="flex cursor-pointer items-center gap-1 text-[11px] text-ink-faint" title="Scheduled runs on or off">
                    <input type="checkbox" checked={a.enabled} onChange={(e) => void call(`en-${a.id}`, { action: "enable", id: a.id, enabled: e.target.checked }, e.target.checked ? "Switched on." : "Switched off.")} /> on
                  </label>
                  <RemoveButton what={`the agent ${a.name}`} onRemove={() => call(`del-${a.id}`, { action: "delete", id: a.id }, "Deleted.")} />
                </div>
                <p className="line-clamp-2 text-[12px] leading-5 text-ink-dim">{a.task}</p>
                {last && (
                  <p className="text-[11px]" style={{ color: last.status === "failed" ? "var(--ac-rose)" : last.status === "started" ? "var(--ac-violet)" : "var(--color-ink-faint)" }}>
                    {last.status === "started" ? "Running" : last.status === "done" ? "Finished" : "Didn't finish"} {ago(last.at)}{last.hostLabel ? ` on ${last.hostLabel}` : ""}{last.scheduled ? " (scheduled)" : ""}
                    {last.summary && <button type="button" className="ml-2 underline" onClick={() => setOpen(open === a.id ? null : a.id)}>{open === a.id ? "hide" : "show the result"}</button>}
                    {last.note && <span className="block" style={{ color: "var(--ac-amber)" }}>{last.note} Sign that machine in, or pick a machine for this agent.</span>}
                  </p>
                )}
                {open === a.id && last?.summary && (
                  <div className="max-h-64 overflow-y-auto rounded-lg border border-line px-3 py-2 text-[12px]">
                    <Markdown>{last.summary}</Markdown>
                    {last.key && <Link href={sessionHref(last.key)} className="text-[11px] underline">open the session</Link>}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input value={note[a.id] ?? ""} onChange={(e) => setNote({ ...note, [a.id]: e.target.value })} placeholder="A note for this run (optional)" aria-label={`Note for ${a.name}`} className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-transparent px-2 text-[12px] text-ink outline-none" />
                  <button type="button" className={primary} style={{ background: "var(--ac-violet)" }} disabled={busy === `run-${a.id}` || last?.status === "started"} onClick={() => void call(`run-${a.id}`, { action: "run", id: a.id, note: note[a.id] }, `${a.name} started.`).then((ok) => ok && setNote({ ...note, [a.id]: "" }))}>
                    {busy === `run-${a.id}` ? "Starting…" : "Run"}
                  </button>
                  <button type="button" className={ghost} onClick={() => edit({ ...a })}>Edit</button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {view && view.templates.length > 0 && (
        <FoldPanel title="Ready-made agents" says={`${view.templates.length} to start from`} start={view.agents.length === 0}>
          <ul className="grid gap-x-8 px-4 py-2 lg:grid-cols-2">
            {view.templates.map(({ does, ...t }) => (
              <li key={t.name} className="flex items-start gap-3 border-b border-line py-2.5 last:border-b-0">
                <GlyphOf hue={hueOf(t.name)} calm={`${t.icon} `}>{t.icon}</GlyphOf>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-ink">{t.name}</p>
                  <p className="line-clamp-2 text-[12px] leading-[1.45] text-ink-dim" title={t.task}>{does || t.task}</p>
                  <p className="text-[11px] text-ink-faint">{TOOL_NAME[t.tool]} · {scheduleText(t.schedule)}</p>
                </div>
                <button type="button" className={`${ghost} shrink-0 whitespace-nowrap`} aria-label={`Add ${t.name}`} onClick={() => edit({ ...EMPTY, ...t })}>+ Add</button>
              </li>
            ))}
          </ul>
        </FoldPanel>
      )}
    </div>
  );
}
