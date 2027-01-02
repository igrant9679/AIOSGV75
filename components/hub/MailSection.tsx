"use client";

import { counted } from "@/lib/countWords";
import { useCallback, useEffect, useRef, useState } from "react";
import { hourText } from "@/lib/hourWords";
import { readAnswer } from "@/lib/apiAnswer";
import { useParts } from "./useParts";
import { useTabInAddress } from "./useTabInAddress";
import FolderPicker, { useMailFolders, type FolderLists } from "./FolderPicker";
import MailRulesTab, { type RuleRun, type RuleSeed } from "./MailRulesTab";
import type { SuggestView } from "./MailSuggestions";
import { howMany } from "@/lib/mailHabitRules";
import { mailboxSay } from "@/lib/senderRules";
import { payDay, shortDay } from "@/lib/spendRules";
import { MailLooks, MailMended, MailOver, MailPending, MailTrials, MailTroubles, addr, type Look, type Mended, type MailTroubleRow, type OverRow, type Pending } from "./MailToday";
import type { SiteLook } from "@/lib/siteLookRules";
import MailKeepsDown from "./MailKeepsDown";
import type { DownHabit } from "@/lib/outageRules";
import MailRow, { BuildLine, FirstFew, SiteLine, type BuildStands } from "./MailRow";
import { SmallButton } from "./SessionPanel";
import Choices from "../ui/Choices";
import Nothing from "../ui/Nothing";

type Policy = "auto" | "ask" | "off";
type Account = { id: string; label: string; provider: "gmail" | "icloud" | "microsoft"; address: string; enabled: boolean; lastRun?: number; lastError?: string; signedIn: boolean; trial?: boolean; calendar?: boolean; behind?: boolean };
type Activity = { id: string; at: number; account: string; from: string; subject: string; kind: string; folder?: string; detail?: string; how: string; canPutBack?: boolean; /** rule 330: what the owner's own settings say about a move made while the sender couldn't be read */ ought?: string; oughtTo?: string };
type FollowUp = { id: string; at: number; account: string; kind: "paid" | "due" | "asked"; from: string; subject: string; text: string; amount?: string; by?: string; stranger?: boolean; repeats?: string; autopay?: boolean; levelup?: string; levelupError?: string };
type Important = { /** rule 363 */ quiet?: true; build?: BuildStands; /** rule 355 */ site?: SiteLook; times?: number; id: string; at: number; account: string; from: string; subject: string; why: string; vip?: boolean; levelup?: string; ask?: { id: string; text: string; by?: string }; /** rule 334 */ ids?: string[]; first?: number; says?: string; went?: string };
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
  settings?: { enabled: boolean; clientId?: string; sender?: string; policy: { file: Policy; trashJunk: Policy; unsubscribe: Policy; minSure: number }; folders: Record<string, string>; protectedSenders: string[]; reportHour: number; everyMinutes: number; vips: string[]; tellFailed?: string[]; alerts: boolean; rules?: unknown; money?: { levelup: boolean }; suggest?: boolean };
  accounts?: Account[];
  pending?: Pending[];
  followups?: FollowUp[];
  important?: Important[];
  looks?: Look[];
  troubles?: MailTroubleRow[];
  mended?: Mended[];
  over?: OverRow[];
  /** rule 358 */
  keeps?: (DownHabit & { on?: boolean })[];
  invites?: Invite[];
  answeredInvites?: { id: string; title: string; when: string; status: string; how?: string; levelup?: string }[];
  levelup?: { connected: boolean; moneySent: { hash: string; at: number; error?: string } | null };
  cleanout?: Cleanout;
  ruleRun?: RuleRun;
  /** a Yes may name another folder there (rule 253) */
  otherFolder?: boolean;
  suggest?: SuggestView;
  /** that machine counts suggestions for a rule (rule 328) */
  ideas?: boolean;
  activity?: Activity[];
  reports?: { at: number; text: string }[];
  signIn?: { label: string; again?: boolean; userCode: string; url: string; expiresAt: number } | null;
  running?: boolean;
};

