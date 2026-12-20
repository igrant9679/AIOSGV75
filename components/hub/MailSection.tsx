"use client";

import { useCallback, useEffect, useState } from "react";
import { readAnswer } from "@/lib/apiAnswer";
import { SmallButton } from "./SessionPanel";

type Policy = "auto" | "ask" | "off";
type Account = { id: string; label: string; provider: "gmail" | "icloud" | "microsoft"; address: string; enabled: boolean; lastRun?: number; lastError?: string; signedIn: boolean; trial?: boolean };
type Activity = { id: string; at: number; account: string; from: string; subject: string; kind: string; folder?: string; detail?: string; how: string; canPutBack?: boolean };
type Pending = { id: string; at: number; account: string; from: string; subject: string; action: { kind: string; folder?: string; why: string }; trial?: boolean };
type FollowUp = { id: string; at: number; account: string; kind: "paid" | "due" | "asked"; from: string; subject: string; text: string; amount?: string; by?: string; stranger?: boolean };
type View = {
  error?: string;
  home?: { label: string; isThis: boolean };
  settings?: { enabled: boolean; clientId?: string; policy: { file: Policy; trashJunk: Policy; unsubscribe: Policy; minSure: number }; folders: Record<string, string>; protectedSenders: string[]; reportHour: number; everyMinutes: number };
  accounts?: Account[];
  pending?: Pending[];
  followups?: FollowUp[];
  activity?: Activity[];
  reports?: { at: number; text: string }[];
  signIn?: { label: string; userCode: string; url: string; expiresAt: number } | null;
  running?: boolean;
};

const input = "w-full rounded-md border border-line bg-transparent px-2 py-1.5 text-[13px] text-ink";
const when = (t: number) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const addr = (from: string) => (/<([^>]+)>/.exec(from)?.[1] ?? from).trim();
const PROVIDER = { gmail: "Gmail", icloud: "Apple (iCloud)", microsoft: "Microsoft (Outlook, Hotmail, Office 365)" };
const KIND_LABEL: Record<string, string> = { filed: "Filed", trashed: "Moved to Trash", unsubscribed: "Unsubscribed", "unsubscribe-link": "Unsubscribe needs you", failed: "Couldn't", restored: "Put back" };

