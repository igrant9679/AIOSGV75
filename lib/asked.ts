import os from "os";
import { offerItem, readDismissed, sessionItem, type BoardItem } from "./board";
import { sinceAsked, standsAt, type AskedState, type Bit, type Words } from "./askedRules";
import { ownerWords } from "./frontDoorRules";
import { shortGoing } from "./keepGoingRules";
import { waitLasts } from "./needsYouRules";
import { eventsOfSession, type SessionEvent } from "./sessionEvents";
import { toolOfKey } from "./sessionTools";

/**
 * Rule 258: one session's question, by itself, for whoever tapped its alert: the card as it stands now, the whole
 * message it ended with, or what became of it. It reads that session's own reports and its thread where it lives, and
 * builds neither the Board (9 s when nobody looked for a while) nor the list of every session (1 MB on a phone).
 */
export interface AskedView {
  state: AskedState;
  /** it asked something else since: this is that question */
  newer?: true;
  /** waiting: the card, with its buttons */
  item?: BoardItem;
  /** the session, to name it when nothing waits */
  title?: string;
  machine?: string;
  key?: string;
  /** when it asked */
  asked?: number;
  /** the message it ended with, whole */
  said?: Words;
  answer?: Words;
  /** what it said after the answer */
  after?: Words;
  busy?: true;
  /** why the message isn't here */
  note?: string;
}

const LAN_MS = 8_000;

async function threadOf(key: string, host: string): Promise<Bit[]> {
  if (host.toLowerCase() === os.hostname().toLowerCase()) {
    const tool = toolOfKey(key);
    const { readThread } = await import("./sessionThread");
    const read = () => (tool ? readThread({ key, tool }, 400) : null);
    // a session that started a moment ago isn't in the list of files yet: the list is made, then read again
    const t = (await read()) ?? (await (await import("./sessions")).sessionsSnapshot().then(read, () => null));
    if (!t) throw new Error("its file isn't there any more");
    return t.entries as Bit[];
  }
  const { peerFetch } = await import("./peer");
  const t = await peerFetch<{ entries?: Bit[] }>(host, `/peer/thread?key=${encodeURIComponent(key)}`, { timeoutMs: LAN_MS });
  return Array.isArray(t?.entries) ? t.entries : [];
}

/** `offer`: the event is a finished turn's offer of a next step (rule 262), which never waited. */
export async function askedView(eventId: string, session: string, offer = false): Promise<AskedView> {
  const [{ readRemoteSessions }, { listJobs }] = await Promise.all([import("./sessionShare"), import("./sessionActions")]);
  const [files, jobs] = await Promise.all([readRemoteSessions().catch(() => []), listJobs().catch(() => [])]);
  const { readSnoozes, snoozedEvents, snoozeLasts } = await import("./snooze");
  const snoozes = readSnoozes();
  const extra: SessionEvent[] = [...files.flatMap((f) => (f.via === "lan" ? (f.events ?? []) : [])), ...snoozedEvents(snoozes)];
  const { events, dismissed } = await eventsOfSession(session, extra);
  if (!events.length) return { state: "unknown" };
  const last = events.reduce((a, b) => (b.ts > a.ts ? b : a));
  const asked = events.find((e) => e.id === eventId);
  // the machine it was on when it asked; a session that moved is read where it is now
  const host = last.host;
  let bits: Bit[] = [];
  let note: string | undefined;
  try {
    bits = await threadOf(session, host);
  } catch (e) {
    note = `Its whole message can't be read right now: ${host.toLowerCase() === os.hostname().toLowerCase() ? (e as Error).message : `${last.hostLabel || host} doesn't answer`}.`;
  }
  const away = readDismissed();
  // an answer shows in the thread once the session has taken it; one sent from here counts from the moment it is sent
  const sent = (since: number) => jobs.filter((j) => j.mode === "reply" && j.key === session && j.createdAt > since && j.status !== "error" && j.status !== "expired").sort((a, b) => a.createdAt - b.createdAt)[0];
  const s = standsAt({
    id: eventId,
    events,
    dismissed: (id) => dismissed(id) || Boolean(away[`${offer ? "next" : "needs"}:${id}`]),
    lasts: (e) => Math.max(waitLasts(e as SessionEvent), snoozeLasts(`needs:${e.id}`, e.ts, snoozes)), // rule 275
    answeredAt: (since) => {
      const e = events.find((x) => x.ts === since);
      return sinceAsked(bits, since).answer?.at ?? (e?.windowOnly ? null : (sent(since)?.createdAt ?? null));
    },
    wentOn: (since) => sinceAsked(bits, since).wentOn,
    now: Date.now(),
  });
  const e = (s.event ?? asked ?? last) as SessionEvent;
  const t = sinceAsked(bits, e.ts);
  const own = (w: Words | null | undefined): Words | undefined => (w ? { text: shortGoing(ownerWords(w.text)).trim().slice(0, 2000), at: w.at } : undefined);
  const from = sent(e.ts);
  // nobody answered it and nothing came after it: it stands as it was offered
  const offered = offer && s.state === "old" && e.id === eventId && !s.busy ? offerItem(e) : null;
  return {
    state: offered ? "offered" : s.state,
    ...(offered ? { item: offered } : {}),
    ...(s.newer ? { newer: true as const } : {}),
    ...(s.state === "waiting" ? { item: sessionItem(e) } : {}),
    title: e.title,
    machine: e.hostLabel,
    key: session,
    asked: e.ts,
    ...(t.said ? { said: t.said } : {}),
    ...(s.state === "answered" ? { answer: own(t.answer) ?? (from ? own({ text: String(from.prompt ?? ""), at: from.createdAt }) : undefined), ...(t.after && !s.busy ? { after: t.after } : {}) } : {}),
    ...(s.busy ? { busy: true as const } : {}),
    ...(note ? { note } : {}),
  };
}
