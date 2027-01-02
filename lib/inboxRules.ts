/**
 * The Inbox's rules (rule 86): the morning brief and what a phone notification says. Pure and client-safe:
 * no files, no network; tested by scripts/test-inbox.mjs.
 */
export interface InboxItem {
  id: string;
  kind: string;
  kindLabel: string;
  title: string;
  detail?: string;
  /** the page that shows it in full */
  href?: string;
  state: "waiting" | "snoozed" | "pending" | "running" | "done" | "failed";
  /** rule 275: until when it is put off; and when it came back from a snooze, for a day */
  snooze?: { until: number };
  back?: number;
  machine?: string;
  at?: number;
  /** its own agent already told the owner (rule 147): no second notification */
  told?: boolean;
  /** what it is about, when its id changes while it stays the same thing */
  about?: string;
  /** rule 310: one card for several steps of a session: the ids each would have as a card of its own */
  same?: string[];
  /** rule 299: it has to be answered by a certain time, and that is near: the phone is told once for each `at`, in these words */
  remind?: { at: number; lead: string; text: string };
  /** a session's card: the session, and when the owner last wrote to it (rule 251) */
  sessionKey?: string;
  wroteAt?: number;
  /** when the owner last wrote in the session's OWN window; unset when their last words went through Daedalus (rule 259) */
  hereAt?: number;
  /** it was told to keep going without the owner (rule 250) */
  going?: unknown;
  /** what was asked, when it was asked in words */
  asked?: string;
  /** and the start of the answer */
  answer?: string;
  /** rule 249: a card's whole message */
  words?: { label: string; text: string; quiet?: boolean };
  /** its buttons: one that has any stands for itself */
  actions?: unknown[];
  /** one line for several machines: their names */
  machines?: string[];
  /** rule 380: something stands still until it is answered, or its time is within a day */
  holds?: boolean;
}
export interface BriefLine {
  title: string;
  kindLabel: string;
  machine?: string;
}
export interface Brief {
  /** rule 150: today from the owner's standing agents (owner only; added by the route) */
  agents?: { lines: string[]; short: string } | null;
  /** rule 238: today's written brief, in Markdown (owner only; added by the route); `marks` (rule 270): its points that are done */
  written?: { text: string; at: number; marks?: Record<string, { done: boolean; by: "daedalus" | "you"; at: number; why?: string }>; looked?: { at: number; error?: string } } | null;
  /** what "since" means for this brief */
  since: number;
  /** one sentence: the whole brief */
  line: string;
  /** rule 383: the same for a phone: what waits, what to do first (a line each), and what else there is to tell */
  phone: { head: string; first: string[]; news: string };
  waiting: number;
  /** rule 382: "4 wait in Barn, 1 holds something up", a phrase for each of the owner's other networks */
  elsewhere?: string[];
  running: number;
  finished: BriefLine[];
  finishedCount: number;
  /** rule 345: what sessions got done, in their own words: one line each, the newest, and how many there are */
  did?: { title: string; machine?: string; key?: string; n: number; text: string }[];
  /** …and the sessions that aren't listed there any more */
  didMore?: { sessions: number; n: number };
  /** updates, checks and setup changes that finished: counted, not listed */
  upkeep: number;
  failed: BriefLine[];
  failedCount: number;
  machinesUp: number;
  machines: number;
  machinesDown: string[];
  /** the owner's own to-dos in Work */
  yours: number;
}

/**
 * Rule 224: a session that only looked at something, or tried something out, for whoever is working on Daedalus. The
 * names are the ones those sessions are given ("… (read only)", "A read-only look …", "Checking the Hub after an
 * update"). On the evening of 25 Dec 2026 ten of the twelve lines under Finished were these, and the Inbox's own list
 * was eleven update jobs: the two things the owner had asked for were not to be found. They are counted, not listed;
 * one that FAILS is listed like any other.
 */
const LOOK_RE = /\(read[- ]only\)|(?:^|: )a read-only look\b|^checking the hub after\b|(?:^|: )a test for the owner\b/i;
export function isLook(i: { kind: string; title: string; asked?: string }): boolean {
  return i.kind === "job" && (LOOK_RE.test(i.title) || /^a (?:read-only look|test) for the owner\b/i.test(i.asked ?? ""));
}

/**
 * Finished work as a person would list it: one line for Daedalus's own updates, however many there were and however many
 * machines took them (rule 289: on a day of eleven releases they were the whole list, and nothing a session finished was on
 * it), one for the same thing done several times, and no looks. Newest first; `items` hold only finished ones.
 */
