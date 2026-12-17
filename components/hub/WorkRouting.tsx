"use client";

import { useMemo, useState } from "react";
import { readAnswer } from "@/lib/apiAnswer";
import { modelMenu, type Route } from "@/lib/repoTaskRules";
import type { FleetBot, Place, WorkSettings } from "@/lib/repoTasks";

/**
 * Work → Coding jobs: the Hermes Bots and their models, who picks for Smart assign, and the owner's job rules
 * ("these tasks go to that tool / Bot / model / machine"). Rules are tried in order before the coding Bot; a rule
 * whose target has no place for a task's repository is skipped. Everything here is a plain call to /api/work
 * (settings) or /api/hub/setup (a Bot's model, changed by Hermes's own CLI on each machine that has it).
 */

type Act = (name: string, body: object, done: (r: Record<string, unknown>) => string) => Promise<void>;

const sel = "rounded border border-line bg-transparent px-1 py-0.5 text-[10px] text-ink";
const inp = "rounded border border-line bg-transparent px-1 py-0.5 text-[10px] text-ink placeholder:text-ink-faint";
const btn = "rounded border border-line px-1.5 py-0.5 text-[10px] text-ink hover:bg-white/5 disabled:opacity-40";

const newId = () => Math.random().toString(36).slice(2, 10);

/** "claude" | "codex" | "glm" | "pi" | "hermes:<bot>" ⇄ a rule's tool and bot */
const toolKey = (to: Route["to"]) => (to.tool === "hermes" && to.bot ? `hermes:${to.bot}` : to.tool ?? "");
const fromToolKey = (k: string): Pick<Route["to"], "tool" | "bot"> => (k.startsWith("hermes:") ? { tool: "hermes", bot: k.slice(7) } : k ? { tool: k } : {});

