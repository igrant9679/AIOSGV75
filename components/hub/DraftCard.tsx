"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ACCENTS } from "@/lib/accents";
import { readAnswer } from "@/lib/apiAnswer";
import type { BoardAction, BoardItem } from "@/lib/board";
import { DECLINE_CHOICES, yesBody, yesProblem, type DraftCall, type DraftView } from "@/lib/draftRules";
import { cleanSay, hasChip, SAY_CHIPS, SAY_MAX, withChip, wordDiff } from "@/lib/draftRewriteRules";
import { glyphOf } from "@/lib/glyphRules";
import { textToHtml } from "@/lib/teamsUpdatesRules";
import { Btn, Card, post } from "../InboxParts";
import Glyph from "../ui/Glyph";
import { SnoozeButton } from "./SnoozeButton";
import { shownBox } from "@/lib/senderRules";
import FromPick from "./FromPick";
import { ago } from "./common";
import RemoveButton from "../ui/RemoveButton";

/**
 * Rule 247: a card for words drafted to go out in the owner's name (an update, a client's update, a meeting follow-up,
 * a watcher's email, a note after an incident). Closed, it says what it is; opened, it shows every word and who it goes
 * to, with Yes, Change it and No under them. The Yes names the text it was given for (a hash, or the text itself), so
 * words changed meanwhile are shown again instead of being sent. "Change it" takes what should change in the owner's own
 * words and has it written again (rule 255), or opens the text itself.
 */
type Answer = { draft?: DraftView; gone?: string; newer?: string; unknown?: boolean; error?: string };
type Msg = { text: string; bad?: boolean };

const field = "w-full rounded-xl border border-line bg-transparent px-3 py-2 text-[16px] text-ink outline-none focus:border-[var(--page-accent)]";
const words = "break-words text-[14px] leading-relaxed text-ink [&_b]:font-semibold [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-1.5 [&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-6";
/** a Yes can't be pressed in the first moment after the text appears: a tap meant for what was there before would send it */
const READ_MS = 900;
const dayOf = (t: number) => new Date(t).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

