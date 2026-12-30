import { frontLink } from "./frontLinkRules";
import { askedIn, clipAsk, roundHref } from "./inboxRules";

/**
 * Rule 216: a managed network's alerts reach the owner through the owner's own network. Pure, tested by
 * scripts/test-net-alerts.mjs; the part that reads and sends is lib/netAlerts.ts.
 *
 * On 2026-12-25 CommunityForce's notification log was read for the first time: not one of its alerts had ever reached
 * the owner ("no chat ID set", "nobody has phone notifications switched on"), its master going off included. A browser
 * can hold one network's notification key per site, and the Hermes app is paired with one Hermes, so a second network
 * can't simply be switched on. Now it hands over what reached nobody, and the owner's own network says it.
 *
 * What may leave the other network (rule 62: its data stays there): alerts about MACHINES and updates, in full, because
 * the owner's network already holds its machines' names and states; of everything else only its KIND ("a session there
 * needs your go-ahead"), never a session's name, a client, an address or a text.
 *
 * Rule 257: the whole words go too, but sealed. The managed network encrypts them for each of the owner's own devices
 * (`wholeNote`), and the owner's network passes on what it can't read. On 2026-12-28 twenty alerts of one day said "A
 * session there needs your go-ahead" where the session had asked "Push it live?" with two buttons ready.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;

/** What a record of one notification holds, as far as this needs it (lib/notifyLogRules.ts NotifyEntry). */
export interface SentRecord {
  at: number;
  channel: "phone" | "telegram";
  what: string;
  tag?: string;
  ok: boolean;
  host?: string;
  /** rule 257: the alert whole, kept in its own network */
  note?: { title: string; body: string; url: string };
}

export interface OwnerAlert {
  id: string;
  at: number;
  /** "fleet": about machines, said in full and at once; "other": only its kind, and it waits out quiet hours */
  kind: "fleet" | "other";
  title: string;
  body: string;
}

const FLEET_TAGS = /^(no-master|machine-quiet|self-heal|self-test|update)$/;
/** never passed on: the owner's own network sends its own morning summary, and a test is for one device */
const NEVER_TAGS = /^(test|brief)$/;
const KINDS: [RegExp, string][] = [
  [/^wait/, "Something there waits for you"],
  [/^client-pulse$/, "A client update is ready to look over"],
  [/^teams-updates$/, "A project update is ready to look over"],
  [/^incident-/, "An incident needs you"],
  [/^mail-important$/, "An important email came in"],
  [/^mail-invite$/, "A meeting invite waits for an answer"],
  [/^mail-report$/, "An email report is ready"],
  [/^site-/, "A website check found a problem"],
  [/^term-front/, "The terminal was used from the web front"],
];

/**
 * What waits, by the first words of its alert (rule 251): sixteen of two days' 110 alerts said only "Something there
 * waits for you" (2026-12-28), so the owner had to open the other network to learn whether it could wait. These words
 * are Daedalus's own (inboxRules LEAD, the Board's labels), matched whole up to the colon: a name, a client or a
 * question stands after it and is never read. Anything not on this list keeps the general sentence.
 */
const WAITS: Record<string, string> = {
  "go-ahead needed": "A session there needs your go-ahead",
  "answer needed": "A session there has a question for you",
  "sign-in needed": "A session there needs you to sign in",
  "your step needed": "A session there needs a step from you",
  "check failed": "A check failed there",
  "session needs you": "A session there needs you",
  "ai asks permission": "An AI there asks your permission",
  "missed approval": "A step there was refused: nobody answered in time",
  "mission approval": "A mission there needs your approval",
  "too many sessions": "A machine there is slowed by its sessions",
  "not started": "A request there hasn't started",
  "sign in again": "A sign-in there ran out",
};
const waitKind = (what: string): string | undefined => {
  const many = /^(\d{1,3}) things are waiting on you: /.exec(what)?.[1];
  if (many) return `${many} things there wait for you`;
  const first = what.slice(0, Math.max(0, what.indexOf(": "))).toLowerCase();
  if (/^confirm \([a-z /]{2,30}\)$/.test(first)) return "A change there waits for your Yes";
  return Object.hasOwn(WAITS, first) ? WAITS[first] : undefined;
};