export function WorkRouting({ settings, bots, places, areas, act, busy }: { settings: WorkSettings; bots: FleetBot[]; places: Record<string, Place[]>; areas: string[]; act: Act; busy: string | null }) {
  const [open, setOpen] = useState(false);
  const [rules, setRules] = useState<Route[] | null>(null);
  const [say, setSay] = useState<string | null>(null);
  const shown = rules ?? settings.routes ?? [];
  const dirty = rules !== null && JSON.stringify(rules) !== JSON.stringify(settings.routes ?? []);

  const repos = useMemo(() => Object.keys(places).sort(), [places]);
  const machines = useMemo(() => {
    const m = new Map<string, string>();
    for (const list of Object.values(places)) for (const p of list) if (p.kind === "machine") m.set(p.host, p.hostLabel);
    for (const b of bots) for (const o of b.on) m.set(o.host, o.label);
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [places, bots]);
  const toolChoices = useMemo(() => [
    { key: "claude", label: "Claude Code" },
    { key: "codex", label: "Codex" },
    { key: "glm", label: "GLM" },
    { key: "pi", label: "Pi (Qwen 4)" },
    ...bots.map((b) => ({ key: `hermes:${b.name}`, label: `Hermes · ${b.name}` })),
  ], [bots]);
  const menuFor = (to: Route["to"]) => modelMenu(to.tool, to.tool === "hermes" ? bots.find((b) => b.name === to.bot) ?? null : null);

  const edit = (i: number, patch: Partial<Route>) => setRules(shown.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const editTo = (i: number, patch: Partial<Route["to"]>) => {
    const r = shown[i];
    const to = { ...r.to, ...patch };
    if (to.model && !menuFor(to).includes(to.model)) delete to.model; // a model the new tool doesn't offer
    edit(i, { to });
  };
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= shown.length) return;
    const next = [...shown];
    [next[i], next[j]] = [next[j], next[i]];
    setRules(next);
  };

  const setBotModel = async (b: FleetBot, model: string) => {
    const hosts = b.on.filter((o) => o.model !== model);
    if (!hosts.length) return;
    setSay(`Asking ${hosts.map((h) => h.label).join(", ")} to switch Hermes · ${b.name} to ${model}…`);
    const out: string[] = [];
    for (const h of hosts) {
      const r = await readAnswer(fetch("/api/hub/setup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "change", host: h.host, change: "hermes-bot-model", target: `${b.name}@${model}` }) }), "changing a Bot's model");
      out.push(`${h.label}: ${r.error ? `not sent (${r.error})` : "sent"}`);
    }
    setSay(`${out.join(" · ")}. Each machine changes it with Hermes's own CLI; the new model shows here within a minute or two (Fleet → Setup shows the result).`);
  };

  return (
    <div className="w-full rounded border border-line/60 p-2">
      <button type="button" className="text-[11px] text-ink" onClick={() => setOpen(!open)}>
        {open ? "▾" : "▸"} Coding jobs: Bots, who picks, and your rules{settings.routes?.length ? ` (${settings.routes.filter((r) => r.on).length} rule${settings.routes.filter((r) => r.on).length === 1 ? "" : "s"} on)` : ""}{settings.picker ? ` · Smart assign asks Hermes · ${settings.picker.bot}` : ""}
      </button>
      {open && (
        <div className="mt-2 space-y-3 text-[10px] text-ink-faint">
          {/* the Bots and their models */}
          <section>
            <div className="mb-1 text-[11px] text-ink">Hermes Bots</div>
            {!bots.length && <div>No Hermes Bots on the machines Work can use. Fleet → Setup → Hermes makes one.</div>}
            {bots.map((b) => {
              const menu = modelMenu("hermes", b);
              const models = [...new Set(b.on.map((o) => o.model ?? "?"))];
              return (
                <div key={b.name} className="flex flex-wrap items-center gap-2 py-0.5">
                  <span className="text-ink">Hermes · {b.name}</span>
                  <span>{b.on.map((o) => `${o.label}: ${o.model ?? "?"}`).join(" · ")}</span>
                  {menu.length > 1 && (
                    <label className="flex items-center gap-1" title="Changes the Bot's default model on every machine that has it, with Hermes's own CLI (hermes -p <bot> config set model.default <model>). Its provider and sign-in stay the same, so only that provider's models are offered.">
                      default model
                      <select className={sel} value={models.length === 1 ? models[0] : ""} disabled={!!busy} onChange={(e) => e.target.value && void setBotModel(b, e.target.value)}>
                        {models.length !== 1 && <option value="">(differs by machine)</option>}
                        {menu.map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              );
            })}
            {say && <div className="mt-1 text-ink">{say}</div>}
          </section>

          {/* who picks */}
          <section className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-ink">Smart assign asks</span>
            <select
              className={sel}
              value={settings.picker?.bot ?? ""}
              disabled={!!busy}
              onChange={(e) => {
                const bot = e.target.value;
                void act("set", { action: "settings", picker: bot ? { tool: "hermes", bot } : null }, () => (bot ? `Saved. Smart assign now asks Hermes · ${bot} (no tools: no web, files or commands) to pick who does each task, on which machine and model. If it can't answer, Claude picks and Work says so.` : "Saved. Smart assign asks Claude again."));
              }}
            >
              <option value="">Claude (Haiku)</option>
              {bots.map((b) => (
                <option key={b.name} value={b.name}>{`Hermes · ${b.name}`}</option>
              ))}
            </select>
            <span>It sees each task's possible machines and their models and chooses; your rules below still win.{settings.picker ? " The Bot must be on the Work home, where it runs." : ""}</span>
          </section>

          {/* the rules */}
          <section>
            <div className="mb-1 flex items-center gap-2">
              <span className="text-[11px] text-ink">Your rules</span>
              <span>Tried in order before the coding Bot. A task matches when every part you filled in matches (repository, area, any one of the words). A rule whose machine or tool has no folder for that repository is skipped. GLM and Pi (Qwen 4) are used for Work only through a rule, on machines where they are set up.</span>
            </div>
            {!shown.length && <div className="py-1">No rules yet: Work uses the coding Bot, then the usual rules.</div>}
            {shown.map((r, i) => {
              const menu = menuFor(r.to);
              return (
                <div key={r.id} className={`mb-1 flex flex-wrap items-center gap-1 rounded border border-line/40 p-1 ${r.on ? "" : "opacity-50"}`}>
                  <input type="checkbox" checked={r.on} onChange={(e) => edit(i, { on: e.target.checked })} title="On / off" />
                  <input className={`${inp} w-28`} placeholder="name (optional)" value={r.name ?? ""} onChange={(e) => edit(i, { name: e.target.value || undefined })} />
                  <span>when</span>
                  <select className={sel} value={r.repos?.[0] ?? ""} onChange={(e) => edit(i, { repos: e.target.value ? [e.target.value] : undefined })} title="Only tasks in this repository">
                    <option value="">any repository</option>
                    {repos.map((x) => (
                      <option key={x} value={x}>{x}</option>
                    ))}
                  </select>
                  <select className={sel} value={r.area ?? ""} onChange={(e) => edit(i, { area: e.target.value || undefined })} title="Only tasks in this client or area (LevelUp hand-offs, and repositories filed under an area)">
                    <option value="">any area</option>
                    {areas.map((x) => (
                      <option key={x} value={x}>{x}</option>
                    ))}
                  </select>
                  <input className={`${inp} w-36`} placeholder="words, comma-separated" value={(r.words ?? []).join(", ")} onChange={(e) => edit(i, { words: e.target.value.split(",").map((w) => w.trim()).filter(Boolean) })} title="Any one of these words in the task's title or brief" />
                  <span>→</span>
                  <select className={sel} value={toolKey(r.to)} onChange={(e) => editTo(i, { ...fromToolKey(e.target.value), ...(e.target.value.startsWith("hermes:") ? {} : { bot: undefined }) })}>
                    <option value="">any tool</option>
                    {toolChoices.map((t) => (
                      <option key={t.key} value={t.key}>{t.label}</option>
                    ))}
                  </select>
                  <select className={sel} value={r.to.model ?? ""} disabled={!menu.length} onChange={(e) => editTo(i, { model: e.target.value || undefined })} title={menu.length ? "The model the job runs on" : "This tool runs its own default model"}>
                    <option value="">default model</option>
                    {menu.map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                  <select className={sel} value={r.to.host ?? ""} onChange={(e) => editTo(i, { host: e.target.value || undefined })}>
                    <option value="">any machine</option>
                    {machines.map(([h, l]) => (
                      <option key={h} value={h}>{l}</option>
                    ))}
                  </select>
                  <button type="button" className={btn} onClick={() => move(i, -1)} disabled={i === 0} title="Earlier">↑</button>
                  <button type="button" className={btn} onClick={() => move(i, 1)} disabled={i === shown.length - 1} title="Later">↓</button>
                  <button type="button" className={btn} onClick={() => setRules(shown.filter((_, j) => j !== i))} title="Remove this rule">✕</button>
                </div>
              );
            })}
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <button type="button" className={btn} onClick={() => setRules([...shown, { id: newId(), on: true, to: {} }])}>+ Add a rule</button>
              {dirty && (
                <>
                  <button
                    type="button"
                    className={`${btn} border-[var(--ac-iris,#8b7cf6)]`}
                    disabled={!!busy}
                    onClick={() =>
                      void act("set", { action: "settings", routes: shown }, (res) => {
                        const kept = ((res.settings as WorkSettings | undefined)?.routes ?? []).length;
                        const dropped = shown.length - kept;
                        setRules(null);
                        return `Saved ${kept} rule${kept === 1 ? "" : "s"}${dropped > 0 ? ` (${dropped} left out: a rule needs a repository, area or word, and a tool or machine)` : ""}. Press Auto assign or Smart assign to apply them to tasks Daedalus assigned; tasks you assigned yourself stay.`;
                      })
                    }
                  >
                    Save rules
                  </button>
                  <button type="button" className={btn} onClick={() => setRules(null)}>Undo changes</button>
                </>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