export function DraftCard({ id, item, startOpen, canAct, onDone, onClose, onOpen }: { id: string; item?: BoardItem; startOpen?: boolean; canAct: boolean; onDone: (msg: Msg) => void; onClose?: () => void; /** it is being read: keep it on the page */ onOpen?: (open: boolean) => void }) {
  const [ref, setRef] = useState(id);
  const [open, show] = useState(!!startOpen);
  const setOpen = (v: boolean) => {
    show(v);
    onOpen?.(v);
  };
  const [a, setA] = useState<Answer | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [ready, setReady] = useState(false);
  const [covers, setCovers] = useState(false);
  const [editing, setEditing] = useState<{ subject: string; text: string } | null>(null);
  /** what should change, being typed (null: not changing it in words) */
  const [say, setSay] = useState<string | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  /** the mailbox picked here (none: the one the draft names) */
  const [from, setFrom] = useState<string | undefined>();
  const [no, setNo] = useState(false);

  const load = useCallback(async () => {
    const r = (await readAnswer(fetch(`/api/agent-waiting?draft=${encodeURIComponent(ref)}`), "this draft")) as Answer;
    setA(!r.draft && !r.gone && !r.error ? { error: "This machine runs an older version of Daedalus: open the draft on its own page." } : r);
  }, [ref]);
  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const d = a?.draft;
  const text = d?.text;
  const going = d?.rewrite?.going;
  // it is written on another machine: ask how it goes until the new words are here
  useEffect(() => {
    if (!open || !going) return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [open, going, load]);
  useEffect(() => {
    setReady(false);
    if (text === undefined || editing || say !== null || going) return;
    const t = setTimeout(() => setReady(true), READ_MS);
    return () => clearTimeout(t);
  }, [text, editing, say, going]);

  /** Make a call; what went wrong is said here and the draft is read again (it may have changed, or gone). */
  const call = async (key: string, c: DraftCall, extra: Record<string, unknown> = {}): Promise<string | null> => {
    setBusy(key);
    setMsg(null);
    const r = await post(c.path, { ...c.body, ...extra });
    if (r.error) {
      setMsg({ text: r.error, bad: true });
      await load();
    }
    setBusy(null);
    return r.error ? null : (r.said ?? "Done.");
  };
  const settle = async (key: string, c: DraftCall, extra?: Record<string, unknown>) => {
    const said = await call(key, c, extra);
    if (said) onDone({ text: said });
  };
  const act = async (x: BoardAction) => {
    setBusy(x.label);
    const r = await post(x.path, x.body, x.method);
    setBusy(null);
    onDone(r.error ? { text: `${x.label}: ${r.error}`, bad: true } : { text: r.warning ?? r.said ?? x.said ?? `${x.label}: done.`, bad: Boolean(r.warning) });
  };

  const typed = address ?? d?.address;
  const problem = d ? yesProblem(d, typed) : null;
  const can = canAct && busy === null;

  return (
    <Card tone="amber">
      <div className="flex items-center gap-2 text-[11px]">
        <Glyph of={item ? glyphOf(item) : { icon: "megaphone", hue: "indigo" }} />
        <span className="rounded-md px-1.5 py-0.5 font-medium" style={{ background: ACCENTS.amber.soft, color: ACCENTS.amber.base }}>{item?.kindLabel ?? "For your Yes"}</span>
        <span className="flex-1" />
        {(item?.at ?? d?.at) ? <span className="shrink-0 text-ink-faint">{ago(item?.at ?? d!.at)}</span> : null}
        {open && <button type="button" className="min-h-[28px] cursor-pointer px-1 text-ink-faint underline" onClick={() => (onClose ? onClose() : setOpen(false))}>Close</button>}
      </div>
      <p className="mt-2 break-words text-[15px] font-medium leading-snug text-ink">{item?.title ?? d?.title ?? "A draft"}</p>
      {!open && item?.detail && <p className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink-dim">{item.detail}</p>}

      {!open && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Btn kind="primary" disabled={busy !== null} onClick={() => setOpen(true)}>Read and answer</Btn>
          {(item?.actions ?? []).map((x) => (
            <Btn key={x.label} small disabled={!can} onClick={() => void act(x)}>{busy === x.label ? "…" : x.label}</Btn>
          ))}
          {item && <SnoozeButton item={item} disabled={!can} onDone={onDone} />}
        </div>
      )}

      {open && !a && <p className="mt-3 text-[13px] text-ink-faint">Getting the draft…</p>}
      {open && a?.error && (
        <div className="mt-3 flex flex-col gap-2">
          <p className="text-[13px]" style={{ color: ACCENTS.rose.base }}>{a.error}</p>
          <div><Btn small onClick={() => { setA(null); void load(); }}>Try again</Btn></div>
        </div>
      )}
      {open && a?.gone && (
        <div className="mt-3 flex flex-col gap-2">
          {msg && <p className="text-[13px]" style={{ color: msg.bad ? ACCENTS.rose.base : ACCENTS.lime.base }}>{msg.text}</p>}
          <p className="text-[14px] text-ink-dim">{a.gone}</p>
          {(editing || !!say?.trim()) && (
            <label className="flex flex-col gap-1 text-[12px] text-ink-dim">What you typed is still here, to copy
              <textarea readOnly className={`${field} min-h-40 resize-y`} value={editing ? editing.text : say!} />
            </label>
          )}
          {a.unknown && <p className="front-only text-[12px] text-ink-faint">If its alert came from another network, pick that network at the top left first.</p>}
          <div className="flex flex-wrap gap-2">
            {a.newer && <Btn kind="primary" onClick={() => { setA(null); setMsg(null); setEditing(null); setSay(null); setRef(a.newer!); }}>Show the newer one</Btn>}
            <Btn onClick={() => (onClose ? onClose() : onDone({ text: "" }))}>OK</Btn>
          </div>
        </div>
      )}

      {open && d && (
        <div className="mt-2 flex flex-col gap-3">
          <p className="break-words text-[13px] text-ink-dim">To <span className="font-medium text-ink">{d.address !== undefined && d.address && address === null ? d.address : d.to}</span></p>
          <FromPick from={d.from} id={from} onPick={setFrom} disabled={!can} />
          {d.asked && <p className="break-words text-[13px] text-ink-dim">You asked: {d.asked}</p>}
          {d.covers && d.covers.count > 0 && (
            <div className="text-[13px] text-ink-dim">
              <button type="button" className="min-h-[28px] cursor-pointer text-left underline" aria-expanded={covers} onClick={() => setCovers(!covers)}>
                {`${covers ? "Hide" : "Show"} the ${d.covers.count === 1 ? "change" : `${d.covers.count} changes`} it covers, since ${dayOf(d.covers.since)}`}
              </button>
              {covers && (
                <ul className="mt-1 max-h-56 list-disc overflow-auto rounded-xl border border-line py-2 pr-3 pl-7 text-[12px] leading-relaxed">
                  {d.covers.titles.map((t, i) => <li key={i} className="break-words">{t}</li>)}
                  {d.covers.count > d.covers.titles.length && <li>{`and ${d.covers.count - d.covers.titles.length} more`}</li>}
                  {!!d.covers.docs?.length && <li>{`and from ${d.covers.docs.join(", ")}`}</li>}
                </ul>
              )}
            </div>
          )}

          {editing ? (
            <div className="flex flex-col gap-2">
              {d.subject !== undefined && <label className="flex flex-col gap-1 text-[12px] text-ink-dim">Subject<input className={field} value={editing.subject} onChange={(e) => setEditing({ ...editing, subject: e.target.value })} /></label>}
              <textarea aria-label="The text" className={`${field} min-h-72 resize-y`} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} />
              {d.form === "post" && <p className="text-[12px] text-ink-faint">A blank line ends a paragraph, &quot;- &quot; starts a bullet, **two stars** make bold.</p>}
              <div className="flex flex-wrap gap-2">
                <Btn kind="primary" disabled={!can || !editing.text.trim()} onClick={() => void call("edit", d.edit!, { text: editing.text, ...(d.subject !== undefined ? { subject: editing.subject } : {}) }).then(async (said) => { if (!said) return; await load(); setEditing(null); setMsg({ text: said }); })}>{busy === "edit" ? "Saving…" : "Save"}</Btn>
                <Btn disabled={busy !== null} onClick={() => setEditing(null)}>Leave it as it was</Btn>
              </div>
            </div>
          ) : (
            <div className={`rounded-xl border border-line px-4 py-3 ${going ? "opacity-50" : ""}`}>
              <p className="mb-1 text-[11px] text-ink-faint">{going ? "As it was" : d.looks}</p>
              {d.subject !== undefined && <p className="mb-2 break-words border-b border-line pb-2 text-[14px] text-ink"><span className="text-ink-faint">Subject: </span><b className="font-semibold">{d.subject || "none yet"}</b></p>}
              {/* our own HTML, made here from the plain text: textToHtml escapes every character before it adds bold and lists */}
              {d.form === "post" ? <div className={words} dangerouslySetInnerHTML={{ __html: textToHtml(d.sent ?? d.text) }} /> : <p className={`${words} whitespace-pre-wrap`}>{d.sent ?? d.text}</p>}
            </div>
          )}
          {d.note && !msg?.bad && <p className="break-words text-[12px] text-ink-faint">{d.note}</p>}
          {going && <p role="status" className="break-words text-[13px] text-ink">{`Writing it again: \u201c${going.say}\u201d. Usually under a minute. You can close this: the new words will be here.`}</p>}
          {!going && !editing && d.rewrite?.failed && <p className="break-words text-[13px]" style={{ color: ACCENTS.rose.base }}>{`Not changed (\u201c${d.rewrite.failed.say}\u201d): ${d.rewrite.failed.why}`}</p>}
          {!going && !editing && d.rewrite?.done && <Rewrote v={d} busy={!can} onBack={() => void call("undo", REWRITE, { action: "rewrite-undo", draft: d.ref }).then(async (said) => { if (said) { await load(); setMsg({ text: said }); } })} />}
          {!!d.wishes?.length && !going && !editing && <Wishes list={d.wishes} label={d.wish?.label} busy={!can} onRemove={(id) => void call("wish", REWRITE, { action: "wish-remove", id }).then(async (said) => { if (said) { await load(); setMsg({ text: said }); } })} />}

          {!!d.people?.length && d.tick && (
            <div className="flex flex-col gap-1 text-[13px] text-ink-dim">
              <p className="text-[12px] text-ink-faint">{d.emailOnly ? "Email it to" : "Also email it to"}</p>
              {d.people.map((p) => (
                <label key={p.address} className="flex min-h-[32px] items-center gap-2 break-all">
                  <input type="checkbox" disabled={!can} checked={p.on} onChange={(e) => void call("tick", d.tick!, { to: d.people!.filter((x) => (x.address === p.address ? e.target.checked : x.on)).map((x) => x.address) }).then((said) => (said ? load() : undefined))} />
                  {p.name ? `${p.name} (${p.address})` : p.address}
                </label>
              ))}
            </div>
          )}
          {d.address !== undefined && (d.address === "" || address !== null ? (
            <label className="flex flex-col gap-1 text-[12px] text-ink-dim">Who it goes to (an email address; several: a comma between)
              <input className={field} type="text" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={typed ?? ""} onChange={(e) => setAddress(e.target.value)} />
            </label>
          ) : (
            <button type="button" className="min-h-[28px] cursor-pointer self-start text-[12px] text-ink-dim underline" onClick={() => setAddress(d.address!)}>Send it to someone else</button>
          ))}

          {msg && <p className="break-words text-[13px]" style={{ color: msg.bad ? ACCENTS.rose.base : ACCENTS.lime.base }}>{msg.text}</p>}
          {say !== null && !editing && !going && (
            <SayChange v={d} say={say} setSay={setSay} busy={busy} can={can}
              onSay={(always) => void call("say", REWRITE, { action: "rewrite", draft: d.ref, say, ...(always ? { always: true } : {}) }).then(async (said) => { if (!said) return; await load(); setSay(null); })}
              onType={() => { setMsg(null); setSay(null); setEditing({ subject: d.subject ?? "", text: d.text }); }}
              onBack={() => setSay(null)} />
          )}
          {!editing && !no && say === null && (
            <div className="flex flex-col gap-2">
              {d.yes ? (
                <>
                  <div className="flex"><Btn kind="primary" disabled={!can || !ready || !!problem} onClick={() => void settle("yes", d.yes!, yesBody(d, typed, shownBox(d.from, from)?.id))}>{busy === "yes" ? "Sending…" : d.yes.label}</Btn></div>
                  <p className={d.held.length ? "text-[13px]" : "text-[12px] text-ink-faint"} style={d.held.length ? { color: ACCENTS.rose.base } : undefined}>{problem ?? d.yes.after}</p>
                </>
              ) : (
                <div className="flex"><Btn kind="primary" onClick={() => void navigator.clipboard?.writeText(`${d.subject ? `${d.subject}\n\n` : ""}${d.text}`).then(() => setMsg({ text: "Copied: paste it on the site." }), () => setMsg({ text: "This browser didn't allow copying: select the text instead.", bad: true }))}>Copy the text</Btn></div>
              )}
              <div className="flex flex-wrap gap-2">
                {d.edit && <Btn disabled={!can || !!going} onClick={() => { setMsg(null); if (d.say) setSay(""); else setEditing({ subject: d.subject ?? "", text: d.text }); }}>Change it</Btn>}
                <Btn disabled={!can} onClick={() => (d.no.ask ? setNo(true) : void settle("no", d.no))}>{busy === "no" ? "…" : d.no.label}</Btn>
                {item && <SnoozeButton item={item} disabled={!can} onDone={onDone} />}
              </div>
            </div>
          )}
          {no && <WhyNot ask={d.no.ask} busy={!can} onBack={() => setNo(false)} onNo={(reason, skip) => void settle("no", d.no, { reason, ...(skip ? { skip: true } : {}) })} />}
          <Link href={d.page} className="self-start text-[12px] text-ink-faint underline">Open its page</Link>
        </div>
      )}
    </Card>
  );
}