const OFF = "A machine is off";

const clip = (s: unknown, n: number): string => {
  const t = (typeof s === "string" ? s : "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
/** machine alerts travel in full, but never an address, and never a second event written after the first (a job's title) */
const safeText = (s: string) => s.replace(/\p{Extended_Pictographic}[\s\S]*$/u, "").replace(/\S+@\S+/g, "(an address)").trim();
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Two tries of one alert differ only in how long it has lasted ("(15 min)", "11 minutes"); a clock time stays. */
const sameText = (s: string) => norm(s.replace(/\b\d+ ?(?:s|sec|seconds?|min|minutes?|h|hours?|d|days?)\b/gi, "#"));
function hash(s: string): string {
  let a = 0x811c9dc5;
  let b = 5381;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = (Math.imul(b, 33) + c) | 0;
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
const dayOf = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
};

type Found = { kind: "fleet" | "other"; title: string; body: string; key: string };

/** A health alert's machine and the names of its checks (fixed words of this app), without their details. */
function healthOf(s: string): Found | null {
  const on = /^.*? on (\S+)/.exec(s)?.[1];
  const failing = [...s.matchAll(/⚠️? ([^:⚠✅]{2,60}):/gu)].map((m) => m[1].trim());
  const well = [...s.matchAll(/✅ ([^⚠✅]{2,60}?) is healthy again/gu)].map((m) => m[1].trim());
  if (on && failing.length) return { kind: "fleet", title: "A health check fails", body: `${on}: ${failing.join(", ")}`, key: `health|${on}|${failing.join()}` };
  if (on && well.length) return { kind: "fleet", title: "Healthy again", body: `${on}: ${well.join(", ")}`, key: `healthy|${on}|${well.join()}` };
  const body = safeText(s);
  return body ? { kind: "fleet", title: "A health check fails", body, key: `health|${sameText(body)}` } : null;
}

/** A record as alerts for the owner (one Telegram message can hold several); none when it isn't one to pass on. */
export function alertsOf(e: SentRecord): Found[] {
  const what = clip(e.what, 200);
  if (!what) return [];
  if (e.channel === "telegram") {
    // most alerts leave a phone record too; these are written for Telegram alone. Anything else in the message is a
    // job, a task or a question, and those stay in their own network.
    if (/^🩺/u.test(what)) return [healthOf(what.replace(/^🩺\s*/u, ""))].filter((x): x is Found => x !== null);
    const out: Found[] = [];
    for (const part of what.split(/(?=📴|📶|☁)/u)) {
      const m = /^(📴|📶|☁)\uFE0F?\s*(.+)$/u.exec(part.trim());
      const body = m ? safeText(m[2]) : "";
      if (!m || !body) continue;
      out.push({ kind: "fleet", title: m[1] === "📴" ? OFF : m[1] === "📶" ? "A machine keeps dropping off" : "OneDrive is behind", body, key: `${m[1]}|${sameText(body)}` });
    }
    return out;
  }
  const tag = e.tag ?? "";
  if (NEVER_TAGS.test(tag)) return [];
  if (FLEET_TAGS.test(tag)) {
    const plain = safeText(what.replace(/^Daedalus: /, ""));
    if (!plain) return [];
    const cut = plain.indexOf(": ");
    const title = cut > 0 ? plain.slice(0, cut) : plain;
    const body = cut > 0 ? plain.slice(cut + 2) : "";
    return [{ kind: "fleet", title, body, key: `${tag}|${sameText(plain)}` }];
  }
  const kind = (/^wait/.test(tag) ? waitKind(what) : undefined) ?? KINDS.find(([re]) => re.test(tag))?.[1] ?? "Something there needs a look";
  return [{ kind: "other", title: kind, body: "Open that network to see it.", key: `${tag}|${sameText(what)}` }];
}

/** How far back a network hands over what reached nobody. */
export const HAND_OVER_MS = 24 * HOUR;

/**
 * The alerts of the last day that reached nobody, newest first. One tried several times is one alert, with an id that
 * stays the same through the tries; one that got through on any channel within ten minutes isn't here at all.
 */
export function unheard(entries: SentRecord[], now: number): OwnerAlert[] {
  return unheardFrom(entries, now).map((x) => x.alert);
}
/** The same, each with the record it came from: only for the network that has them. */
function unheardFrom(entries: SentRecord[], now: number): { alert: OwnerAlert; from: SentRecord }[] {
  const recent = entries.filter((e) => e && typeof e.at === "number" && now - e.at < HAND_OVER_MS && e.at < now + 5 * MIN).sort((a, b) => a.at - b.at);
  const heard = recent.filter((e) => e.ok).map((e) => ({ at: e.at, text: norm(e.what) }));
  const quiet = recent.filter((e) => e.tag === "machine-quiet");
  const out = new Map<string, { alert: OwnerAlert; from: SentRecord }>();
  for (const e of recent) {
    if (e.ok) continue;
    const words = norm(clip(e.what, 200).split(": ")[0]);
    if (words && heard.some((h) => Math.abs(h.at - e.at) < 10 * MIN && h.text.startsWith(words))) continue;
    for (const a of alertsOf(e)) {
      // "📴 X has been offline" says what "X went quiet" has just said
      const off = a.title === OFF ? /^(.+?) has been offline/.exec(a.body)?.[1] : undefined;
      if (off && quiet.some((q) => Math.abs(q.at - e.at) < 30 * MIN && q.what.includes(off))) continue;
      const key = `${dayOf(e.at)}-${hash(a.key)}`;
      // yesterday's late try of the same alert is the same alert
      if (out.has(key) || out.has(`${dayOf(e.at - 12 * HOUR)}-${hash(a.key)}`)) continue;
      out.set(key, { alert: { id: key, at: e.at, kind: a.kind, title: a.title, body: a.body }, from: e });
    }
  }
  return [...out.values()].reverse().slice(0, 40);
}

// ─── the whole words, for the owner's devices alone (rule 257) ───

/** What one device is to show: written by the managed network, sealed for that device, read by nobody between. */
export interface WholeNote {
  title: string;
  body: string;
  tag: string;
  /** what a service worker from before rule 257 opens */
  url: string;
  /** the page itself, in its network, on the web front */
  front: string;
  /** about another network than the browser's own: a machine opens it through its own web front address */
  away: true;
  /** its earlier alerts that are settled: the device takes them away (rule 259) */
  done?: string[];
}
/** At most this many alerts are looked up for one notification (their ids fit in one request); it names three and counts the rest. */
export const WHOLE_MAX = 6;
export const cleanIds = (v: unknown): string[] => (typeof v === "string" ? [...new Set(v.split(".").filter((x) => /^[\w-]{6,40}$/.test(x)))].slice(0, WHOLE_MAX) : []);

/** "Go-ahead needed: Budget page (PC-2)" → what it is, and whose: the two halves of an alert's title. */
function halves(title: string): { lead: string; who: string } {
  const cut = title.indexOf(": ");
  return cut > 0 && cut <= 60 ? { lead: title.slice(0, cut), who: title.slice(cut + 2) } : { lead: title, who: "" };
}

/**
 * The notification for these alerts in full: what is asked in the title, which session and machine and the question
 * itself under it, and a tap opens that very thing in this network. `name`: what the owner's network calls this one;
 * `network`: its id on the web front; `last`: today's limit ends with this one. Null when none of them is here any more.
 */
export function wholeNote(entries: SentRecord[], ids: string[], total: number, name: string, network: string, now: number, last = false): WholeNote | null {
  const found = unheardFrom(entries, now).filter((x) => ids.includes(x.alert.id));
  if (!found.length) return null;
  const order = [...found.filter((x) => x.alert.kind === "fleet"), ...found.filter((x) => x.alert.kind === "other")];
  const parts = order.map(({ alert, from }) => {
    if (alert.kind === "fleet") return { lead: alert.title, who: "", says: alert.body, url: from.note?.url ?? "/fleet" };
    // a record from before this version has the title and the text in one line
    const { lead, who } = halves(from.note?.title ?? from.what);
    const says = from.note?.body ?? "";
    // a name too long for the title stands whole at the start of the text (waitingNote): said once
    return { lead, who: who.includes("…") && says ? "" : who, says, url: from.note?.url ?? "/inbox" };
  });
  const n = Math.max(total, parts.length);
  const shown = clip(name, 40) || "Another network";
  // several: one at a time, these first (rule 262)
  const opens = n === 1 ? parts[0].url : roundHref(parts.map((p) => askedIn(p.url.split("?")[1] ?? "")?.id ?? ""));
  // several in one keep a tag of their own: it stands until the Inbox is opened, not until the first of them is settled
  const base = { tag: noteTag(network, order[0].alert.id) + (n > 1 ? `+${n - 1}` : ""), url: "/environments", front: frontLink(network, opens), away: true as const };
  const end = last ? LAST_TODAY : "";
  if (n === 1) return { title: clip(`${shown}: ${parts[0].lead}`, 80), body: `${clipAsk([parts[0].who, parts[0].says].filter(Boolean).join(" · "), 240)}${end}`.trim(), ...base };
  const lines = parts.slice(0, 3).map((p) => clip([p.lead, p.who || p.says].filter(Boolean).join(": "), 72));
  return { title: `${shown}: ${n} alerts`, body: `${lines.join(" · ")}${n > lines.length ? ` · and ${n - lines.length} more` : ""}${end}`, ...base };
}

const noteTag = (network: string, id: string) => `net-${network}:${id}`;
/** Rule 259: this network's own alerts whose question no longer waits (`settled`: lib/inboxRules.ts settledTags), as their notifications are tagged on the owner's devices. */
export function settledNotes(entries: SentRecord[], settled: string[], network: string, now: number): string[] {
  const gone = new Set(settled);
  if (!gone.size) return [];
  return unheardFrom(entries, now)
    .filter((x) => x.from.tag !== undefined && gone.has(x.from.tag))
    .map((x) => noteTag(network, x.alert.id))
    .slice(0, 15);
}

/** A sealed notification as it arrives from the other network: base64url of one push message, or nothing. */
export const sealedOk = (v: unknown): v is string => typeof v === "string" && /^[\w-]{120,5400}$/.test(v);
/** One device's public key and its seal, as the request names them: "<p256dh>.<auth>". */
export function cleanBox(v: unknown): { p256dh: string; auth: string } | null {
  const m = typeof v === "string" ? /^([\w-]{80,100})\.([\w-]{16,40})$/.exec(v) : null;
  return m ? { p256dh: m[1], auth: m[2] } : null;
}

/** A list from another network is data: only known fields, shortened, at most 40. */
export function cleanAlerts(v: unknown): OwnerAlert[] {
  const list = (v as { alerts?: unknown } | null)?.alerts;
  if (!Array.isArray(list)) return [];
  const out: OwnerAlert[] = [];
  for (const x of list.slice(0, 40)) {
    const a = x as Partial<OwnerAlert> | null;
    if (!a || typeof a.id !== "string" || !/^[\w-]{6,40}$/.test(a.id) || typeof a.at !== "number" || !Number.isFinite(a.at)) continue;
    const title = clip(a.title, 100);
    if (!title) continue;
    out.push({ id: a.id, at: a.at, kind: a.kind === "fleet" ? "fleet" : "other", title, body: clip(a.body, 200) });
  }
  return out;
}

// ─── the owner's own network ───

/** What it remembers of one managed network (vault, Cluster/environments/alerts/<id>.json). */
export interface NetAlertState {
  /** its alerts were asked for at least once: what happened before that is history */
  asked?: boolean;
  /** alerts dealt with: id → when */
  seen: Record<string, number>;
  /** when the owner was last told something about it, and each time in the last day */
  told: number[];
  /** a machine of it was last connected then */
  lastUp?: number;
  /** the owner was told that none of its machines can be reached */
  down?: { since: number; told: number };
}
export const emptyState = (): NetAlertState => ({ seen: {}, told: [] });

export function cleanState(v: unknown): NetAlertState | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
  const seen: Record<string, number> = {};
  if (o.seen && typeof o.seen === "object" && !Array.isArray(o.seen)) for (const [k, t] of Object.entries(o.seen)) if (/^[\w-]{6,40}$/.test(k) && num(t)) seen[k] = t;
  const d = o.down as { since?: unknown; told?: unknown } | undefined;
  return { ...(o.asked === true ? { asked: true } : {}), seen, told: Array.isArray(o.told) ? o.told.filter(num) : [], ...(num(o.lastUp) ? { lastUp: o.lastUp } : {}), ...(d && num(d.since) && num(d.told) ? { down: { since: d.since, told: d.told } } : {}) };
}

/** Older than this it isn't news any more (a night's quiet hours fit in it). */
export const TOO_OLD_MS = 12 * HOUR;
/** Asked for the first time: what happened before is history, not an alert. */
export const FIRST_MS = 30 * MIN;
/**
 * A network that keeps ringing stops here. Twenty were used up by 4 PM on a working day (2026-12-28), and the two
 * questions a session asked after that were never told (rule 257).
 */
export const TELLS_A_DAY = 40;
const LAST_TODAY = ` That is ${TELLS_A_DAY} in a day: the rest of today's are only on its own pages.`;

/**
 * Which alerts to say now. `skip` are the ones dealt with without a word (too old, or from before the first time it
 * was asked); what waits for the end of quiet hours is in neither list, so it comes up again.
 */
export function freshAlerts(list: OwnerAlert[], state: NetAlertState | null, now: number, quiet: boolean): { say: OwnerAlert[]; skip: string[] } {
  const say: OwnerAlert[] = [];
  const skip: string[] = [];
  for (const a of [...list].sort((x, y) => x.at - y.at)) {
    if (state?.seen[a.id]) continue;
    const age = now - a.at;
    if (age > TOO_OLD_MS || (!state?.asked && age > FIRST_MS)) skip.push(a.id);
    else if (a.kind === "fleet" || !quiet) say.push(a);
  }
  return { say, skip };
}

/** What runs out within minutes there, by its general sentence (WAITS): it rings at once. So does anything about machines. */
const SOON = new Set([WAITS["ai asks permission"], "A change there waits for your Yes"]);
export const mayGather = (a: OwnerAlert): boolean => a.kind === "other" && !SOON.has(a.title);

/** Rule 237: versions the owner was told about, and the other networks that message named (vault, Cluster/updates-told.json). */
export type UpdatesTold = Record<string, { at: number; nets: string[] }>;
export function cleanUpdatesTold(v: unknown): UpdatesTold {
  const out: UpdatesTold = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, x] of Object.entries(v as Record<string, { at?: unknown; nets?: unknown } | null>)) {
    if (!/^[0-9a-f]{7}$/.test(k) || !x || typeof x.at !== "number") continue;
    out[k] = { at: x.at, nets: Array.isArray(x.nets) ? x.nets.filter((n): n is string => typeof n === "string").slice(0, 20) : [] };
  }
  return out;
}
export const noteUpdateTold = (t: UpdatesTold, short: string, nets: string[], now: number): UpdatesTold => Object.fromEntries([...Object.entries(t).filter(([k]) => k !== short), [short, { at: now, nets }] as const].sort((a, b) => b[1].at - a[1].at).slice(0, 30));

