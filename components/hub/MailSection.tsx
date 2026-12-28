"use client";

import { useCallback, useEffect, useState } from "react";
import { readAnswer } from "@/lib/apiAnswer";
import MailRulesTab, { type RuleRun, type RuleSeed } from "./MailRulesTab";
import { SmallButton } from "./SessionPanel";

type Policy = "auto" | "ask" | "off";
type Account = { id: string; label: string; provider: "gmail" | "icloud" | "microsoft"; address: string; enabled: boolean; lastRun?: number; lastError?: string; signedIn: boolean; trial?: boolean; calendar?: boolean };
type Activity = { id: string; at: number; account: string; from: string; subject: string; kind: string; folder?: string; detail?: string; how: string; canPutBack?: boolean };
type Pending = { id: string; at: number; account: string; from: string; subject: string; action: { kind: string; folder?: string; why: string }; trial?: boolean };
type FollowUp = { id: string; at: number; account: string; kind: "paid" | "due" | "asked"; from: string; subject: string; text: string; amount?: string; by?: string; stranger?: boolean; repeats?: string; autopay?: boolean; levelup?: string; levelupError?: string };
type Important = { id: string; at: number; account: string; from: string; subject: string; why: string; vip?: boolean; levelup?: string };
type Invite = { id: string; at: number; account: string; from: string; subject: string; title: string; when: string; location: string; organizer: { email: string; name: string } | null; levelup?: string; error?: string; unknownZone?: string; inCalendar?: boolean };
type Sender = { key: string; name: string; count: number; last: number; subjects: string[]; hasUnsub: boolean };
type Cleanout = {
  scans: Record<string, { at: number; days: number; scanned: number; senders: Sender[]; error?: string }>;
  job: { kind: "scan" | "clear" | "put-back"; account: string; at: number; total: number; done: number; finished?: number; said?: string; error?: string } | null;
  done: { id: string; at: number; account: string; sender: string; name: string; moved: number; folder: string; unsubscribed?: string; link?: string; error?: string; undone?: number; canPutBack?: boolean }[];
  running: boolean;
};
type View = {
  error?: string;
  home?: { label: string; isThis: boolean };
  settings?: { enabled: boolean; clientId?: string; policy: { file: Policy; trashJunk: Policy; unsubscribe: Policy; minSure: number }; folders: Record<string, string>; protectedSenders: string[]; reportHour: number; everyMinutes: number; vips: string[]; alerts: boolean; rules?: unknown; money?: { levelup: boolean } };
  accounts?: Account[];
  pending?: Pending[];
  followups?: FollowUp[];
  important?: Important[];
  invites?: Invite[];
  answeredInvites?: { id: string; title: string; when: string; status: string; how?: string; levelup?: string }[];
  levelup?: { connected: boolean; moneySent: { hash: string; at: number; error?: string } | null };
  cleanout?: Cleanout;
  ruleRun?: RuleRun;
  activity?: Activity[];
  reports?: { at: number; text: string }[];
  signIn?: { label: string; again?: boolean; userCode: string; url: string; expiresAt: number } | null;
  running?: boolean;
};

