"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { sessionHref } from "@/lib/sessionAddress";
import { ACCENTS } from "@/lib/accents";
import { answerSay, asksFolded, canStand, firstAsks, isBlocked, isGone, isOn, isSparing, isStuck, openAsks, pilotBrief, pilotDone, pilotHow, pilotNow, pilotSaid, pilotStory, quietSay, sentSay, SHUT, type PilotView, type Sent } from "@/lib/autopilotViewRules";
import type { BoardItem } from "@/lib/board";
import { glyphOf } from "@/lib/glyphRules";
import { sureWords, twoTaps, wideWords } from "@/lib/needsYouRules";
import { counted } from "@/lib/countWords";
import type { Going } from "@/lib/keepGoingRules";
import { appendSpoken } from "@/lib/voiceRules";
import MicButton from "../MicButton";
import { Btn, Card, post } from "../InboxParts";
import Glyph from "../ui/Glyph";
import CardLink from "./CardLink";
import { ago } from "./common";
import { useParts } from "./useParts";
import { DueBy } from "./DueBy";
import { HowFar, HowMuch, KEEP_FIRST, StaysYours } from "./KeepGoing";
import { SnoozeButton, type SnoozeMsg } from "./SnoozeButton";
import { ToTry } from "./ToTry";
import WriteBox, { CameBack } from "@/components/ui/WriteBox";
import { useWords } from "@/components/ui/useWords";
import { forgetWords } from "@/lib/keptWords";
import { readAnswer } from "@/lib/apiAnswer";

/**
 * Rule 276: a session that goes on until its owner stops it, where the owner sees it: a card in the Inbox for what it keeps
 * for them, a line for each one that is on, and a bar on the session's own page. Stop is in all three.
 */
const tell = (p: PilotView, body: Record<string, unknown>) => post("/api/autopilot", { host: p.host, id: p.id, ...body });
const violet = { borderColor: ACCENTS.violet.border, background: ACCENTS.violet.soft, color: ACCENTS.violet.base };
/** rule 306: what the session would choose stands out */
const advised = { borderColor: ACCENTS.violet.base, background: ACCENTS.violet.base, color: "var(--on-accent)" };
const GO_BACK = "Not yet";
/** so many of its questions stand there at first (rules 325, 350) */
const ASKS_FIRST = 3;
/** a refused answer: what the page shows is old, so it looks again at once */
export const LOOK_AGAIN = "mc-pilots-look";
/** rule 325 */
const EVERY = "And for every question like it, from now on";
const link = "min-h-[36px] cursor-pointer text-[12px] text-ink underline disabled:cursor-default disabled:opacity-40";

/** other buttons stand where the finger just was: the second half of a double tap must not hit them */
const GUARD_MS = 700;

function Box({ hint, busy, onSend, children, about, keep }: { hint: string; busy: boolean; onSend: (text: string, about?: string) => void; children?: React.ReactNode; /** the question it answers, as it stood when the typing began */ about?: string; keep?: string }) {
  const [text, setText, cameBack] = useWords(keep ?? null);
  const [began, setBegan] = useState<string | undefined>(undefined);
  const start = () => setBegan((b) => (text ? b : about));
  const send = () => {
    onSend(text.trim(), began ?? about);
    setBegan(undefined); // refused, because it asks something else by now: the next Send answers what stands there then
  };
  return (
    <div className="mt-2 flex flex-col gap-2">
      <WriteBox value={text} onText={(v) => { start(); setText(v); }} onSend={() => !busy && text.trim() && send()} enter="line" rows={2} placeholder={hint} aria-label={hint} className="w-full resize-y rounded-xl border border-line bg-transparent px-3 py-2 text-[16px] text-ink outline-none focus:border-[var(--page-accent)]" />
      <CameBack at={cameBack} clear={() => setText("")} />
      <div className="flex items-center gap-3">
        <MicButton size={9} onFinal={(t) => { start(); setText((x) => appendSpoken(x, t)); }} />
        <Btn small kind="primary" disabled={busy || !text.trim()} onClick={send}>
          {busy ? "Sending…" : "Send"}
        </Btn>
        {children}
      </div>
    </div>
  );
}

