"use client";

import HowItWorks from "@/components/ui/HowItWorks";
import { useState } from "react";
import { sessionHref } from "@/lib/sessionAddress";
import type { Batch, LoginMeta, TesterApp } from "@/lib/testerRules";
import { agentInput, ago, AMBER, ROSE, useAgentApi } from "./useAgentApi";
import { ofNet } from "@/lib/pageNet";
import RemoveButton from "../ui/RemoveButton";

/**
 * Rule 157: the tester's page (Agents → Tester → Open). Per machine: the Autopilot runs with things to test, what the
 * tester found (with its screenshots), the apps it tests and the saved test sign-ins. A password is typed here only
 * on the machine's own screen; it goes straight to Windows' encryption and is never shown again.
 */
type Run = { id: string; folder: string; project: string; title?: string; goal: string; state: string; endedAt?: number; key?: string; open: number; failed: number; passed: number; needsYou: number; due: boolean; app: string | null; goesOn?: boolean; canNow?: boolean };
type View = {
  error?: string;
  host?: string;
  remote?: boolean;
  machines?: { host: string; label: string; online: boolean; self: boolean }[];
  settings?: { auto: boolean; model: string; minutes: number; preview: boolean; perDay: number; apps: TesterApp[] };
  logins?: (LoginMeta & { user: string })[];
  canStore?: boolean;
  browser?: string | null;
  running?: Batch | null;
  batches?: (Batch & { line: string; title?: string })[];
  runs?: Run[];
};

const primary = "cursor-pointer rounded-lg px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-40";
const ghost = "cursor-pointer rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink-dim disabled:opacity-40";
const VERDICT: Record<string, { label: string; color: string }> = { passed: { label: "passed", color: "var(--ac-lime)" }, failed: { label: "failed", color: "var(--ac-rose)" }, "needs-you": { label: "needs you", color: "var(--ac-amber)" } };

