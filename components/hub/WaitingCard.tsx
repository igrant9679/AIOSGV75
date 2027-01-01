"use client";

import Link from "next/link";
import { sessionHref } from "@/lib/sessionAddress";
import { useCallback, useEffect, useState } from "react";
import { ACCENTS } from "@/lib/accents";
import type { AskedView } from "@/lib/asked";
import { endOf, endsAsking, saysMore, settledSay, type Words } from "@/lib/askedRules";
import type { BoardAction, BoardItem } from "@/lib/board";
import { firstTicks, forTicked, ticksOf } from "@/lib/missedRules";
import { goingLabel, saysNo, sentLine, withGoing, type GoingPick } from "@/lib/keepGoingRules";
import { glyphOf } from "@/lib/glyphRules";
import { ASK_LABEL, wideWords } from "@/lib/needsYouRules";
import { leftSaid } from "@/lib/promptCardRules";
import { appendSpoken } from "@/lib/voiceRules";
import Markdown from "../Markdown";
import MicButton from "../MicButton";
import Glyph from "../ui/Glyph";
import { Btn, Card, FullWords, post } from "../InboxParts";
import CardLink from "./CardLink";
import { ago } from "./common";
import { DueBy } from "./DueBy";
import { canPilot, KEEP_FIRST, KeepGoing } from "./KeepGoing";
import { PilotCard } from "./Pilot";
import { promptAnswered, useShowsPrompt } from "./promptsOnPage";
import { SnoozeButton, type SnoozeMsg } from "./SnoozeButton";
import WriteBox, { CameBack } from "@/components/ui/WriteBox";
import { afterSent } from "@/lib/keptWords";
import { useWords } from "@/components/ui/useWords";

type Done = (msg: SnoozeMsg) => void;
/** `failed`: nobody answered (a restart, no connection), which says nothing about the question */
type Read = AskedView & { failed?: true };

/** Rule 262: the next question is read while this one is being answered (1.5 s each), and what was typed outlives its card. */
const READ_FOR_MS = 5 * 60_000;
const read = new Map<string, { at: number; v: Read }>();
/** rule 310: the steps whose tick a hand set or took away; approving some gives the rest a card of its own, with these kept */
const byHand = new Map<string, boolean>();
const known = (id: string): Read | null => {
  const r = read.get(id);
  return r && Date.now() - r.at < READ_FOR_MS ? r.v : null;
};
export const readAhead = async (id: string, session: string): Promise<void> => {
  if (known(id)) return;
  const v = await askFor(id, session);
  if (!v.failed) read.set(id, { at: Date.now(), v });
};
/** a finished session's offer of a next step, not a question (rule 262) */
export const isOffer = (i: { id: string }) => i.id.startsWith("next:");

const askFor = async (id: string, session: string): Promise<Read> => {
  const failed = (note: string): Read => ({ state: "unknown", failed: true, note });
  try {
    const r = await fetch(`/api/inbox/asked?id=${encodeURIComponent(id)}&session=${encodeURIComponent(session)}`);
    const j = (await r.json().catch(() => null)) as (AskedView & { error?: string }) | null;
    if (r.ok && j) return j;
    const why = j?.error || `Daedalus didn't answer (${r.status}).`;
    return r.status >= 500 || r.status === 401 ? failed(why) : { state: "unknown", note: why };
  } catch {
    return failed(navigator.onLine === false ? "This device is offline." : "Daedalus didn't answer.");
  }
};

/** Rule 312: a question that gives up by itself says how long it still waits; the list it stands in is made every ten seconds only. */
function TimeLeft({ until }: { until: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, []);
  return (
    <p className="mt-1 text-[12px] font-medium" style={{ color: until > now ? ACCENTS.amber.base : "var(--color-ink-faint)" }}>
      {until > now ? `Answer within ${leftSaid(until, now)}` : "Answer now: its time is nearly up."}
    </p>
  );
}