/** Rule 297: what the owner told it while its machine was silent: on its way (to be taken back until then), or not taken there. */
function OnItsWay({ p, sent, item, asked, onDone }: { p: PilotView; sent?: Sent; item?: string; /** in a list of several: the question, and only the owner's words */ asked?: string; onDone?: (m: SnoozeMsg) => void }) {
  const [busy, setBusy] = useState(false);
  if (!sent) return null;
  const back = async () => {
    setBusy(true);
    const r = await tell(p, { action: "unsend", ...(item ? { item } : {}) });
    setBusy(false);
    onDone?.(r.error ? { text: r.error, bad: true } : { text: r.said ?? "Taken back." });
  };
  return (
    <p role={sent.why ? "alert" : undefined} className="mt-1 break-words text-[12px] leading-relaxed" style={{ color: sent.why ? ACCENTS.rose.base : "var(--color-ink-dim)" }}>
      {asked ? (
        <>
          {asked} <span className="text-ink">{sent.what === "leave" ? "Left without an answer." : sent.text}</span>
        </>
      ) : (
        sentSay(sent, p.label, Date.now())
      )}{" "}
      {!sent.why && sent.here && onDone && (
        <button type="button" disabled={busy} onClick={() => void back()} className="cursor-pointer py-1 text-ink underline disabled:cursor-default disabled:opacity-40">
          {busy ? "Taking it back…" : "Take it back"}
        </button>
      )}
    </p>
  );
}

/** …and since when that machine is silent. */
function Quiet({ p }: { p: PilotView }) {
  const text = quietSay(p, Date.now());
  return text ? (
    <p className="mt-1 break-words text-[12px] leading-relaxed" style={{ color: ACCENTS.amber.base }}>
      {text}
    </p>
  ) : null;
}

