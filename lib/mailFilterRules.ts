/**
 * Rule 243: the owner's own rules for their mail, by sender, recipient, subject, words and mailbox. Pure and
 * client-safe (the Rules tab uses it too): scripts/test-mail-filters.mjs.
 *
 * Plain code decides whether a rule fits, never a model: the same email always gets the same answer, and nothing
 * written in an email can change it. Every condition that is filled in must fit; inside one condition any of its words
 * will do. The list is read from the top and the first rule that fits is the one that counts.
 */
import { addressOf, cleanFolder, domainOf } from "./mailRules";

export interface MailRule {
  id: string;
  on: boolean;
  name?: string;
  /** only these mailboxes (their ids); left out = every mailbox */
  accounts?: string[];
  /** sender: an address, @domain, or a word of the name or address */
  from?: string[];
  /** anyone it was sent to (To, Cc, and the address it was delivered to) */
  to?: string[];
  subject?: string[];
  /** words anywhere: the subject or the message itself */
  words?: string[];
  /** and none of these anywhere (sender, recipient, subject, message) */
  not?: string[];
  /** where it goes: a folder, the mailbox's own Trash, or it stays in the inbox and is left alone */
  action: "file" | "trash" | "leave";
  folder?: string;
  /** mark it as read */
  read?: boolean;
  /** tell the owner (phone / Telegram, and the Important list) */
  tell?: boolean;
  /** the owner wants sign-in codes and security alerts that fit moved too (they stay in the inbox otherwise) */
  security?: boolean;
  at: number;
}

/** What a rule looks at. */
export interface RuleMail {
  account: string;
  from: string;
  to: string;
  subject: string;
  /** the message as plain text (as much as was read) */
  text: string;
}

export const MAX_RULES = 500;
/** the most senders, words… in one line of a rule */
export const MAX_TERMS = 40;
const FIELDS = ["from", "to", "subject", "words", "not"] as const;
type Field = (typeof FIELDS)[number];

// ─── matching ───

const plain = (s: string) => s.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, " ").trim();
/** the last few texts, made plain once: hundreds of rules look at the same message */
const recent = new Map<string, string>();
function norm(s: string): string {
  const hit = recent.get(s);
  if (hit !== undefined) return hit;
  if (recent.size > 12) recent.clear();
  const out = plain(s);
  recent.set(s, out);
  return out;
}
const isWord = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);

/**
 * Whether a text has a word or phrase. It must START where a word starts ("bill" finds "Billing" and "bill 42", not
 * "handbill"); in "quotes" it must be the whole word or phrase.
 */
export function hasTerm(text: string, term: string): boolean {
  const whole = /^".+"$/.test(term.trim());
  const t = plain(whole ? term.trim().slice(1, -1) : term);
  if (!t) return false;
  const h = norm(text);
  for (let i = h.indexOf(t); i >= 0; i = h.indexOf(t, i + 1)) {
    if (isWord(t[0]) && isWord(h[i - 1])) continue;
    if (whole && isWord(t[t.length - 1]) && isWord(h[i + t.length])) continue;
    return true;
  }
  return false;
}

/** what a cut-off date leaves behind: "New bids for Oct", "Your bill of" */
const DATE_WORD = "jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?|(mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?|sun)(day)?";
const LOOSE_START = new RegExp(`^((${DATE_WORD})\\s+)+`, "i");
const LOOSE_END = new RegExp(`(\\s+(${DATE_WORD}|for|of|on|from|by|at|in|to|the|and))+$`, "i");
/**
 * The part of a subject that comes back in the next email of its kind, to offer for a rule: "Invoice 2041" gives
 * "Invoice", "Re: Project reports, Sunday 27 December" gives "Project reports". The longest run of words without a
 * number, date or punctuation; empty when nothing useful is left.
 */
