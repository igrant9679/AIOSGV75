"use client";

import { useEffect, useSyncExternalStore } from "react";
import { leaveHere, leftHere, slotHere } from "@/lib/keptWords";
import { pageNet } from "@/lib/pageNet";
import type { HubEntry } from "@/lib/hubHistoryRules";
import { ended, loose, openTalk, packTalk, patchFor, stillOn, type Loose, type Talk, type TalkTurn, type Told } from "@/lib/hubTalkRules";

/**
 * Rule 385: the Hub's conversation, held outside the page so that leaving it ends nothing: what follows a job goes on, its answer is put
 * in here, and the page shows it when it is opened again. It is written into the browser as well (lib/hubTalkRules.ts says for how long),
 * for the page that is loaded anew. The rules are in lib/hubTalkRules.ts.
 */
interface State extends Talk {
  busy: boolean;
  /** goes up with "Start over": what was still under way for the talk before puts nothing into this one */
  round: number;
  /** goes up when the history has something new */
  kept: number;
}
const EMPTY: State = { turns: [], busy: false, round: 0, kept: 0 };
let state: State = EMPTY;
/** when something last changed in it */
let at = 0;
let slot: string | null = null;
let opened: Promise<Loose[]> | null = null;
const readers = new Set<() => void>();
const subscribe = (f: () => void) => {
  readers.add(f);
  return () => void readers.delete(f);
};

function change(next: Partial<State>, words = false): void {
  state = { ...state, ...next };
  if (words) {
    at = Date.now();
    if (slot) leaveHere(slot, packTalk(state), at);
    keepSoon();
  }
  for (const f of readers) f();
}

export const talkNow = (): State => state;
export const setTurns = (fn: (was: TalkTurn[]) => TalkTurn[]): void => {
  const turns = fn(state.turns);
  if (turns !== state.turns) change({ turns }, true);
};
/** A line of progress: shown, and neither written down nor counted as the talk's last word. */
export const showTurns = (fn: (was: TalkTurn[]) => TalkTurn[]): void => change({ turns: fn(state.turns) });
/** Is it still there? "Start over" took it away: nobody has to follow it then, the history gets its end from the job. */
export const inTalk = (id: string): boolean => state.turns.some((t) => t.job?.id === id || t.group?.id === id);
export const setBusy = (busy: boolean): void => change({ busy });
export const setHermes = (hermes: Talk["hermes"]): void => change({ hermes }, true);
/** An empty box, also while an answer is being waited for. What was asked stays under Recent questions. */
export const startOver = (): void => change({ turns: [], busy: false, hermes: undefined, gone: undefined, round: state.round + 1 }, true);
export const historyChanged = (): void => change({ kept: state.kept + 1 });

const post = async (url: string, body: unknown) => (await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();

/** One thing asked of the machine, and not waited for longer than it may take: a line that hangs would hold the box for hours. */
export const look = async <T,>(url: string, ms = 15_000): Promise<T> => (await fetch(url, { signal: AbortSignal.timeout(ms) })).json() as Promise<T>;
/** One question as the machine's history has it, and whether it is still working on it. Without `entry`: it couldn't be asked. */
export const keptEntry = (hid: string) => look<{ entry?: HubEntry | null; working?: boolean }>(`/api/hub/history?id=${encodeURIComponent(hid)}`, 10_000).catch(() => ({}) as { entry?: HubEntry | null; working?: boolean });

/** What is being followed in this page's life: nothing twice, and what nobody follows any more is taken up when the Hub is opened again. */
const followed = new Set<string>();
export async function follow(id: string, run: () => Promise<void>): Promise<void> {
  if (followed.has(id)) return;
  followed.add(id);
  try {
    await run();
  } finally {
    followed.delete(id);
  }
}

/** rule 158: each answer is patched into the question's entry as it arrives */
const told = new Map<string, Told>();
function keep(t: TalkTurn): void {
  if (!t.hid) return;
  const p = patchFor(t, told.get(t.hid));
  if (!p) return;
  told.set(t.hid, p.told);
  void post("/api/hub/history", { action: "patch", id: t.hid, ...p.body })
    .then(historyChanged)
    .catch(() => {});
}
let timer: ReturnType<typeof setTimeout> | undefined;
function keepSoon(): void {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const latest = new Map<string, TalkTurn>();
    for (const t of state.turns) if (t.who === "mc" && t.hid && !t.again) latest.set(t.hid, t);
    for (const t of latest.values()) keep(t);
  }, 700);
}

/** in which round each question was asked */
const rounds = new Map<string, number>();
/** A question has its place in the history now. */
export function askedAs(hid: string, q: string, round: number): void {
  rounds.set(hid, round);
  if (round === state.round) setTurns((x) => x.map((t, i) => (i === x.length - 1 && t.who === "you" && t.text === q && !t.hid ? { ...t, hid } : t)));
}
/** Was it asked in the talk that stands there now? */
export function inThis(hid: string | undefined): boolean {
  const round = hid ? rounds.get(hid) : undefined;
  return round === undefined || round === state.round;
}
/** What belongs to a question; after "Start over" that goes to the history alone. */
export function addTurn(t: TalkTurn): void {
  if (inThis(t.hid)) setTurns((x) => [...x, t]);
  else if (t.who === "mc" && !t.again) keep(t);
}

/** Once in a page's life: the talk this browser had, unless one has begun here already. Gives what was left unanswered in it. */
function open(): Promise<Loose[]> {
  return (opened ??= pageNet().then(() => {
    slot = slotHere("talk");
    if (state.turns.length) {
      leaveHere(slot, packTalk(state), at);
      return [];
    }
    const left = leftHere(slot);
    const was = openTalk(left, Date.now());
    if (!was || !left) return [];
    // what it says is in the history already, or will be put there by whoever answers it
    for (const t of was.turns) if (t.who === "mc" && t.hid && !(t.job && !ended(t.job.status))) told.set(t.hid, patchFor(t, undefined)!.told);
    change(was);
    at = left.at;
    return loose(was.turns);
  }));
}

/** Cards that wait here and were decided elsewhere meanwhile: in the Inbox, on Telegram, or with a press whose answer this page never got. */
export async function freshCards(): Promise<void> {
  for (const t of state.turns.filter((x) => x.card && !x.card.state && x.hid)) {
    const c = (await keptEntry(t.hid!)).entry?.card;
    if (c?.state && c.id === t.card!.id) setTurns((x) => x.map((y) => (y.card?.id === c.id && !y.card.state ? { ...y, card: { ...y.card, state: c.state } } : y)));
  }
}

/** The talk, for the page that shows it. `goOn` is asked about what nobody follows: when a page was loaded anew (then also about the question
 *  that has no answer), and each time the Hub is opened or looked at again. */
export function useTalk(goOn: (left: Loose[]) => void): State {
  const now = useSyncExternalStore(subscribe, talkNow, () => EMPTY);
  useEffect(() => {
    // come back to after an hour: a new one begins, as it does for a page that is loaded
    if (state.turns.length && !state.busy && !stillOn(state.turns, at, Date.now())) startOver();
    const first = !opened;
    const again = () => {
      const l = loose(state.turns).filter((x) => x.kind !== "question" && !followed.has(x.kind === "job" ? x.job.id : x.id));
      if (l.length) goOn(l);
      void freshCards();
    };
    const seen = () => document.visibilityState === "visible" && again();
    void open().then((l) => {
      if (first && l.length) goOn(l);
      again();
    });
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
    // once, when the page opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return now;
}