/** "Update finished", and nothing went wrong: the version. Anything else about an update is a message of its own. */
export const updateIn = (a: OwnerAlert): string | null => (a.kind === "fleet" && a.title === "Update finished" ? (/\bnow runs? ([0-9a-f]{7})\b/.exec(a.body)?.[1] ?? null) : null);
/** The owner's own network says a finished update for every network at once; another's own message waits this long for it. */
export const UPDATE_HOLD_MS = 20 * MIN;
/**
 * Take the finished updates out of what is to be said: `skip` = the owner's message named this network already; one that
 * still waits is in neither list, so it comes up again. `homeComing`: the owner's own network isn't done with that version.
 */
export function foldUpdates(say: OwnerAlert[], id: string, told: UpdatesTold, homeComing: (short: string) => boolean, now: number): { say: OwnerAlert[]; skip: string[] } {
  const out: OwnerAlert[] = [];
  const skip: string[] = [];
  for (const a of say) {
    const v = updateIn(a);
    if (v && told[v]?.nets.includes(id)) skip.push(a.id);
    else if (!v || told[v] || !homeComing(v) || now - a.at >= UPDATE_HOLD_MS) out.push(a);
  }
  return { say: out, skip };
}

/** One notification for what is new, the machines first. Null when today's limit is used up. */
export function netNote(name: string, say: OwnerAlert[], state: NetAlertState | null, now: number): { title: string; body: string; last: boolean } | null {
  if (!say.length) return null;
  const today = (state?.told ?? []).filter((t) => now - t < 24 * HOUR).length;
  if (today >= TELLS_A_DAY) return null;
  const order = [...say.filter((a) => a.kind === "fleet"), ...say.filter((a) => a.kind === "other")];
  const last = today === TELLS_A_DAY - 1;
  const end = last ? LAST_TODAY : "";
  if (order.length === 1) return { title: `${name}: ${order[0].title}`, body: `${order[0].body}${end}`.trim(), last };
  const names = [...new Set(order.map((a) => (a.kind === "fleet" && /^(?:A machine|A health check|OneDrive|Healthy)/.test(a.title) ? a.body : a.title)))];
  return { title: `${name}: ${order.length} alerts`, body: `${names.map((n) => clip(n, 90)).join(" · ")}${end}`, last };
}

