"use client";

import { useState } from "react";
import { groupPending, type PendingGroup } from "@/lib/mailRules";
import { spanWords } from "@/lib/mailMatterRules";
import Nothing from "../ui/Nothing";
import FolderPicker, { useMailFolders, type FolderLists } from "./FolderPicker";
import { SmallButton } from "./SessionPanel";

/** The Email page's Today lists of rule 244: mailboxes that aren't read, mail that may need a look, questions in groups. */

export type MailTroubleRow = { id: string; label: string; since: number; error: string; signIn: boolean };
export type Look = { id: string; at: number; account: string; from: string; subject: string; kind: "failed" | "unknown" | "unsorted"; why: string };
export type Pending = { id: string; at: number; account: string; from: string; subject: string; action: { kind: string; folder?: string; why: string }; trial?: boolean };
type Run = (key: string, body: unknown, done?: (j: Record<string, unknown>) => string) => Promise<Record<string, unknown> | undefined>;
interface Common {
  busy: string | null;
  run: Run;
  name: (id: string) => string;
  makeRule: (from: string, subject: string, folder?: string) => void;
}

const when = (t: number) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const addr = (from: string) => (/<([^>]+)>/.exec(from)?.[1] ?? from).trim() || "sender not known";
/** "Always" and "Never" need somebody to say it about (rule 330) */
const named = (from: string) => addr(from).includes("@");
const said = (j: Record<string, unknown>) => String(j.said ?? "Done.");
const emails = (n: number) => `${n} email${n === 1 ? "" : "s"}`;

export function MailTroubles({ list, open }: { list: MailTroubleRow[]; open: () => void }) {
  return (
    <>
      {list.map((t) => (
        <div key={t.id} className="panel flex flex-wrap items-center gap-2 p-4" style={{ borderColor: "var(--ac-rose)" }}>
          <p className="min-w-0 flex-1 basis-64 text-[13px] text-ink-dim">
            <b className="text-ink">{t.label} isn&apos;t being read.</b>{" "}
            {t.signIn ? "Its sign-in ended, so new mail there isn't sorted or watched. Nothing is lost: once you sign in again it carries on from where it stopped." : "It is tried again every few minutes and carries on from where it stopped."}{" "}
            <span className="text-ink-faint">{`Since ${when(t.since)}: ${t.error}`}</span>
          </p>
          <SmallButton onClick={open}>{t.signIn ? "Sign in again" : "Open its settings"}</SmallButton>
        </div>
      ))}
    </>
  );
}

export type Mended = { account: string; at: number; named: number; ruled: number; found: number; ought: number };
/** Rule 330: what was put right in a mailbox whose senders couldn't be read. It goes away by itself after three days. */
export function MailMended({ list, name, show }: { list: Mended[]; name: (id: string) => string; show: (account: string) => void }) {
  return (
    <>
      {list.map((m) => (
        <div key={m.account} className="panel flex flex-wrap items-center gap-2 p-4" style={{ borderColor: m.ought ? "var(--ac-amber)" : "var(--ac-lime)" }}>
          <p className="min-w-0 flex-1 basis-64 text-[13px] text-ink-dim">
            <b className="text-ink">{`The senders in ${name(m.account)} can be read again.`}</b>{" "}
            {[
              `Until ${when(m.at)} Daedalus couldn't see who an email there was from, so your rules, your lists of senders and meeting invites didn't count for it.`,
              m.named ? `${emails(m.named)} on these lists ${m.named === 1 ? "has its" : "have their"} sender and subject back.` : "",
              m.ruled ? `Your own rules have now been used on ${emails(m.ruled)} in the inbox.` : "",
              m.found ? `${emails(m.found)} you want to hear of or answer ${m.found === 1 ? "was" : "were"} found.` : "",
              m.ought ? `${emails(m.ought)} moved before then ${m.ought === 1 ? "belongs" : "belong"} somewhere else by your own settings.` : "",
            ]
              .filter(Boolean)
              .join(" ")}
          </p>
          {m.ought > 0 && <SmallButton onClick={() => show(m.account)}>{m.ought === 1 ? "Show that one" : `Show those ${m.ought}`}</SmallButton>}
        </div>
      ))}
    </>
  );
}