export function foldFinished<T extends InboxItem>(items: T[]): { items: T[]; looks: number } {
  const out: T[] = [];
  const updates = new Map<string, { where: Set<string>; first: T }>();
  const same = new Map<string, { n: number; where: Set<string>; index: number }>();
  let looks = 0;
  for (const i of [...items].sort((a, b) => (b.at ?? 0) - (a.at ?? 0))) {
    if (isLook(i)) {
      looks++;
      continue;
    }
    // "Suggested next" with its Dismiss: the button is for this one alone
    if (i.actions?.length) {
      out.push(i);
      continue;
    }
    if (i.kindLabel === "Update") {
      const to = /(?:→|->)\s*([0-9a-f]{7,})\b/.exec(i.detail ?? "")?.[1] ?? "";
      const u = updates.get(to);
      if (u) u.where.add(i.machine ?? i.id);
      else {
        updates.set(to, { where: new Set([i.machine ?? i.id]), first: i });
        if (updates.size === 1) out.push(i); // the newest stands for them all; the words are put in below
      }
      continue;
    }
    const key = `${i.kindLabel}|${i.title.toLowerCase().replace(/\s+/g, " ").trim()}`;
    const s = same.get(key);
    if (s) {
      s.n++;
      if (i.machine) s.where.add(i.machine);
      continue;
    }
    same.set(key, { n: 1, where: new Set(i.machine ? [i.machine] : []), index: out.length });
    out.push(i);
  }
  const [newest] = updates;
  if (newest) {
    const [to, u] = newest;
    const n = u.where.size;
    const times = updates.size > 1 ? ` ${updates.size} times${to ? `, now ${to}` : ""}` : to ? ` to ${to}` : "";
    out[out.indexOf(u.first)] = { ...u.first, title: `Daedalus updated${times}${n > 1 ? ` on ${n} machines` : ""}`, detail: [...u.where].join(", "), answer: undefined, machine: n > 1 ? undefined : u.first.machine, ...(n > 1 ? { machines: [...u.where] } : {}), href: "/fleet#versions" };
  }
  for (const s of same.values()) {
    if (s.n < 2) continue;
    const i = out[s.index];
    const n = s.where.size;
    // several replies to one session, one request on several machines, or the same thing again
    const count = i.kindLabel === "Reply" ? `${s.n} replies` : n === s.n ? `on ${n} machines` : `${s.n} times`;
    out[s.index] = { ...i, title: `${i.title} (${count})`, machine: n === 1 ? [...s.where][0] : undefined, ...(n > 1 ? { machines: [...s.where] } : {}) };
  }
  return { items: out, looks };
}

/**
 * The Board with its Done list as a person would read it (rule 241). After a day of releases LSI Media's held 52 cards,
 * 36 of them "Update Daedalus", and CommunityForce's nothing else (2026-12-27). Only what is shown changes: the brief and
 * the alerts read the whole list. `folded` says what stands behind the shorter one.
 */
export function foldBoard<B extends { items: InboxItem[]; counts: Record<InboxItem["state"], number> }>(b: B): B & { folded: { updates: number; lines: number; looks: number } } {
  const done = b.items.filter((i) => i.state === "done");
  const f = foldFinished(done);
  const updates = done.filter((i) => i.kindLabel === "Update").length;
  return { ...b, items: [...b.items.filter((i) => i.state !== "done"), ...f.items], counts: { ...b.counts, done: f.items.length }, folded: { updates, lines: f.items.filter((i) => i.kindLabel === "Update").length, looks: f.looks } };
}

export const BRIEF_HOURS = 16;
const BRIEF_SESSIONS = 6;
/** housekeeping: it matters when it fails, not when it works */
const UPKEEP = new Set(["Update", "Check", "Setup change"]);
const tidy = (t: string) => (/^You are reviewing changes another coding session made/.test(t) ? "Second opinion on the changes" : t);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What happened while you were away (the last 16 hours unless told since when), and what waits. No model: counts and titles. */
export function briefFrom(board: { items: InboxItem[]; machines?: { label: string; online: boolean }[]; yours?: number; /** rule 382: what waits in the owner's other networks */ elsewhere?: { name: string; waiting: number; holds: number }[] }, now: number, sinceIn?: number, got?: (since: number) => NonNullable<Brief["did"]>): Brief {
  const since = sinceIn && sinceIn > now - 7 * 24 * 3600e3 && sinceIn < now ? sinceIn : now - BRIEF_HOURS * 3600e3;
  const did = got?.(since) ?? [];
  // a session that said what it got done stands there, not under Finished as well
  const told = (i: InboxItem) => did.some((d) => d.key && (i.sessionKey === d.key || i.href?.includes(encodeURIComponent(d.key))));
  const line = (i: InboxItem): BriefLine => ({ title: tidy(i.title), kindLabel: i.kindLabel, machine: i.machine });
  const recent = (i: InboxItem) => typeof i.at === "number" && i.at >= since;
  // an offered next step sits with the finished work on the Board, but it isn't something that got done
  const allDone = board.items.filter((i) => i.state === "done" && recent(i) && !i.id.startsWith("next:") && !told(i)).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const upkeepOnes = allDone.filter((i) => UPKEEP.has(i.kindLabel));
  // rule 224: looks are counted with the upkeep, and the same thing done several times is one line
  const { items: finished, looks } = foldFinished(allDone.filter((i) => !UPKEEP.has(i.kindLabel)));
  const upkeep = upkeepOnes.length + looks;
  const failed = board.items.filter((i) => i.state === "failed" && (recent(i) || i.at === undefined)).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const waiting = board.items.filter((i) => i.state === "waiting").length;
  const held = board.items.filter((i) => i.state === "waiting" && i.holds).length;
  const running = board.items.filter((i) => i.state === "running").length;
  const ms = board.machines ?? [];
  const down = ms.filter((m) => !m.online).map((m) => m.label);
  // holdSay in lib/snoozeRules.ts, written out: this file imports nothing
  const parts = [waiting ? `${plural(waiting, "thing is", "things are")} waiting on you${held && held < waiting ? `, ${held} ${held === 1 ? "holds" : "hold"} something up` : ""}` : `Nothing is waiting on you${board.elsewhere?.length ? " here" : ""}`];
  const elsewhere = (board.elsewhere?.slice(0, 3) ?? []).map((n) => `${n.waiting} ${n.waiting === 1 ? "waits" : "wait"} in ${n.name}${n.holds ? `, ${n.holds} ${n.holds === 1 ? "holds" : "hold"} something up` : ""}`);
  parts.push(...elsewhere);
  const beside = parts.length; // what follows is news, not what waits
  const steps = did.reduce((n, d) => n + d.n, 0);
  if (steps) parts.push(`${plural(steps + finished.length, "thing", "things")} got done`);
  else if (finished.length) parts.push(`${finished.length} finished`);
  if (failed.length) parts.push(`${failed.length} didn't finish`);
  if (running) parts.push(`${running} running now`);
  if (down.length) parts.push(`${down.length === 1 ? `${down[0]} is` : `${down.length} machines are`} off`);
  const phone = { head: parts[0], first: firstOf(board.items), news: parts.slice(beside).join(" · ") };
  return { since, line: `${parts.join(" · ")}.`, phone, waiting, ...(elsewhere.length ? { elsewhere } : {}), running, finished: finished.slice(0, 12).map(line), finishedCount: finished.length, ...(did.length ? { did: did.slice(0, BRIEF_SESSIONS) } : {}), ...(did.length > BRIEF_SESSIONS ? { didMore: { sessions: did.length - BRIEF_SESSIONS, n: did.slice(BRIEF_SESSIONS).reduce((n, d) => n + d.n, 0) } } : {}), upkeep, failed: failed.slice(0, 8).map(line), failedCount: failed.length, machinesUp: ms.length - down.length, machines: ms.length, machinesDown: down, yours: board.yours ?? 0 };
}