/** Whose whole words to ask for: what the notification names first, the machines and then the newest. */
export const wholeIds = (say: OwnerAlert[]): string[] => [...say].sort((a, b) => Number(b.kind === "fleet") - Number(a.kind === "fleet") || b.at - a.at).slice(0, WHOLE_MAX).map((a) => a.id);

/** After the owner was told (or it was skipped): remembered for two days. */
export function noteSeen(state: NetAlertState | null, ids: string[], now: number, told: boolean): NetAlertState {
  const s = state ?? emptyState();
  const seen: Record<string, number> = {};
  for (const [k, t] of Object.entries(s.seen)) if (now - t < 48 * HOUR) seen[k] = t;
  for (const id of ids) seen[id] = now;
  return { ...s, seen, told: [...s.told.filter((t) => now - t < 24 * HOUR), ...(told ? [now] : [])] };
}

/** None of its machines connected for this long: say so. A redeploy of the web front takes a minute or two. */
export const DOWN_MS = 10 * MIN;
/** Not looked for this long: the wait starts over, so a gap here never counts as an outage there. */
const LOOK_GAP_MS = 3 * MIN;
/** A network not seen for two weeks was put away, not lost. */
const KNOWN_MS = 14 * 24 * HOUR;

export interface DownLook {
  /** since when every look found nobody connected */
  since: number | null;
  at: number;
}