const input = "w-full rounded-md border border-line bg-transparent px-2 py-1.5 text-[13px] text-ink";
const when = (t: number) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const addr = (from: string) => (/<([^>]+)>/.exec(from)?.[1] ?? from).trim();
const PROVIDER = { gmail: "Gmail", icloud: "Apple (iCloud)", microsoft: "Microsoft (Outlook, Hotmail, Office 365)" };
const KIND_LABEL: Record<string, string> = { filed: "Filed", trashed: "Moved to Trash", unsubscribed: "Unsubscribed", "unsubscribe-link": "Unsubscribe needs you", failed: "Couldn't", restored: "Put back", read: "Marked as read", kept: "Left in the inbox" };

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
  const [tab, setTab] = useState<"today" | "rules" | "activity" | "cleanout" | "settings">("today");
  const [cleanAcc, setCleanAcc] = useState("");
  const [cleanDays, setCleanDays] = useState(180);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [only, setOnly] = useState("");
  const [seed, setSeed] = useState<RuleSeed | null>(null);
  const clearSeed = useCallback(() => setSeed(null), []);
  const makeRule = (from: string, subject: string, folder?: string) => {
    setSeed({ from: addr(from), subject, folder });
    setTab("rules");
  };

  const load = useCallback(() => {
    void readAnswer(fetch("/api/mail"), "the email agent").then((j) => setV(j as View));
  }, []);
  const jobRunning = (!!v?.cleanout?.job && !v.cleanout.job.finished) || (!!v?.ruleRun && !v.ruleRun.finished);
  useEffect(() => {
    load();
    const t = setInterval(load, jobRunning ? 4_000 : 15_000);
    return () => clearInterval(t);
  }, [load, jobRunning]);

  // while a Microsoft sign-in waits on Microsoft's page, ask every 5 s whether it finished
  useEffect(() => {
    if (!v?.signIn) return;
    const t = setInterval(() => {
      post({ action: "ms-poll" })
        .then((j) => {
          if (j.done) {
            setMsg(String(j.said ?? `Signed in: ${j.account?.address}.`));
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
  const did = (v?.activity ?? []).filter((a) => !only || a.account === only);
  const kinds = Object.entries(s?.folders ?? {}).filter(([, f]) => f);
  const inside = kinds.length > 0 && kinds.every(([, f]) => f.startsWith("Inbox/"));
  /** the sorting folders inside or beside the inbox, their names kept */
  const placeFolders = (into: boolean) => void run("place", { action: "settings", folders: Object.fromEntries(kinds.map(([k, f]) => [k, `${into ? "Inbox/" : ""}${f.replace(/^Inbox\//, "")}`])) }, () => "Saved. Mail that was filed before stays where it is.");
  const name = (id: string) => v?.accounts?.find((a) => a.id === id)?.label ?? "removed mailbox";
  const lu = !!v?.levelup?.connected;
  const atFront = typeof document !== "undefined" && document.documentElement.dataset.where === "front";

  const setPolicy = (k: "file" | "trashJunk" | "unsubscribe", p: Policy) => void run(`pol${k}`, { action: "settings", policy: { [k]: p } }, () => "Saved.");

  return (
    <div className="flex flex-col gap-4">
      <div className="panel flex flex-col gap-2 p-4 text-[13px] text-ink-dim">
        <p className="max-w-3xl leading-relaxed">
          Connect your mailboxes and Daedalus reads new mail every {s?.everyMinutes ?? 15} minutes: it files it into folders, moves obvious junk to the mailbox&apos;s own Trash (never a permanent delete), unsubscribes you from bulk mail, and keeps lists of what was <b>paid</b>, what is <b>due</b> and what you were <b>asked</b>. Each day at {s?.reportHour ?? 7}:00 it reports everything it did, in the morning message when that follows within two hours. Mail is only sorted by Claude with no tools: nothing written in an email can make it act. {v?.home && !v.home.isThis ? `It runs on ${v.home.label}, which keeps the sign-ins.` : ""}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {(["today", "rules", "activity", "cleanout", "settings"] as const).map((t) => (
            <SmallButton key={t} onClick={() => setTab(t)}>
              {tab === t ? "● " : ""}
              {t === "today" ? `Today${v?.important?.length ? ` · ${v.important.length} important` : ""}${v?.invites?.length ? ` · ${v.invites.length} invite${v.invites.length === 1 ? "" : "s"}` : ""}${v?.pending?.length ? ` · ${v.pending.length} waiting` : ""}` : t === "rules" ? "Rules" : t === "activity" ? "What it did" : t === "cleanout" ? "Clear out marketing" : "Mailboxes & settings"}
            </SmallButton>
          ))}
          <SmallButton disabled={busy === "run" || !v?.accounts?.length} onClick={() => void run("run", { action: "run" }, (j) => `Read ${j.read}, did ${j.acted}, ${j.important ? `${j.important} important, ` : ""}${j.asked} waiting for you.${(j.errors as string[])?.length ? ` ${(j.errors as string[]).join("; ")}` : ""}`)}>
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
          <p className="max-w-3xl text-[12px] text-ink-faint">
            If Microsoft offers an account you are signed in to already and it isn&apos;t this mailbox, choose <b>Use another account</b>. If it says a personal account can&apos;t be used here (Hotmail, Outlook.com), your app was made for work accounts only: at entra.microsoft.com open the app, and under Authentication set the supported accounts to <i>any organizational directory and personal Microsoft accounts</i>.
          </p>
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
          <div className="panel flex flex-col p-0" style={v?.important?.length ? { borderColor: "var(--ac-rose)" } : undefined}>
            <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">Important</p>
            {!v?.important?.length ? (
              <p className="px-4 py-3 text-[13px] text-ink-faint">Nothing important is open. Important mail stays in your inbox (unless a rule of yours files it) and you&apos;re told on your phone and Telegram{s && !s.alerts ? " (alerts are off in Settings)" : ""}.</p>
            ) : (
              v.important.map((x) => (
                <div key={x.id} className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5 last:border-b-0">
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] text-ink">
                      <b>{x.subject || "(no subject)"}</b>
                      {x.why ? ` · ${x.why}` : ""}
                      {x.vip && <span className="ml-2 rounded border border-line px-1.5 py-0.5 text-[11px] text-ink-faint">always important</span>}
                    </p>
                    <p className="truncate font-mono text-[11px] text-ink-faint">
                      {when(x.at)} · {addr(x.from)} · {name(x.account)}
                    </p>
                  </div>
                  <SmallButton onClick={() => void run(`i${x.id}`, { action: "important", id: x.id, status: "done" }, () => "Marked done.")}>Done</SmallButton>
                  {lu && !x.levelup && (
                    <SmallButton disabled={busy === `lui${x.id}`} onClick={() => void run(`lui${x.id}`, { action: "to-levelup", what: "important", id: x.id }, (j) => String(j.said ?? "Added to LevelUp."))}>
                      Add to LevelUp
                    </SmallButton>
                  )}
                  {x.levelup && <span className="text-[11px] text-ink-faint">in LevelUp</span>}
                  <SmallButton onClick={() => void run(`ix${x.id}`, { action: "important", id: x.id, status: "dismissed" }, () => "Dismissed.")}>Dismiss</SmallButton>
                </div>
              ))
            )}
          </div>
          {(!!v?.invites?.length || !!v?.answeredInvites?.length) && (
            <div className="panel flex flex-col p-0" style={v?.invites?.length ? { borderColor: "var(--page-accent, var(--ac-cyan))" } : undefined}>
              <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">Meeting invites</p>
              {(v?.invites ?? []).map((x) => (
                <div key={x.id} className="flex flex-col gap-1.5 border-b border-line px-4 py-2.5 last:border-b-0">
                  <p className="text-[13px] text-ink">
                    <b>{x.title || x.subject || "(no title)"}</b> · {x.when}
                    {x.location ? ` · ${x.location}` : ""}
                  </p>
                  <p className="truncate font-mono text-[11px] text-ink-faint">
                    from {x.organizer?.name || x.organizer?.email || addr(x.from)} · {name(x.account)}
                    {x.levelup ? " · on your LevelUp calendar" : ""}
                  </p>
                  {x.unknownZone && <p className="text-[12px]" style={{ color: "var(--ac-amber)" }}>{`Its time zone (${x.unknownZone}) wasn't recognised, so the time is read as UTC: check it before you accept.`}</p>}
                  {x.error && <p className="text-[12px]" style={{ color: "var(--ac-rose)" }}>{x.error}</p>}
                  <div className="flex flex-wrap gap-2">
                    <SmallButton disabled={!!busy} onClick={() => void run(`ia${x.id}`, { action: "invite", id: x.id, answer: "accept", levelup: true }, (j) => String(j.said ?? "Accepted."))}>
                      {lu ? "Accept + add to LevelUp" : "Accept"}
                    </SmallButton>
                    {lu && (
                      <SmallButton disabled={!!busy} onClick={() => void run(`ia${x.id}`, { action: "invite", id: x.id, answer: "accept", levelup: false }, (j) => String(j.said ?? "Accepted."))}>
                        Accept only
                      </SmallButton>
                    )}
                    <SmallButton disabled={!!busy} onClick={() => confirm(`Decline "${x.title}"? The organizer is told.`) && void run(`id${x.id}`, { action: "invite", id: x.id, answer: "decline" }, (j) => String(j.said ?? "Declined."))}>
                      Decline
                    </SmallButton>
                    {lu && !x.levelup && (
                      <SmallButton disabled={!!busy} onClick={() => void run(`il${x.id}`, { action: "invite", id: x.id, answer: "levelup" }, (j) => String(j.said ?? "Added to LevelUp."))}>
                        Only add to LevelUp
                      </SmallButton>
                    )}
                    <SmallButton disabled={!!busy} onClick={() => void run(`ix${x.id}`, { action: "invite", id: x.id, answer: "dismiss" }, () => "Dismissed: nobody is told.")}>
                      Dismiss
                    </SmallButton>
                  </div>
                </div>
              ))}
              {!v?.invites?.length && <p className="px-4 py-3 text-[13px] text-ink-faint">No invites to answer.</p>}
              {!!v?.answeredInvites?.length && (
                <p className="border-t border-line px-4 py-2 text-[12px] text-ink-faint">
                  Answered lately: {v.answeredInvites.slice(0, 5).map((a) => `${a.title} (${a.status}${a.how ? `, ${a.how}` : ""}${a.levelup ? ", in LevelUp" : ""})`).join(" · ")}
                </p>
              )}
              <p className="border-t border-line px-4 py-2 text-[12px] text-ink-faint">Accept and Decline send your answer to the organizer, only when you press them. Dismiss tells nobody.</p>
            </div>
          )}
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
                    <SmallButton disabled={busy === p.id} title="Do it for this email only" onClick={() => void run(p.id, { action: "decide", id: p.id, yes: true }, (j) => String(j.said ?? "Done."))}>
                      Yes
                    </SmallButton>
                    <SmallButton disabled={busy === `a${p.id}`} title={`Do it now, and from now on do the same with mail from ${addr(p.from)} without asking`} onClick={() => void run(`a${p.id}`, { action: "decide", id: p.id, yes: true, remember: "always" }, (j) => String(j.said ?? "Done."))}>
                      Always
                    </SmallButton>
                    <SmallButton onClick={() => void run(`n${p.id}`, { action: "decide", id: p.id, yes: false }, () => "Left as it is.")}>No</SmallButton>
                    <SmallButton title="Make a rule by sender, subject, recipient or words" onClick={() => makeRule(p.from, p.subject, p.action.folder)}>
                      Make a rule
                    </SmallButton>
                    <SmallButton title={`Leave mail from ${addr(p.from)} alone from now on, and stop asking`} onClick={() => void run(`nv${p.id}`, { action: "decide", id: p.id, yes: false, remember: "never" }, (j) => String(j.said ?? "Never again."))}>
                      Never
                    </SmallButton>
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
                          {f.repeats ? ` · ${f.repeats}` : ""}
                          {f.autopay ? " · charged automatically" : ""}
                          {f.stranger && <span className="ml-2 rounded border border-line px-1.5 py-0.5 text-[11px] text-ink-faint" title="You haven't written to this sender, so it isn't on the Board or in the morning report.">new sender</span>}
                        </p>
                        <p className="truncate font-mono text-[11px] text-ink-faint">
                          {when(f.at)} · {addr(f.from)} · {f.subject}
                          {f.levelup ? " · reminder in LevelUp" : ""}
                        </p>
                        {f.levelupError && !f.levelup && <p className="text-[11px]" style={{ color: "var(--ac-amber)" }}>{`LevelUp: ${f.levelupError}`}</p>}
                      </div>
                      <SmallButton onClick={() => void run(`f${f.id}`, { action: "followup", id: f.id, status: "done" }, () => "Marked done.")}>Done</SmallButton>
                      {lu && !f.levelup && k !== "paid" && (
                        <SmallButton disabled={busy === `luf${f.id}`} onClick={() => void run(`luf${f.id}`, { action: "to-levelup", what: "followup", id: f.id }, (j) => String(j.said ?? "Added to LevelUp."))}>
                          Add to LevelUp
                        </SmallButton>
                      )}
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
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
            <p className="min-w-0 flex-1 text-sm font-semibold text-ink">What it did (newest first)</p>
            {(v?.accounts?.length ?? 0) > 1 && (
              <select className="rounded-md border border-line bg-transparent px-2 py-1.5 text-[13px] text-ink" value={only} onChange={(e) => setOnly(e.target.value)} aria-label="Which mailbox">
                <option value="">Every mailbox</option>
                {v!.accounts!.map((a) => (
                  <option key={a.id} value={a.id}>{a.label}</option>
                ))}
              </select>
            )}
          </div>
          {!did.length ? (
            <p className="px-4 py-3 text-[13px] text-ink-faint">Nothing yet.</p>
          ) : (
            did.slice(0, 200).map((a) => (
              <div key={a.id} className="flex flex-col border-b border-line px-4 py-2 last:border-b-0">
                <p className="truncate text-[13px] text-ink">
                  <b style={{ color: a.kind === "failed" ? "var(--ac-rose)" : a.kind === "trashed" ? "var(--ac-amber)" : undefined }}>{KIND_LABEL[a.kind] ?? a.kind}</b>
                  {a.folder && a.kind === "filed" ? ` → ${a.folder}` : ""} · {a.subject || "(no subject)"}
                </p>
                <p className="truncate font-mono text-[11px] text-ink-faint">
                  {when(a.at)} · {addr(a.from)} · {name(a.account)} · {a.how === "auto" ? "by itself" : a.how === "rule" ? "by your rule" : "you said yes"}
                  {a.detail ? ` · ${a.detail.replace(/^your rule: /, "")}` : ""}
                </p>
                {a.kind !== "restored" && (
                  <div className="mt-1 flex flex-wrap gap-2">
                    {a.canPutBack && (
                      <>
                        <SmallButton disabled={busy === `pb-${a.id}`} onClick={() => void run(`pb-${a.id}`, { action: "put-back", id: a.id }, (j) => String(j.said ?? "Put back."))}>
                          Put back
                        </SmallButton>
                        <SmallButton disabled={busy === `pbk-${a.id}`} onClick={() => void run(`pbk-${a.id}`, { action: "put-back", id: a.id, keepSender: true }, (j) => String(j.said ?? "Put back."))}>
                          Put back, never move {addr(a.from)}
                        </SmallButton>
                      </>
                    )}
                    <SmallButton title="Make a rule by sender, subject, recipient or words" onClick={() => makeRule(a.from, a.subject, a.kind === "filed" ? a.folder : undefined)}>
                      Make a rule
                    </SmallButton>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === "rules" && s && <MailRulesTab rules={s.rules} accounts={v?.accounts ?? []} ruleRun={v?.ruleRun} seed={seed} clearSeed={clearSeed} post={post} reload={load} say={setMsg} />}

      {tab === "cleanout" && <CleanoutTab v={v} busy={busy} run={run} cleanAcc={cleanAcc || v?.accounts?.[0]?.id || ""} setCleanAcc={(id) => (setCleanAcc(id), setTicked(new Set()))} cleanDays={cleanDays} setCleanDays={setCleanDays} ticked={ticked} setTicked={setTicked} name={name} />}

      {tab === "settings" && s && (
        <>
          <div className="panel flex flex-col p-0">
            <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">{v?.accounts?.length ? `Mailboxes · ${v.accounts.length}` : "Mailboxes"}</p>
            {(v?.accounts ?? []).map((a) => (
              <div key={a.id} className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="text-[13px] text-ink">
                    <b>{a.label}</b> · {a.address} · {PROVIDER[a.provider]}
                  </p>
                  <p className="font-mono text-[11px]" style={{ color: a.lastError ? "var(--ac-rose)" : "var(--color-ink-faint)" }}>
                    {a.lastError ? a.lastError : a.lastRun ? `read ${when(a.lastRun)}` : "not read yet"}
                    {!a.enabled ? " · paused" : ""}
                    {a.trial ? " · on trial: it asks before it moves anything" : ""}
                    {a.provider === "microsoft" && a.signedIn && a.calendar === false ? " · sign in again to answer invites in Outlook's calendar (until then, by email)" : ""}
                  </p>
                </div>
                {a.trial && (
                  <SmallButton disabled={busy === `trust-${a.id}`} onClick={() => void run(`trust-${a.id}`, { action: "trust", id: a.id }, (j) => String(j.said ?? "Done."))}>
                    Let it act on its own
                  </SmallButton>
                )}
                <SmallButton
                  onClick={() => {
                    const to = prompt(`What to call ${a.address}`, a.label)?.trim();
                    if (to && to !== a.label) void run(`nm${a.id}`, { action: "account-label", id: a.id, label: to }, (j) => String(j.said ?? "Renamed."));
                  }}
                >
                  Rename
                </SmallButton>
                {a.provider === "microsoft" ? (
                  <SmallButton disabled={busy === "ms"} onClick={() => void run("ms", { action: "ms-start", id: a.id, label: a.label }, () => "Open the address above and enter the code.")}>Sign in again</SmallButton>
                ) : (
                  <SmallButton onClick={() => (setAdding(a.provider), setForm({ address: a.address, secret: "", label: "" }))}>New app password</SmallButton>
                )}
                <SmallButton onClick={() => void run(`on${a.id}`, { action: "account-on", id: a.id, on: !a.enabled }, () => (a.enabled ? "Paused." : "Resumed."))}>{a.enabled ? "Pause" : "Resume"}</SmallButton>
                <SmallButton onClick={() => confirm(`Disconnect ${a.address}? Daedalus forgets its sign-in; nothing in the mailbox changes.`) && void run(`rm${a.id}`, { action: "remove-account", id: a.id }, () => "Disconnected.")}>Disconnect</SmallButton>
              </div>
            ))}
            <div className="flex flex-wrap gap-2 px-4 py-3">
              {(["gmail", "icloud", "microsoft"] as const).map((k) => (
                <SmallButton key={k} onClick={() => (setAdding(k), setForm({ address: "", secret: "", label: "" }))}>
                  {k === "gmail" ? "+ Gmail" : k === "icloud" ? "+ Apple (iCloud)" : "+ Microsoft (Hotmail, Outlook, Office 365)"}
                </SmallButton>
              ))}
            </div>
            {!adding && <p className="px-4 pb-3 text-[12px] text-ink-faint">Add as many as you like, also several of one kind: press the button once for each.</p>}
            {adding && adding !== "microsoft" && (
              <div className="flex flex-col gap-2 border-t border-line px-4 py-3">
                <p className="text-[13px] text-ink-dim">
                  {adding === "gmail" ? (
                    <>Each Gmail address needs an <b>app password</b> of its own: signed in to that address, turn on 2-Step Verification in your Google Account, then Security → App passwords → make one named Daedalus, and paste its 16 letters here.</>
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
                    <SmallButton disabled={busy === "add"} onClick={() => void run("add", { action: "add-app-password", provider: adding, ...form }, (j) => String(j.said ?? "Connected.")).then((j) => j && (setAdding(null), setForm({ address: "", secret: "", label: "" })))}>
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
                      <SmallButton disabled={busy === "ms"} onClick={() => void run("ms", { action: "ms-start", label: form.label }, () => "Open the address above and enter the code.").then(() => setAdding(null))}>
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
              Always important: mail from these is never moved and always alerts you (addresses or @domains, comma separated)
              <input className={input} defaultValue={s.vips.join(", ")} onBlur={(e) => void run("vips", { action: "settings", vips: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) }, () => "Saved.")} />
            </label>
            <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink">
              <span className="w-56">Tell me about important mail</span>
              <SmallButton onClick={() => void run("alerts", { action: "settings", alerts: true }, () => "Saved.")}>{s.alerts ? "● " : ""}On my phone and Telegram</SmallButton>
              <SmallButton onClick={() => void run("alerts", { action: "settings", alerts: false }, () => "Saved.")}>{!s.alerts ? "● " : ""}Only list it here</SmallButton>
            </div>
            <p className="text-[12px] text-ink-faint">Important means a deadline, money owed, a contract or legal matter, an account problem, or someone you deal with who needs you. From a sender you have never written to it is listed but never rings (that is how scams are worded). Alerts wait through your quiet hours.</p>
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
            <p className="text-sm font-semibold text-ink">LevelUp</p>
            {!lu ? (
              <p className="text-[13px] text-ink-faint">LevelUp isn&apos;t connected on {v?.home?.label ?? "the agents' machine"}. Connect it on Work → LevelUp there to send reminders, invites and payments to it.</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink">
                  <span className="w-56">Payments from email</span>
                  <SmallButton onClick={() => void run("money", { action: "settings", money: { levelup: true } }, () => "Saved.")}>{s.money?.levelup !== false ? "● " : ""}Reminders + Money page</SmallButton>
                  <SmallButton onClick={() => void run("money", { action: "settings", money: { levelup: false } }, () => "Saved.")}>{s.money?.levelup === false ? "● " : ""}Only list them here</SmallButton>
                </div>
                <p className="text-[12px] text-ink-faint">
                  A bill or renewal coming up becomes a LevelUp task with a reminder the day before, and every payment due or already paid shows on Money → Bills under &quot;From your email&quot;. Nothing on the Money page changes by itself: you press Mark paid or Add as bill there.
                  {v?.levelup?.moneySent ? ` Last sent ${when(v.levelup.moneySent.at)}${v.levelup.moneySent.error ? `: ${v.levelup.moneySent.error}` : "."}` : ""}
                </p>
              </>
            )}
          </div>

          <div className="panel flex flex-col gap-2 p-4">
            <p className="text-sm font-semibold text-ink">Folders</p>
            <p className="text-[12px] text-ink-faint">Where each kind of mail goes when no rule of yours fits (empty: it stays in the inbox). Folders are made in each mailbox the first time they are needed. Start a name with Inbox/ for a folder inside the Inbox.</p>
            <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink">
              <span>These folders are</span>
              <SmallButton disabled={busy === "place" || !kinds.length} onClick={() => !inside && placeFolders(true)}>{inside ? "● " : ""}Inside the Inbox</SmallButton>
              <SmallButton disabled={busy === "place" || !kinds.length} onClick={() => kinds.some(([, f]) => f.startsWith("Inbox/")) && placeFolders(false)}>{kinds.length > 0 && !kinds.some(([, f]) => f.startsWith("Inbox/")) ? "● " : ""}Beside the Inbox</SmallButton>
            </div>
            {Object.entries(s.folders).map(([k, f]) => (
              <label key={`${k}-${f}`} className="grid grid-cols-[110px_1fr] items-center gap-2 text-[13px] text-ink">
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

type RunFn = (key: string, body: unknown, done?: (j: Record<string, unknown>) => string) => Promise<Record<string, unknown> | undefined>;

/** 2026-12-20: the marketing clear-out. Headers only; senders you write to, protect or mark important are never listed. */
function CleanoutTab(p: { v: View | null; busy: string | null; run: RunFn; cleanAcc: string; setCleanAcc: (id: string) => void; cleanDays: number; setCleanDays: (n: number) => void; ticked: Set<string>; setTicked: (s: Set<string>) => void; name: (id: string) => string }) {
  const { v, busy, run, cleanAcc, ticked, setTicked } = p;
  const c = v?.cleanout;
  const scan = c?.scans?.[cleanAcc];
  const job = c?.job;
  const live = !!job && !job.finished;
  const total = (scan?.senders ?? []).filter((x) => ticked.has(x.key)).reduce((n, x) => n + x.count, 0);
  const toggle = (k: string) => {
    const n = new Set(ticked);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    setTicked(n);
  };
  const folder = v?.settings?.folders?.promo || "Daedalus/Promotions";
  const apply = (unsubscribe: boolean) => {
    const n = ticked.size;
    if (!n) return;
    const what = unsubscribe ? "unsubscribe from them and move" : "move";
    if (!confirm(`For ${n} sender${n === 1 ? "" : "s"}: ${what} their ${total} inbox message${total === 1 ? "" : "s"} to ${folder}? Nothing is deleted, and each sender can be put back below for 30 days.`)) return;
    void run("clean-apply", { action: "cleanout-apply", account: cleanAcc, keys: [...ticked], unsubscribe }, (j) => String(j.said ?? "Started.")).then((j) => j && setTicked(new Set()));
  };
  if (!v?.accounts?.length) return <div className="panel p-4 text-[13px] text-ink-faint">Connect a mailbox first (Mailboxes &amp; settings).</div>;
  return (
    <>
      <div className="panel flex flex-col gap-2 p-4 text-[13px] text-ink-dim">
        <p className="max-w-3xl leading-relaxed">
          Find the marketing that fills an inbox and clear it out in one go. Daedalus reads only the senders and subjects (never the messages), lists the senders that mail in bulk, and leaves out anyone you have written to, protect or mark important. Tick the ones you don&apos;t want: it unsubscribes you once and moves all their mail to <b>{folder}</b> in that mailbox. Nothing is deleted.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <select className="rounded-md border border-line bg-transparent px-2 py-1 text-[13px] text-ink" value={cleanAcc} onChange={(e) => p.setCleanAcc(e.target.value)}>
            {v.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
          <select className="rounded-md border border-line bg-transparent px-2 py-1 text-[13px] text-ink" value={p.cleanDays} onChange={(e) => p.setCleanDays(Number(e.target.value))}>
            {[30, 90, 180, 365].map((d) => (
              <option key={d} value={d}>
                last {d} days
              </option>
            ))}
          </select>
          <SmallButton disabled={live || busy === "clean-scan"} onClick={() => void run("clean-scan", { action: "cleanout-scan", account: cleanAcc, days: p.cleanDays }, (j) => String(j.said ?? "Scanning."))}>
            {scan ? "Scan again" : "Scan"}
          </SmallButton>
          {job && (
            <span className="text-[12px]" style={{ color: job.error ? "var(--ac-rose)" : undefined }}>
              {live ? `${job.kind === "scan" ? "Scanning" : job.kind === "clear" ? "Clearing out" : "Putting back"} ${p.name(job.account)}…${job.total ? ` ${job.done} of ${job.total}` : job.done ? ` ${job.done}` : ""}` : job.error ? `Stopped: ${job.error}` : job.said}
            </span>
          )}
        </div>
      </div>

      {scan && (
        <div className="panel flex flex-col p-0">
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
            <p className="min-w-0 flex-1 text-sm font-semibold text-ink">
              {scan.senders.length} bulk senders · {scan.scanned} messages read · last {scan.days} days · {when(scan.at)}
            </p>
            <SmallButton onClick={() => setTicked(ticked.size ? new Set() : new Set(scan.senders.map((x) => x.key)))}>{ticked.size ? "Untick all" : "Tick all"}</SmallButton>
            <SmallButton disabled={!ticked.size || live} onClick={() => apply(true)}>
              Unsubscribe and file {ticked.size ? `${ticked.size} (${total})` : ""}
            </SmallButton>
            <SmallButton disabled={!ticked.size || live} onClick={() => apply(false)}>
              Only file
            </SmallButton>
          </div>
          {!scan.senders.length ? (
            <p className="px-4 py-3 text-[13px] text-ink-faint">No bulk senders left in this inbox.</p>
          ) : (
            scan.senders.map((x) => (
              <label key={x.key} className="flex cursor-pointer items-start gap-3 border-b border-line px-4 py-2 last:border-b-0">
                <input type="checkbox" className="mt-1" checked={ticked.has(x.key)} onChange={() => toggle(x.key)} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] text-ink">
                    <b>{x.name}</b> · {x.count} message{x.count === 1 ? "" : "s"}
                    {!x.hasUnsub && <span className="ml-2 text-[11px] text-ink-faint">no unsubscribe: filed only</span>}
                  </p>
                  <p className="truncate font-mono text-[11px] text-ink-faint">
                    {x.key} · last {when(x.last)}
                    {x.subjects.length ? ` · ${x.subjects.join(" · ")}` : ""}
                  </p>
                </div>
              </label>
            ))
          )}
        </div>
      )}

      {!!c?.done?.length && (
        <div className="panel flex flex-col p-0">
          <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">Cleared out</p>
          {c.done.slice(0, 100).map((d) => (
            <div key={d.id} className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2 last:border-b-0">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] text-ink">
                  <b>{d.name}</b> · {d.undone ? "put back" : `${d.moved} moved to ${d.folder}`}
                  {d.unsubscribed ? " · unsubscribed" : ""}
                </p>
                <p className="truncate font-mono text-[11px]" style={{ color: d.error ? "var(--ac-rose)" : "var(--color-ink-faint)" }}>
                  {when(d.at)} · {d.sender} · {p.name(d.account)}
                  {d.error ? ` · ${d.error}` : ""}
                </p>
                {d.link && !d.undone && (
                  <p className="text-[12px] text-ink-dim">
                    Unsubscribes only on its own page:{" "}
                    <a href={d.link} target="_blank" rel="noreferrer noopener" className="underline">
                      open it
                    </a>
                  </p>
                )}
              </div>
              {d.canPutBack && (
                <SmallButton disabled={live || busy === `cpb-${d.id}`} onClick={() => void run(`cpb-${d.id}`, { action: "cleanout-put-back", id: d.id }, (j) => String(j.said ?? "Started."))}>
                  Put back
                </SmallButton>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