/**
 * Rule 258: the Inbox with that one waiting thing on top, open. `session` goes along so that a session's next question
 * is found when this one is settled. An id no link can carry opens the Inbox as it is.
 */
export function askHref(i: { id: string; sessionKey?: string }): string {
  if (!ASKED_ID.test(i.id)) return "/inbox";
  return `/inbox?open=${encodeURIComponent(i.id)}${i.sessionKey && ASKED_KEY.test(i.sessionKey) ? `&session=${encodeURIComponent(i.sessionKey)}` : ""}`;
}
const ASKED_ID = /^[\w:.@|/ -]{1,140}$/;
const ASKED_KEY = /^[a-z]{2,12}:[\w.-]{1,120}$/;
/** …read back from the address. */
export function askedIn(search: string): { id: string; session?: string } | null {
  const q = new URLSearchParams(search);
  const id = q.get("open") ?? "";
  if (!ASKED_ID.test(id)) return null;
  const session = q.get("session") ?? "";
  return { id, ...(ASKED_KEY.test(session) ? { session } : {}) };
}

/** Rule 262: the Inbox, one thing at a time, with these first (an alert about several things). */
export function roundHref(ids: string[]): string {
  let q = "";
  for (const id of ids) {
    if (!ASKED_ID.test(id)) continue;
    const more = `${q ? `${q},` : ""}${encodeURIComponent(id)}`;
    if (more.length > 260) break; // a link longer than a notification can carry opens the plain Inbox
    q = more;
  }
  return `/inbox?one=${q || "1"}`;
}
/** …read back from the address: the ids to begin with (none for a plain "one=1"), or null when it isn't asked for. */
export function roundIn(search: string): string[] | null {
  const one = new URLSearchParams(search).get("one");
  if (!one) return null;
  return one === "1" ? [] : [...new Set(one.split(",").filter((id) => ASKED_ID.test(id)))].slice(0, 12);
}

/** The ids a link opens, whichever of the two it is: several alerts in one keep them all. */
export const namedIn = (search: string): string[] => {
  const one = askedIn(search);
  return one ? [one.id] : (roundIn(search) ?? []);
};
/** What a run keeps is several questions on one card: a tap on the alert about one with a time opens that one, by itself (rule 299). */
const noteHref = (i: InboxItem): string => (i.remind && i.id.startsWith("pilot-ask:") ? roundHref([i.id]) : askHref(i));

