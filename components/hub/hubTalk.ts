"use client";

import { useEffect, useSyncExternalStore } from "react";
import { leaveHere, leftHere, slotHere } from "@/lib/keptWords";
import { pageNet } from "@/lib/pageNet";
import { ended, loose, openTalk, packTalk, stillOn, type Loose, type Talk, type TalkTurn } from "@/lib/hubTalkRules";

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
export const setBusy = (busy: boolean): void => change({ busy });
export const setHermes = (hermes: Talk["hermes"]): void => change({ hermes }, true);
/** An empty box, also while an answer is being waited for. What was asked stays under Recent questions. */
export const startOver = (): void => change({ turns: [], busy: false, hermes: undefined, gone: undefined, round: state.round + 1 }, true);
export const historyChanged = (): void => change({ kept: state.kept + 1 });

const post = async (url: string, body: unknown) => (await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();

/** rule 158: each answer is patched into the question's entry as it arrives; while a job runs only its state, not every progress line */
const sent = new Map<string, string>();
function keep(t: TalkTurn): void {
  if (!t.hid) return;
  const running = !!t.job && !ended(t.job.status);
  const body = { ...(running ? {} : { answer: t.text }), via: t.via, card: t.card, job: t.job, group: t.group };
  const sig = JSON.stringify(body);
  if (sent.get(t.hid) === sig) return;
  const first = !sent.has(t.hid);
  sent.set(t.hid, sig);
  void post("/api/hub/history", { action: "patch", id: t.hid, ...(first && running ? { answer: t.text } : {}), ...body })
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
/** What belongs to a question; after "Start over" that goes to the history alone. */
export function addTurn(t: TalkTurn): void {
  const round = t.hid ? rounds.get(t.hid) : undefined;
  if (round === undefined || round === state.round) setTurns((x) => [...x, t]);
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
    for (const t of was.turns) if (t.who === "mc" && t.hid && !(t.job && !ended(t.job.status))) sent.set(t.hid, JSON.stringify({ answer: t.text, via: t.via, card: t.card, job: t.job, group: t.group }));
    change(was);
    at = left.at;
    return loose(was.turns);
  }));
}

/** The talk, for the page that shows it. `goOn` is asked once about what a page that was loaded anew left unanswered. */
export function useTalk(goOn: (left: Loose[]) => void): State {
  const now = useSyncExternalStore(subscribe, talkNow, () => EMPTY);
  useEffect(() => {
    // come back to after an hour: a new one begins, as it does for a page that is loaded
    if (state.turns.length && !state.busy && !stillOn(state.turns, at, Date.now())) startOver();
    const first = !opened;
    void open().then((l) => first && l.length && goOn(l));
    // once, when the page opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return now;
}