/** What it keeps for the owner, each answered by itself: the words it named, the owner's own, or nothing at all. */
function Kept({ p, alone, given, onSettled, onDone }: { p: PilotView; /** the only thing on its card (rule 301) */ alone?: boolean; /** rule 307: what they said before, on a question they answer anew */ given?: string; onSettled?: (said: string, back?: SnoozeMsg["back"]) => void; onDone?: (m: SnoozeMsg) => void }) {
  const [did, setDid] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<{ id: string; text: string } | null>(null);
  const [openBox, setOpenBox] = useState<string | null>(null);
  /** rule 302: an answer that costs money, reaches people or can't be undone, tapped once. Only for the question as it was read */
  const [asks, setAsks] = useState<{ id: string; text: string; w: string } | null>(null);
  const [still, setStill] = useState(false);
  /** rule 325: the question whose answer is to hold for every one like it */
  const [every, setEvery] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const guard = useCallback(() => {
    setStill(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setStill(false), GUARD_MS);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  const warning = useRef<HTMLParagraphElement>(null);
  const ask = (x: typeof asks) => {
    setAsks(x);
    guard();
  };
  useEffect(() => {
    if (asks) warning.current?.focus({ preventScroll: true });
  }, [asks]);
  // a question that changed its words, came or went moves the buttons under a finger too
  const sig = p.forMe.map((q) => `${q.id} ${q.text}`).join("\n");
  const seen = useRef(sig);
  useEffect(() => {
    if (seen.current === sig) return;
    seen.current = sig;
    guard();
  }, [sig, guard]);
  if (!p.forMe.length) return null;
  const send = async (id: string, body: Record<string, unknown>, mine: string) => {
    setBusy(id);
    setErr(null);
    const r = await tell(p, { ...body, item: id });
    setBusy(null);
    if (r.error) {
      setAsks(null);
      const about = p.forMe.find((x) => x.id === id)?.text.replace(/\s+/g, " ") ?? "";
      if (onDone && isGone(r.error)) return onDone({ text: `“${about.length > 70 ? `${about.slice(0, 69).trimEnd()}…` : about}” ${r.error}`, bad: true });
      window.dispatchEvent(new Event(LOOK_AGAIN));
      return setErr({ id, text: r.error });
    }
    forgetWords(boxKey(id));
    const next = { ...did, [id]: r.kept ? `${/[.!?…]["”)]?$/.test(mine) ? mine : `${mine}.`} ${r.said}` : mine };
    setDid(next);
    if (openAsks(p).every((x) => next[x.id] !== undefined)) onSettled?.(r.said ?? "Sent.", can && !r.kept && body.action === "answer" ? { host: p.host, id: p.id, item: id } : undefined);
  };
  const takeBack = async (id: string) => {
    setBusy(id);
    setErr(null);
    const r = await tell(p, { action: "back", item: id });
    setBusy(null);
    if (r.error) return setErr({ id, text: r.error });
    setDid((d) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== id)));
  };
  const boxKey = (id: string) => `pilot:${p.host}:${p.id}:${id}`;
  /** its machine lets an answer be changed (an older version doesn't say what was answered) */
  const can = p.answered !== undefined;
  const anew = given !== undefined;
  const held = [openBox, asks?.id, every, busy, err?.id, ...Object.keys(did)].filter((x): x is string => Boolean(x));
  const shown = more ? p.forMe : firstAsks(p.forMe, { why: p.rest?.why, most: ASKS_FIRST, held });
  return (
    <div className="mt-3 flex flex-col gap-2">
      {shown.map((q) => {
        const say = (q.say ?? []).filter((w) => w !== given && sureWords(w) !== given);
        const sure = asks?.id === q.id && asks.text === q.text ? asks.w : null;
        const held = p.standing?.some((s) => s.id === q.id) === true;
        const mayStand = canStand(p, q);
        const all = mayStand && every === q.id;
        const extra = all ? { all: true } : {};
        const also = all ? ", also for every question like it" : "";
        const answer = (w: string) => void send(q.id, { action: "answer", text: w, asked: q.text, ...extra }, `You said “${w}”${also}.`);
        const button = (w: string, onClick: () => void, style: React.CSSProperties | undefined, more = "") => (
          <button key={w} type="button" disabled={busy !== null || still} onClick={onClick} className={`min-h-[44px] cursor-pointer rounded-xl border px-3 py-2 text-left text-[14px] font-medium leading-snug disabled:cursor-default disabled:opacity-40 ${wideWords(w) ? "w-full" : "min-w-[45%] flex-1"} ${more}`} style={style}>
            {w}
          </button>
        );
        const open = openBox === q.id || (p.forMe.length === 1 && !say.length);
        return (
          <div key={q.id} className={alone || anew ? "" : "rounded-xl border border-line px-3 py-2"}>
            {did[q.id] === undefined && !(q.sent && !q.sent.why) && <DueBy due={q.due} className="pb-0.5" />}
            {!anew && <p className={`whitespace-pre-wrap break-words leading-relaxed text-ink ${alone ? "text-[16px]" : "text-[14px]"}`}>{q.text}</p>}
            {did[q.id] !== undefined ? (
              <p className="pt-1 text-[12px] text-ink-dim">
                <span style={{ color: ACCENTS.lime.base }}>✓</span> {did[q.id]}{" "}
                {can && !q.sent && (
                  <button type="button" disabled={busy !== null} onClick={() => void takeBack(q.id)} className="cursor-pointer py-1 text-ink underline disabled:cursor-default disabled:opacity-40">
                    Take it back
                  </button>
                )}
              </p>
            ) : q.sent && !q.sent.why ? (
              <OnItsWay p={p} sent={q.sent} item={q.id} onDone={onDone} />
            ) : (
              <>
                <OnItsWay p={p} sent={q.sent} />
                {q.advice && sure === null && (
                  <p className="break-words pt-1.5 text-[13px] leading-relaxed text-ink-dim">
                    <span className="text-ink-faint">Its advice ·</span> {q.advice}
                  </p>
                )}
                {!!say.length && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {sure !== null ? (
                      <>
                        <p ref={warning} tabIndex={-1} role="alert" className="w-full text-[13px] leading-relaxed text-ink outline-none">
                          {/^(?:yes|no)$/i.test(sure) ? "" : `You chose “${sure}”. `}This may cost money, reach other people or be hard to undo.{all ? " It would then do the same for every question like it, without asking you." : ""} Are you sure?
                        </p>
                        {button(sureWords(sure), () => answer(sureWords(sure)), violet)}
                        {button(GO_BACK, () => ask(null), undefined, "border-line text-ink")}
                      </>
                    ) : (
                      say.map((w) => button(w, () => (twoTaps(q.sure, w) ? ask({ id: q.id, text: q.text, w }) : answer(w)), w === q.pick ? advised : violet))
                    )}
                  </div>
                )}
                {mayStand && sure === null && (
                  <label className="mt-1 flex min-h-[36px] cursor-pointer items-center gap-2 text-[12px] leading-snug text-ink-dim">
                    <input type="checkbox" checked={all} disabled={busy !== null} onChange={(e) => setEvery(e.target.checked ? q.id : null)} />
                    {EVERY}
                  </label>
                )}
                {anew && held && !all && <p className="text-[12px] leading-snug text-ink-dim">What you say now holds for this question only: it asks you about others like it again.</p>}
                {open ? (
                  <Box hint="Your answer…" keep={boxKey(q.id)} about={q.text} busy={busy === q.id} onSend={(t, asked) => void send(q.id, { action: "answer", text: t, asked, ...extra }, `You answered${also}: ${t.length > 160 ? `${t.slice(0, 159)}…` : t}`)}>
                    {!anew && (
                      <button type="button" disabled={busy !== null || still} onClick={() => void send(q.id, { action: "leave" }, "Left. It isn't told anything.")} className={link}>
                        Leave it
                      </button>
                    )}
                  </Box>
                ) : (
                  <div className="flex gap-5">
                    <button type="button" disabled={busy !== null || still} onClick={() => setOpenBox(q.id)} className={link}>
                      {say.length ? "Answer in your own words" : "Answer it"}
                    </button>
                    {!anew && (
                      <button type="button" disabled={busy !== null || still} onClick={() => void send(q.id, { action: "leave" }, "Left. It isn't told anything.")} className={link}>
                        Leave it
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
            {err?.id === q.id && (
              <p role="alert" className="pt-1 text-[12px]" style={{ color: ACCENTS.rose.base }}>
                {err.text}
              </p>
            )}
          </div>
        );
      })}
      {shown.length < p.forMe.length && (
        <button type="button" onClick={() => { setMore(true); guard(); }} className={`${link} self-start`}>
          Show all {p.forMe.length} questions
        </button>
      )}
    </div>
  );
}

/** Rule 325: what the owner said for every question like it, what the session did by that, and how to end it. */
function Stands({ p, onDone }: { p: PilotView; onDone: (m: SnoozeMsg) => void }) {
  const [busy, setBusy] = useState(false);
  const list = [...(p.standing ?? [])].reverse();
  if (!list.length || !isOn(p)) return null;
  const end = async (item: string) => {
    setBusy(true);
    const r = await tell(p, { action: "ask-again", item });
    setBusy(false);
    onDone({ text: r.error ?? r.said ?? "It asks you about each of those again.", stay: true, ...(r.error ? { bad: true } : {}) });
  };
  return (
    <details className="mt-1">
      <summary className="min-h-[32px] cursor-pointer py-1.5 text-[12px] text-ink-dim">Your standing answers ({list.length})</summary>
      <p className="pb-2 text-[12px] leading-snug text-ink-faint">Each holds for every question like it, until you end it here or Autopilot stops.</p>
      <ul className="flex flex-col gap-3 pb-2">
        {list.map((s) => (
          <li key={s.id} className="border-l-2 pl-3" style={{ borderColor: ACCENTS.violet.border }}>
            <p className="line-clamp-4 break-words text-[13px] leading-snug text-ink-dim">{s.q}</p>
            <p className="break-words pt-0.5 text-[13px] leading-snug text-ink">
              You said “{s.a.length > 200 ? `${s.a.slice(0, 199)}…` : s.a}” <span className="text-[11px] text-ink-faint">{ago(s.at)}</span>
            </p>
            {s.uses?.length ? (
              <ul className="flex flex-col gap-0.5 pt-1">
                {[...s.uses].reverse().map((u, i) => (
                  <li key={i} className="break-words text-[12px] leading-snug text-ink-dim">
                    <span style={{ color: ACCENTS.lime.base }}>→</span> {u.text} <span className="text-[11px] text-ink-faint">{ago(u.at)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="pt-0.5 text-[12px] leading-snug text-ink-faint">Nothing like it came up yet.</p>
            )}
            <button type="button" disabled={busy} onClick={() => void end(s.id)} className={link}>
              Ask me again
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Rule 307: what the owner answered there, what became of it, and a way to say something else after all. */
function Answered({ p, onDone }: { p: PilotView; onDone: (m: SnoozeMsg) => void }) {
  const [edit, setEdit] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = p.answered ?? [];
  if (!list.length || !isOn(p)) return null;
  const back = async (item: string) => {
    setBusy(true);
    const r = await tell(p, { action: "back", item });
    setBusy(false);
    onDone({ text: r.error ?? r.said ?? "Taken back.", stay: true, ...(r.error ? { bad: true } : {}) });
  };
  return (
    <details className="mt-1">
      <summary className="min-h-[32px] cursor-pointer py-1.5 text-[12px] text-ink-dim">Your answers ({list.length})</summary>
      <ul className="flex flex-col gap-3 pb-2">
        {list.map((q) => (
          <li key={q.id} className="border-l-2 border-line pl-3">
            <p className="line-clamp-4 break-words text-[13px] leading-snug text-ink-dim">{q.text}</p>
            <p className="break-words pt-0.5 text-[13px] leading-snug text-ink">
              {q.how === "left" ? "You left this." : `You said “${q.a!.length > 200 ? `${q.a!.slice(0, 199)}…` : q.a}”${/[.!?…]$/.test(q.a!) ? "" : "."}`} <span className="text-[11px] text-ink-faint">{ago(q.at)}</span>
            </p>
            {q.sent ? (
              <OnItsWay p={p} sent={q.sent} item={q.id} onDone={onDone} />
            ) : (
              <p className="break-words pt-0.5 text-[12px] leading-snug" style={{ color: q.became ? ACCENTS.lime.base : "var(--color-ink-faint)" }}>
                {q.became ? `→ ${answerSay(q)}` : answerSay(q)}
              </p>
            )}
            {edit === q.id ? (
              <Kept
                p={{ ...p, forMe: [{ id: q.id, text: q.text, at: q.at, say: q.say, sure: q.sure }] }}
                given={q.a ?? ""}
                onSettled={(text) => {
                  setEdit(null);
                  onDone({ text, stay: true });
                }}
              />
            ) : null}
            {!(q.sent && !q.sent.why) && (
              <div className="flex gap-5">
                <button type="button" aria-expanded={edit === q.id} disabled={busy} onClick={() => setEdit(edit === q.id ? null : q.id)} className={link}>
                  {edit === q.id ? "Leave it as it is" : q.how === "left" ? "Answer it after all" : "Change it"}
                </button>
                {q.how === "answered" && !q.got && edit !== q.id && (
                  <button type="button" disabled={busy} onClick={() => void back(q.id)} className={link}>
                    Take it back
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Rule 292: what the turn that runs last wrote to the owner. */
function Said({ p }: { p: PilotView }) {
  const text = pilotSaid(p, Date.now());
  return text ? <p className="mt-1 line-clamp-4 break-words text-[13px] leading-relaxed text-ink">{text}</p> : null;
}

/** Rules 279, 292: what it got done: the commits of the turn that runs, one line a turn before it, and what else happened. */
function Story({ p }: { p: PilotView }) {
  const [open, setOpen] = useState(false);
  const [whole, setWhole] = useState<PilotView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // rule 386: the list says how much there is; the lines come when they are opened, and again when there are more
  const newest = p.story?.at ?? 0;
  const size = p.story && `${p.host}|${p.id}|${p.story.lines}|${p.story.done}|${newest}`;
  useEffect(() => {
    if (!open || !size) return;
    let on = true;
    void readAnswer(fetch(`/api/autopilot?story=${encodeURIComponent(p.id)}&host=${encodeURIComponent(p.host)}&at=${newest}`), "what a session got done").then((j) => {
      if (!on) return;
      if (j.run) setWhole(j.run as PilotView);
      setErr(j.run ? null : typeof j.error === "string" ? j.error : "Its machine doesn't have it any more.");
    });
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, size]);
  const lines = !p.story ? pilotStory(p) : whole?.id === p.id ? pilotStory(whole) : [];
  if (!(p.story?.lines ?? lines.length)) return null;
  const n = pilotDone(p);
  return (
    <details className="mt-1" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="min-h-[32px] cursor-pointer py-1.5 text-[12px] text-ink-dim">{n ? `What it got done (${n})` : "What it did"}</summary>
      {open && !lines.length && <p role="status" className="pb-1 text-[12px] text-ink-faint">{err ?? "Looking…"}</p>}
      <ul className="flex flex-col gap-1 pb-1">
        {lines.map((l, i) => (
          <li key={i} className={`break-words text-[12px] leading-snug ${l.done ? "text-ink" : "text-ink-faint"}`}>
            <span className="text-ink-faint">{ago(l.at)}</span> {l.text}
            {l.steps && (
              <ul className="flex flex-col gap-0.5 pt-0.5 pl-3 text-ink-dim">
                {l.steps.map((s, j) => (
                  <li key={j} className="break-words">· {s}</li>
                ))}
                {l.made && l.made > l.steps.length && <li className="text-ink-faint">and {l.made - l.steps.length} before these</li>}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Go on now (it rests), Stop, and (`both`) Stop with the turn at work. `onDone` hears what happened. */
function Buttons({ p, both, onDone }: { p: PilotView; both?: boolean; onDone: (m: SnoozeMsg) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const press = async (k: string, body: Record<string, unknown>) => {
    setBusy(k);
    const r = await tell(p, body);
    setBusy(null);
    onDone(r.error ? { text: r.error, bad: true } : { text: r.said ?? "Done." });
  };
  const blocked = isBlocked(p);
  const spares = p.rest?.kind === "plan";
  if (p.sent && !p.sent.why) return null;
  return (
    <>
      {p.rest && p.rest.kind !== "sign-in" && (
        <Btn small kind={blocked ? "primary" : undefined} disabled={busy !== null} onClick={() => void press("go", { action: "go" })}>
          {busy === "go" ? "…" : blocked ? "Go on" : spares ? "Go on, use the rest" : "Go on now"}
        </Btn>
      )}
      {isStuck(p) && p.stuck!.shut && (
        <Btn small kind="primary" disabled={busy !== null} onClick={() => void press("shut", { action: "shut" })}>
          {busy === "shut" ? "Closing…" : SHUT}
        </Btn>
      )}
      {isSparing(p) && (
        <Btn small disabled={busy !== null} onClick={() => void press("rest", { action: "rest" })}>
          {busy === "rest" ? "…" : "Let it rest"}
        </Btn>
      )}
      <Btn small kind="danger" disabled={busy !== null} onClick={() => void press("stop", { action: "stop" })}>
        {busy === "stop" ? "Stopping…" : "Stop"}
      </Btn>
      {both && p.now?.startsWith("Turn ") && (
        <Btn small disabled={busy !== null} onClick={() => void press("now", { action: "stop", now: true })}>
          {busy === "now" ? "Stopping…" : "Stop, and its turn too"}
        </Btn>
      )}
    </>
  );
}

/** The Inbox's card: what a run keeps for the owner, or why it can't go on without them. */
export function PilotCard({ item, canAct, onDone }: { item: BoardItem; canAct: boolean; onDone: (m: SnoozeMsg) => void }) {
  const p = item.pilot!;
  const now = Date.now();
  const blocked = isBlocked(p);
  const [busy, setBusy] = useState(false);
  // rule 301: one of its questions, by itself; the run's own buttons stand on the card in the list
  const part = item.part;
  const why = part ? part.why : isSparing(p) || isStuck(p) ? pilotNow(p, now) : blocked && !p.forMe.some((x) => x.text === p.rest?.why) ? p.rest?.why : null;
  const goWith = async (text: string) => {
    setBusy(true);
    const r = await tell(p, { action: "go", text });
    setBusy(false);
    onDone(r.error ? { text: r.error, bad: true } : { text: r.said ?? "Sent." });
  };
  return (
    <Card tone="amber">
      <div className="flex items-center gap-2 text-[11px]">
        <Glyph of={glyphOf(item)} />
        <span className="rounded-md px-1.5 py-0.5 font-medium" style={{ background: ACCENTS.amber.soft, color: ACCENTS.amber.base }}>
          {item.kindLabel}
        </span>
        <span className="min-w-0 flex-1 truncate text-ink-faint">{p.label}</span>
        {item.at ? <span className="shrink-0 text-ink-faint">{ago(item.at)}</span> : null}
      </div>
      {item.back !== undefined && <p className="mt-2 text-[11px] text-ink-faint">Back from your snooze</p>}
      {part ? (
        <p className="mt-2 break-words text-[13px] leading-snug text-ink-dim">
          {item.title}
          {part.n > 1 ? <span className="text-ink-faint"> · one of {part.n} questions it keeps for you</span> : null}
        </p>
      ) : (
        <>
          <p className={`${item.back !== undefined ? "mt-1" : "mt-2"} break-words text-[15px] font-medium leading-snug text-ink`}>{item.title}</p>
          <p className="mt-1 text-[12px] text-ink-faint">{pilotHow(p, now)}</p>
        </>
      )}
      <Quiet p={p} />
      <OnItsWay p={p} sent={p.sent} onDone={onDone} />
      {why && <p className="mt-2 whitespace-pre-wrap break-words text-[14px] leading-relaxed text-ink">{why}</p>}
      {canAct && <Kept p={p} alone={Boolean(part)} onSettled={(text, back) => onDone({ text, ...(back ? { back } : {}) })} onDone={onDone} />}
      {canAct && blocked && !openAsks(p).length && <Box hint="Tell it what to do next…" busy={busy} onSend={(t) => void goWith(t)} />}
      {canAct && !part && <Stands p={p} onDone={onDone} />}
      {canAct && !part && <Answered p={p} onDone={onDone} />}
      {(blocked || isSparing(p) || isStuck(p)) && !part && <Story p={p} />}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {canAct && !part && <Buttons p={p} onDone={onDone} />}
        {item.href && (
          <CardLink href={item.href} className="flex min-h-[36px] items-center rounded-xl border border-line px-3 text-[12px] text-ink-dim">
            Open
          </CardLink>
        )}
        {canAct && !part && <SnoozeButton item={item} disabled={busy} onDone={onDone} />}
      </div>
    </Card>
  );
}

/** The sessions that are on, one line of news each. */
export function PilotsOn({ pilots, onDone }: { pilots: PilotView[]; onDone: (m: SnoozeMsg) => void }) {
  if (!pilots.length) return null;
  return (
    <>
      <p className="mt-2 text-[12px] font-medium text-ink-dim">On Autopilot ({pilots.length})</p>
      {pilots.map((p) => (
        <PilotRow key={`${p.host}:${p.id}`} p={p} start={pilots.length === 1} onDone={onDone} />
      ))}
    </>
  );
}

/** One of them. With several each is a few lines until it is pressed (rule 350): what it wrote last; the rest, Stop too, is behind it. */
function PilotRow({ p, start, onDone }: { p: PilotView; start: boolean; onDone: (m: SnoozeMsg) => void }) {
  const [open, setOpen] = useState(start);
  const now = Date.now();
  const brief = pilotBrief(p, now);
  return (
    <Card>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="-m-4 flex w-[calc(100%+2rem)] cursor-pointer items-start gap-3 p-4 text-left">
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] text-ink-faint">{open ? [p.label, pilotHow(p, now)].join(" · ") : brief.how}</span>
          <span className="mt-1 block break-words text-[14px] font-medium text-ink">{p.title}</span>
          {!open && <span className="mt-0.5 line-clamp-2 break-words text-[12px] leading-relaxed text-ink-dim">{brief.text}</span>}
        </span>
        <span aria-hidden className={`shrink-0 text-[15px] text-ink-faint transition-transform ${open ? "rotate-90" : ""}`}>›</span>
      </button>
      {!open && (
        <div className="mt-3 empty:hidden">
          <Quiet p={p} />
          <OnItsWay p={p} sent={p.sent} onDone={onDone} />
        </div>
      )}
      {open && (
        <div className="mt-4">
          <Quiet p={p} />
          <OnItsWay p={p} sent={p.sent} onDone={onDone} />
          {/* with a question left it is said on its card */}
          {p.forMe.length > 0 && !openAsks(p).length && (
            <>
              <p className="mt-1 text-[12px] leading-relaxed text-ink-dim">{p.label} gets your {p.forMe.length === 1 ? "answer" : "answers"} as soon as it answers again:</p>
              {p.forMe.map((q) => (
                <OnItsWay key={q.id} p={p} sent={q.sent} item={q.id} asked={q.text} onDone={onDone} />
              ))}
            </>
          )}
          <p className="mt-1 line-clamp-3 break-words text-[12px] leading-relaxed text-ink-dim">{pilotNow(p, now)}</p>
          <Said p={p} />
          {/* with a question left they are on its card */}
          {!openAsks(p).length && <Stands p={p} onDone={onDone} />}
          {!openAsks(p).length && <Answered p={p} onDone={(m) => onDone({ ...m, stay: true })} />}
          <Story p={p} />
          <ToTry p={p} onDone={onDone} />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Buttons p={p} onDone={onDone} />
            {p.key && (
              <CardLink href={sessionHref(p.key)} className="flex min-h-[36px] items-center rounded-xl border border-line px-3 text-[12px] text-ink-dim">
                Open
              </CardLink>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

/** On a session's own page: put it on Autopilot, or see how it is getting on and stop it. The owner's. */
/** `beside`: it stands under the conversation itself, which shows what it wrote (rule 343), and on a session's own page ("working") what it does now. */
export function PilotBar({ sessionKey, onChanged, beside }: { sessionKey: string; onChanged: () => void; beside?: "working" | "resting" }) {
  const [p, setP] = useState<PilotView | null | undefined>(undefined);
  const page = Boolean(beside);
  const [folded, setFolded] = useState<boolean | undefined>(undefined);
  const [shown, setShown] = useState(false);
  // it has come to wait for an answer, or one question is left: that one is to be seen
  const many = !p || asksFolded(p);
  useEffect(() => {
    if (!many) setShown(true);
  }, [many]);
  const [form, setForm] = useState(false);
  const [level, setLevel] = useState<Going>("pc");
  const [keep, setKeep] = useState(KEEP_FIRST);
  const [say, setSay, cameBack] = useWords(`pilot-start:${sessionKey}`);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<SnoozeMsg | null>(null);
  const look = useParts<{ runs?: PilotView[] }>(`/api/autopilot?key=${encodeURIComponent(sessionKey)}`, "Autopilot");
  const load = useCallback(async () => {
    const r = await look();
    if (!r.runs) return;
    const run = r.runs.find(isOn) ?? null;
    setP(run);
    // settled as the page opens: the list doesn't close under a finger because one of its questions was answered
    if (run) setFolded((f) => f ?? (page && asksFolded(run)));
  }, [look, page]);
  useEffect(() => {
    setP(undefined);
    setForm(false);
    setMsg(null);
    void load();
    const t = setInterval(() => document.visibilityState === "visible" && void load(), 15_000);
    const again = () => void load();
    window.addEventListener(LOOK_AGAIN, again);
    return () => {
      clearInterval(t);
      window.removeEventListener(LOOK_AGAIN, again);
    };
  }, [load]);
  const heard = (m: SnoozeMsg) => {
    setMsg(m);
    void load();
    onChanged();
  };
  const start = async () => {
    setBusy(true);
    const r = await post("/api/autopilot", { action: "start", key: sessionKey, live: level === "live", keep: /^glm:/.test(sessionKey) ? 0 : keep, ...(say.trim() ? { say: say.trim() } : {}) });
    setBusy(false);
    if (!r.error) {
      setForm(false);
      setSay("");
    }
    heard(r.error ? { text: r.error, bad: true } : { text: r.said ?? "On Autopilot until you stop it." });
  };
  if (p === undefined) return null;
  const now = Date.now();
  const kept = p && <Kept p={p} onSettled={(text) => heard({ text })} onDone={heard} />;
  return (
    <div className="rounded-xl border border-line px-3 py-2" style={p || form ? { borderColor: ACCENTS.violet.border } : undefined}>
      {p ? (
        <>
          <p className="text-[13px] font-medium text-ink">
            On Autopilot <span className="font-normal text-ink-dim">· {pilotHow(p, now)}</span>
          </p>
          <Quiet p={p} />
          <OnItsWay p={p} sent={p.sent} onDone={heard} />
          {beside !== "working" && <p className="mt-1 break-words text-[12px] leading-relaxed text-ink-dim">{pilotNow(p, now)}</p>}
          {!beside && <Said p={p} />}
          {folded && p.forMe.length ? (
            <details className="mt-1" open={shown} onToggle={(e) => setShown(e.currentTarget.open)}>
              <summary className="min-h-[32px] cursor-pointer py-1.5 text-[13px] font-medium" style={{ color: ACCENTS.amber.base }}>
                {openAsks(p).length ? `It keeps ${counted(openAsks(p).length, "question")} for you` : "What you told it is on its way"}
              </summary>
              <DueBy due={openAsks(p).reduce<number | undefined>((d, q) => (q.due && q.due > now && (!d || q.due < d) ? q.due : d), undefined)} className="pt-1" />
              {kept}
            </details>
          ) : (
            kept
          )}
          <Stands p={p} onDone={heard} />
          <Answered p={p} onDone={heard} />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Buttons p={p} both onDone={heard} />
          </div>
          <Story p={p} />
          <ToTry p={p} onDone={heard} />
        </>
      ) : (
        <>
          <button type="button" aria-expanded={form} onClick={() => setForm((x) => !x)} className="flex min-h-[36px] w-full cursor-pointer items-center gap-2 text-left text-[13px] font-medium text-ink">
            <span className="min-w-0 flex-1">Autopilot: let it go on until you stop it</span>
            <span className="shrink-0 text-[11px] font-normal text-ink-faint">{form ? "hide" : "off"}</span>
          </button>
          {form && (
            <div className="pb-1">
              <p className="text-[12px] leading-snug text-ink-dim">After each turn it is told to take the next step: first what is left of what you agreed on, then the improvement that is worth most.</p>
              <HowFar now={level} onPick={setLevel} disabled={busy} />
              <HowMuch sessionKey={sessionKey} keep={keep} onPick={setKeep} disabled={busy} />
              <StaysYours level={level} until />
              <WriteBox value={say} onText={setSay} rows={2} placeholder="What to start with (optional)…" aria-label="What to start with" className="mt-2 w-full resize-y rounded-xl border border-line bg-transparent px-3 py-2 text-[16px] text-ink outline-none focus:border-[var(--page-accent)]" />
              <CameBack at={cameBack} clear={() => setSay("")} />
              <div className="mt-2 flex">
                <Btn kind="primary" disabled={busy} onClick={() => void start()}>
                  {busy ? "Starting…" : "Start Autopilot"}
                </Btn>
              </div>
            </div>
          )}
        </>
      )}
      {msg && (
        <p role="status" className="pt-1 text-[12px] leading-snug" style={{ color: msg.bad ? ACCENTS.rose.base : "var(--color-ink-dim)" }}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