export interface PushNote {
  title: string;
  body: string;
  /** one notification per tag: a newer one replaces it */
  tag: string;
  url: string;
  /** the same page on the web front, in the network it is about (rule 257); the Hermes app opens this one too */
  front?: string;
  /** it is about another network than the browser's own (rule 257) */
  away?: boolean;
  /** tags of earlier notifications that are settled: the device takes them away (rule 259) */
  done?: string[];
}
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** What it asks, cut to fit: the question it ends with stays whole and what stands before it gives way (rule 241). */
export function clipAsk(s: string, n: number): string {
  if (s.length <= n) return s;
  const ask = s.split(/(?<=[.!?…])\s+(?=[A-Z0-9"'])/).pop() ?? "";
  const room = n - ask.length - 2;
  if (!/\?(?:\s*\([^()]*\))?$/.test(ask) || room < 0) return clip(s, n);
  const before = s.slice(0, s.length - ask.length).trim();
  return room < 20 ? ask : `${before.slice(0, room).replace(/[\s.…]+\S*$/, "")}… ${ask}`;
}

/**
 * What is needed, in the words an alert starts with (rule 213): a phone's list shows only the start of a line. Keys are
 * the Board's labels for a waiting session (needsYouRules ASK_LABEL); any other label is short enough as it is.
 */
const LEAD: Record<string, string> = {
  "Waiting for you to sign in": "Sign-in needed",
  "Waiting for your go-ahead": "Go-ahead needed",
  "Waiting for your answer": "Answer needed",
  "Waiting for you to do something": "Your step needed",
  "Its check failed": "Check failed",
};
/** longest title of an alert: with its day and time it is still a name Hermes takes (100 characters) */
export const ALERT_TITLE_MAX = 80;
const cutTo = (s: string, n: number) => {
  const c = [...s]; // by character, so an emoji is never cut in half
  return c.length > n ? `${c.slice(0, n - 1).join("").trimEnd()}…` : s;
};
/** " (machine)" after a waiting item's name, unless the name says it already */
const whereOf = (i: InboxItem) => (i.machine && !i.title.toLowerCase().includes(i.machine.toLowerCase()) ? ` (${i.machine})` : "");

/** One waiting item on one line, for the morning message (rule 238): "Go-ahead needed: Producer app (Legion7): Shall I …?" */
export function waitingLine(i: InboxItem, max = 160): string {
  const asks = (i.detail ?? "").replace(/\s+/g, " ").trim();
  return `${LEAD[i.kindLabel] ?? i.kindLabel}: ${cutTo(i.title.replace(/\s+/g, " ").trim(), 90)}${whereOf(i)}${asks ? `: ${clipAsk(asks, max)}` : ""}`;
}

/**
 * The notification for things that just started waiting. One item: what it needs, its name and its machine, all in the
 * title (rule 213: the Hermes app lists alerts by title alone); a long name is shortened, never the machine. Several
 * are counted, the first three named; `all`: how many wait now, with those the phone was told about before.
 */
export function waitingNote(fresh: InboxItem[], all = fresh.length): PushNote | null {
  if (!fresh.length) return null;
  const first = (i: InboxItem) => cantWait(i) || Boolean(i.remind);
  const soon = fresh.filter(first);
  if (soon.length && fresh.length > 1) {
    // rule 264: what runs out in minutes (or has a time that is near, rule 299) is what the phone has to say; the rest came along with it
    const rest = fresh.filter((i) => !first(i));
    if (soon.length === 1) {
      const one = waitingNote(soon)!;
      return { ...one, body: `${clipAsk(one.body, 220)} · and ${rest.length} more ${rest.length === 1 ? "thing waits" : "things wait"}`, url: roundHref([...soon, ...rest].map((i) => i.id)) };
    }
    fresh = [...soon, ...rest];
  }
  if (fresh.length === 1) {
    const i = fresh[0];
    const lead = i.remind?.lead ?? LEAD[i.kindLabel] ?? i.kindLabel;
    const name = i.title.replace(/\s+/g, " ").trim();
    const where = whereOf(i);
    const short = cutTo(name, Math.max(20, ALERT_TITLE_MAX - [...`${lead}: ${where}`].length));
    // under it: the whole name when it was shortened, then what it asks (rule 219), else what the Board calls it
    // …and of a card that sends a message, the message itself: that is what a yes is for (rule 249)
    const says = i.kind === "card" && i.words && !i.words.quiet ? `“${i.words.text.replace(/\s+/g, " ").trim()}”` : "";
    const asks = (i.remind?.text ?? (says || (i.detail ?? ""))).replace(/\s+/g, " ").trim();
    const whole = short !== name ? clip(name, (asks ? 100 : 180) - where.length) + where : "";
    const body = [i.back ? "Snoozed until now" : "", whole, asks ? clipAsk(asks, whole ? 170 : 280) : ""].filter(Boolean).join(" · ") || (lead !== i.kindLabel ? i.kindLabel : "Waiting on you");
    // rule 258: the Inbox with this one on top. A session's own page brought the whole list of sessions first (1.5 MB)
    return { title: `${lead}: ${short}${where}`, body, tag: waitTag(i.id), url: noteHref(i) };
  }
  return { title: `${fresh.length} things are waiting on you`, body: fresh.slice(0, 3).map((i) => cutTo(i.title.replace(/\s+/g, " ").trim(), 60) + whereOf(i)).join(" · ") + (fresh.length > 3 ? ` · and ${fresh.length - 3} more` : "") + (all > fresh.length ? ` · ${all} wait in all` : ""), tag: MANY_TAG, url: roundHref(fresh.map((i) => i.id)) };
}

/** How many things the phone's brief names, and how long it may be (the sender's own limit is 320 characters). */
const FIRST = 3, BRIEF_MAX = 300;
/** a name cut where a word ends, without the period at its end */
const shortName = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim().replace(/\.$/, "");
  return [...t].length > n ? `${cutTo(t, n).slice(0, -1).replace(/[\s,;:·–-]+\S{0,20}$/, "")}…` : t;
};
/**
 * Rule 383: what to do first, a line each: what holds something up (rule 380), in the order it came (the Board's own).
 * With more of them than lines, several of one kind share one. A machine's or an agent's card says in its title what it
 * is; anything else is a name, so what it needs stands before it.
 */
export function firstOf(items: InboxItem[], most = FIRST): string[] {
  const holds = items.filter((i) => i.state === "waiting" && i.holds);
  const kinds = new Map<string, InboxItem[]>();
  for (const i of holds) {
    const key = holds.length > most ? i.kindLabel : i.id;
    kinds.set(key, [...(kinds.get(key) ?? []), i]);
  }
  return [...kinds.values()].slice(0, most).map(([i, ...more]) => {
    const says = (i.kind === "fleet" || i.kind === "agent") && !i.kindLabel.endsWith(" overdue");
    return `${says ? "" : `${LEAD[i.kindLabel] ?? i.kindLabel}: `}${shortName(i.title, 80)}${whereOf(i)}${more.length ? `, and ${more.length} more like it` : ""}`;
  });
}

/**
 * The morning brief on the phone. `points`: the first things the written brief says (rule 238); they stand in for the
 * counts, except what waits. On a day without one (a weekend) it was counts alone, "7 things are waiting on you": rule
 * 383 names what to do first. Whole lines, as many as fit.
 */
export function briefNote(b: Brief, points: string[] = []): PushNote {
  const note = (body: string): PushNote => ({ title: "Morning brief", body, tag: "brief", url: "/inbox#brief" });
  if (points.length) return note(clip([b.waiting ? `${b.waiting} waiting on you` : "", ...(b.elsewhere ?? []), ...points.map((p) => clip(p, 130))].filter(Boolean).join(" · "), 280));
  const { head, first, news } = b.phone;
  const lines = [
    `${head}${!first.length ? "." : first.length === b.waiting ? ":" : ". First:"}`,
    ...first.map((f) => `• ${f}`),
    ...(b.elsewhere ?? []).map((e) => `${e}.`),
    b.agents?.short ? `Today: ${b.agents.short}.` : "",
    news ? `${news}.` : "",
  ];
  return note(lines.filter(Boolean).reduce((body, l) => (!body ? clip(l, BRIEF_MAX) : body.length + 1 + l.length <= BRIEF_MAX ? `${body}\n${l}` : body), ""));
}

/** A session that says again what the owner was told, with nothing written to it since, rings again only after this long. */
export const AGAIN_MS = 3600e3;

/** Rule 363: what is to be allowed or sent stands in its alert letter for letter; any other alert loses its Markdown signs. */
export const letterForLetter = (i: InboxItem): boolean => i.kind === "permission" || i.kind === "approval" || i.kind === "card";

/** A waiting item's notification: one per item, at most 60 characters. */
export const waitTag = (id: string): string => `wait-${id}`.slice(0, 60);

/**
 * Rule 259: whoever wrote in a session's own window this recently is taken to be sitting there. Its question waits
 * `alertsWait` minutes before the phone rings, and doesn't ring at all when it is answered by then. On 26-29 December
 * 2026 23 of 83 session alerts (15 of 35 on the 29th) rang for a question answered there within five minutes.
 */
export const HERE_MS = 15 * 60e3;
/** minutes a question waits for whoever sits at its session; 0 = ring at once */
export const ALERT_WAITS = [0, 5, 10] as const;
export const cleanAlertsWait = (v: unknown): number => (ALERT_WAITS.some((x) => x === v) ? (v as number) : 5);

/**
 * When the owner last wrote in the session's own window, or undefined: not known, or their last words were sent from
 * Daedalus (a reply, or the request that started it). Whoever answers from a phone puts it away again, so the next question has
 * to ring at once.
 */
export function wroteHere(n: { key: string; ts: number; turnMs?: number }, jobs: { mode: string; key?: string; resultKey?: string; liveKey?: string; createdAt?: number; startedAt?: number }[]): number | undefined {
  if (typeof n.turnMs !== "number") return undefined;
  const wrote = n.ts - n.turnMs;
  const sent = jobs.some((j) => (j.mode === "reply" || j.mode === "new") && [j.key, j.resultKey, j.liveKey].includes(n.key) && typeof j.createdAt === "number" && j.createdAt <= n.ts && Math.max(j.createdAt, j.startedAt ?? 0) >= wrote - 2 * 60e3);
  return sent ? undefined : wrote;
}

/** Is its question put to somebody sitting at it? Not a session told to keep going: its owner has left it to it. */
export const atItsWindow = (i: Pick<InboxItem, "at" | "hereAt" | "going">): boolean => i.at !== undefined && i.hereAt !== undefined && !i.going && i.at - i.hereAt <= HERE_MS;

/** Questions waiting out their minutes, by session, and how many were settled before they rang. */
export interface Hold {
  ms: number;
  /** `since`: when its question was first seen here; `here`: when the owner had last written in it, by that machine's clock */
  held: Record<string, { id: string; since: number; here: number }>;
  spared: number;
}

/** under which the phone was told that this one's time is near */
const dueKeyOf = (i: InboxItem): string => (i.remind ? `due:${i.sessionKey ?? i.about ?? i.id}|${i.remind.at}` : "");

/**
 * Which waiting items are new since the ids already told about. `seen` gains them. Items that left are forgotten after two weeks.
 *
 * Rule 251: a turn doesn't always begin with the owner. A session whose background job reports in carries on by itself
 * and ends with the same list of what waits, which is a new card with a new id: three alerts in eleven minutes for one
 * session nobody had written to (2026-12-28). So the same KIND of ask from the same session, with no word from the
 * owner since the last alert, updates its card in silence; if it still stands an hour after that alert, it is told. Another
 * kind (a sign-in after a question) always rings, and so does a card that doesn't know when the owner last wrote.
 *
 * Rule 275: what came back from a snooze is new again, once: the owner chose that time, so nothing here holds it back.
 *
 * Rule 299: a question that has to be answered by a certain time is told once more when that time is near, also one that
 * didn't ring when it was asked (what an Autopilot run keeps while it goes on).
 *
 * Rule 259: with `hold`, a question put to somebody sitting at its session isn't new until its minutes are over. The
 * minutes are counted from the first card since the owner wrote, so a session that asks again by itself can't push them on.
 */
export function freshWaiting(items: InboxItem[], seen: Record<string, number>, now: number, hold?: Hold): InboxItem[] {
  const out: InboxItem[] = [];
  const still = new Set<string>();
  for (const i of items) {
    if (i.state !== "waiting") continue;
    const session = i.sessionKey ? `told:${i.sessionKey}|${i.kindLabel}` : "";
    // rule 310: a card for several steps is no news when one of them was told already, on a card of its own or another
    const told = seen[i.id] || i.same?.some((id) => seen[id] || seen[`step:${id}`]);
    const back = i.back !== undefined && (seen[i.id] ?? 0) < i.back;
    const dueKey = dueKeyOf(i);
    const near = Boolean(dueKey && !seen[dueKey]);
    if (back || near || (!told && !i.told)) {
      const last = session ? seen[session] : undefined;
      if (!back && !near && last && i.wroteAt !== undefined && i.wroteAt < last && now - last < AGAIN_MS) continue; // not marked as told: it is still due
      if (!back && !near && hold && hold.ms > 0 && i.sessionKey && atItsWindow(i)) {
        const was = hold.held[i.sessionKey];
        const same = was && i.hereAt! <= was.here + 1000; // nothing written since: the same wait, whatever its card's id
        if (was && !same) hold.spared++; // answered, and it asks the next thing already
        // a clock that runs ahead must not make it wait longer
        const since = same ? was.since : Math.min(i.at!, now);
        if (now < since + hold.ms) {
          hold.held[i.sessionKey] = { id: i.id, since, here: i.hereAt! };
          still.add(i.sessionKey);
          continue;
        }
        delete hold.held[i.sessionKey];
      }
      out.push(i);
      if (session) seen[session] = now;
      if (dueKey) seen[dueKey] = now;
    }
    seen[i.id] = now;
    for (const id of i.same ?? []) seen[`step:${id}`] = now;
  }
  for (const [id, t] of Object.entries(seen)) if (now - t > 14 * 24 * 3600e3) delete seen[id];
  if (hold)
    for (const [key, h] of Object.entries(hold.held)) {
      if (still.has(key)) continue;
      delete hold.held[key];
      if (!out.some((i) => i.sessionKey === key || i.id === h.id)) hold.spared++;
    }
  return out;
}

/**
 * Rule 264: alerts that come close together ring once. After a ring, whatever starts waiting within `alertsGather` minutes comes
 * as one notification when they are over; what is settled by then never rings. The minutes end early when everything the last
 * ring told of has been dealt with: whoever has done that is ready for the next thing. On 29 December 2026 the phone rang 90
 * times; replayed, that day's alerts make 70 with ten minutes and 48 with thirty.
 */
export const ALERT_GATHERS = [0, 10, 30] as const;
export const cleanAlertsGather = (v: unknown): number => (ALERT_GATHERS.some((x) => x === v) ? (v as number) : 10);

/** The last ring for something that waits. `ids`: what it told of; empty when that isn't known here (another network's). */
export interface Ring {
  at: number;
  ids: string[];
}
/** Runs out in ten minutes: an AI's permission request (rule 22) and a change that waits for a yes (rule 47). Never gathered. */
export const cantWait = (i: Pick<InboxItem, "id">): boolean => /^(?:perm|card):/.test(i.id);

/** May the phone ring now? `waits`: the ids that wait at this moment (null: not known); `since`: when each new thing began to wait for its ring. */
export function mayRing(ring: Ring | null, now: number, ms: number, waits: Set<string> | null, since: number[] = []): boolean {
  if (!(ms > 0) || !ring || now - ring.at >= ms || ring.at > now + 60e3) return true; // …or the clock was set back
  if (waits && ring.ids.length && !ring.ids.some((id) => waits.has(id))) return true;
  return since.some((t) => now - t >= ms); // rings of the other network's in between can't keep it waiting
}

export interface Gather {
  ms: number;
  ring: Ring | null;
  /** what waits for its ring, by session (else by id), and since when */
  held: Record<string, number>;
  /** settled before it rang */
  spared: number;
}
/**
 * `freshWaiting`, and then: ring now or gather? What is gathered isn't marked as told, so it is new again at the next look, unless
 * it was settled. When it rings, everything new goes along. `g.ring` becomes that ring; `seen` and `hold` move on as before.
 */
export function freshToRing(items: InboxItem[], seen: Record<string, number>, now: number, hold: Hold, g: Gather): InboxItem[] {
  const keyOf = (i: InboxItem) => i.sessionKey ?? i.id;
  const next = { ...seen };
  const h: Hold = { ...hold, held: { ...hold.held } };
  const fresh = freshWaiting(items, next, now, h);
  const waiting = items.filter((i) => i.state === "waiting");
  const keys = new Set(waiting.map(keyOf));
  for (const k of Object.keys(g.held)) {
    if (keys.has(k)) continue;
    delete g.held[k];
    if (!(k in hold.held)) g.spared++; // else rule 259 counts it
  }
  const ring = fresh.some(cantWait) || mayRing(g.ring, now, g.ms, new Set(waiting.map((i) => i.id)), fresh.map((i) => g.held[keyOf(i)] ?? now));
  for (const i of fresh) {
    const k = keyOf(i);
    if (ring) {
      delete g.held[k];
      continue;
    }
    g.held[k] ??= now;
    delete next[i.id];
    for (const id of i.same ?? []) if (!(`step:${id}` in seen)) delete next[`step:${id}`];
    const told = `told:${i.sessionKey}|${i.kindLabel}`;
    if (told in seen) next[told] = seen[told];
    else delete next[told];
    const dueKey = dueKeyOf(i);
    if (dueKey && !(dueKey in seen)) delete next[dueKey];
    // its own minutes (rule 259) are over and stay over
    if (i.sessionKey && hold.held[i.sessionKey]) h.held[i.sessionKey] = hold.held[i.sessionKey];
  }
  if (ring && fresh.length) g.ring = { at: now, ids: fresh.map((i) => i.id) };
  for (const k of Object.keys(seen)) if (!(k in next)) delete seen[k];
  Object.assign(seen, next);
  hold.held = h.held;
  hold.spared = h.spared;
  return ring ? fresh : [];
}

/** What the choice says under it. */
export const alertsGatherSay = (min: number): string =>
  min
    ? `After your phone rings, whatever starts waiting in the next ${min} minutes comes as one alert. Once you have dealt with what the last alert was about, the next one rings at once. What runs out within minutes never waits: a permission request, or a change that needs your Yes.`
    : "Your phone rings for every single thing that starts waiting.";

/** Rule 290: how many minutes lie at least between two alerts about updates that were written by themselves (0: each one rings). */
export const ALERT_DRAFTS = [0, 180] as const;
export const cleanAlertsDrafts = (v: unknown): number => (ALERT_DRAFTS.some((x) => x === v) ? (v as number) : 180);
/** What the choice says under it. */
export const alertsDraftsSay = (min: number): string =>
  `${min ? `Updates for your Teams chats and forums that Daedalus wrote by itself come as one alert, ${min / 60} hours apart at the least.` : "Your phone rings for every update that Daedalus wrote by itself."} None rings during your quiet hours; they are in the Inbox as soon as they are written. One you asked for rings when it is ready.`;

/** The notification for several things: one at a time on a phone, a newer one replaces it. */
export const MANY_TAG = "wait-many";

/** Gone from the list this long is settled: a machine that misses one look comes back with its question. */
const GONE_MS = 90e3;
/**
 * Rule 259: the notifications of things that no longer wait, newest first, for the device to take away with the next
 * alert. `seen` holds when each was last seen waiting (freshWaiting).
 */
export function settledTags(items: InboxItem[], seen: Record<string, number>, now: number, max = 20): string[] {
  const waits = new Set(items.filter((i) => i.state === "waiting").flatMap((i) => [i.id, ...(i.same ?? [])].map(waitTag)));
  const gone = Object.entries(seen).filter(([id, t]) => !/^(?:told|due|step):/.test(id) && now - t >= GONE_MS && now - t < 48 * 3600e3 && !waits.has(waitTag(id)));
  return [...new Set(gone.sort((a, b) => b[1] - a[1]).map(([id]) => waitTag(id)))].slice(0, max);
}

/**
 * Does this notification lead to the Inbox of the network that is on screen? Then opening that Inbox takes it away: what
 * it said stands there. `url` is what a tap would open (public/inbox-sw.js); `network` the web front's id of it, "home"
 * for the owner's own and on a machine.
 */
export function leadsToInbox(url: unknown, network: string): boolean {
  if (typeof url !== "string") return false;
  const inbox = (p: string) => /^\/inbox(?:[?#]|$)/.test(p);
  if (inbox(url)) return network === "home";
  const m = /^\/_front\/env\/([a-z0-9-]{2,30})\?to=(%2F[\w.~!*'()%-]*)$/i.exec(url);
  if (!m || m[1] !== network) return false;
  try {
    return inbox(decodeURIComponent(m[2]));
  } catch {
    return false;
  }
}

/** What the choice says under it, and what it did today. */
export function alertsWaitSay(min: number, spared?: number): string {
  if (!min) return "Your phone rings for every question at once, also while you are writing in that session.";
  const did = spared ? ` Today ${spared === 1 ? "1 question was" : `${spared} questions were`} settled before your phone had to ring.` : "";
  return `When you wrote in a session's own window in the last 15 minutes, its next question waits ${min} minutes. Settle it there and your phone stays quiet.${did}`;
}

/** "HH:MM" inside a from–to window that may cross midnight. */
export function inWindow(hhmm: string, from: string, to: string): boolean {
  if (from === to) return false;
  return from < to ? hhmm >= from && hhmm < to : hhmm >= from || hhmm < to;
}

/** The few fields of a session job that say whether a later job put an earlier failure right. */
export interface SettledJob {
  id: string;
  mode: string;
  status: string;
  host: string;
  cwd?: string;
  check?: string;
  exitCode?: number;
  createdAt?: number;
  setupAction?: string;
  setupTarget?: string;
}

const TRAILING_SEP = /[\\/]+$/;
const samePlace = (a?: string, b?: string) => !!a && !!b && a.replace(TRAILING_SEP, "").toLowerCase() === b.replace(TRAILING_SEP, "").toLowerCase();

/** The same thing on the same machine; a sign-in is the same one wherever its page was opened ("claude" / "claude/code", rule 256). */
const sameTarget = (a: SettledJob, b: SettledJob) => (a.setupAction === "claude-signin" || a.setupAction === "hermes-signin" ? a.setupTarget?.replace(/\/(?:code|here)$/, "") === b.setupTarget?.replace(/\/(?:code|here)$/, "") : a.setupTarget === b.setupTarget);

/**
 * Failures the owner no longer has to look at, because a LATER job did what they failed to do: an update to a
 * machine that a later update reached, and a check that the same check in the same folder later passed. The
 * later success is on the list itself, so nothing is hidden: three "No answer came back" updates to Idris-2 sat
 * under "didn't finish" for a day after the fourth had worked (2026-12-05). A setup change (Fleet → Setup) is put
 * right by the same change to the same thing on the same machine (Legion7's first Qwen 4 download was cut at 99%,
 * the second finished, 2026-12-06). Updates, checks and setup changes only: a failed reply or new session is never
 * put right by a different one. Returns the ids of the failures.
 * `builtAt` (host → when the build that machine now serves was made, from its shared summary): an update whose answer
 * never came back is also settled when the machine has built newer code since it was asked, however that happened (its
 * own catch-up, rule 102: Idris-2 updated itself while the request's answer expired in the vault, 2026-12-08).
 */
export function supersededFailures(jobs: SettledJob[], builtAt: Record<string, number> = {}, owed: Set<string> = new Set()): Set<string> {
  const out = new Set<string>();
  const failed = (j: SettledJob) => j.status === "error" || j.status === "expired" || (j.mode === "check" && j.status === "done" && typeof j.exitCode === "number" && j.exitCode !== 0);
  const worked = (j: SettledJob) => j.status === "done" && (j.mode !== "check" || j.exitCode === 0);
  for (const f of jobs) {
    if ((f.mode !== "update" && f.mode !== "check" && f.mode !== "setup") || !failed(f) || typeof f.createdAt !== "number") continue;
    const built = builtAt[f.host.toLowerCase()];
    if (f.mode === "update" && typeof built === "number" && built > f.createdAt) {
      out.add(f.id);
      continue;
    }
    const later = jobs.some(
      (j) =>
        j.id !== f.id &&
        j.mode === f.mode &&
        j.host === f.host &&
        worked(j) &&
        typeof j.createdAt === "number" &&
        j.createdAt > f.createdAt! &&
        (f.mode === "update" ||
          (f.mode === "setup" ? !!f.setupAction && j.setupAction === f.setupAction && sameTarget(j, f) : j.check === f.check && samePlace(j.cwd, f.cwd))),
    );
    // a newer update to the same machine already on its way stands for this one: if it fails too, it shows itself
    // (2026-12-08: Idris-2's "No answer came back; a new update was sent." sat under Didn't finish while the new one waited)
    const inFlight = f.mode === "update" && jobs.some((j) => j.id !== f.id && j.mode === "update" && j.host === f.host && (j.status === "sent" || j.status === "queued" || j.status === "running") && typeof j.createdAt === "number" && j.createdAt > f.createdAt!);
    // an update owed to a machine that is off (rule 88: lower-case host) stands for it the same way: it is sent when the
    // machine is back, and Versions says so (2026-12-11: Area51's unanswered update sat under Didn't finish for hours)
    const owedNow = f.mode === "update" && owed.has(f.host.toLowerCase());
    if (later || inFlight || owedNow) out.add(f.id);
  }
  return out;
}

/**
 * Has the owner already answered this wait? A reply to that session sent AFTER it started waiting, and not failed,
 * is on its way (in line, running, handed to its window) or has been taken: the card leaves at once instead of
 * staying up until the session's next event, where a second tap would send the answer twice. A reply that failed
 * brings the card back; a new question from the session is a new event, later than the reply, and shows.
 */
export function answeredSince(jobs: { mode: string; status: string; key?: string; createdAt?: number }[], key: string, since: number): boolean {
  return jobs.some((j) => j.mode === "reply" && j.key === key && typeof j.createdAt === "number" && j.createdAt > since && j.status !== "error" && j.status !== "expired");
}

/**
 * Who a device signed up for notifications belongs to, for what it may be told (rule 86, 2026-12-21). Every alert
 * used to go to every device, so an assistant's phone got the owner's email, spend and fleet alerts. A device signed
 * up by anyone but the owner carries the person (`pid`, and `person`, their name; older devices the name only) and is
 * judged by the people list as it is NOW: a person switched off or removed gets nothing, one whose role changed gets
 * what the new role sees. A device that names nobody is the owner's.
 */
export type Audience = "owner" | "member" | "viewer" | "none";
export interface PersonLike {
  id: string;
  name: string;
  role: "owner" | "member" | "viewer";
  off?: boolean;
}
export function audienceOf(sub: { person?: string; pid?: string }, people: PersonLike[]): Audience {
  if (!sub.pid && !sub.person) return "owner";
  const p = sub.pid ? people.find((x) => x.id === sub.pid) : people.find((x) => x.name === sub.person);
  if (!p || p.off) return "none";
  return p.role;
}

/** May a notification meant for `to` go to a device of `aud`? Alerts set to go to Telegram only (rule 197) stop the owner's. */
export function mayTell(aud: Audience, to: readonly Audience[], ownerOff: boolean): boolean {
  if (aud === "none") return false;
  if (ownerOff && aud === "owner") return false;
  return to.includes(aud);
}
