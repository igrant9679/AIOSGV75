"use client";

import HowItWorks from "@/components/ui/HowItWorks";
import { useCallback, useEffect, useState } from "react";
import { counted } from "@/lib/countWords";
import Panel from "./ui/Panel";
import FoldPanel from "./ui/FoldPanel";
import { SmallButton } from "./hub/SessionPanel";
import Markdown from "./Markdown";
import { FrontNote } from "./FrontFlag";

/**
 * /environments (a module, rule 62): other fleets the owner manages from here (CommunityForce's machines, say),
 * each with its own machines and data, side by side with this fleet; their summaries, a written report, and a way
 * into each one's own interface through the web front.
 */

type Row = { machines: number; machinesOn: number; working: number; jobsActive: number; failed24h: number; workOpen: number | null; yours: number | null; loginsAtLimit: number; schedulesFailing: number; issues: number; backupAgeHours: number | null; at: number | null; error?: string; paused: boolean };
type Overview = { machines?: { label: string; online: boolean; master: boolean; cpu: number | null; mem: number | null; issues: string[] }[]; running?: { title: string; machine: string; tool: string }[]; failed?: { title: string; machine: string; error: string }[]; schedules?: { title: string; ok: boolean | null; lastStatus: string }[]; work?: { byArea?: { name: string; count: number }[] } | null; from?: string };
type Env = { id: string; name: string; createdAt: number; report: { at: number; overview?: Overview; error?: string } | null; row: Row; concerns: string[]; connected: number | null; active: string | null; alerts: { on: boolean; lastTold: number | null; downSince: number | null } | null };
type View = { frontUrl: string | null; everyHours: number; lastCollectAt: number | null; lastCollectBy: string | null; envs: Env[]; lastWritten: { file: string; at: number; text: string } | null; error?: string };