const input = "w-full rounded-md border border-line bg-transparent px-2 py-1.5 text-[13px] text-ink";
const when = (t: number) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const PROVIDER = { gmail: "Gmail", icloud: "Apple (iCloud)", microsoft: "Microsoft (Outlook, Hotmail, Office 365)" };
const KIND_LABEL: Record<string, string> = { filed: "Filed", trashed: "Moved to Trash", unsubscribed: "Unsubscribed", "unsubscribe-link": "Unsubscribe needs you", failed: "Couldn't", restored: "Put back", read: "Marked as read", kept: "Left in the inbox" };

/** an answer that names a page only the owner can finish something on: the address is there to press */
function Told({ text }: { text: string }) {
  const at = /https:\/\/\S+/.exec(text);
  if (!at) return text;
  const url = at[0].replace(/[.,;]$/, "");
  return (
    <>
      {text.slice(0, at.index)}
      <a className="underline" href={url} target="_blank" rel="noreferrer noopener">open it</a>
      {text.slice(at.index + url.length).replace(/^(?= |$)/, ".")}
    </>
  );
}

async function post(body: unknown) {
  const j = await readAnswer(fetch("/api/mail", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), "the email agent");
  if (typeof j.error === "string") throw new Error(j.error);
  return j as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** where one kind of mail goes: saved when a folder is picked or the field is left */
function KindFolder({ value, lists, save }: { value: string; lists: FolderLists; save: (to: string) => void }) {
  const [now, setNow] = useState(value);
  const sent = useRef(value);
  return <FolderPicker value={now} onChange={setNow} onDone={(to) => to.trim() !== sent.current && ((sent.current = to.trim()), save(to.trim()))} place="any" lists={lists} placeholder="stays in the inbox" quiet />;
}

export default function MailSection() {
  const [v, setV] = useState<View | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState<null | "gmail" | "icloud" | "microsoft">(null);
  const [form, setForm] = useState({ address: "", secret: "", label: "" });
  const [tab, setTab] = useTabInAddress(["today", "rules", "activity", "cleanout", "settings"]);
  const [cleanAcc, setCleanAcc] = useState("");
  const [cleanDays, setCleanDays] = useState(180);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [only, setOnly] = useState("");
  /** only what the owner's settings wanted elsewhere (rule 330) */
  const [elsewhere, setElsewhere] = useState(false);
  const [seed, setSeed] = useState<RuleSeed | null>(null);
  const clearSeed = useCallback(() => setSeed(null), []);
  const lists = useMailFolders(post, tab === "settings");
  const makeRule = (from: string, subject: string, folder?: string) => {
    setSeed({ from, subject, folder });
    setTab("rules");
  };

  // "Make a rule" on one of the Inbox's cards: the address names the email by its id, and it is looked up here
  const wanted = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!v?.pending || v.error) return;
    if (wanted.current === undefined) {
      const q = new URLSearchParams(window.location.search);
      wanted.current = q.get("email");
      if (!wanted.current) return;
      q.delete("email");
      window.history.replaceState(null, "", `${window.location.pathname}?${q}`);
      const id = wanted.current;
      const waits = v.pending?.find((x) => x.id === id);
      const m = waits ?? [...(v.looks ?? []), ...(v.important ?? []), ...(v.followups ?? [])].find((x) => x.id === id);
      if (m) setSeed({ from: m.from, subject: m.subject, folder: waits?.action.folder });
      else setMsg("That email isn't in the list any more. Press New rule and choose who it is from.");
    }
  }, [v]);

  const look = useParts<View>("/api/mail", "the email agent");
  const load = useCallback(() => void look().then(setV), [look]);
  const jobRunning = (!!v?.cleanout?.job && !v.cleanout.job.finished) || (!!v?.ruleRun && !v.ruleRun.finished) || !!v?.suggest?.looking;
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
  const again = (v?.keeps ?? []).filter((h) => !h.on).length; // one that is down now stands under Important already
  const did = (v?.activity ?? []).filter((a) => (!only || a.account === only) && (!elsewhere || a.ought));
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
      <div className="flex flex-col gap-3 text-[13px] text-ink-dim">
        <details className="max-w-3xl">
          <summary className="cursor-pointer text-[12px] text-ink-faint">{v?.home && !v.home.isThis ? `How it works. It runs on ${v.home.label}, which keeps the sign-ins.` : "How it works"}</summary>
        <p className="pt-2 leading-relaxed">
          Connect your mailboxes and Daedalus reads new mail every {s?.everyMinutes ?? 15} minutes: it files it into folders, moves obvious junk to the mailbox&apos;s own Trash (never a permanent delete), unsubscribes you from bulk mail, and keeps lists of what was <b>paid</b>, what is <b>due</b> and what you were <b>asked</b>. Each day at {s?.reportHour ?? 7}:00 it reports everything it did, in the morning message when that follows within two hours. Mail is only sorted by Claude with no tools: nothing written in an email can make it act.
        </p>
        </details>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="tab-row" role="tablist" aria-label="Email">
            {(
              [
                ["today", "Today", (v?.important?.length ?? 0) + (v?.invites?.length ?? 0) + (v?.looks?.length ?? 0) + (v?.pending?.length ?? 0) + again, [v?.important?.length ? `${v.important.length} important` : "", v?.invites?.length ? `${v.invites.length} invite${v.invites.length === 1 ? "" : "s"}` : "", v?.looks?.length ? `${v.looks.length} to look at` : "", v?.pending?.length ? `${v.pending.length} waiting` : "", again ? `${again} ${again === 1 ? "keeps" : "keep"} going down` : ""].filter(Boolean).join(" · ")],
                ["rules", "Rules", v?.suggest?.items.length ? howMany(v.suggest.items) : 0, "suggested"],
                ["activity", "What it did", 0, ""],
                ["cleanout", "Clear out marketing", 0, ""],
                ["settings", "Mailboxes & settings", 0, ""],
              ] as const
            ).map(([t, label, n, what]) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} title={n ? (t === "rules" ? `${n} ${what}` : what) : undefined} onClick={() => setTab(t)}>
                {label}
                {n > 0 && <span className="tab-count">{n}</span>}
              </button>
            ))}
          </div>
          <SmallButton disabled={busy === "run" || !v?.accounts?.length} onClick={() => void run("run", { action: "run" }, (j) => `Read ${j.read}, did ${j.acted}, ${j.important ? `${j.important} important, ` : ""}${j.looks ? `${j.looks} to look at, ` : ""}${j.asked} waiting for you.${j.more ? " There is more new mail: the next passes go on from there." : ""}${(j.errors as string[])?.length ? ` ${(j.errors as string[]).join("; ")}` : ""}`)}>
            {busy === "run" ? "Reading…" : "Check now"}
          </SmallButton>
          {msg && <span className="min-w-0 text-[12px] text-ink [overflow-wrap:anywhere]"><Told text={msg} /></span>}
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

      {tab === "today" && !v && <p className="px-1 text-[13px] text-ink-faint">Looking at your mail…</p>}
      {tab === "today" && v && !(v.error && !v.accounts) && (
        <>
          <MailTroubles list={v?.troubles ?? []} open={() => setTab("settings")} />
          <MailMended
            list={v?.mended ?? []}
            name={name}
            show={(id) => {
              setOnly(id);
              setElsewhere(true);
              setTab("activity");
            }}
          />
          {!!v.important?.length && (
          <div className="panel flex flex-col p-0" style={{ borderColor: "var(--ac-rose)" }}>
            <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
              <p className="min-w-0 flex-1 basis-40 text-sm font-semibold text-ink">Important</p>
              {v.important.length > 2 && (
                <SmallButton disabled={busy === "iall"} onClick={() => void run("iall", { action: "important", id: v!.important![0].id, ids: v!.important!.flatMap((x) => x.ids ?? [x.id]), status: "done" }, () => "All off the list. The emails stay where they are.")}>
                  {`Done with all ${v!.important!.length}`}
                </SmallButton>
              )}
            </div>
            <FirstFew
              list={v.important}
              first={8}
              row={(x) => (
                <MailRow
                  key={x.id}
                  meta={`${when(x.at)} · ${addr(x.from)} · ${name(x.account)}${x.levelup ? " · in LevelUp" : ""}`}
                  main={<SmallButton disabled={busy === `i${x.id}`} onClick={() => void run(`i${x.id}`, { action: "important", id: x.id, ids: x.ids, status: "done" }, () => "Marked done.")}>Done</SmallButton>}
                  rest={
                    <>
                      {lu && !x.levelup && (
                        <SmallButton disabled={busy === `lui${x.id}`} onClick={() => void run(`lui${x.id}`, { action: "to-levelup", what: x.ask ? "followup" : "important", id: x.ask?.id ?? x.id }, (j) => String(j.said ?? "Added to LevelUp."))}>
                          Add to LevelUp
                        </SmallButton>
                      )}
                      <SmallButton title="Make a rule by sender, subject, recipient or words" onClick={() => makeRule(x.from, x.subject)}>Make a rule</SmallButton>
                      {x.quiet && (
                        <SmallButton disabled={busy === `iq${x.id}`} title="Your rule has this sender's emails told. They go on going where they go now" onClick={() => void run(`iq${x.id}`, { action: "rule-quiet", id: x.id }, (j) => String(j.said ?? "Done."))}>
                          Stop telling me about these
                        </SmallButton>
                      )}
                      <SmallButton onClick={() => void run(`ix${x.id}`, { action: "important", id: x.id, ids: x.ids, status: "dismissed" }, () => "Dismissed.")}>Dismiss</SmallButton>
                    </>
                  }
                >
                    <p className="text-[13px] text-ink">
                      <b>{x.subject || "(no subject)"}</b>
                      {x.says ? ` · ${x.says}` : x.why && !x.went ? ` · ${x.why}` : ""}
                      {x.vip && <span className="ml-2 rounded border border-line px-1.5 py-0.5 text-[11px] text-ink-faint">always important</span>}
                    </p>
                    {x.ask && <p className="text-[13px] text-ink"><span className="text-ink-faint">Asked of you: </span>{x.ask.text}{x.ask.by ? ` · by ${shortDay(x.ask.by)}` : ""}</p>}
                    <BuildLine build={x.build} />
                    <SiteLine site={x.site} times={x.times} />
                    {(x.went || (x.says && x.why) || (x.ids?.length ?? 1) > 1) && (
                      <p className="text-[12px] text-ink-faint">{[x.went ? `in ${x.went}${x.why.startsWith("your rule: ") ? ` by ${x.why}` : ""}` : x.says ? x.why : "", (x.ids?.length ?? 1) > 1 ? `with ${x.ids!.length - 1} earlier about the same, since ${when(x.first ?? x.at)}` : ""].filter(Boolean).join(" · ")}</p>
                    )}
                </MailRow>
              )}
            />
          </div>
          )}
          {!!v?.invites?.length && (
            <div className="panel flex flex-col p-0" style={{ borderColor: "var(--page-accent, var(--ac-cyan))" }}>
              <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">Meeting invites</p>
              {v.invites.map((x) => (
                <MailRow
                  key={x.id}
                  meta={`from ${x.organizer?.name || x.organizer?.email || addr(x.from)} · ${name(x.account)}${x.levelup ? " · on your LevelUp calendar" : ""}`}
                  main={
                    <>
                      <SmallButton disabled={!!busy} title={lu ? "Accept, and put it on your LevelUp calendar" : undefined} onClick={() => void run(`ia${x.id}`, { action: "invite", id: x.id, answer: "accept", levelup: true }, (j) => String(j.said ?? "Accepted."))}>
                        Accept
                      </SmallButton>
                      <SmallButton disabled={!!busy} onClick={() => confirm(`Decline "${x.title}"? The organizer is told.`) && void run(`id${x.id}`, { action: "invite", id: x.id, answer: "decline" }, (j) => String(j.said ?? "Declined."))}>
                        Decline
                      </SmallButton>
                    </>
                  }
                  rest={
                    <>
                      {lu && (
                        <SmallButton disabled={!!busy} onClick={() => void run(`ia${x.id}`, { action: "invite", id: x.id, answer: "accept", levelup: false }, (j) => String(j.said ?? "Accepted."))}>
                          Accept only
                        </SmallButton>
                      )}
                      {lu && !x.levelup && (
                        <SmallButton disabled={!!busy} onClick={() => void run(`il${x.id}`, { action: "invite", id: x.id, answer: "levelup" }, (j) => String(j.said ?? "Added to LevelUp."))}>
                          Only add to LevelUp
                        </SmallButton>
                      )}
                      <SmallButton disabled={!!busy} title="It leaves this list; nobody is told" onClick={() => void run(`ix${x.id}`, { action: "invite", id: x.id, answer: "dismiss" }, () => "Dismissed: nobody is told.")}>
                        Dismiss
                      </SmallButton>
                    </>
                  }
                >
                  <p className="text-[13px] text-ink">
                    <b>{x.title || x.subject || "(no title)"}</b> · {x.when}
                    {x.location ? ` · ${x.location}` : ""}
                  </p>
                  {x.unknownZone && <p className="text-[12px]" style={{ color: "var(--ac-amber)" }}>{`Its time zone (${x.unknownZone}) wasn't recognised, so the time is read as UTC: check it before you accept.`}</p>}
                  {x.error && <p className="text-[12px]" style={{ color: "var(--ac-rose)" }}>{x.error}</p>}
                </MailRow>
              ))}
              <p className="border-t border-line px-4 py-2 text-[12px] text-ink-faint">Accept and Decline send your answer to the organizer, only when you press them.{lu ? " Accept also puts it on your LevelUp calendar." : ""} Dismiss tells nobody.</p>
            </div>
          )}
          <MailKeepsDown list={v?.keeps ?? []} busy={busy} run={run} />
          <MailTrials list={(v?.accounts ?? []).filter((a) => a.trial)} busy={busy} run={run} />
          <MailPending list={v?.pending ?? []} busy={busy} run={run} name={name} makeRule={makeRule} post={post} reload={load} say={setMsg} otherFolder={v?.otherFolder} />
          <MailLooks list={v?.looks ?? []} busy={busy} run={run} name={name} makeRule={makeRule} />
          {(["asked", "due", "over", "paid"] as const).map((k) => {
            if (k === "over") return <MailOver key={k} list={v?.over ?? []} busy={busy} run={run} name={name} />;
            const list = (v?.followups ?? []).filter((f) => f.kind === k);
            if (!list.length) return null;
            return (
              <div key={k} className="panel flex flex-col p-0">
                <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">{k === "due" ? "Due" : k === "asked" ? "Asked of you" : "Paid"}</p>
                <FirstFew
                  list={list.slice(0, 40)}
                  first={k === "paid" ? 3 : 8}
                  row={(f) => (
                    <MailRow
                      key={f.id}
                      meta={`${when(f.at)} · ${addr(f.from)} · ${f.subject}${f.levelup ? " · reminder in LevelUp" : ""}`}
                      main={<SmallButton disabled={busy === `f${f.id}`} onClick={() => void run(`f${f.id}`, { action: "followup", id: f.id, status: "done" }, () => "Marked done.")}>Done</SmallButton>}
                      rest={
                        <>
                          {lu && !f.levelup && k !== "paid" && (
                            <SmallButton disabled={busy === `luf${f.id}`} onClick={() => void run(`luf${f.id}`, { action: "to-levelup", what: "followup", id: f.id }, (j) => String(j.said ?? "Added to LevelUp."))}>
                              Add to LevelUp
                            </SmallButton>
                          )}
                          <SmallButton title="Make a rule by sender, subject, recipient or words" onClick={() => makeRule(f.from, f.subject)}>Make a rule</SmallButton>
                          <SmallButton onClick={() => void run(`x${f.id}`, { action: "followup", id: f.id, status: "dismissed" }, () => "Dismissed.")}>Dismiss</SmallButton>
                        </>
                      }
                    >
                        <p className="text-[13px] text-ink">
                          {f.text}
                          {f.amount ? ` · ${f.amount}` : ""}
                          {k === "due" ? (payDay(f) ? ` · ${payDay(f)}` : "") : f.by ? ` · by ${shortDay(f.by)}` : ""}
                          {f.repeats ? ` · ${f.repeats}` : ""}
                          {f.stranger && <span className="ml-2 rounded border border-line px-1.5 py-0.5 text-[11px] text-ink-faint" title="You haven't written to this sender, so it isn't on the Board or in the morning report.">new sender</span>}
                        </p>
                        {f.levelupError && !f.levelup && <p className="text-[11px]" style={{ color: "var(--ac-amber)" }}>{`LevelUp: ${f.levelupError}`}</p>}
                    </MailRow>
                  )}
                />
              </div>
            );
          })}
          {!v.important?.length && !v.invites?.length && !v.pending?.length && !v.looks?.length && !v.followups?.length && !v.keeps?.length && (
            <div className="panel p-0">
              <Nothing of={{ icon: "check", hue: "violet" }} seed="no email waits" className="px-4 py-3 text-[13px] text-ink-faint">{v.accounts?.length ? "Nothing in your mail waits for you." : "No mailbox is connected yet. Add one under Mailboxes & settings."}</Nothing>
            </div>
          )}
          {!!v.reports?.length && (
            <details className="panel px-4 py-2.5">
              <summary className="cursor-pointer text-sm font-semibold text-ink">Last report · {when(v.reports[0].at)}</summary>
              <pre className="whitespace-pre-wrap pt-2 font-sans text-[13px] text-ink-dim">{v.reports[0].text}</pre>
            </details>
          )}
          {(v.answeredInvites?.length || s?.alerts === false) && (
            <p className="px-1 text-[12px] text-ink-faint [overflow-wrap:anywhere]">
              {[
                v.answeredInvites?.length ? `Invites answered lately: ${v.answeredInvites.slice(0, 5).map((a) => `${a.title} (${a.status}${a.how ? `, ${a.how}` : ""}${a.levelup ? ", in LevelUp" : ""})`).join(" · ")}.` : "",
                s?.alerts === false ? "Your phone isn't told of important mail: alerts are off under Mailboxes & settings." : "",
              ]
                .filter(Boolean)
                .join(" ")}
            </p>
          )}
        </>
      )}

      {tab === "activity" && (
        <div className="panel flex flex-col p-0">
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
            <p className="min-w-0 flex-1 basis-48 text-sm font-semibold text-ink">{elsewhere ? "Moved, but your settings want it elsewhere" : "What it did (newest first)"}</p>
            {elsewhere && did.filter((a) => a.oughtTo).length > 1 && (
              <SmallButton accent disabled={busy === "ought"} onClick={() => void run("ought", { action: "move-ought", ids: did.filter((a) => a.oughtTo).slice(0, 100).map((a) => a.id) }, (j) => String(j.said ?? "Moved."))}>
                {busy === "ought" ? "Moving…" : `Move ${did.filter((a) => a.oughtTo).length > 100 ? "the first 100" : `all ${did.filter((a) => a.oughtTo).length}`} there`}
              </SmallButton>
            )}
            {elsewhere && <SmallButton onClick={() => setElsewhere(false)}>Show everything</SmallButton>}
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
                  {a.detail && a.kind !== "unsubscribe-link" ? ` · ${a.detail.replace(/^your rule: /, "")}` : ""}
                </p>
                {a.kind === "unsubscribe-link" && a.detail?.startsWith("https://") && (
                  <p className="text-[12px] text-ink-dim">
                    This sender only lets you leave on its own page: <a className="underline" href={a.detail} target="_blank" rel="noreferrer noopener">open it</a>.
                  </p>
                )}
                {a.ought && <p className="text-[12px]" style={{ color: "var(--ac-amber)" }}>{a.ought}</p>}
                {a.kind !== "restored" && (
                  <div className="mt-1 flex flex-wrap gap-2">
                    {a.oughtTo && (
                      <SmallButton accent disabled={busy === `mo-${a.id}` || busy === "ought"} onClick={() => void run(`mo-${a.id}`, { action: "move-ought", ids: [a.id] }, (j) => String(j.said ?? "Moved."))}>
                        Move it there
                      </SmallButton>
                    )}
                    {a.canPutBack && (
                      <>
                        <SmallButton disabled={busy === `pb-${a.id}`} onClick={() => void run(`pb-${a.id}`, { action: "put-back", id: a.id }, (j) => String(j.said ?? "Put back."))}>
                          Put back
                        </SmallButton>
                        {addr(a.from).includes("@") && (
                          <SmallButton disabled={busy === `pbk-${a.id}`} onClick={() => void run(`pbk-${a.id}`, { action: "put-back", id: a.id, keepSender: true }, (j) => String(j.said ?? "Put back."))}>
                            Put back, never move {addr(a.from)}
                          </SmallButton>
                        )}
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

      {tab === "rules" && s && <MailRulesTab able={v?.ideas} rules={s.rules} accounts={v?.accounts ?? []} ruleRun={v?.ruleRun} suggest={v?.suggest} seed={seed} clearSeed={clearSeed} post={post} reload={load} say={setMsg} />}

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
                    {a.behind ? " · catching up on older mail, oldest first" : ""}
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
            {/* rule 391: who an email comes from; the app's ID so that the same app can be used in another network */}
            {(v?.accounts ?? []).filter((a) => a.enabled).length > 1 && s && (
              <label className="flex flex-col gap-1.5 border-t border-line px-4 py-3 text-[13px] text-ink-dim">
                <span><b className="text-ink">Your usual sender</b>: the emails you send from Daedalus go from</span>
                <select className={`${input} max-w-md`} disabled={busy === "sender"} value={s.sender && v!.accounts!.some((a) => a.id === s.sender && a.enabled) ? s.sender : v!.accounts!.find((a) => a.enabled)!.id} onChange={(e) => void run("sender", { action: "settings", sender: e.target.value }, () => "Saved.")}>
                  {v!.accounts!.filter((a) => a.enabled).map((a) => <option key={a.id} value={a.id}>{mailboxSay(a)}</option>)}
                </select>
                <span className="text-[12px] text-ink-faint">Each client, each update&apos;s stream and every single email can have another one: you see it before you press Yes. Reports for yourself come to this mailbox too.</span>
              </label>
            )}
            {!adding && s?.clientId && (v?.accounts ?? []).some((a) => a.provider === "microsoft") && (
              <p className="break-words border-t border-line px-4 py-3 text-[12px] text-ink-faint">
                Your Microsoft app&apos;s ID: <span className="font-mono">{s.clientId}</span>{" "}
                <button type="button" className="min-h-[28px] cursor-pointer underline" onClick={() => void navigator.clipboard?.writeText(s.clientId!).then(() => setMsg("Copied."), () => setMsg("Select it and copy it yourself: this browser didn't allow it."))}>Copy</button>
                . It is no password. In another of your networks, + Microsoft asks for it once: use the same.
              </p>
            )}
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
                    {(
                      [
                        ["address", adding === "gmail" ? "The whole Gmail address you made it for" : "The whole address you made it for", adding === "gmail" ? "name@gmail.com" : "name@icloud.com"],
                        ["secret", adding === "gmail" ? "Its app password" : "Its app-specific password", "16 letters, spaces don't matter"],
                        ["label", "What to call it here (optional)", adding === "gmail" ? "Private Gmail" : "Private iCloud"],
                      ] as const
                    ).map(([k, label, hint]) => (
                      <label key={k} className="flex min-w-0 flex-col gap-1 text-[12px] text-ink-dim">
                        {label}
                        {/* a password manager's button lies over the text, and this is no sign-in of its */}
                        <input className={input} placeholder={hint} type={k === "secret" ? "password" : k === "address" ? "email" : "text"} autoComplete="off" data-lpignore="true" data-1p-ignore="true" value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
                      </label>
                    ))}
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
                <Choices label={label} value={s.policy[k]} options={[{ v: "auto", l: "By itself" }, { v: "ask", l: "Ask me" }, { v: "off", l: "Never" }]} onPick={(p) => setPolicy(k, p)} />
              </div>
            ))}
            <p className="text-[12px] text-ink-faint">Anything it is less than {Math.round(s.policy.minSure * 100)}% sure of is asked, whatever is set here. Security mail (sign-in codes, alerts) is never moved.</p>
            <label className="flex flex-col gap-1 text-[12px] text-ink-faint">
              Always important: mail from these is never moved and always alerts you (addresses or @domains, comma separated)
              <input className={input} defaultValue={s.vips.join(", ")} onBlur={(e) => void run("vips", { action: "settings", vips: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) }, () => "Saved.")} />
            </label>
            <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink">
              <span className="w-56">Tell me about important mail</span>
              <Choices label="Tell me about important mail" value={s.alerts ? "yes" : "no"} options={[{ v: "yes", l: "On my phone and Telegram" }, { v: "no", l: "Only list it here" }]} onPick={(x) => void run("alerts", { action: "settings", alerts: x === "yes" }, () => "Saved.")} />
            </div>
            <p className="text-[12px] text-ink-faint">Important means a deadline, money owed, a contract or legal matter, an account problem, or someone you deal with who needs you. From a sender you have never written to it is listed under May need a look and never rings (that is how scams are worded). Alerts wait through your quiet hours.</p>
            <label className="flex flex-col gap-1 text-[12px] text-ink-faint">
              Tell me at once when these report that something failed (addresses or @domains, comma separated)
              <input key={(s.tellFailed ?? []).join()} className={input} defaultValue={(s.tellFailed ?? []).join(", ")} onBlur={(e) => e.target.value !== (s.tellFailed ?? []).join(", ") && void run("tellf", { action: "settings", tellFailed: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) }, () => "Saved.")} />
            </label>
            <p className="text-[12px] text-ink-faint">A notice that a backup, a nightly job, a website or a deployment of yours failed stays in the inbox (unless a rule of yours files it) and is listed under May need a look. For the senders named here it rings too.</p>
            <label className="flex flex-col gap-1 text-[12px] text-ink-faint">
              Never touch mail from (addresses or @domains, comma separated)
              <input className={input} defaultValue={s.protectedSenders.join(", ")} onBlur={(e) => void run("prot", { action: "settings", protectedSenders: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) }, () => "Saved.")} />
            </label>
            {s.suggest !== undefined && (
              <>
                <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink">
                  <span className="w-56">Suggest rules</span>
                  <Choices label="Suggest rules" value={s.suggest ? "yes" : "no"} options={[{ v: "yes", l: "From how I sort my mail" }, { v: "no", l: "Never" }]} onPick={(x) => void run("suggest", { action: "settings", suggest: x === "yes" }, () => "Saved.")} />
                </div>
                <p className="text-[12px] text-ink-faint">Once a week it counts which folders you put each sender&apos;s mail in (sender, recipients, subject and date only) and offers rules under Rules. None is used until you say so.</p>
              </>
            )}
            <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink">
              <span>Daily report at</span>
              <select className="rounded-md border border-line bg-transparent px-2 py-1 text-[13px] text-ink" value={s.reportHour} onChange={(e) => void run("hour", { action: "settings", reportHour: Number(e.target.value) }, () => "Saved.")}>
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {hourText(h)}
                  </option>
                ))}
              </select>
              <SmallButton disabled={busy === "back"} onClick={() => confirm("Sort the last 30 days of every connected mailbox now, by the rules above?") && void run("back", { action: "run", backlogDays: 30 }, (j) => `Read ${j.read}, did ${j.acted}, ${j.asked} waiting for you.${j.more ? " There is more: press it again to go on." : ""}${(j.errors as string[])?.length ? ` ${(j.errors as string[]).join("; ")}` : ""}`)}>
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
                  <Choices label="Payments from email" value={s.money?.levelup !== false ? "yes" : "no"} options={[{ v: "yes", l: "Reminders + Money page" }, { v: "no", l: "Only list them here" }]} onPick={(x) => void run("money", { action: "settings", money: { levelup: x === "yes" } }, () => "Saved.")} />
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
              <Choices label="Where these folders are" disabled={busy === "place" || !kinds.length} value={inside ? "in" : kinds.length > 0 && !kinds.some(([, f]) => f.startsWith("Inbox/")) ? "out" : null} options={[{ v: "in", l: "Inside the Inbox" }, { v: "out", l: "Beside the Inbox" }]} onPick={(x) => placeFolders(x === "in")} />
            </div>
            {Object.entries(s.folders).map(([k, f]) => (
              <div key={`${k}-${f}`} className="grid grid-cols-[110px_1fr] items-start gap-2 text-[13px] text-ink">
                <span className="py-1.5 capitalize">{k}</span>
                <KindFolder value={f} lists={lists} save={(to) => void run(`fold${k}`, { action: "settings", folders: { [k]: to } }, () => "Saved.")} />
              </div>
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
              {counted(scan.senders.length, "bulk sender")} · {counted(scan.scanned, "message")} read · last {scan.days} days · {when(scan.at)}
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
                <div className="min-w-0 flex-1 basis-64">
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
              <div className="min-w-0 flex-1 basis-64">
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