/** What a session said, as it said it: the end first when it is long, because its question stands there. */
function Said({ said, label }: { said: Words; label: string }) {
  const [all, setAll] = useState(false);
  const { text, cut } = endOf(said.text, 900);
  return (
    <div className="mt-2 rounded-xl border border-line px-3 py-2">
      <p className="text-[11px] text-ink-faint">{label}</p>
      {cut && !all && (
        <button type="button" onClick={() => setAll(true)} className="min-h-[36px] cursor-pointer text-[12px] text-ink underline">
          Show it from the start
        </button>
      )}
      <div className="min-w-0 break-words text-[14px] leading-relaxed text-ink">
        <Markdown>{all ? said.text : text}</Markdown>
      </div>
    </div>
  );
}

/** Rule 310: a step whose line leaves something out, to be read whole before it is approved. */
function StepWhole({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="-mt-2 pb-2 pl-6">
      <button type="button" aria-expanded={open} onClick={() => setOpen((x) => !x)} className="min-h-[32px] cursor-pointer text-[12px] text-ink underline">
        {open ? "Show less" : "Show all of it"}
      </button>
      {open && <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border border-line p-2 text-[12px] leading-relaxed text-ink [overflow-wrap:anywhere]">{text}</pre>}
    </div>
  );
}

/**
 * A waiting item: what it is, where, and the buttons that settle it. A session that asked something also takes a reply,
 * and shows the whole message its question stands at the end of (rule 258): asked for, or at once (`view`) when an
 * alert's tap brought the person here. A finished session's offer (rule 262) is the same card without the amber; in the
 * list it is `slim`: its box opens when it is wanted.
 */
export function Waiting(props: { item: BoardItem; canAct: boolean; owner: boolean; onDone: Done; view?: Read | "asking"; onClose?: () => void; slim?: boolean }) {
  // what a session on Autopilot keeps for the owner has a card of its own (rule 276)
  return props.item.pilot ? <PilotCard item={props.item} canAct={props.canAct && props.owner} onDone={props.onDone} /> : <Asked {...props} />;
}

function Asked({ item, canAct, owner, onDone, view, onClose, slim }: { item: BoardItem; canAct: boolean; owner: boolean; onDone: Done; view?: Read | "asking"; onClose?: () => void; slim?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [own, setOwn] = useState<Read | "asking" | null>(null);
  useShowsPrompt(item);
  const whole = view ?? own;
  const said = whole && whole !== "asking" ? whole.said : undefined;
  // the notice about a refused step is none of its own words (rule 284)
  const more = !!said && (item.stopped === true || item.onlyThere === true || saysMore(said.text, item.detail));
  const [reply, setReply, cameBack] = useWords(`card:${item.id}`);
  const offer = isOffer(item);
  // an offer whose words are the owner's to send (they delete, pay or write to people): no button, they go in the box first (rule 263)
  const words = owner && offer && !(item.actions ?? []).some((a) => a.path === "/api/hub/sessions") ? new URLSearchParams(item.href?.split("?")[1] ?? "").get("prompt") : null;
  const [open, setOpen] = useState(!slim && !words);
  // words that were left here come back a moment after the card was drawn: behind a closed box nobody would know of them
  const wrote = Boolean(reply);
  useEffect(() => {
    if (wrote) setOpen(true);
  }, [wrote]);
  const [answerOnly, setAnswerOnly] = useState(false);
  // rule 250: "…, and keep going". Untouched, it stands as the session was told last
  const [picked, setPicked] = useState<GoingPick | null>(null);
  const going: GoingPick = answerOnly ? "ask" : (picked ?? (item.going && (owner || item.going.level === "pc") ? item.going.level : "ask"));
  const told = answerOnly ? undefined : item.going;
  // rule 276: …until the owner stops it: then the answer starts Autopilot on the session
  const [forever, setForever] = useState(false);
  const [keep, setKeep] = useState(KEEP_FIRST); // rule 278: the percent of the plan it leaves them
  const until = forever && owner && going !== "ask" && canPilot(item.sessionKey);
  const pilot = (words: string, asked?: unknown) => post("/api/autopilot", { action: "start", key: item.sessionKey, say: words, live: going === "live", keep: item.sessionKey?.startsWith("glm:") ? 0 : keep, ...(typeof asked === "number" ? { answers: asked } : item.at ? { answers: item.at } : {}) });
  // going on by itself takes commands (tests, commits): asked for a session that is run from here; an open window has its own mode
  const mayRun = (item.sessionKey?.startsWith("claude:") || item.sessionKey?.startsWith("glm:")) && going !== "ask" ? { permit: "auto" } : {};
  // rule 310: several steps of one session: the buttons are for the ticked ones, the rest stays
  const steps = item.steps ?? [];
  const [first] = useState(() => firstTicks(item.steps?.map((x) => x.id) ?? (item.actions ?? []).map((a) => String(a.body.id ?? "")), byHand));
  const [, ticks] = useState(0);
  const ticked = ticksOf(steps.map((x) => x.id), first, byHand);
  const tick = (id: string, on: boolean) => (byHand.set(id, on), ticks((n) => n + 1));
  const act = async (a: BoardAction, choice = false) => {
    setBusy(a.label);
    if (Array.isArray(a.body.ids)) {
      a = { ...a, body: { ...a.body, ids: a.body.ids.filter((id) => ticked.includes(String(id))) } };
      // what stays keeps standing there without its tick, whatever card it comes back on
      for (const x of steps) if (!ticked.includes(x.id)) byHand.set(x.id, false);
    }
    // the words it sends: the button's own, or the ones an offer's card shows
    const words = offer ? String(a.body.prompt ?? "") : a.label;
    const r = choice && until && !saysNo(words) ? await pilot(words, a.body.answers) : await post(a.path, choice ? { ...a.body, prompt: withGoing(words, going, told), ...(saysNo(words) ? {} : mayRun) } : a.body, a.method);
    setBusy(null);
    if (!r.error) promptAnswered(item.id);
    onDone(r.error ? { text: `${a.label}: ${r.error}`, bad: true } : { text: r.warning ?? (typeof r.said === "string" ? r.said : undefined) ?? (choice && !offer ? sentLine(a.label, going, told) : a.said) ?? `${a.label}: done.`, bad: Boolean(r.warning) });
  };
  const send = async () => {
    if (!item.sessionKey || !reply.trim()) return;
    setBusy("reply");
    // a word or two ("yes", "the second one") means nothing away from its question: not delivered if the session went on (rule 242)
    // …and "keep going" is a yes to where it stands now, never to what it asks later
    const sent = reply;
    const said = sent.trim();
    const full = withGoing(said, going, told);
    const starts = until && !saysNo(said);
    const r = starts ? await pilot(said) : await post("/api/hub/sessions", { action: "reply", key: item.sessionKey, prompt: full, ...(item.at && (said.length <= 40 || full !== said) ? { answers: item.at } : {}), access: answerOnly ? "answer" : "edit", ...(full !== said ? mayRun : {}), fork: false, same: true, whenFree: true });
    setBusy(null);
    if (r.error) return onDone({ text: r.error, bad: true });
    setReply(afterSent(sent));
    onDone({ text: starts ? (r.said ?? "On Autopilot until you stop it.") : full !== said ? sentLine(said.length > 60 ? `${said.slice(0, 59)}…` : said, going, told) : "Sent. The session carries on with your answer." });
  };
  const question = item.kind === "session" && Boolean(item.sessionKey) && !item.windowOnly;
  const readWhole = async () => {
    if (!item.sessionKey) return;
    setOwn("asking");
    setOwn(await askFor(item.id, item.sessionKey));
  };
  // the choices its question offered: a reply that says exactly what the button says (rule 68). Drawn on their own
  // rows above the box, two to a row when they are short, so a phone shows each whole.
  const isChoice = (a: BoardAction) => a.path === "/api/hub/sessions" && a.body?.action === "reply" && (a.body?.prompt === a.label || (offer && a.label !== "Dismiss"));
  const choices = (item.actions ?? []).filter(isChoice);
  const others = (item.actions ?? []).filter((a) => !isChoice(a));
  // rule 350: what is seldom pressed stands behind "more", once there are two of them
  const seldom = others.filter((a) => a.rest);
  const folds = seldom.length + (owner && item.also ? 1 : 0) > 1;
  const [rest, setRest] = useState(false);
  const button = (a: BoardAction, small = false) => {
    const says = steps.length ? forTicked(a.label, ticked.length, steps.length) : a.label;
    return (
      <Btn key={a.label} kind={a.style} small={small || (question && a.label === "Dismiss")} long={says.length > 8} disabled={!canAct || busy !== null || (steps.length > 0 && !ticked.length)} onClick={() => void act(a)}>
        {busy === a.label ? "…" : says}
      </Btn>
    );
  };
  const also = owner && item.also && (
    <CardLink href={item.also.href} className="flex min-h-[36px] items-center rounded-xl border border-line px-3 text-[12px] text-ink-dim">
      {item.also.label}
    </CardLink>
  );
  return (
    <Card tone={offer ? undefined : "amber"}>
      <div className="flex items-center gap-2 text-[11px]">
        <Glyph of={glyphOf(item)} />
        <span className={`rounded-md font-medium ${offer ? "text-ink-dim" : "px-1.5 py-0.5"}`} style={offer ? undefined : { background: ACCENTS.amber.soft, color: ACCENTS.amber.base }}>
          {item.kindLabel}
        </span>
        <span className="min-w-0 flex-1 truncate text-ink-faint">
          {[item.machine, item.engine].filter(Boolean).join(" · ")}
        </span>
        {item.at ? <span className="shrink-0 text-ink-faint">{ago(item.at)}</span> : null}
        {onClose && (
          <button type="button" onClick={onClose} className="-my-1 min-h-[32px] shrink-0 cursor-pointer px-1 text-[12px] text-ink underline">
            Close
          </button>
        )}
      </div>
      {item.back !== undefined && <p className="mt-2 text-[11px] text-ink-faint">Back from your snooze</p>}
      <p className={`${item.back !== undefined ? "mt-1" : "mt-2"} break-words text-[15px] font-medium leading-snug text-ink`}>{item.title}</p>
      <DueBy due={item.due} className="mt-1" />
      {item.id.startsWith("perm:") && item.stands && <TimeLeft until={item.stands} />}
      {view && view !== "asking" && view.newer && <p className="mt-1 text-[12px] text-ink-dim">The question in the alert is settled. It has asked this since.</p>}
      {more && <Said said={said!} label="What it said" />}
      {offer && item.detail && (
        <p className={`break-words leading-relaxed ${said ? "mt-3 text-[14px] text-ink" : "mt-1 text-[13px] text-ink-dim"}`}>
          {/* a reply that names its own words has them on the buttons (rule 263): its sentence says what they do */}
          {choices.some((a) => a.label === "Do it") && <span className="text-ink-dim">“Do it” sends: </span>}
          {item.detail}
        </p>
      )}
      {!offer && item.detail && !(more && endsAsking(said!.text, item.detail)) && <p className={`whitespace-pre-wrap break-words leading-relaxed ${said ? "mt-3 text-[14px] font-medium text-ink" : "mt-1 text-[13px] text-ink-dim"}`}>{item.detail}</p>}
      {(question || ((item.stopped || item.onlyThere) && item.sessionKey)) && !view && !said && (
        <button type="button" disabled={own === "asking"} onClick={() => void readWhole()} className="mr-5 mt-1 min-h-[36px] cursor-pointer text-[12px] text-ink underline disabled:cursor-default disabled:no-underline disabled:opacity-60">
          {own === "asking" ? "Reading…" : own ? "Try to read its whole message again" : "Read its whole message"}
        </button>
      )}
      {view === "asking" && <p className="mt-1 text-[12px] text-ink-faint">Reading its whole message…</p>}
      {whole && whole !== "asking" && whole.note && <p className="mt-1 text-[12px] text-ink-dim">{whole.note}</p>}
      {item.words && <FullWords words={item.words} />}
      {steps.length > 0 && (
        <fieldset className="mt-2 min-w-0 rounded-xl border border-line px-3 py-1">
          <legend className="px-1 text-[11px] text-ink-faint">What it asked for{ticked.length < steps.length ? " · the unticked ones stay here" : ""}</legend>
          {steps.map((x) => (
            <div key={x.id} className="border-b border-line last:border-b-0">
              <label className="flex min-h-[40px] cursor-pointer items-start gap-2.5 py-2 text-[13px] leading-snug text-ink">
                <input type="checkbox" className="mt-0.5 shrink-0" disabled={!canAct || busy !== null} checked={ticked.includes(x.id)} onChange={(e) => tick(x.id, e.target.checked)} />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{x.what}</span>
                {!first.has(x.id) && !byHand.has(x.id) && <span className="shrink-0 text-[11px]" style={{ color: ACCENTS.amber.base }}>new</span>}
                {x.at ? <span className="shrink-0 text-[11px] text-ink-faint">{ago(x.at)}</span> : null}
              </label>
              {x.full && <StepWhole text={x.full} />}
            </div>
          ))}
        </fieldset>
      )}
      {item.windowOnly && (
        <p className="mt-2 rounded-lg border border-line px-3 py-2 text-[12px] leading-relaxed text-ink-dim">
          {item.onlyThere ? "Its program takes no messages from outside, so this one is answered in its own window" : item.stopped ? "The question stands in that window" : "It stopped in the middle of its turn, so this one is answered in the session's own window"}
          {item.machine ? ` on ${item.machine}` : ""}.{item.onlyThere ? "" : " A message sent from here would only arrive afterwards."}
        </p>
      )}
      {question && open && canAct && !answerOnly && item.kindLabel !== ASK_LABEL.check && (
        <div className="mt-3">
          <KeepGoing pick={going} onPick={setPicked} until={forever} onUntil={owner && canPilot(item.sessionKey) ? setForever : undefined} sessionKey={item.sessionKey} keep={keep} onKeep={setKeep} told={item.going} owner={owner} disabled={busy !== null} />
        </div>
      )}
      {choices.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {choices.map((a) => (
            <button
              key={a.label}
              type="button"
              disabled={!canAct || busy !== null}
              onClick={() => void act(a, true)}
              className={`min-h-[44px] cursor-pointer rounded-xl border px-3 py-2 text-left text-[14px] font-medium leading-snug transition-opacity disabled:cursor-default disabled:opacity-40 ${wideWords(a.label) ? "w-full" : "min-w-[45%] flex-1"}`}
              style={{ borderColor: ACCENTS.violet.border, background: ACCENTS.violet.soft, color: ACCENTS.violet.base }}
            >
              {busy === a.label ? "Sending…" : goingLabel(a.label, going, until)}
            </button>
          ))}
        </div>
      )}
      {question && canAct && !open && (
        <button
          type="button"
          onClick={() => {
            if (words && !reply) setReply(words);
            setOpen(true);
          }}
          className="mt-1 min-h-[36px] cursor-pointer text-[12px] text-ink underline"
        >
          {words ? "Put the words in the answer box" : "Answer in your own words"}
        </button>
      )}
      {question && open && canAct && (
        <div className="mt-3 flex flex-col gap-2">
          <WriteBox value={reply} onText={setReply} onSend={() => busy === null && reply.trim() && void send()} enter="line" rows={2} placeholder={choices.length ? "Or answer in your own words…" : "Answer it here…"} className="w-full resize-y rounded-xl border border-line bg-transparent px-3 py-2 text-[16px] text-ink outline-none focus:border-[var(--page-accent)]" />
          <CameBack at={cameBack} clear={() => setReply("")} />
          <div className="flex items-center gap-2">
            <MicButton size={9} onFinal={(t) => setReply((x) => appendSpoken(x, t))} />
            <Btn kind="primary" disabled={busy !== null || !reply.trim()} onClick={() => void send()}>
              {busy === "reply" ? "Sending…" : "Send answer"}
            </Btn>
            <label className="flex shrink-0 items-center gap-1.5 text-[12px] text-ink-dim">
              <input type="checkbox" checked={answerOnly} onChange={(e) => setAnswerOnly(e.target.checked)} /> answer only
            </label>
          </div>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {(folds ? others.filter((a) => !a.rest) : others).map((a) => button(a))}
        {item.href && (
          <CardLink href={item.href} className={item.hrefLabel ? "flex min-h-[44px] items-center rounded-xl border px-4 text-[14px] font-medium" : "flex min-h-[36px] items-center rounded-xl border border-line px-3 text-[12px] text-ink-dim"} style={item.hrefLabel ? { borderColor: ACCENTS.violet.border, background: ACCENTS.violet.soft, color: ACCENTS.violet.base } : undefined}>
            {item.hrefLabel ?? "Open"}
          </CardLink>
        )}
        {!folds && also}
        {owner && <SnoozeButton item={item} disabled={busy !== null} onDone={onDone} />}
        {folds && (
          <button type="button" aria-expanded={rest} onClick={() => setRest(!rest)} className="min-h-[36px] shrink-0 cursor-pointer px-1 text-[12px] text-ink underline">
            {rest ? "less" : "more"}
          </button>
        )}
      </div>
      {folds && rest && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {seldom.map((a) => button(a, true))}
          {also}
        </div>
      )}
    </Card>
  );
}

/**
 * Rule 258: the one thing an alert was about, on top of the Inbox and before the rest of it. A session's question is read by
 * itself, so it doesn't wait for the list; anything else is the list's own card. What no longer waits says what became of it.
 */
export function AskedCard({ asked, listed, ready, left, canAct, owner, onDone, onClose }: { asked: { id: string; session?: string }; listed?: BoardItem; /** the list has been read: what isn't on it no longer waits */ ready: boolean; /** it was on the list and no longer is (rule 262): look what became of it */ left?: boolean; canAct: boolean; owner: boolean; onDone: (msg: SnoozeMsg, id: string) => void; onClose?: () => void }) {
  const session = /^(?:needs|next):/.test(asked.id) ? asked.session : undefined;
  const [v, setV] = useState<Read | null>(() => known(asked.id));
  const load = useCallback(async () => {
    if (!session) return;
    const r = await askFor(asked.id, session);
    // what was read stays when a later look fails: the buttons are still right
    setV((was) => (r.failed && was && !was.failed ? was : r));
    if (!r.failed) read.set(asked.id, { at: Date.now(), v: r });
  }, [asked.id, session]);
  useEffect(() => {
    if (left) void load();
  }, [left, load]);
  useEffect(() => {
    void load();
    // left open and come back to: it may have been answered on another device
    const vis = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", vis);
    return () => document.removeEventListener("visibilitychange", vis);
  }, [load]);
  // nobody answered: again in a moment; working on the answer: until it has said something
  useEffect(() => {
    if (!v?.failed && !v?.busy) return;
    const t = setTimeout(() => void load(), v.failed ? 4_000 : 15_000);
    return () => clearTimeout(t);
  }, [v, load]);

  const item = v?.item ?? (v && v.state !== "unknown" ? undefined : listed);
  if (item) {
    const done: Done = (m) => {
      if (!m.bad) read.delete(asked.id);
      onDone(m, item.id);
    };
    return <Waiting key={item.id} item={item} canAct={canAct} owner={owner} onDone={done} view={session ? (v ?? "asking") : undefined} onClose={onClose} />;
  }
  if (session ? !v || v.failed : !ready)
    return (
      <Card tone="amber">
        <p className="text-[13px] text-ink-dim">Opening what the alert was about…{v?.failed && v.note ? ` ${v.note} Trying again.` : ""}</p>
      </Card>
    );
  const say = settledSay(v ?? { state: "unknown" }, ago);
  return (
    <Card>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] text-ink-faint">{[v?.title, v?.machine].filter(Boolean).join(" · ") || "From the alert"}</p>
          <p className="mt-1 text-[15px] font-medium text-ink">{say.title}</p>
        </div>
        {onClose && (
          <button type="button" onClick={onClose} className="-my-1 min-h-[36px] shrink-0 cursor-pointer px-1 text-[12px] text-ink underline">
            Close
          </button>
        )}
      </div>
      <p className="mt-1 break-words text-[13px] leading-relaxed text-ink-dim">{say.line}</p>
      {v?.after ? <Said said={v.after} label={`${ago(v.after.at)} ago`} /> : v?.said && v.state !== "answered" ? <Said said={v.said} label="What it said" /> : null}
      {v?.note && <p className="mt-1 text-[12px] text-ink-dim">{v.note}</p>}
      {v?.key && (
        <div className="mt-3 flex">
          <Link href={sessionHref(v.key)} className="flex min-h-[36px] items-center rounded-xl border border-line px-3 text-[12px] text-ink-dim">
            Open the session
          </Link>
        </div>
      )}
    </Card>
  );
}