/** Mailboxes on trial, in one box however many: what the questions below it are, and the way out per mailbox. */
export function MailTrials({ list, busy, run }: Pick<Common, "busy" | "run"> & { list: { id: string; label: string }[] }) {
  if (!list.length) return null;
  const one = list.length === 1;
  const names = one ? list[0].label : `${list.slice(0, -1).map((a) => a.label).join(", ")} and ${list[list.length - 1].label}`;
  return (
    <div className="panel flex flex-col gap-3 p-4" style={{ borderColor: "var(--ac-amber)" }}>
      <p className="text-[13px] text-ink-dim">
        <b className="text-ink">{`${names} ${one ? "is" : "are"} on trial.`}</b>
        {` Everything it would do there by itself (filing, junk to Trash) waits below for your Yes or No first. When its choices look right, let it act on its own: you can still put back anything it moves.`}
      </p>
      <div className="flex flex-wrap gap-2">
        {list.map((a) => (
          <SmallButton key={a.id} disabled={busy === `trust-${a.id}`} onClick={() => void run(`trust-${a.id}`, { action: "trust", id: a.id }, said)}>
            {one ? "Let it act on its own" : `Let it act on its own in ${a.label}`}
          </SmallButton>
        ))}
      </div>
    </div>
  );
}

const LOOK = {
  failed: { label: "Something failed", color: "var(--ac-amber)" },
  unknown: { label: "New sender", color: undefined },
  unsorted: { label: "Not sorted", color: undefined },
} as const;