const REWRITE: DraftCall = { path: "/api/agent-waiting", body: {} };

/** Rule 255: what should change, in the owner's words; or the text itself, as before. */
function SayChange({ v, say, setSay, busy, can, onSay, onType, onBack }: { v: DraftView; say: string; setSay: (s: string) => void; busy: string | null; can: boolean; onSay: (always: boolean) => void; onType: () => void; onBack: () => void }) {
  const [always, setAlways] = useState(false);
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line p-3">
      <label className="flex flex-col gap-1 text-[13px] font-medium text-ink">What should change?
        <textarea autoFocus maxLength={SAY_MAX} className={`${field} min-h-24 resize-y font-normal`} placeholder="In your own words: leave out the part about exports, say it works on phones too…" value={say} onChange={(e) => setSay(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        {SAY_CHIPS.map((c) => (
          <button key={c} type="button" aria-pressed={hasChip(say, c)} onClick={() => setSay(withChip(say, c))} className="min-h-[36px] cursor-pointer rounded-full border border-line px-3 text-[13px] text-ink-dim aria-pressed:border-[var(--page-accent)] aria-pressed:text-ink">{c}</button>
        ))}
      </div>
      {v.wish && (
        <label className="flex min-h-[32px] items-center gap-2 text-[13px] text-ink-dim">
          <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />
          <span>{`From now on, in ${v.wish.label}`}</span>
        </label>
      )}
      <div className="flex">
        <Btn kind="primary" disabled={!can || !cleanSay(say)} onClick={() => onSay(always)}>{busy === "say" ? "\u2026" : "Write it again"}</Btn>
      </div>
      <div className="flex gap-2">
        <Btn disabled={busy !== null} onClick={onType}>Edit it myself</Btn>
        <Btn disabled={busy !== null} onClick={onBack}>Back</Btn>
      </div>
      <p className="text-[12px] text-ink-faint">Nothing goes out: you read the new words first, and the old ones can be put back.</p>
    </div>
  );
}

/** The words above are a rewrite: what it was told, what it couldn't do, what changed, and the way back. */
function Rewrote({ v, busy, onBack }: { v: DraftView; busy: boolean; onBack: () => void }) {
  const [show, setShow] = useState(false);
  const r = v.rewrite!.done!;
  const parts = show ? wordDiff(r.old.text, v.text) : null;
  const subject = r.old.subject !== undefined && r.old.subject !== v.subject;
  return (
    <div className="flex flex-col gap-1 text-[13px] text-ink-dim">
      <p className="break-words">{`Written again as you asked: \u201c${r.say}\u201d`}</p>
      {r.missing && <p className="break-words text-ink" style={{ color: ACCENTS.amber.base }}>{r.missing}</p>}
      <div className="flex flex-wrap gap-x-4">
        <button type="button" aria-expanded={show} className="min-h-[32px] cursor-pointer underline" onClick={() => setShow(!show)}>{show ? "Hide what changed" : "Show what changed"}</button>
        <button type="button" disabled={busy} className="min-h-[32px] cursor-pointer underline disabled:opacity-40" onClick={onBack}>Put the old words back</button>
      </div>
      {show && (
        <div className="max-h-96 overflow-auto rounded-xl border border-line px-4 py-3 text-[13px] leading-relaxed text-ink">
          {subject && <p className="mb-2 break-words">Subject: <del style={{ color: ACCENTS.rose.base }}>{r.old.subject || "none"}</del> <ins className="no-underline" style={{ background: ACCENTS.lime.soft }}>{v.subject}</ins></p>}
          {parts ? (
            <p className="whitespace-pre-wrap break-words">{parts.map((p, i) => (p.k === "same" ? <span key={i}>{p.t}</span> : p.k === "out" ? <del key={i} style={{ color: ACCENTS.rose.base }}>{p.t}</del> : <ins key={i} className="no-underline" style={{ background: ACCENTS.lime.soft }}>{p.t}</ins>))}</p>
          ) : (
            <>
              <p className="mb-1 text-[12px] text-ink-faint">Most of it is new. These are the old words:</p>
              <p className="whitespace-pre-wrap break-words text-ink-dim">{r.old.text}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Rule 255: what the owner asked for "from now on", and its way out. */
export function Wishes({ list, label, busy, onRemove }: { list: { id: string; text: string; label?: string }[]; label?: string; busy: boolean; onRemove: (id: string) => void }) {
  return (
    <div className="flex flex-col gap-1 text-[12px] text-ink-dim">
      {label && <p>{`You asked for this in ${label}:`}</p>}
      {list.map((w) => (
        <p key={w.id} className="flex flex-wrap items-baseline gap-x-2 break-words">
          <span className="min-w-0 text-ink">{`\u201c${w.text}\u201d`}{w.label ? <span className="text-ink-faint">{` in ${w.label}`}</span> : null}</span>
          <RemoveButton words look="min-h-[28px] underline" verb="Remove" what={`“${w.text}”`} disabled={busy} onRemove={() => onRemove(w.id)} />
        </p>
      ))}
    </div>
  );
}

/** Why not: for an update it also decides whether its changes may be drafted again (DECLINE_CHOICES). */
export function WhyNot({ ask, busy, onNo, onBack }: { ask?: "update" | "reason"; busy: boolean; onNo: (reason: string, skip: boolean) => void; onBack: () => void }) {
  const [own, setOwn] = useState("");
  const [skip, setSkip] = useState(false);
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line p-3">
      <p className="text-[13px] font-medium text-ink">Why not? (kept in the register)</p>
      {ask === "update" && DECLINE_CHOICES.map((c) => (
        <button key={c.label} type="button" disabled={busy} onClick={() => onNo(c.label, c.skip)} className="min-h-[44px] w-full cursor-pointer rounded-xl border border-line px-3 py-2 text-left text-[14px] text-ink disabled:cursor-default disabled:opacity-40">
          {c.label} <span className="block text-[12px] text-ink-faint">{c.after}</span>
        </button>
      ))}
      <input className={field} aria-label="Why not, in your own words" placeholder={ask === "update" ? "Or in your own words…" : "In your own words…"} value={own} onChange={(e) => setOwn(e.target.value)} />
      {ask === "update" && own.trim() && (
        <label className="flex min-h-[32px] items-center gap-2 text-[13px] text-ink-dim">
          <input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} />
          <span>Don&apos;t bring these changes up again</span>
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        {(own.trim() || ask !== "update") && <Btn kind="danger" disabled={busy || !own.trim()} onClick={() => onNo(own.trim(), ask === "update" && skip)}>No, with these words</Btn>}
        <Btn disabled={busy} onClick={onBack}>Back</Btn>
      </div>
    </div>
  );
}
