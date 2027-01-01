/**
 * A reply handed to an OPEN session (rule 59) and what came of it (rule 241). Pure, no imports:
 * scripts/test-live-reply.mjs.
 *
 * Such a reply is settled the moment the window takes it, with "Sent into the open session, as if you had typed it
 * there…" as its answer: the Board, the Claude app's panel and Flow showed that sentence for good, never what the session
 * said (2026-12-27: every reply on the Done list). The session's own hook does report the turn, so the answer is there:
 * the end of the first turn that began after the reply was handed over.
 */

export interface HandedJob {
  mode: string;
  status: string;
  key?: string;
  resultKey?: string;
  live?: boolean;
  /** given to a session at work, for its next step (rule 293), and when it read it */
  nextStep?: boolean;
  readAt?: number;
  reply?: string;
  /** who asked for it ("autopilot": only ever sent to a session that has finished its turn) */
  origin?: string;
  createdAt?: number;
  finishedAt?: number;
}

export interface TurnEvent {
  key: string;
  kind: string;
  ts: number;
  message?: string;
  /** a turn that ended by asking: how its reply began */
  said?: string;
  turnMs?: number;
  toolCalls?: number;
  windowOnly?: boolean;
}

export interface OpenSession {
  key: string;
  status: string;
  step?: string;
  /** when its current turn began */
  since?: number;
}

/** the two machines' clocks, and the seconds between handing over and typing in */
const SLACK_MS = 5_000;
/** the window asks for its messages every few seconds */
const TAKING_MS = 90_000;
/** a turn that is still going after this long is not this reply's any more */
const LONGEST_MS = 12 * 3600_000;

const SENT = "Sent into the open session, as if you had typed it";

/** Was this reply given to a session's own window? (`live` stays on the machine that has the session; its words travel.) */
export function handedOver(j: HandedJob): boolean {
  return j.mode === "reply" && j.status === "done" && (j.live === true || String(j.reply ?? "").startsWith(SENT));
}

/** What an answer that came too late says, at the tap or on the job (rule 242). */
export const TOO_LATE = "Not sent: that session has carried on since it asked this, so your answer could have landed on a different question. Open the session to see where it is now.";

/**
 * Has the session gone on since `since` (ms), when it asked its question? A tapped "Yes" answers the question it stood
 * under and no other: the owner may have answered in the session's own window meanwhile, and a message left for a busy
 * window is typed in when that turn ENDS, under whatever it asks then (rule 242). `lines` = the end of its transcript.
 * Any later message or reply counts; notes, side conversations and local commands don't. null = nothing dated in there
 * (read more of the file).
 */
export function movedOn(lines: string[], since: number): boolean | null {
  let dated = false;
  for (let k = lines.length - 1; k >= 0; k--) {
    const l = lines[k];
    if (!l.includes('"type":"user"') && !l.includes('"type":"assistant"')) continue;
    let o: { type?: string; isMeta?: boolean; isSidechain?: boolean; timestamp?: string; message?: { content?: unknown } };
    try {
      o = JSON.parse(l);
    } catch {
      continue; // the cut first line, or one being written
    }
    if ((o.type !== "user" && o.type !== "assistant") || o.isMeta || o.isSidechain || !o.timestamp) continue;
    const c = o.message?.content;
    if (o.type === "user" && /^\s*<(?:local-command|command-)/.test(typeof c === "string" ? c : "")) continue;
    const at = Date.parse(o.timestamp);
    if (!Number.isFinite(at)) continue;
    dated = true;
    if (at > since) return true;
    if (at < since - 60_000) return false; // in order: nothing later stands above it
  }
  return dated ? false : null;
}

export const ANSWERED = "Not sent: this question already has your answer, from a moment ago or from another device.";

/**
 * Does the question this reply answers have an answer already? (rule 242.) The session's transcript shows an answer only
 * once its window has typed it in, so two taps within those seconds (a phone and a tablet) would both be handed over,
 * and the second "Yes" would answer whatever the session asks next. One question takes one answer; one that failed
 * doesn't count. Compared by the question's own time, never by the clocks of the machines that sent them.
 */
export function answeredAlready(jobs: (HandedJob & { id: string; answers?: number })[], j: { id: string; key?: string; answers?: number }): boolean {
  if (!j.answers || !j.key) return false;
  return jobs.some((x) => x.id !== j.id && x.mode === "reply" && x.key === j.key && x.answers === j.answers && x.status !== "error" && x.status !== "expired");
}