export function MailLooks({ list, busy, run, name, makeRule }: Common & { list: Look[] }) {
  if (!list.length) return null;
  return (
    <div className="panel flex flex-col p-0" style={{ borderColor: "var(--ac-amber)" }}>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <p className="min-w-0 flex-1 basis-64 text-sm font-semibold text-ink">May need a look</p>
        {list.length > 2 && (
          <SmallButton disabled={busy === "looks"} onClick={() => void run("looks", { action: "look-done", ids: list.map((x) => x.id) }, () => "All off the list. The emails stay in your inbox.")}>
            {`Done with all ${list.length}`}
          </SmallButton>
        )}
      </div>
      {list.map((x) => (
        <div key={x.id} className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5 last:border-b-0">
          <div className="min-w-0 flex-1 basis-64">
            <p className="text-[13px] text-ink">
              <span className="mr-2 rounded border border-line px-1.5 py-0.5 text-[11px]" style={{ color: LOOK[x.kind].color ?? "var(--color-ink-faint)" }}>{LOOK[x.kind].label}</span>
              <b>{x.subject || "(no subject)"}</b>
              {x.why ? ` · ${x.why}` : ""}
            </p>
            <p className="truncate font-mono text-[11px] text-ink-faint">
              {when(x.at)} · {addr(x.from)} · {name(x.account)}
            </p>
            {x.kind === "unknown" && <p className="text-[12px] text-ink-faint">It says it is important, but you have never written to this sender: check the address before you act on it.</p>}
            {x.kind === "unsorted" && !x.why && <p className="text-[12px] text-ink-faint">Claude gave no answer for this one, so it stayed where it is.</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <SmallButton disabled={busy === `l${x.id}`} onClick={() => void run(`l${x.id}`, { action: "look-done", ids: [x.id] }, said)}>Done</SmallButton>
            {x.kind === "failed" && named(x.from) && (
              <SmallButton disabled={busy === `lt${x.id}`} title={`Phone and Telegram, as soon as ${addr(x.from)} reports a failure again`} onClick={() => void run(`lt${x.id}`, { action: "look-tell", id: x.id }, said)}>
                Tell me next time
              </SmallButton>
            )}
            <SmallButton title="Make a rule by sender, subject, recipient or words" onClick={() => makeRule(x.from, x.subject)}>
              Make a rule
            </SmallButton>
          </div>
        </div>
      ))}
      <p className="border-t border-line px-4 py-2 text-[12px] text-ink-faint">These stay in your inbox and never ring. An email you move or delete leaves this list by itself.</p>
    </div>
  );
}

export type OverRow = { id: string; at: number; account: string; from: string; subject: string; overAt: number; says: string };
/** Rule 334: what a later email settled. Nothing to do here; each leaves after three days. */
export function MailOver({ list, busy, run, name }: Omit<Common, "makeRule"> & { list: OverRow[] }) {
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  const shown = all ? list : list.slice(0, 3);
  return (
    <div className="panel flex flex-col p-0">
      <div className="border-b border-line px-4 py-2.5">
        <p className="text-sm font-semibold text-ink">Over by itself</p>
        <p className="text-[12px] text-ink-faint">A later email said so, so these left your lists. Each goes from here after three days.</p>
      </div>
      {shown.map((x) => (
        <div key={x.id} className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5 last:border-b-0">
          <div className="min-w-0 flex-1 basis-64">
            <p className="text-[13px] text-ink-dim">
              <span aria-hidden="true" style={{ color: "var(--ac-lime)" }}>✓ </span>
              <b className="text-ink">{x.subject || "(no subject)"}</b>
              {x.says ? ` · ${x.says}` : ""}
            </p>
            <p className="truncate font-mono text-[11px] text-ink-faint">
              {`${when(x.overAt)}, after ${spanWords(x.overAt - x.at)} · ${addr(x.from)} · ${name(x.account)}`}
            </p>
          </div>
          <SmallButton disabled={busy === `no${x.id}`} title="Back on its list, until you press Done" onClick={() => void run(`no${x.id}`, { action: "not-over", id: x.id }, said)}>
            Open it again
          </SmallButton>
        </div>
      ))}
      {list.length > 3 && (
        <button type="button" className="px-4 py-2 text-left text-[12px] text-ink-faint underline" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show the other ${list.length - 3}`}
        </button>
      )}
    </div>
  );
}

const what = (a: { kind: string; folder?: string }) => (a.kind === "unsubscribe" ? "Unsubscribe" : a.kind === "trash" ? "Move to Trash" : `File in ${a.folder}`);

/** "Another folder…": yes, but not where it was suggested (rule 253) */
function Elsewhere(p: { count: number; account: string; lists: FolderLists; sender?: string; busy: boolean; go: (folder: string, always: boolean) => void; close: () => void }) {
  const [folder, setFolder] = useState("");
  const [always, setAlways] = useState(false);
  return (
    <div className="flex flex-col gap-2 px-4 pb-3">
      <FolderPicker value={folder} onChange={setFolder} place="any" accounts={[p.account]} lists={p.lists} placeholder="pick a folder, or type a new one" startOpen />
      {p.sender && (
        <label className="flex items-center gap-2 text-[12px] text-ink-dim">
          <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} /> {`From now on, put all mail from ${p.sender} there without asking`}
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <SmallButton accent disabled={p.busy || !folder.trim()} onClick={() => p.go(folder.trim(), always)}>{p.count > 1 ? `Move all ${p.count} there` : "Move it there"}</SmallButton>
        <SmallButton onClick={p.close}>Cancel</SmallButton>
      </div>
    </div>
  );
}

export function MailPending({ list, busy, run, name, makeRule, post, reload, say, otherFolder }: Common & { /** the machine that reads the mail can file it elsewhere */ otherFolder?: boolean; list: Pending[]; post: (body: unknown) => Promise<Record<string, unknown>>; reload: () => void; say: (s: string) => void }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [doing, setDoing] = useState<string | null>(null);
  /** the question (or group of them) a folder is being picked for */
  const [moving, setMoving] = useState<string | null>(null);
  const lists = useMailFolders(post, moving !== null);
  const { groups, single } = groupPending(list);

  /** one answer for many: 25 at a time, so a big group shows how far it is */
  const answer = async (key: string, items: Pending[], yes: boolean, folder?: string) => {
    let done = 0, gone = 0, failed = 0, last = "";
    try {
      for (let i = 0; i < items.length; i += 25) {
        setDoing(`${key}|${i} of ${items.length}`);
        const j = await post({ action: "decide-many", ids: items.slice(i, i + 25).map((p) => p.id), yes, ...(folder ? { folder } : {}) });
        done += Number(j.done ?? 0);
        gone += Number(j.gone ?? 0);
        failed += Number(j.failed ?? 0);
        if (Number(j.failed ?? 0)) last = String(j.said ?? "");
      }
      say(!yes ? `Left ${emails(done)} in the inbox.` : `${folder ? `${emails(done)} moved to ${folder}.` : `${emails(done)} done.`}${gone ? ` ${emails(gone)} you had already moved or deleted.` : ""}${failed ? ` ${failed} still wait: ${last}` : ""}`);
    } catch (e) {
      say(`${done ? `${emails(done)} done, then: ` : ""}${(e as Error).message}`);
    } finally {
      setDoing(null);
      reload();
    }
  };
  const working = (key: string) => (doing?.startsWith(`${key}|`) ? doing.slice(key.length + 1) : null);

  const one = (p: Pending) => (
    <div key={p.id} className="border-b border-line last:border-b-0">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
        <div className="min-w-0 flex-1 basis-64">
          <p className="truncate text-[13px] text-ink">
            <b>{what(p.action)}</b> · {p.subject || "(no subject)"}
          </p>
          <p className="truncate font-mono text-[11px] text-ink-faint">
            {addr(p.from)} · {name(p.account)} · {p.action.why}
            {p.trial ? " · trial: it would have done this by itself" : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <SmallButton disabled={busy === p.id} title="Do it for this email only" onClick={() => void run(p.id, { action: "decide", id: p.id, yes: true }, said)}>
            Yes
          </SmallButton>
          {named(p.from) && (
            <SmallButton disabled={busy === `a${p.id}`} title={`Do it now, and from now on do the same with mail from ${addr(p.from)} without asking`} onClick={() => void run(`a${p.id}`, { action: "decide", id: p.id, yes: true, remember: "always" }, said)}>
              Always
            </SmallButton>
          )}
          <SmallButton onClick={() => void run(`n${p.id}`, { action: "decide", id: p.id, yes: false }, () => "Left as it is.")}>No</SmallButton>
          {otherFolder && p.action.kind !== "unsubscribe" && <SmallButton title="Move it to a folder you pick" onClick={() => setMoving(moving === p.id ? null : p.id)}>Another folder…</SmallButton>}
          <SmallButton title="Make a rule by sender, subject, recipient or words" onClick={() => makeRule(p.from, p.subject, p.action.folder)}>
            Make a rule
          </SmallButton>
          {named(p.from) && (
            <SmallButton title={`Leave mail from ${addr(p.from)} alone from now on, and stop asking`} onClick={() => void run(`nv${p.id}`, { action: "decide", id: p.id, yes: false, remember: "never" }, said)}>
              Never
            </SmallButton>
          )}
        </div>
      </div>
      {moving === p.id && (
        <Elsewhere
          count={1}
          account={p.account}
          lists={lists}
          sender={named(p.from) ? addr(p.from) : undefined}
          busy={busy === `o${p.id}`}
          go={(folder, always) => void run(`o${p.id}`, { action: "decide", id: p.id, yes: true, folder, ...(always ? { remember: "always" } : {}) }, (j) => (setMoving(null), said(j)))}
          close={() => setMoving(null)}
        />
      )}
    </div>
  );

  const group = (g: PendingGroup<Pending>) => {
    const shown = open.has(g.key);
    const senders = [...new Set(g.items.map((p) => addr(p.from)))];
    const now = working(g.key);
    return (
      <div key={g.key} className="border-b border-line last:border-b-0">
        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
          <div className="min-w-0 flex-1 basis-64">
            <p className="text-[13px] text-ink">
              <b>{what({ kind: g.kind, folder: g.folder })}</b> · {emails(g.items.length)}
            </p>
            <p className="truncate font-mono text-[11px] text-ink-faint">
              {name(g.account)} · {senders.slice(0, 3).join(", ")}
              {senders.length > 3 ? ` and ${senders.length - 3} more` : ""}
            </p>
          </div>
          {now ? (
            <span className="font-mono text-[11px] text-ink-faint">{now}</span>
          ) : (
            <div className="flex flex-wrap gap-2">
              <SmallButton disabled={!!doing} onClick={() => void answer(g.key, g.items, true)}>{`Yes to all ${g.items.length}`}</SmallButton>
              <SmallButton disabled={!!doing} onClick={() => void answer(g.key, g.items, false)}>No to all</SmallButton>
              {otherFolder && g.kind !== "unsubscribe" && <SmallButton disabled={!!doing} title="Move them to a folder you pick" onClick={() => setMoving(moving === g.key ? null : g.key)}>Another folder…</SmallButton>}
              <SmallButton
                onClick={() => {
                  const n = new Set(open);
                  if (shown) n.delete(g.key);
                  else n.add(g.key);
                  setOpen(n);
                }}
              >
                {shown ? "Hide them" : "Show them"}
              </SmallButton>
            </div>
          )}
        </div>
        {moving === g.key && !now && <Elsewhere count={g.items.length} account={g.account} lists={lists} busy={!!doing} go={(folder) => (setMoving(null), void answer(g.key, g.items, true, folder))} close={() => setMoving(null)} />}
        {shown && <div className="border-t border-line pl-3">{g.items.map(one)}</div>}
      </div>
    );
  };

  return (
    <div className="panel flex flex-col p-0">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <p className="min-w-0 flex-1 basis-40 text-sm font-semibold text-ink">{`Waiting for your OK${list.length ? ` · ${list.length}` : ""}`}</p>
        {list.length > 1 &&
          (working("all") ? (
            <span className="font-mono text-[11px] text-ink-faint">{working("all")}</span>
          ) : (
            <SmallButton disabled={!!doing} onClick={() => confirm(`Say Yes to all ${list.length} of these?`) && void answer("all", list, true)}>
              {`Yes to all ${list.length}`}
            </SmallButton>
          ))}
      </div>
      {!list.length ? (
        <Nothing of={{ icon: "check", hue: "violet" }} seed="no email waits" className="px-4 py-3 text-[13px] text-ink-faint">Nothing waits for you.</Nothing>
      ) : (
        <>
          {groups.map(group)}
          {single.map(one)}
        </>
      )}
    </div>
  );
}