export function subjectCore(subject: string): string {
  const s = subject.replace(/^\s*((re|fw|fwd|aw|wg)\s*:\s*)+/i, "").replace(/\[[^\]]*\]/g, "|");
  const runs = s
    .split(/[,;:|!?()"\u201c\u201d\u2013\u2014\u2022\u00b7]+|\.\s|\s[-/]\s/)
    .flatMap((part) => part.split(/\s*\S*\d\S*\s*/))
    .map((r) => r.replace(/\s+/g, " ").replace(/^[\s.#&*-]+|[\s.#&*-]+$/g, "").replace(LOOSE_START, "").replace(LOOSE_END, "").trim());
  const best = runs.reduce((a, b) => (b.length > a.length ? b : a), "");
  return best.length < 4 ? "" : best.length > 80 ? best.slice(0, 80).replace(/\s+\S*$/, "") : best;
}

const ADDRESS = /^[^\s@<>",]+@[a-z0-9.-]+\.[a-z]{2,}$/;
const DOMAIN = /^@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const addressesIn = (s: string) => [...s.toLowerCase().matchAll(/[a-z0-9._%+'=&~#-]+@[a-z0-9.-]+\.[a-z]{2,}/g)].map((m) => m[0]);

/** Whether a From / To line has an address, a @domain (its sub-domains too), or a word of a name or address. */
export function hasAddress(line: string, term: string): boolean {
  const low = term.toLowerCase();
  if (ADDRESS.test(low)) return addressesIn(line).includes(low);
  if (DOMAIN.test(low)) return addressesIn(line).some((a) => domainOf(a) === low.slice(1) || domainOf(a).endsWith(`.${low.slice(1)}`));
  return hasTerm(line, term);
}

export function ruleMatches(r: MailRule, m: RuleMail): boolean {
  if (!r.on || !hasCondition(r)) return false;
  if (r.accounts?.length && !r.accounts.includes(m.account)) return false;
  if (r.from?.length && !r.from.some((x) => hasAddress(m.from, x))) return false;
  if (r.to?.length && !r.to.some((x) => hasAddress(m.to, x))) return false;
  if (r.subject?.length && !r.subject.some((x) => hasTerm(m.subject, x))) return false;
  if (r.words?.length && !r.words.some((x) => hasTerm(m.subject, x) || hasTerm(m.text, x))) return false;
  if (r.not?.length && r.not.some((x) => hasTerm(m.subject, x) || hasTerm(m.text, x) || hasAddress(m.from, x) || hasAddress(m.to, x))) return false;
  return true;
}

/** Something to look for: a mailbox alone, or only "not", would take everything. */
export const hasCondition = (r: Partial<MailRule>) => Boolean(r.from?.length || r.to?.length || r.subject?.length || r.words?.length);
/** Whether any rule that is on has to see the message itself (more is read from the mailbox then). */
export const needsText = (rules: MailRule[]) => rules.some((r) => r.on && (r.words?.length || r.not?.length));

/** The rule that counts for an email: the first in the list that fits. */
export function firstRule(rules: MailRule[], m: RuleMail): MailRule | null {
  return rules.find((r) => ruleMatches(r, m)) ?? null;
}

/** A sign-in code, password or security notice by its subject: for mail nobody has classified (trying a rule). */
export const looksSecurity = (subject: string) =>
  /\b(verification|security|sign-?in|log-?in|one-?time|access|authentication|confirmation|passcode)\s+(code|pin|password|passcode|alert|attempt|link)\b|\b(password (reset|changed|was changed)|reset your password|new (sign-?in|login|device)|unusual (sign-?in|activity)|two-?(factor|step)|2fa|otp|suspicious (sign-?in|login|activity))\b/i.test(subject);

/**
 * What the rule does with this email, after what the owner said elsewhere: mail from a sender they protect or call
 * always important is never moved; a sign-in code or security alert is moved only when the rule says so; and Trash
 * never takes an important one. `kept` says why it stays.
 */
export function ruleOutcome(r: MailRule, o: { protectedSender?: boolean; vip?: boolean; security?: boolean; important?: boolean }): { action: MailRule["action"]; kept?: string } {
  if (r.action === "leave") return { action: "leave" };
  if (o.protectedSender) return { action: "leave", kept: "its sender is on your Never touch list" };
  if (o.vip) return { action: "leave", kept: "its sender is on your Always important list" };
  if (o.security && !r.security) return { action: "leave", kept: "it is a sign-in code or security alert" };
  if (r.action === "trash" && o.important) return { action: "leave", kept: "it looks important" };
  return { action: r.action };
}

// ─── the list ───

/** What was typed ("invoice, receipt" or a list) as separate terms; a comma inside "quotes" belongs to the phrase. */
export function cleanTerms(v: unknown, kind: "address" | "word", max = MAX_TERMS): string[] {
  const parts = (Array.isArray(v) ? v : [v]).flatMap((x) => (typeof x === "string" ? x.slice(0, 6000).replace(/[\u201c\u201d]/g, '"').match(/(?:"[^"]*"|[^,;\n"])+/g) ?? [] : []));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const p of parts) {
    let t = p.replace(/\s+/g, " ").trim().slice(0, 120);
    if (kind === "address") {
      if (/<[^>]+@[^>]+>/.test(t)) t = addressOf(t);
      const low = t.toLowerCase().replace(/^mailto:/, "");
      // "acme.com" means everyone there
      t = ADDRESS.test(low) || DOMAIN.test(low) ? low : DOMAIN.test(`@${low}`) ? `@${low}` : t;
    }
    const key = t.toLowerCase();
    if (key.replace(/"/g, "").trim().length < 2 || seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

/** A small stable hash: a rule from before rule 243 has no id, and must keep the same one at every read. */
const idOf = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return `s-${(h >>> 0).toString(36)}`;
};
const ID = /^[a-z]-[a-z0-9]{1,16}$/;

/** One rule as it is kept, or why it can't be. `saved`: read back from the file, where too long a line is cut, not refused. */
export function cleanRule(v: unknown, saved = false): { rule?: MailRule; error?: string } {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const action = o.action === "file" || o.action === "trash" || o.action === "leave" ? o.action : null;
  if (!action) return { error: "Say what to do: move it to a folder, move it to Trash, or keep it in the inbox." };
  const terms: Partial<Record<Field, string[]>> = {};
  for (const f of FIELDS) {
    const list = cleanTerms(o[f], f === "from" || f === "to" ? "address" : "word", MAX_TERMS + 1);
    if (!saved && (list.length > MAX_TERMS || String(o[f] ?? "").length > 6000)) return { error: `One line holds up to ${MAX_TERMS}: put the rest in a second rule.` };
    if (list.length) terms[f] = list.slice(0, MAX_TERMS);
  }
  if (!hasCondition(terms)) return { error: "Give it something to look for: a sender, a recipient, words in the subject or words in the email (two letters at least)." };
  const typed = typeof o.folder === "string" ? o.folder.trim() : "";
  const folder = action === "file" ? cleanFolder(typed) : "";
  if (action === "file" && (!typed || /^inbox\/*$/i.test(typed))) return { error: typed ? "Name the folder in the Inbox, or choose Keep it in the inbox." : "Name the folder it should go to." };
  if (action === "file" && !folder) return { error: "That folder name can't be used: letters, numbers, spaces and - _ & ' ( ) . , + only, with / for a folder inside another." };
  const name = typeof o.name === "string" ? o.name.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  const accounts = [...new Set((Array.isArray(o.accounts) ? o.accounts : [o.account]).filter((x): x is string => typeof x === "string" && /^[\w-]{1,40}$/.test(x)))].slice(0, 50);
  return {
    rule: {
      id: typeof o.id === "string" && ID.test(o.id) ? o.id : "",
      on: o.on !== false,
      ...(name ? { name } : {}),
      ...(accounts.length ? { accounts } : {}),
      ...terms,
      action,
      ...(folder ? { folder } : {}),
      ...(o.read === true ? { read: true } : {}),
      ...(o.tell === true ? { tell: true } : {}),
      ...(o.security === true && action !== "leave" ? { security: true } : {}),
      at: typeof o.at === "number" && Number.isFinite(o.at) ? o.at : 0,
    },
  };
}

/** A rule made by a tap before rule 243: { sender, action, folder? }. */
function fromSenderRule(o: Record<string, unknown>): MailRule | null {
  const sender = String(o.sender ?? "").trim().toLowerCase();
  const action = o.action === "file" || o.action === "trash" || o.action === "leave" ? o.action : null;
  if (!action || !(ADDRESS.test(sender) || DOMAIN.test(sender))) return null;
  const folder = action === "file" ? cleanFolder(o.folder) : "";
  return { id: idOf(sender), on: true, from: [sender], action, ...(folder ? { folder } : {}), at: typeof o.at === "number" && Number.isFinite(o.at) ? o.at : 0 };
}

/**
 * The saved list, cleaned, in its order. Rules from before (one sender each) come along: an address before its domain,
 * the longer domain first, which is how they were used.
 */
export function cleanRuleList(v: unknown): MailRule[] {
  const out: MailRule[] = [];
  const old: MailRule[] = [];
  const seen = new Set<string>();
  for (const x of Array.isArray(v) ? v : []) {
    const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    const r = typeof o.sender === "string" ? fromSenderRule(o) : cleanRule(o, true).rule ?? senderOnly(o);
    if (!r) continue;
    r.id ||= idOf(JSON.stringify([r.accounts, r.from, r.to, r.subject, r.words, r.not]));
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    (typeof o.sender === "string" ? old : out).push(r);
  }
  const rank = (r: MailRule) => (r.from![0].startsWith("@") ? 0 : 1000) + r.from![0].length;
  return [...out, ...old.sort((a, b) => rank(b) - rank(a))].slice(0, MAX_RULES);
}
/** An old sender rule may file "in the folder for its kind", which names no folder: still a rule once it is saved. */
function senderOnly(o: Record<string, unknown>): MailRule | null {
  if (o.action !== "file" || o.folder) return null;
  const r = cleanRule({ ...o, folder: "x" }, true).rule;
  if (!r) return null;
  delete r.folder;
  return r;
}

/** Whether a rule looks at nothing but the sender (what Always and Never make). */
export const isSenderRule = (r: MailRule) => !!r.from?.length && !r.to?.length && !r.subject?.length && !r.words?.length && !r.not?.length && !r.accounts?.length;

/**
 * Puts the rule a tap made (Always / Never) in the list: in place of the same sender's own rule, else ahead of a
 * rule for that sender's whole domain, else at the end. The email it came from fitted no rule, so nothing above it is
 * in its way, and the owner's own order stays.
 */
export function withSenderRule(rules: MailRule[], r: { sender: string; action: MailRule["action"]; folder?: string; at: number }, id: string): MailRule[] | null {
  const made = fromSenderRule({ ...r });
  if (!made) return null;
  const sender = made.from![0];
  const same = rules.findIndex((x) => isSenderRule(x) && x.from!.length === 1 && x.from![0] === sender);
  if (same >= 0) return rules.map((x, i) => (i === same ? { ...made, id: x.id } : x));
  const broad = rules.findIndex((x) => isSenderRule(x) && x.from!.some((f) => f.startsWith("@") && hasAddress(sender.startsWith("@") ? `x${sender}` : sender, f)));
  const at = broad < 0 ? rules.length : broad;
  return [...rules.slice(0, at), { ...made, id }, ...rules.slice(at)];
}

/** The rule that had an email told: by its id, or of an email from before rule 363 by what it was called then. null = none of them tells any more. */
export function tellingRule(rules: MailRule[], x: { why: string; rule?: string }): MailRule | null {
  if (!x.why.startsWith("your rule: ")) return null;
  return rules.find((r) => r.on && !!r.tell && (x.rule ? r.id === x.rule : `your rule: ${ruleLabel(r)}`.slice(0, 200) === x.why)) ?? null;
}

/**
 * Rule 363: this sender's emails go on going where the rule puts them, and nobody is told of them any more. A rule that is
 * for this one sender alone just stops telling. Of one that takes others too, this sender gets a copy that doesn't tell, just
 * above it, so nothing else the rule does changes. null = no such rule, or not one plain address.
 */
export function quietRule(rules: MailRule[], id: string, sender: string, newId: string, at: number): { rules: MailRule[]; made: boolean } | null {
  const i = rules.findIndex((r) => r.id === id);
  const who = sender.trim().toLowerCase();
  if (i < 0 || !ADDRESS.test(who)) return null;
  const { tell: _told, ...quiet } = rules[i];
  const others = (quiet.from ?? []).filter((x) => x.toLowerCase() !== who);
  if (quiet.from?.length && !others.length) return { rules: rules.map((r, k) => (k === i ? { ...quiet, at } : r)), made: false };
  const copy: MailRule = { ...quiet, id: newId, name: `${ruleLabel(rules[i]).slice(0, 60)}, without telling me`, from: [who], at };
  const rest: MailRule = quiet.from?.length ? { ...rules[i], from: others } : rules[i];
  return { rules: [...rules.slice(0, i), copy, rest, ...rules.slice(i + 1)], made: true };
}

/** Moves a rule one place, or to the top. */
export function movedRule(rules: MailRule[], id: string, dir: "up" | "down" | "top"): MailRule[] {
  const i = rules.findIndex((r) => r.id === id);
  if (i < 0) return rules;
  const to = dir === "top" ? 0 : dir === "up" ? i - 1 : i + 1;
  if (to < 0 || to >= rules.length) return rules;
  const next = rules.filter((_, k) => k !== i);
  next.splice(to, 0, rules[i]);
  return next;
}

// ─── in words ───

const orList = (l: string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} or ${l[l.length - 1]}`);

/** "Sent to info@x.com, subject has invoice or receipt"; `mailboxes` = the names of the ones it is only for */
export function whenText(r: Partial<MailRule>, mailboxes?: string[]): string {
  const p: string[] = [];
  if (r.from?.length) p.push(`from ${orList(r.from)}`);
  if (r.to?.length) p.push(`sent to ${orList(r.to)}`);
  if (r.subject?.length) p.push(`subject has ${orList(r.subject)}`);
  if (r.words?.length) p.push(`mentions ${orList(r.words)}`);
  if (r.not?.length) p.push(`but not ${orList(r.not)}`);
  if (mailboxes?.length) p.push(`in ${orList(mailboxes)}`);
  const s = p.join(", ").replace(", but not", " but not");
  return s.charAt(0).toUpperCase() + s.slice(1);
}
/** The same for a list on the page: of a long line, the first four and how many more. */
export function shortWhen(r: Partial<MailRule>, mailboxes?: string[]): string {
  const cut = (l?: string[]) => (l && l.length > 5 ? [...l.slice(0, 4), `${l.length - 4} more`] : l);
  return whenText({ ...r, from: cut(r.from), to: cut(r.to), subject: cut(r.subject), words: cut(r.words), not: cut(r.not) }, mailboxes);
}
/** "Move to Invoices, mark as read, tell me" */
export function doText(r: Pick<MailRule, "action" | "folder" | "read" | "tell">): string {
  const p = [r.action === "file" ? (r.folder ? `Move to ${r.folder}` : "Move to the folder for its kind") : r.action === "trash" ? "Move to Trash" : "Keep in the inbox"];
  if (r.read) p.push("mark as read");
  if (r.tell) p.push("tell me");
  return p.join(", ");
}
/** What the activity list calls it. */
export const ruleLabel = (r: MailRule) => r.name || whenText(r).slice(0, 120);

// ─── two writers of one file ───

/**
 * A pass reads the agent's state, works for up to minutes, and writes it back whole: a Yes tapped meanwhile was undone
 * by it (the question came back, the move was no longer listed). `base` is what the writer read, `mine` what it wants to
 * save, `theirs` what the file holds now: what changed there since is kept. Lists of things with an id are joined by
 * id, lists of words by their additions, tables by their keys.
 */
export function mergeSaved<T extends object>(base: T, mine: T, theirs: T): T {
  const s = (x: unknown) => JSON.stringify(x);
  const out = { ...mine } as Record<string, unknown>;
  const B = base as Record<string, unknown>, M = mine as Record<string, unknown>, T = theirs as Record<string, unknown>;
  for (const k of new Set([...Object.keys(B), ...Object.keys(M), ...Object.keys(T)])) {
    const b = B[k], m = M[k], t = T[k];
    const sb = s(b);
    if (s(t) === sb) continue;
    if (s(m) === sb) {
      if (t === undefined) delete out[k];
      else out[k] = t;
      continue;
    }
    if (Array.isArray(m) && Array.isArray(t)) out[k] = joinLists(Array.isArray(b) ? b : [], m, t);
    else if (isTable(m) && isTable(t)) {
      const base1 = isTable(b) ? b : {};
      const o: Record<string, unknown> = { ...m };
      for (const [x, y] of Object.entries(t)) if (s(y) !== s(base1[x])) o[x] = y;
      out[k] = o;
    }
  }
  return out as T;
}
const isTable = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
function joinLists(b: unknown[], m: unknown[], t: unknown[]): unknown[] {
  const id = (x: unknown) => (isTable(x) && typeof x.id === "string" ? x.id : null);
  if ([...m, ...t, ...b].every((x) => id(x) !== null)) {
    const B = new Map(b.map((x) => [id(x), x])), M = new Set(m.map(id)), T = new Map(t.map((x) => [id(x), x]));
    const kept = m
      .filter((x) => !B.has(id(x)) || T.has(id(x)))
      .map((x) => {
        const was = B.get(id(x)) as Record<string, unknown> | undefined;
        const now = T.get(id(x)) as Record<string, unknown> | undefined;
        if (!was || !now) return x;
        const changed = Object.fromEntries([...new Set([...Object.keys(was), ...Object.keys(now)])].filter((k) => JSON.stringify(now[k]) !== JSON.stringify(was[k])).map((k) => [k, now[k]]));
        return Object.keys(changed).length ? { ...(x as object), ...changed } : x;
      });
    return [...t.filter((x) => !B.has(id(x)) && !M.has(id(x))), ...kept];
  }
  const key = (x: unknown) => (typeof x === "string" ? x : JSON.stringify(x));
  const had = new Set([...b, ...m].map(key));
  const added = t.filter((x) => !had.has(key(x)));
  // words are added at the end, dated things (the reports) at the front
  return typeof (m[0] ?? t[0]) === "string" ? [...m, ...added] : [...added, ...m];
}