const start = (s: string | undefined) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
/**
 * What went into a session's window and stands nowhere in its thread yet, because the session hasn't read it (rule 293): its page
 * shows it below the thread until then. A long step can take minutes, and the message seemed to be gone. `typed` = the messages in
 * its thread, `working` = it is in a turn (an idle one reads it within seconds). `from` = the time of the oldest entry the page has, when it
 * hasn't all of them: where a message from before that stands can't be seen, and it was read long ago (rule 343).
 */
export function unreadOf<J extends HandedJob & { prompt?: string; origin?: string }>(jobs: J[], key: string, typed: { ts: number; text: string }[], working: boolean, now: number, from = 0): J[] {
  return jobs.filter((j) => {
    if (!handedOver(j) || j.key !== key || j.readAt || j.origin === "autopilot") return false;
    const sent = j.finishedAt ?? j.createdAt ?? 0;
    if (sent < from) return false;
    const own = start(j.prompt);
    // a skill ("/name …") stands in the record in other words
    if (now - sent > (working && !own.startsWith("/") ? LONGEST_MS : 60_000)) return false;
    return !typed.some((e) => e.ts >= sent - SLACK_MS && start(e.text) === own);
  });
}

export type Settled<J> = J & {
  /** it went into a window: nothing here can stop it */
  handed?: true;
  /** what the session is doing with it now */
  step?: string;
};

/**
 * The reply as it stands: running while the session works on it, then done with what the session said. `events` are the
 * sessions' own reports (lib/sessionEvents.ts), `open` the sessions open now. Any other job comes back as it was.
 */
export function settleHanded<J extends HandedJob>(j: J, events: TurnEvent[], open: OpenSession[], now: number): Settled<J> {
  if (!handedOver(j)) return j;
  const key = j.key ?? j.resultKey;
  const sent = j.finishedAt ?? j.createdAt ?? 0;
  const later = events.filter((e) => e.key === key && e.ts >= sent - SLACK_MS).sort((a, b) => a.ts - b.ts);
  // the end of a turn, told by the session itself (a failed check or a note of Daedalus's own has no turn)
  const ends = later.filter((e) => !e.windowOnly && (e.kind === "finished" || e.kind === "waiting") && (e.turnMs !== undefined || e.toolCalls !== undefined));
  // a turn that was already going when the reply came is not its answer; one whose start is unknown is, once another ended before it,
  // or when no turn can have been going
  // …unless it was put into that very turn: then the turn's end is what came of it (rule 293)
  const inTurn = j.nextStep === true;
  const answer = inTurn ? ends.find((e) => e.ts >= (j.readAt ?? sent)) : ends.find((e, k) => (e.turnMs !== undefined ? e.ts - e.turnMs >= sent - SLACK_MS : k > 0 || j.origin === "autopilot"));
  if (answer) {
    const asks = answer.kind === "waiting" ? `It asks: ${answer.message ?? ""}`.trim() : "";
    const reply = answer.kind === "waiting" ? [answer.said, asks].filter(Boolean).join(" ") : answer.message || "It finished without a word. Its thread shows what it did.";
    return { ...j, handed: true, reply, finishedAt: answer.ts };
  }
  if (later.some((e) => e.kind === "ended")) return { ...j, handed: true, reply: "Its window was closed before it answered. The session's thread shows how far it got." };
  const s = open.find((x) => x.key === key);
  const busy = !!s && (s.status === "running" || s.status === "waiting") && now - sent < LONGEST_MS;
  // the machine that has the session knows whether it was read; one that only asked for it isn't told
  if (busy && inTurn && !j.readAt && (j.live || now - sent < TAKING_MS)) return { ...j, handed: true, status: "running", reply: undefined, step: "It reads this at its next step" };
  if (busy && inTurn) return { ...j, handed: true, status: "running", reply: undefined, step: `${j.readAt ? "It has read this. " : ""}${s.step ? `Now: ${s.step}` : "It is at work"}` };
  if (busy && s.since !== undefined && s.since < sent - SLACK_MS) return { ...j, handed: true, status: "running", reply: undefined, step: "In line in its open window: the session is still on what it was doing" };
  if (busy) return { ...j, handed: true, status: "running", reply: undefined, step: s.step ? `In its open window: ${s.step}` : "Working on it in its open window" };
  if (now - sent < TAKING_MS) return { ...j, handed: true, status: "running", reply: undefined, step: "Handed to its open window" };
  return { ...j, handed: true, reply: "Handed to its open window. The answer is in its thread." };
}