export default function TesterSection() {
  const [host, setHost] = useState<string>("");
  const api = `/api/tester${host ? `?host=${encodeURIComponent(host)}` : ""}`;
  const { v, msg, busy, run } = useAgentApi<View>(api, 10_000, "the tester");
  const [app, setApp] = useState<{ name: string; url: string; match: string; loginId: string; live: boolean }>({ name: "", url: "", match: "", loginId: "", live: false });
  const [login, setLogin] = useState<{ label: string; site: string; username: string; password: string }>({ label: "", site: "", username: "", password: "" });
  const [open, setOpen] = useState<string | null>(null);
  const s = v?.settings;
  const here = v?.machines?.find((m) => m.host === v?.host);
  const remote = Boolean(v?.remote);
  const post = (key: string, body: Record<string, unknown>, said?: (j: Record<string, unknown>) => string) => run(key, { ...body, ...(host ? { host } : {}) }, said ?? ((j) => String(j.said ?? "Done.")));

  return (
    <div className="flex flex-col gap-3">
      <div className="panel flex flex-col gap-2 p-4">
        <div className="flex flex-wrap items-baseline gap-2">
          <p className="text-[15px] font-semibold text-ink">🧪 Tester</p>
          <p className="text-[12px] text-ink-faint">{here ? `on ${here.label}` : ""}{v?.browser ? ` · browser: ${v.browser}` : v && !v.error ? " · no Edge or Chrome here" : ""}</p>
          <span className="flex-1" />
          {(v?.machines?.length ?? 0) > 1 && (
            <select className="rounded-md border border-line bg-transparent px-2 py-1 text-[12px] text-ink" value={host || v?.host || ""} onChange={(e) => setHost(v?.machines?.find((m) => m.host === e.target.value)?.self ? "" : e.target.value)} aria-label="Machine">
              {v!.machines!.map((m) => (
                <option key={m.host} value={m.host} disabled={!m.online}>{m.label}{m.self ? " (this one)" : m.online ? "" : " (off)"}</option>
              ))}
            </select>
          )}
        </div>
        <HowItWorks fresh={Boolean(v && !v.error && !v.runs?.length)}>
          When an Autopilot run on this machine stops, the tester works through the things it said to test: a Claude session that reads the project and uses a browser of its own (a separate profile, never yours). It can&apos;t change files or run commands. It opens the app&apos;s staging address when you&apos;ve named one below, else the project&apos;s own dev server, else it reads the code. Failures go back to the session with <b>Ask it to fix this</b>. A session that goes on until you stop it is tried meanwhile, a few things at a time, as soon as its app has an address below; what doesn&apos;t work goes to it with its next message.
        </HowItWorks>
        {v?.error && <p className="text-[12px]" style={ROSE}>{v.error}</p>}
        {msg && <p className="text-[12px] text-ink">{msg}</p>}
        {v?.running && <p className="text-[12px]" style={AMBER}>Testing {v.running.tests.length} thing{v.running.tests.length === 1 ? "" : "s"} in {v.running.folder.split(/[\\/]/).pop()} (started {ago(v.running.at)}).</p>}
      </div>

      <div className="panel flex flex-col gap-2 p-4">
        <p className="text-[13px] font-semibold text-ink">Autopilot runs with things to test</p>
        {!v?.runs?.length && <p className="text-[12px] text-ink-faint">None on this machine yet. Start Autopilot from a project&apos;s Workbench; each turn lists what to test.</p>}
        {v?.runs?.map((r) => (
          <div key={r.id} className="flex flex-col gap-1 border-t border-line pt-2 first:border-t-0 first:pt-0">
            <div className="flex flex-wrap items-baseline gap-2">
              <a className="text-[13px] font-semibold text-ink hover:underline" href={`/workbench?folder=${encodeURIComponent(r.folder)}${remote && v?.host ? `&host=${encodeURIComponent(v.host)}` : ""}`}>{r.title || r.project}</a>
              <span className="text-[11px] text-ink-faint">{[r.state, r.title && r.title !== r.project ? `in ${r.project}` : "", r.app ? `tests ${r.app}` : ""].filter(Boolean).join(" · ")}</span>
            </div>
            <p className="text-[12px] text-ink-dim">{r.goal}</p>
            <p className="text-[11px] text-ink-faint">{r.open} open · {r.passed} passed · {r.failed} failed · {r.needsYou} need you{r.due ? " · due: it starts by itself" : r.goesOn && !r.app && (r.state === "running" || r.state === "held") ? " · name its app below, and they are tried while it goes on" : ""}</p>
            <div>
              <button type="button" className={primary} style={{ background: "var(--ac-violet)" }} disabled={!r.open || ((r.state === "running" || r.state === "held") && !r.canNow) || Boolean(v?.running) || busy === `t${r.id}`} onClick={() => void post(`t${r.id}`, { action: "run", runId: r.id })}>{busy === `t${r.id}` ? "Starting…" : "Test now"}</button>
            </div>
          </div>
        ))}
      </div>

      <div className="panel flex flex-col gap-2 p-4">
        <p className="text-[13px] font-semibold text-ink">What it found</p>
        {!v?.batches?.length && <p className="text-[12px] text-ink-faint">Nothing tested yet.</p>}
        {v?.batches?.map((b) => (
          <div key={b.id} className="flex flex-col gap-1 border-t border-line pt-2 first:border-t-0 first:pt-0">
            <button type="button" className="flex cursor-pointer flex-wrap items-baseline gap-2 text-left" onClick={() => setOpen(open === b.id ? null : b.id)}>
              <span className="text-[13px] text-ink">{b.title || b.folder.split(/[\\/]/).pop()}</span>
              <span className="text-[12px]" style={b.state === "error" ? ROSE : b.results.some((r) => r.status === "failed") ? ROSE : undefined}>{b.line}</span>
              <span className="text-[11px] text-ink-faint">{ago(b.at)}{b.url ? ` · ${b.url}` : ""}{b.by !== "tester" ? ` · by ${b.by}` : ""}</span>
            </button>
            {b.summary && <p className="text-[12px] text-ink-dim">{b.summary}</p>}
            {open === b.id && (
              <div className="flex flex-col gap-1.5 pl-2">
                {b.tests.map((t) => {
                  const res = b.results.find((x) => x.id === t.id);
                  return (
                    <div key={t.id} className="text-[12px]">
                      <span className="font-mono text-[10px] uppercase" style={{ color: res ? VERDICT[res.status].color : "var(--color-ink-faint)" }}>{res ? VERDICT[res.status].label : "not reported"}</span> <span className="text-ink">{t.text}</span>
                      {res?.note && <p className="text-ink-dim">{res.note}</p>}
                    </div>
                  );
                })}
                {b.shots.length > 0 && !remote && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {b.shots.map((f) => (
                      <a key={f} href={ofNet(`/api/tester?shot=${b.id}/${f}`)} target="_blank" rel="noreferrer" title={f}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={ofNet(`/api/tester?shot=${b.id}/${f}`)} alt={f} className="h-24 rounded border border-line object-cover object-top" style={{ width: 150 }} />
                      </a>
                    ))}
                  </div>
                )}
                {b.shots.length > 0 && remote && <p className="text-[11px] text-ink-faint">{b.shots.length} screenshot{b.shots.length === 1 ? "" : "s"} on that machine (open this page there to see them).</p>}
                {b.session && <a className="text-[11px] text-ink-faint underline" href={sessionHref(b.session)}>The tester&apos;s own session</a>}
              </div>
            )}
          </div>
        ))}
      </div>

      {s && (
        <div className="panel flex flex-col gap-2 p-4">
          <p className="text-[13px] font-semibold text-ink">Apps it tests</p>
          <p className="text-[11px] text-ink-faint">An app is picked for a project when its repository (owner/name) or folder name matches. Use a staging address where there is one, never live customer data.</p>
          {s.apps.map((a) => (
            <div key={a.id} className="flex flex-wrap items-baseline gap-2 text-[12px]">
              <span className="font-semibold text-ink">{a.name}</span>
              <span className="text-ink-dim">{a.url}</span>
              <span className="text-ink-faint">matches {a.match.join(", ") || "nothing yet"}{a.loginId ? ` · signs in as ${v?.logins?.find((l) => l.id === a.loginId)?.label ?? "a removed sign-in"}` : ""}{a.live ? " · only looks" : ""}</span>
              <RemoveButton words look="text-[11px] text-ink-faint underline" verb="Remove" what={`the app ${a.name}`} onRemove={() => post(`ar${a.id}`, { action: "app-remove", id: a.id })} />
            </div>
          ))}
          <div className="grid gap-2 sm:grid-cols-2">
            <input className={agentInput} placeholder="Name (Shop staging)" value={app.name} onChange={(e) => setApp({ ...app, name: e.target.value })} aria-label="App name" />
            <input className={agentInput} placeholder="https://staging.example.com" value={app.url} onChange={(e) => setApp({ ...app, url: e.target.value })} aria-label="App address" />
            <input className={agentInput} placeholder="Matches: owner/shop, shop" value={app.match} onChange={(e) => setApp({ ...app, match: e.target.value })} aria-label="Repositories or folders" />
            <select className={agentInput} value={app.loginId} onChange={(e) => setApp({ ...app, loginId: e.target.value })} aria-label="Sign-in">
              <option value="">No sign-in</option>
              {v?.logins?.map((l) => (
                <option key={l.id} value={l.id}>{l.label} ({l.origin})</option>
              ))}
            </select>
          </div>
          <label className="flex items-center gap-2 text-[12px] text-ink-dim">
            <input type="checkbox" checked={app.live} onChange={(e) => setApp({ ...app, live: e.target.checked })} /> People use it for real: only look there, change nothing
          </label>
          <div>
            <button type="button" className={ghost} disabled={!app.name || !app.url || busy === "app"} onClick={() => void post("app", { action: "app-save", app }).then((j) => j && setApp({ name: "", url: "", match: "", loginId: "", live: false }))}>Save app</button>
          </div>
        </div>
      )}

      {s && (
        <div className="panel flex flex-col gap-2 p-4">
          <p className="text-[13px] font-semibold text-ink">Test accounts (sign-ins)</p>
          <p className="text-[11px] leading-5 text-ink-faint">Use a NON-admin test account made for this, on staging where there is one. The password is encrypted with your Windows account on this machine at once and only the tester&apos;s browser unlocks it, to type it into that one site. No model sees it, and it isn&apos;t in backups, the vault, the web front or GitHub. Any program running as you on this PC could still unlock it, which is why it must be a test account.</p>
          {v?.logins?.map((l) => (
            <div key={l.id} className="flex flex-wrap items-baseline gap-2 text-[12px]">
              <span className="font-semibold text-ink">{l.label}</span>
              <span className="text-ink-dim">{l.origin} · {l.user}</span>
              <span className="text-ink-faint">saved {ago(l.setAt)}</span>
              {!remote && <RemoveButton words look="text-[11px] text-ink-faint underline" verb="Remove" what={`the sign-in ${l.label}`} onRemove={() => post(`lr${l.id}`, { action: "login-remove", id: l.id })} />}
            </div>
          ))}
          {remote ? (
            <p className="text-[12px]" style={AMBER}>Sign-ins for {here?.label ?? "that machine"} are added on its own screen, so the password never travels.</p>
          ) : !v?.canStore ? (
            <p className="text-[12px]" style={AMBER}>Saved sign-ins need Windows.</p>
          ) : (
            <form
              className="grid gap-2 sm:grid-cols-2"
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault();
                void post("login", { action: "login-save", ...login }).then((j) => j && setLogin({ label: "", site: "", username: "", password: "" }));
              }}
            >
              <input className={agentInput} placeholder="Name (Shop staging tester)" value={login.label} onChange={(e) => setLogin({ ...login, label: e.target.value })} aria-label="Sign-in name" />
              <input className={agentInput} placeholder="Site: https://staging.example.com" value={login.site} onChange={(e) => setLogin({ ...login, site: e.target.value })} aria-label="Site" />
              <input className={agentInput} placeholder="User name or email" value={login.username} onChange={(e) => setLogin({ ...login, username: e.target.value })} aria-label="User name" autoComplete="off" />
              <input className={agentInput} type="password" placeholder="Password" value={login.password} onChange={(e) => setLogin({ ...login, password: e.target.value })} aria-label="Password" autoComplete="new-password" />
              <div>
                <button type="submit" className={ghost} disabled={!login.label || !login.site || !login.username || !login.password || busy === "login"}>{busy === "login" ? "Encrypting…" : "Save sign-in"}</button>
              </div>
            </form>
          )}
        </div>
      )}

      {s && (
        <details className="panel p-4">
          <summary className="cursor-pointer text-[13px] font-semibold text-ink">Settings</summary>
          <div className="mt-2 flex flex-col gap-2 text-[12px] text-ink-dim">
            <label className="flex items-center gap-2"><input type="checkbox" checked={s.auto} onChange={(e) => void post("set", { action: "settings", settings: { auto: e.target.checked } })} /> Test by itself when an Autopilot run stops (at most {s.perDay} a day; held while the fleet is paused)</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={s.preview} onChange={(e) => void post("set", { action: "settings", settings: { preview: e.target.checked } })} /> Start the project&apos;s own dev server when there&apos;s no app address (stopped after)</label>
            <label className="flex items-center gap-2">Model
              <select className="rounded-md border border-line bg-transparent px-2 py-1 text-ink" value={s.model} onChange={(e) => void post("set", { action: "settings", settings: { model: e.target.value } })}>
                <option value="sonnet">Sonnet</option>
                <option value="opus">Opus</option>
                <option value="haiku">Haiku</option>
              </select>
            </label>
            <label className="flex items-center gap-2">Stop a batch after
              <select className="rounded-md border border-line bg-transparent px-2 py-1 text-ink" value={s.minutes} onChange={(e) => void post("set", { action: "settings", settings: { minutes: Number(e.target.value) } })}>
                {[10, 15, 20, 30, 45, 60].map((m) => (
                  <option key={m} value={m}>{m} minutes</option>
                ))}
              </select>
            </label>
          </div>
        </details>
      )}
    </div>
  );
}