async function post(body: unknown) {
  const j = await readAnswer(fetch("/api/mail", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), "the email agent");
  if (typeof j.error === "string") throw new Error(j.error);
  return j as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export default function MailSection() {
  const [v, setV] = useState<View | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState<null | "gmail" | "icloud" | "microsoft">(null);
  const [form, setForm] = useState({ address: "", secret: "", label: "" });
  const [tab, setTab] = useState<"today" | "activity" | "settings">("today");

  const load = useCallback(() => {
    void readAnswer(fetch("/api/mail"), "the email agent").then((j) => setV(j as View));
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]);

  // while a Microsoft sign-in waits on Microsoft's page, ask every 5 s whether it finished
  useEffect(() => {
    if (!v?.signIn) return;
    const t = setInterval(() => {
      post({ action: "ms-poll" })
        .then((j) => {
          if (j.done) {
            setMsg(`Signed in: ${j.account?.address}.`);
            load();
          } else if (j.error) {
            setMsg(j.error);
            load();
          }
        })
        .catch((e) => setMsg((e as Error).message));
    }, 5_000);
    return () => clearInterval(t);
  }, [v?.signIn, load]);

  const run = async (key: string, body: unknown, done?: (j: Record<string, unknown>) => string) => {
    setBusy(key);
    setMsg(null);
    try {
      const j = await post(body);
      setMsg(done ? done(j) : "Done.");
      load();
      return j;
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const s = v?.settings;
  const name = (id: string) => v?.accounts?.find((a) => a.id === id)?.label ?? "removed mailbox";
  const atFront = typeof document !== "undefined" && document.documentElement.dataset.where === "front";

  const setPolicy = (k: "file" | "trashJunk" | "unsubscribe", p: Policy) => void run(`pol${k}`, { action: "settings", policy: { [k]: p } }, () => "Saved.");

  return (
    <div className="flex flex-col gap-4">
      <div className="panel flex flex-col gap-2 p-4 text-[13px] text-ink-dim">
        <p className="max-w-3xl leading-relaxed">
          Connect your mailboxes and Daedalus reads new mail every {s?.everyMinutes ?? 15} minutes: it files it into folders, moves obvious junk to the mailbox&apos;s own Trash (never a permanent delete), unsubscribes you from bulk mail, and keeps lists of what was <b>paid</b>, what is <b>due</b> and what you were <b>asked</b>. Each morning at {s?.reportHour ?? 7}:00 it reports everything it did. Mail is only sorted by Claude with no tools: nothing written in an email can make it act. {v?.home && !v.home.isThis ? `It runs on ${v.home.label}, which keeps the sign-ins.` : ""}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {(["today", "activity", "settings"] as const).map((t) => (
            <SmallButton key={t} onClick={() => setTab(t)}>
              {t === "today" ? `Today${v?.pending?.length ? ` · ${v.pending.length} waiting` : ""}` : t === "activity" ? "What it did" : "Mailboxes & settings"}
            </SmallButton>
          ))}
          <SmallButton disabled={busy === "run" || !v?.accounts?.length} onClick={() => void run("run", { action: "run" }, (j) => `Read ${j.read}, did ${j.acted}, ${j.asked} waiting for you.${(j.errors as string[])?.length ? ` ${(j.errors as string[]).join("; ")}` : ""}`)}>
            {busy === "run" ? "Reading…" : "Check now"}
          </SmallButton>
          {msg && <span className="text-[12px] text-ink">{msg}</span>}
        </div>
        {v?.error && <p className="text-[12px]" style={{ color: "var(--ac-rose)" }}>{v.error}</p>}
      </div>

      {v?.signIn && (
        <div className="panel flex flex-col gap-2 p-4">
          <p className="text-sm font-semibold text-ink">Sign in to {v.signIn.label || "your Microsoft mailbox"}</p>
          <p className="text-[13px] text-ink-dim">
            Open{" "}
            <a href={v.signIn.url} target="_blank" rel="noreferrer noopener" className="underline">
              {v.signIn.url}
            </a>{" "}
            and enter this code, then sign in with that mailbox&apos;s account. This page notices when you&apos;re done.
          </p>
          <p className="font-mono text-2xl tracking-widest text-ink">{v.signIn.userCode}</p>
        </div>
      )}

      {tab === "today" && (
        <>
          {(v?.accounts ?? []).filter((a) => a.trial).map((a) => (
            <div key={a.id} className="panel flex flex-wrap items-center gap-2 p-4" style={{ borderColor: "var(--ac-amber)" }}>
              <p className="min-w-0 flex-1 text-[13px] text-ink-dim">
                <b className="text-ink">{a.label} is on trial.</b> Everything it would do by itself (filing, junk to Trash) waits below for your Yes or No first. When its choices look right, let it act on its own: you can still put back anything it moves.
              </p>
              <SmallButton disabled={busy === `trust-${a.id}`} onClick={() => void run(`trust-${a.id}`, { action: "trust", id: a.id }, (j) => String(j.said ?? "Done."))}>
                Let it act on its own
              </SmallButton>
            </div>
          ))}
          <div className="panel flex flex-col p-0">
            <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">Waiting for your OK</p>
            {!v?.pending?.length ? (
              <p className="px-4 py-3 text-[13px] text-ink-faint">Nothing waits for you.</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-2 border-b border-line px-4 py-2">
                  <SmallButton disabled={!!busy} onClick={() => void (async () => { for (const p of v.pending ?? []) await post({ action: "decide", id: p.id, yes: true }).catch(() => {}); load(); setMsg("All done."); })()}>
                    Yes to all {v.pending.length}
                  </SmallButton>
                </div>
                {v.pending.map((p) => (
                  <div key={p.id} className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5 last:border-b-0">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] text-ink">
                        <b>{p.action.kind === "unsubscribe" ? "Unsubscribe" : p.action.kind === "trash" ? "Move to Trash" : `File in ${p.action.folder}`}</b> · {p.subject || "(no subject)"}
                      </p>
                      <p className="truncate font-mono text-[11px] text-ink-faint">
                        {addr(p.from)} · {name(p.account)} · {p.action.why}{p.trial ? " · trial: it would have done this by itself" : ""}
                      </p>
                    </div>
                    <SmallButton disabled={busy === p.id} onClick={() => void run(p.id, { action: "decide", id: p.id, yes: true }, (j) => String(j.said ?? "Done."))}>
                      Yes
                    </SmallButton>
                    <SmallButton onClick={() => void run(`n${p.id}`, { action: "decide", id: p.id, yes: false }, () => "Left as it is.")}>No</SmallButton>
                  </div>
                ))}
              </>
            )}
          </div>
          {(["due", "asked", "paid"] as const).map((k) => {
            const list = (v?.followups ?? []).filter((f) => f.kind === k);
            return (
              <div key={k} className="panel flex flex-col p-0">
                <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">{k === "due" ? "Due" : k === "asked" ? "Asked of you" : "Paid"}</p>
                {!list.length ? (
                  <p className="px-4 py-3 text-[13px] text-ink-faint">Nothing open.</p>
                ) : (
                  list.slice(0, 40).map((f) => (
                    <div key={f.id} className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5 last:border-b-0">
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] text-ink">
                          {f.text}
                          {f.amount ? ` · ${f.amount}` : ""}
                          {f.by ? ` · by ${f.by}` : ""}
                          {f.stranger && <span className="ml-2 rounded border border-line px-1.5 py-0.5 text-[11px] text-ink-faint" title="You haven't written to this sender, so it isn't on the Board or in the morning report.">new sender</span>}
                        </p>
                        <p className="truncate font-mono text-[11px] text-ink-faint">
                          {when(f.at)} · {addr(f.from)} · {f.subject}
                        </p>
                      </div>
                      <SmallButton onClick={() => void run(`f${f.id}`, { action: "followup", id: f.id, status: "done" }, () => "Marked done.")}>Done</SmallButton>
                      <SmallButton onClick={() => void run(`x${f.id}`, { action: "followup", id: f.id, status: "dismissed" }, () => "Dismissed.")}>Dismiss</SmallButton>
                    </div>
                  ))
                )}
              </div>
            );
          })}
          {!!v?.reports?.length && (
            <div className="panel flex flex-col gap-2 p-4">
              <p className="text-sm font-semibold text-ink">Last report · {when(v.reports[0].at)}</p>
              <pre className="whitespace-pre-wrap font-sans text-[13px] text-ink-dim">{v.reports[0].text}</pre>
            </div>
          )}
        </>
      )}

      {tab === "activity" && (
        <div className="panel flex flex-col p-0">
          <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">What it did (newest first)</p>
          {!v?.activity?.length ? (
            <p className="px-4 py-3 text-[13px] text-ink-faint">Nothing yet.</p>
          ) : (
            v.activity.slice(0, 200).map((a) => (
              <div key={a.id} className="flex flex-col border-b border-line px-4 py-2 last:border-b-0">
                <p className="truncate text-[13px] text-ink">
                  <b style={{ color: a.kind === "failed" ? "var(--ac-rose)" : a.kind === "trashed" ? "var(--ac-amber)" : undefined }}>{KIND_LABEL[a.kind] ?? a.kind}</b>
                  {a.folder && a.kind === "filed" ? ` → ${a.folder}` : ""} · {a.subject || "(no subject)"}
                </p>
                <p className="truncate font-mono text-[11px] text-ink-faint">
                  {when(a.at)} · {addr(a.from)} · {name(a.account)} · {a.how === "auto" ? "by itself" : "you said yes"}
                  {a.detail ? ` · ${a.detail}` : ""}
                </p>
                {a.canPutBack && (
                  <div className="mt-1 flex flex-wrap gap-2">
                    <SmallButton disabled={busy === `pb-${a.id}`} onClick={() => void run(`pb-${a.id}`, { action: "put-back", id: a.id }, (j) => String(j.said ?? "Put back."))}>
                      Put back
                    </SmallButton>
                    <SmallButton disabled={busy === `pbk-${a.id}`} onClick={() => void run(`pbk-${a.id}`, { action: "put-back", id: a.id, keepSender: true }, (j) => String(j.said ?? "Put back."))}>
                      Put back, never move {addr(a.from)}
                    </SmallButton>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === "settings" && s && (
        <>
          <div className="panel flex flex-col p-0">
            <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">Mailboxes</p>
            {(v?.accounts ?? []).map((a) => (
              <div key={a.id} className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] text-ink">
                    <b>{a.label}</b> · {a.address} · {PROVIDER[a.provider]}
                  </p>
                  <p className="font-mono text-[11px]" style={{ color: a.lastError ? "var(--ac-rose)" : "var(--color-ink-faint)" }}>
                    {a.lastError ? a.lastError : a.lastRun ? `read ${when(a.lastRun)}` : "not read yet"}
                    {!a.enabled ? " · paused" : ""}
                  </p>
                </div>
                <SmallButton onClick={() => void run(`on${a.id}`, { action: "account-on", id: a.id, on: !a.enabled }, () => (a.enabled ? "Paused." : "Resumed."))}>{a.enabled ? "Pause" : "Resume"}</SmallButton>
                <SmallButton onClick={() => confirm(`Disconnect ${a.address}? Daedalus forgets its sign-in; nothing in the mailbox changes.`) && void run(`rm${a.id}`, { action: "remove-account", id: a.id }, () => "Disconnected.")}>Disconnect</SmallButton>
              </div>
            ))}
            <div className="flex flex-wrap gap-2 px-4 py-3">
              <SmallButton onClick={() => setAdding("gmail")}>+ Gmail</SmallButton>
              <SmallButton onClick={() => setAdding("icloud")}>+ Apple (iCloud)</SmallButton>
              <SmallButton onClick={() => setAdding("microsoft")}>+ Microsoft (Hotmail, Outlook, Office 365)</SmallButton>
            </div>
            {adding && adding !== "microsoft" && (
              <div className="flex flex-col gap-2 border-t border-line px-4 py-3">
                <p className="text-[13px] text-ink-dim">
                  {adding === "gmail" ? (
                    <>Gmail needs an <b>app password</b>: turn on 2-Step Verification in your Google Account, then Security → App passwords → make one named Daedalus, and paste its 16 letters here.</>
                  ) : (
                    <>Apple needs an <b>app-specific password</b>: account.apple.com → Sign-In and Security → App-Specific Passwords → make one named Daedalus, and paste it here.</>
                  )}{" "}
                  It is kept only on {v?.home?.label ?? "the agents' machine"} and never leaves your home network.
                </p>
                {atFront ? (
                  <p className="text-[13px]" style={{ color: "var(--ac-amber)" }}>
                    For your safety an app password can&apos;t be sent through the web front. Add it on one of your machines&apos; own screens.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                    <input className={input} placeholder="address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
                    <input className={input} placeholder="app password" type="password" autoComplete="off" value={form.secret} onChange={(e) => setForm({ ...form, secret: e.target.value })} />
                    <input className={input} placeholder="name (optional)" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
                  </div>
                )}
                <div className="flex gap-2">
                  {!atFront && (
                    <SmallButton disabled={busy === "add"} onClick={() => void run("add", { action: "add-app-password", provider: adding, ...form }, () => "Connected.").then((j) => j && (setAdding(null), setForm({ address: "", secret: "", label: "" })))}>
                      {busy === "add" ? "Checking…" : "Connect"}
                    </SmallButton>
                  )}
                  <SmallButton onClick={() => setAdding(null)}>Cancel</SmallButton>
                </div>
              </div>
            )}
            {adding === "microsoft" && (
              <div className="flex flex-col gap-2 border-t border-line px-4 py-3">
                {!s.clientId ? (
                  <>
                    <p className="text-[13px] text-ink-dim">
                      Once, register a free app at <b>entra.microsoft.com</b> → App registrations → New registration: name <i>Daedalus Mail</i>, supported accounts <i>Accounts in any organizational directory and personal Microsoft accounts</i>, redirect URI: leave empty. Then Authentication → <i>Allow public client flows</i>: Yes, and save. Paste its <b>Application (client) ID</b> here.
                    </p>
                    <div className="flex gap-2">
                      <input className={input} placeholder="Application (client) ID" value={form.secret} onChange={(e) => setForm({ ...form, secret: e.target.value })} />
                      <SmallButton onClick={() => void run("cid", { action: "settings", clientId: form.secret.trim() }, () => "Saved: now sign in to each mailbox.").then(() => setForm({ address: "", secret: "", label: "" }))}>Save</SmallButton>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-[13px] text-ink-dim">Give the mailbox a name, then sign in to it on Microsoft&apos;s own page. Do this once for each of your Microsoft mailboxes.</p>
                    <div className="flex gap-2">
                      <input className={input} placeholder="name, e.g. Work O365" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
                      <SmallButton disabled={busy === "ms"} onClick={() => void run("ms", { action: "ms-start", label: form.label }, () => "Open the address below and enter the code.").then(() => setAdding(null))}>
                        Sign in
                      </SmallButton>
                    </div>
                  </>
                )}
                <SmallButton onClick={() => setAdding(null)}>Cancel</SmallButton>
              </div>
            )}
          </div>

          <div className="panel flex flex-col gap-3 p-4">
            <p className="text-sm font-semibold text-ink">What it may do by itself</p>
            {(
              [
                ["file", "File mail into its folder"],
                ["trashJunk", "Move obvious junk to Trash"],
                ["unsubscribe", "Unsubscribe from bulk mail"],
              ] as const
            ).map(([k, label]) => (
              <div key={k} className="flex flex-wrap items-center gap-2 text-[13px] text-ink">
                <span className="w-56">{label}</span>
                {(["auto", "ask", "off"] as const).map((p) => (
                  <SmallButton key={p} onClick={() => setPolicy(k, p)}>
                    {s.policy[k] === p ? "● " : ""}
                    {p === "auto" ? "By itself" : p === "ask" ? "Ask me" : "Never"}
                  </SmallButton>
                ))}
              </div>
            ))}
            <p className="text-[12px] text-ink-faint">Anything it is less than {Math.round(s.policy.minSure * 100)}% sure of is asked, whatever is set here. Security mail (sign-in codes, alerts) is never moved.</p>
            <label className="flex flex-col gap-1 text-[12px] text-ink-faint">
              Never touch mail from (addresses or @domains, comma separated)
              <input className={input} defaultValue={s.protectedSenders.join(", ")} onBlur={(e) => void run("prot", { action: "settings", protectedSenders: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) }, () => "Saved.")} />
            </label>
            <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink">
              <span>Daily report at</span>
              <select className="rounded-md border border-line bg-transparent px-2 py-1 text-[13px] text-ink" value={s.reportHour} onChange={(e) => void run("hour", { action: "settings", reportHour: Number(e.target.value) }, () => "Saved.")}>
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {String(h).padStart(2, "0")}:00
                  </option>
                ))}
              </select>
              <SmallButton disabled={busy === "back"} onClick={() => confirm("Sort the last 30 days of every connected mailbox now, by the rules above?") && void run("back", { action: "run", backlogDays: 30 }, (j) => `Read ${j.read}, did ${j.acted}, ${j.asked} waiting for you.`)}>
                Sort the last 30 days
              </SmallButton>
            </div>
          </div>

          <div className="panel flex flex-col gap-2 p-4">
            <p className="text-sm font-semibold text-ink">Folders</p>
            <p className="text-[12px] text-ink-faint">Where each kind of mail goes (empty: it stays in the inbox). Folders are made in each mailbox the first time they are needed.</p>
            {Object.entries(s.folders).map(([k, f]) => (
              <label key={k} className="grid grid-cols-[110px_1fr] items-center gap-2 text-[13px] text-ink">
                <span className="capitalize">{k}</span>
                <input className={input} defaultValue={f} onBlur={(e) => e.target.value !== f && void run(`fold${k}`, { action: "settings", folders: { [k]: e.target.value } }, () => "Saved.")} />
              </label>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