const ago = (t: number | null) => {
  if (!t) return "never";
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const field = "rounded-md border border-line bg-transparent px-2 py-1 font-mono text-[11px] text-ink outline-none";

export default function EnvironmentsSection() {
  const [v, setV] = useState<View | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [key, setKey] = useState<{ id: string; name: string; key: string } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [written, setWritten] = useState<string | null>(null);
  const [ask, setAsk] = useState<string | null>(null);
  const load = useCallback(() => {
    fetch("/api/environments").then((r) => r.json()).then((j: View) => (j.error ? setMsg({ text: j.error, bad: true }) : setV(j))).catch(() => {});
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [load]);
  const post = async (name: string, body: object, ok: (r: Record<string, unknown>) => string) => {
    setBusy(name);
    setMsg(null);
    try {
      const r = await (await fetch("/api/environments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
      if (r.error) setMsg({ text: r.error, bad: true });
      else setMsg({ text: ok(r) });
      load();
      return r;
    } catch (e) {
      setMsg({ text: (e as Error).message, bad: true });
    } finally {
      setBusy(null);
    }
  };
  const openLink = (id: string) => (v?.frontUrl ? `${v.frontUrl}/_front/env/${id}` : null);
  return (
    <div className="flex flex-col gap-4">
      <Panel title="Side by side" right={<span className="font-mono text-[10px] text-ink-faint">{v ? `collected ${ago(v.lastCollectAt)}` : ""}</span>}>
        <div className="flex flex-col gap-4 p-4 text-[12px] text-ink-dim">
          {v && !v.frontUrl && <span className="text-neon-amber">This machine isn&apos;t connected to a web front (Fleet → Web front). Networks are reached through it.</span>}
          {!v && <p>Looking…</p>}
          <div className="nets">
            {(v?.envs ?? []).map((e) => (
              <Net key={e.id} env={e} open={open === e.id} toggle={() => setOpen(open === e.id ? null : e.id)} href={openLink(e.id)} />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SmallButton accent disabled={!!busy} onClick={() => void post("collect", { action: "collect" }, () => "Asked every network for a summary. They arrive within a minute.")}>
              Collect reports now
            </SmallButton>
            <SmallButton disabled={!!busy} onClick={() => void post("report", { action: "report" }, (r) => (setWritten(String(r.text ?? "")), `Written and saved in the vault: ${r.file}`))}>
              {busy === "report" ? "Writing…" : "Write a report"}
            </SmallButton>
            {msg && <span className={`text-[12px] ${msg.bad ? "text-neon-rose" : "text-ink"}`}>{msg.text}</span>}
          </div>
        </div>
      </Panel>

      {(written || v?.lastWritten) && (
        <Panel title={`Written report${v?.lastWritten && !written ? ` · ${ago(v.lastWritten.at)}` : ""}`}>
          <div className="p-4 text-[13px]">
            {v?.lastWritten && <p className="mb-2 font-mono text-[10px] text-ink-faint">Saved in the vault: {v.lastWritten.file}</p>}
            <Markdown>{written ?? v?.lastWritten?.text ?? ""}</Markdown>
          </div>
        </Panel>
      )}

      {/* set up once: open only while there is no other network yet. Decided at the first answer: adding the first one shows its key in here, once */}
      <FoldPanel key={v ? "asked" : "asking"} title="Add or look after a network" start={!!v && v.envs.length < 2} says="its key, its alerts, how often it reports">
        <div className="flex flex-col gap-3 p-4 text-[12px] text-ink-dim">
          <HowItWorks>
            A network you manage from here runs its own copy of the app with its own vault, data and settings. Its machines connect to your web front with a key made below, so you can open its
            full interface from any browser; they still decide what they allow. Nothing of theirs is copied here except a summary for this page and the alerts that reached nobody there, which
            are sent to you.
          </HowItWorks>
          <label className="flex flex-wrap items-center gap-2">
            A summary is collected every
            <select className={field} value={v?.everyHours ?? 6} onChange={(e) => void post("every", { action: "every", hours: Number(e.target.value) }, () => "Saved.")} aria-label="How often a summary is collected">
              {[2, 4, 6, 12, 24].map((h) => (
                <option key={h} value={h} style={{ background: "var(--color-panel)" }}>
                  {h} h
                </option>
              ))}
            </select>
            {v?.lastCollectBy ? `by ${v.lastCollectBy}` : ""}
          </label>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 font-mono text-[10px]">
              Name
              <input className={`${field} w-64`} value={name} placeholder="A company or a client" onChange={(e) => setName(e.target.value)} />
            </label>
            <SmallButton accent disabled={!!busy || !name.trim()} onClick={() => void post("add", { action: "add", name }, (r) => { const env = r.env as { id: string; name: string }; setKey({ id: env.id, name: env.name, key: String(r.key) }); setName(""); return `Added ${env.name}. Copy its key now: it is shown once.`; })}>
              Add
            </SmallButton>
          </div>
          <FrontNote>Adding a network makes a key, so it is done on one of your machines, not through the web front.</FrontNote>
          {key && (
            <div className="flex flex-col gap-2 rounded-lg border border-line p-3">
              <b className="text-ink">{key.name}: its key (shown once)</b>
              <code className="break-all rounded bg-black/20 p-2 font-mono text-[11px] text-ink">{key.key}</code>
              <ol className="ml-4 list-decimal leading-relaxed">
                <li>On one of {key.name}&apos;s machines (with this app installed and its own vault set up), open <b>Fleet → Web front</b>.</li>
                <li>Paste the web front address <code className="font-mono">{v?.frontUrl ?? "(your web front's address)"}</code> and this key, then <b>Connect</b>. Its other machines can be given the same with <b>Share with my other machines</b> there.</li>
                <li>Back here, press <b>Collect reports now</b>. To work in it, press <b>Open ↗</b> on its card (it opens the web front on {key.name}).</li>
              </ol>
              <div className="flex gap-2">
                <SmallButton onClick={() => void navigator.clipboard?.writeText(key.key).then(() => setMsg({ text: "Key copied." }))}>Copy the key</SmallButton>
                <SmallButton onClick={() => setKey(null)}>I&apos;ve copied it</SmallButton>
              </div>
            </div>
          )}
          {(v?.envs ?? []).filter((e) => e.id !== "home").map((e) => (
            <div key={e.id} className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
              <span className="text-ink">{e.name}</span>
              <span className="text-ink-faint">({e.id})</span>
              {e.alerts && (
                <>
                  <SmallButton
                    accent={e.alerts.on}
                    disabled={!!busy}
                    onClick={() => void post(`a-${e.id}`, { action: "alerts", id: e.id, on: !e.alerts?.on }, () => (e.alerts?.on ? `${e.name}'s alerts stay on its own pages from now on.` : `${e.name}'s alerts come to you again.`))}
                  >
                    Its alerts come to you: {e.alerts.on ? "on" : "off"}
                  </SmallButton>
                  {e.alerts.on && <span className="text-ink-faint">{e.alerts.downSince ? `none of its machines answers since ${ago(e.alerts.downSince)}` : e.alerts.lastTold ? `last one ${ago(e.alerts.lastTold)}` : "none passed on yet"}</span>}
                </>
              )}
              <SmallButton disabled={!!busy} onClick={() => void post(`k-${e.id}`, { action: "new-key", id: e.id }, (r) => (setKey({ id: e.id, name: e.name, key: String(r.key) }), "New key made: the old one stops working. Give the new one to its machines."))}>
                New key
              </SmallButton>
              {ask === e.id ? (
                <>
                  <span>Stop managing {e.name}? Its machines keep their data; they just can&apos;t connect here.</span>
                  <SmallButton disabled={!!busy} onClick={() => { setAsk(null); void post(`r-${e.id}`, { action: "remove", id: e.id }, () => `${e.name} removed.`); }}>
                    Yes, remove
                  </SmallButton>
                  <SmallButton onClick={() => setAsk(null)}>No</SmallButton>
                </>
              ) : (
                <SmallButton onClick={() => setAsk(e.id)}>Remove</SmallButton>
              )}
            </div>
          ))}
        </div>
      </FoldPanel>
    </div>
  );
}

/** One network: its machines as squares, four figures, and what needs a look. */
function Net({ env: e, open, toggle, href }: { env: Env; open: boolean; toggle: () => void; href: string | null }) {
  const r = e.row;
  const pcs = e.report?.overview?.machines ?? [];
  const backup = r.backupAgeHours === null ? "none" : r.backupAgeHours < 48 ? `${r.backupAgeHours} h` : `${Math.round(r.backupAgeHours / 24)} d`;
  const facts: [string, string | number][] = [
    ["sessions at work", r.working],
    ["jobs running", r.jobsActive],
    [r.yours ? `tasks open, ${r.yours} yours` : "tasks open", r.workOpen ?? "—"],
    [r.backupAgeHours === null ? "backup of its notes" : "since its last backup", backup],
  ];
  return (
    <section className="net" aria-label={e.name}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-[15px] font-semibold text-ink">{e.name}</h3>
        <span className="text-[11px] text-ink-faint">
          {e.connected === null ? "" : `${counted(e.connected, "machine")} connected · `}summary {ago(e.report?.at ?? null)}
        </span>
      </div>
      {r.machines > 0 && (
        <div className="net-pcs">
          {pcs.map((m) => (
            <i key={m.label} data-on={m.online ? "1" : undefined} data-warn={m.issues?.length ? "1" : undefined} title={`${m.label}: ${m.online ? "on" : "off"}${m.issues?.length ? `, ${m.issues.join(", ")}` : ""}`} />
          ))}
          <span>
            {r.machinesOn} of {counted(r.machines, "machine")} on
          </span>
        </div>
      )}
      <dl className="net-facts">
        {facts.map(([what, n]) => (
          <div key={what}>
            <dt>{what}</dt>
            <dd>{n}</dd>
          </div>
        ))}
      </dl>
      <p className="leading-relaxed">{e.concerns.length ? <span className="text-neon-amber">Needs a look: {e.concerns.join(" · ")}</span> : <span className="text-neon-lime">All well</span>}</p>
      <div className="flex flex-wrap items-center gap-3">
        <SmallButton onClick={toggle}>{open ? "Hide the details" : "Details"}</SmallButton>
        {href && (
          <a className="text-[12px] text-ink underline underline-offset-2" href={href} target="_blank" rel="noreferrer" title="Opens the web front on this network (sign in there)">
            Open ↗
          </a>
        )}
      </div>
      {open && <EnvDetail env={e} />}
    </section>
  );
}

function EnvDetail({ env }: { env: Env }) {
  const o = env.report?.overview;
  if (!o) return <p className="text-[12px] text-ink-faint">{env.report?.error ? `No summary: ${env.report.error}` : "No summary yet: press Collect reports now."}</p>;
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3 text-[12px]">
      <div>
        <b className="text-ink">Machines</b>
        <ul className="mt-1 flex flex-col gap-1">
          {(o.machines ?? []).map((m) => (
            <li key={m.label} className="font-mono text-[11px]">
              <span className={m.online ? "text-neon-lime" : "text-ink-faint"}>●</span> {m.label}
              {m.master ? " (master)" : ""}
              {m.online && m.cpu != null ? ` · CPU ${Math.round(m.cpu)}% · memory ${m.mem == null ? "?" : Math.round(m.mem)}%` : m.online ? "" : " · off"}
              {m.issues?.length ? <div className="ml-4 text-neon-amber">{m.issues.join(" · ")}</div> : null}
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-col gap-2">
        {!!o.running?.length && (
          <div>
            <b className="text-ink">Running now</b>
            {o.running.map((r, i) => (
              <div key={i} className="font-mono text-[11px]">{r.title} · {r.machine}</div>
            ))}
          </div>
        )}
        {!!o.failed?.length && (
          <div>
            <b className="text-ink">Didn&apos;t finish (24 h)</b>
            {o.failed.map((r, i) => (
              <div key={i} className="font-mono text-[11px] text-neon-rose">{r.machine}: {r.error}</div>
            ))}
          </div>
        )}
        {!!o.schedules?.length && (
          <div>
            <b className="text-ink">Scheduled reports</b>
            {o.schedules.map((s, i) => (
              <div key={i} className={`font-mono text-[11px] ${s.ok === false ? "text-neon-rose" : ""}`}>{s.title}: {s.lastStatus || "not run yet"}</div>
            ))}
          </div>
        )}
        {!!o.work?.byArea?.length && (
          <div>
            <b className="text-ink">Work by area</b>
            <div className="font-mono text-[11px]">{o.work.byArea.map((a) => `${a.name} ${a.count}`).join(" · ")}</div>
          </div>
        )}
      </div>
    </div>
  );
}