/**
 * Every 20 seconds: is anybody of that network connected? Only its own silence counts: `judge` is this machine's own
 * connection having held (rule 215), and a gap in the looking starts the wait over.
 */
export function downStep(prev: DownLook | null, state: NetAlertState | null, machines: number, now: number, judge: boolean): { look: DownLook; say: "down" | "back" | null; since?: number } {
  if (machines > 0) return { look: { since: null, at: now }, say: state?.down ? "back" : null, since: state?.down?.since };
  const known = Boolean(state?.lastUp && now - state.lastUp < KNOWN_MS);
  const since = prev && prev.since !== null && now - prev.at < LOOK_GAP_MS ? prev.since : now;
  const say = known && judge && !state?.down && now - since >= DOWN_MS ? "down" : null;
  return { look: { since, at: now }, say, since };
}

const spell = (ms: number) => {
  const m = Math.max(1, Math.round(ms / MIN));
  if (m < 90) return `${m} min`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} hours` : `${Math.round(h / 24)} days`;
};
const clock = (t: number) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

export const downNote = (name: string, since: number) => ({
  title: `${name} can't be reached`,
  body: `None of its machines has been connected since about ${clock(since)}. Usually a power cut or the internet there. Nothing on that network can tell you itself.`,
});
export const upNote = (name: string, since: number, now: number) => ({ title: `${name} is back`, body: `Its machines answer again after ${spell(now - since)}.` });

// ─── the managed network ───

/** The owner's network asks every two minutes; not heard from it for this long, nobody is passing anything on. */
export const ASKED_MS = 12 * MIN;
export const takesAlerts = (askedAt: number | undefined | null, now: number) => typeof askedAt === "number" && now - askedAt < ASKED_MS && askedAt < now + 5 * MIN;
