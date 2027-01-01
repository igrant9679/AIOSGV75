/**
 * Rule 245: rules Daedalus suggests from what the owner does with their mail. Pure and client-safe:
 * scripts/test-mail-habits.mjs.
 *
 * Plain counting, no model: where each sender's mail is now (the owner's own folders, Trash, the inbox), what they
 * answered to the agent's questions, and what they put back. Only headers are looked at. A suggestion says how many
 * emails it is based on, and does nothing until the owner takes it.
 */
import { SHARED_DOMAINS, addressOf, cleanFolder, domainOf, isVip } from "./mailRules";
import { MAX_RULES, MAX_TERMS, firstRule, hasAddress, hasTerm, isSenderRule, looksSecurity, ruleLabel, subjectCore, type MailRule, type RuleMail } from "./mailFilterRules";

/** One email's headers and where it is. Mail the agent itself moved is left out before this. */
export interface HabitMail {
  account: string;
  from: string;
  /** everyone it was sent to */
  to: string;
  subject: string;
  date: number;
  read: boolean;
  /** "inbox", "trash", "archive", "elsewhere", or the owner's own folder as Daedalus writes it ("Clients/Acme") */
  place: string;
}
export type NewRule = Omit<MailRule, "id" | "at">;

export interface Suggestion {
  /** the same for the same suggestion, so a "Not this one" is remembered */
  id: string;
  /** file / trash: from where the mail is; always / keep: from the owner's answers; narrow / drop / off: about a rule they have */
  kind: "file" | "trash" | "always" | "keep" | "narrow" | "drop" | "off";
  rule: NewRule;
  /** the rule it would change (narrow, drop, off) */
  change?: string;
  /** drop: the senders it takes out of that rule */
  out?: string[];
  why: string;
  note?: string;
  examples: { account: string; from: string; to: string; subject: string }[];
  /** the emails it is based on */
  count: number;
  /** when it was first found */
  at?: number;
}

const DAY = 86_400_000;
export const HABIT_DAYS = 180;
/** the fewest emails that make a habit, and how much of a sender's mail must agree */
const FILE_MIN = 4;
const FILE_SHARE = 0.8;
const TRASH_MIN = 5;
const TRASH_SHARE = 0.9;
/** mail younger than this may simply not be sorted yet */
const SETTLED = 3 * DAY;
export const NOT_FOLDERS = new Set(["inbox", "trash", "archive", "elsewhere"]);

const plural = (n: number, w = "email") => `${n} ${w}${n === 1 ? "" : "s"}`;
const hash = (s: string) => {
  let a = 2166136261, b = 5381;
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 16777619);
    b = (Math.imul(b, 33) + s.charCodeAt(i)) | 0;
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
};
/** Without the mailbox: "Not this one" is said of the rule, wherever it was learned. */
const idOf = (kind: string, r: NewRule, change = "") => `h-${hash(JSON.stringify([kind, change, r.from ?? [], r.to ?? [], r.subject ?? [], r.action, r.folder ?? ""]))}`;
const addressesIn = (s: string) => [...new Set([...s.toLowerCase().matchAll(/[a-z0-9._%+'=&~#-]+@[a-z0-9.-]+\.[a-z]{2,}/g)].map((m) => m[0]))];
/** receipts, bills and confirmations are never suggested for Trash, however often they were deleted unread */
const PAPERS = /\b(receipt|invoice|statement|payment|paid|refund|your order|order (number|confirm\w*)|confirmation|contract|tax|ticket|booking|reservation|appointment)\b/i;

export interface HabitWorld {
  accounts: { id: string; address: string }[];
  rules: MailRule[];
  protectedSenders: string[];
  vips: string[];
  /** per mailbox: the addresses the owner has written to (null = not known) */
  wroteTo: Record<string, string[] | null | undefined>;
  now: number;
}

const protects = (from: string, list: string[]) => {
  const a = addressOf(from);
  const d = domainOf(a);
  return list.some((p) => p === a || p === d || p === `@${d}`);
};
/** Rules that are switched off count too: the owner had that rule and decided against it. */
const allOn = (rules: MailRule[]) => rules.map((r) => (r.on ? r : { ...r, on: true }));

/** The mail a suggestion may be made from: no rule of the owner's is about it, and its sender may be moved at all. */
export function openMail(mails: HabitMail[], w: Pick<HabitWorld, "rules" | "protectedSenders" | "vips">): HabitMail[] {
  const rules = allOn(w.rules);
  return mails.filter((m) => addressOf(m.from).includes("@") && !protects(m.from, w.protectedSenders) && !isVip(m.from, w.vips) && !(rules.length && firstRule(rules, mailOf(m))));
}
const mailOf = (m: Pick<HabitMail, "account" | "from" | "to" | "subject">): RuleMail => ({ account: m.account, from: m.from, to: m.to, subject: m.subject, text: "" });

interface Known extends HabitMail {
  addr: string;
  rcpt: string[];
}
interface Cand {
  /** narrowest first: at equal reach the narrower rule is the better one */
  rank: number;
  cond: Pick<NewRule, "from" | "to" | "subject">;
  mails: Known[];
  fits: Known[];
}

/** From where the mail is now. `mails`: what `openMail` left, of any number of mailboxes. One per mailbox (`joinBoxes`). */
export function fromFolders(mails: HabitMail[], w: HabitWorld): Suggestion[] {
  const own = new Set(w.accounts.map((a) => a.address.toLowerCase()));
  const found: Suggestion[] = [];
  for (const box of w.accounts) {
    const all: Known[] = mails.filter((m) => m.account === box.id).map((m) => ({ ...m, addr: addressOf(m.from), rcpt: addressesIn(m.to) }));
    const mine = all
      .filter((m) => (m.place !== "inbox" || w.now - m.date > SETTLED) && (!own.has(m.addr) || m.rcpt.some((x) => own.has(x)))) // Outlook keeps an answer beside the mail it answers
      .sort((x, y) => y.date - x.date);
    const bySender = group(mine, (m) => [m.addr]);
    const byRcpt = group(mine, (m) => m.rcpt);
    const wrote = new Set(w.wroteTo[box.id] ?? []);
    const taken = new Set<Known>();
    const folders = group(mine.filter((m) => !NOT_FOLDERS.has(m.place) && cleanFolder(m.place) === m.place), (m) => [m.place]);
    for (const [folder, list] of [...folders].sort((x, y) => y[1].length - x[1].length)) {
      if (list.length < FILE_MIN) continue;
      const cands: Cand[] = [];
      const add = (rank: number, cond: Cand["cond"], those: Known[]) => {
        const fits = those.filter((m) => m.place === folder);
        if (fits.length < FILE_MIN || fits.length < those.length * FILE_SHARE) return;
        // still the habit: two of the newest three went there, and one of them not long ago
        if (those.slice(0, 3).filter((m) => m.place === folder).length < 2 || w.now - fits[0].date > 120 * DAY) return;
        // a rule for several people must be right for each of them, not only on the whole
        if (rank > 1 && [...group(those, (m) => [m.addr]).values()].some((l) => l.length > 1 && l.filter((m) => m.place === folder).length * 2 <= l.length)) return;
        cands.push({ rank, cond, mails: those, fits });
      };
      const here = group(list, (m) => [m.addr]);
      for (const [addr, l] of here) {
        const theirs = bySender.get(addr)!;
        // everything one sends to oneself is never one kind of mail
        if (!own.has(addr)) add(0, { from: [addr] }, theirs);
        for (const [core, k] of group(l, (m) => [subjectCore(m.subject)])) if (core && k.length >= FILE_MIN) add(1, { from: [addr], subject: [core] }, theirs.filter((m) => hasTerm(m.subject, core)));
      }
      for (const [d, l] of group(list, (m) => [domainOf(m.addr)])) {
        if (SHARED_DOMAINS.test(d) || new Set(l.map((m) => m.addr)).size < 2 || [...own].some((x) => domainOf(x) === d)) continue;
        add(2, { from: [`@${d}`] }, mine.filter((m) => domainOf(m.addr) === d || domainOf(m.addr).endsWith(`.${d}`)));
      }
      // an alias or a list: an address that never writes itself, or a colleague in Cc would do
      for (const [to, l] of group(list, (m) => m.rcpt)) if (!own.has(to) && !bySender.has(to) && !wrote.has(to) && new Set(l.map((m) => m.addr)).size > 1) add(3, { to: [to] }, byRcpt.get(to)!);
      // the rule that covers most first, then what is still left over
      for (;;) {
        const fresh = (c: Cand) => c.fits.filter((m) => !taken.has(m)).length;
        const best = cands.filter((c) => fresh(c) >= FILE_MIN).sort((x, y) => fresh(y) - fresh(x) || x.rank - y.rank)[0];
        if (!best) break;
        for (const m of best.mails) taken.add(m);
        const rule: NewRule = { on: true, accounts: [box.id], ...best.cond, action: "file", folder };
        const others = best.mails.length - best.fits.length;
        const people = [...new Set(best.fits.map((m) => m.addr))].filter((a) => wrote.has(a));
        found.push({
          id: idOf("file", rule),
          kind: "file",
          rule,
          count: best.fits.length,
          why: others ? `${best.fits.length} of ${plural(best.mails.length)} went to ${folder}.` : `All ${plural(best.mails.length)} went to ${folder}.`,
          ...(people.length ? { note: "You write with them: a rule moves their mail before you have read it. Important ones are still told to you." } : {}),
          examples: best.fits.slice(0, 4).map(example),
        });
      }
    }
    found.push(...deletedUnread(mine, bySender, box.id, own, wrote, w.now));
  }
  return found.sort((x, y) => y.count - x.count);
}

/** a website's or server's own voice: a form somebody filled in, an update, an error */
const OWN_NOTICE = /^(wordpress|wp|root|cron|daemon|webmaster|postmaster|mailer-daemon)@/;

/** Senders whose mail the owner deletes without opening it. */
function deletedUnread(mine: Known[], bySender: Map<string, Known[]>, box: string, own: Set<string>, wrote: Set<string>, now: number): Suggestion[] {
  const out: Suggestion[] = [];
  // a mailbox empties its Trash by age: only the time it still covers can be compared
  const mineToo = new Set([...own].map(domainOf).filter((d) => !SHARED_DOMAINS.test(d)));
  const oldest = Math.min(...mine.filter((m) => m.place === "trash").map((m) => m.date));
  for (const [addr, l] of bySender) {
    if (own.has(addr) || wrote.has(addr)) continue;
    const theirs = l.filter((m) => m.date >= oldest);
    const gone = theirs.filter((m) => m.place === "trash");
    const unread = gone.filter((m) => !m.read);
    if (gone.length < TRASH_MIN || gone.length < theirs.length * TRASH_SHARE || unread.length < gone.length * FILE_SHARE || now - gone[0].date > 45 * DAY) continue;
    if (theirs.some((m) => looksSecurity(m.subject) || PAPERS.test(m.subject))) continue;
    const rule: NewRule = { on: true, accounts: [box], from: [addr], action: "trash" };
    out.push({ id: idOf("trash", rule), kind: "trash", rule, count: gone.length, why: `You deleted ${gone.length === theirs.length ? `all ${gone.length}` : `${gone.length} of ${theirs.length}`}, ${unread.length === gone.length ? "none of them opened" : `${unread.length} of them unopened`}.`, ...(OWN_NOTICE.test(addr) || mineToo.has(domainOf(addr)) ? { note: "This looks like a notice from one of your own websites or servers: a form somebody filled in, an update, an error. Open a few before you use this." } : {}), examples: gone.slice(0, 4).map(example) });
  }
  return out;
}
const example = (m: HabitMail) => ({ account: m.account, from: m.from.slice(0, 200), to: m.to.slice(0, 300), subject: m.subject.slice(0, 160) });

function group<T, K>(list: T[], keys: (x: T) => K[]): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const x of list) for (const k of keys(x)) out.get(k)?.push(x) ?? out.set(k, [x]);
  return out;
}

/** The same rule learned in several mailboxes is one suggestion for those mailboxes. */
export function joinBoxes(list: Suggestion[]): Suggestion[] {
  const out = new Map<string, Suggestion>();
  for (const s of list) {
    const had = out.get(s.id);
    if (!had) out.set(s.id, s);
    else
      out.set(s.id, {
        ...had,
        rule: { ...had.rule, accounts: [...new Set([...(had.rule.accounts ?? []), ...(s.rule.accounts ?? [])])].sort() },
        why: `${had.why} ${s.why}`,
        count: had.count + s.count,
        examples: [...had.examples.slice(0, 2), ...s.examples.slice(0, 2)],
        ...(had.note || s.note ? { note: had.note ?? s.note } : {}),
        ...(had.at && s.at ? { at: Math.min(had.at, s.at) } : {}),
      });
  }
  return [...out.values()].sort((x, y) => y.count - x.count);
}

// ─── from the owner's answers, and about the rules they have ───

/** The part of the agent's activity list this looks at. */
export interface HabitActivity {
  at: number;
  account: string;
  from: string;
  subject: string;
  kind: string;
  folder?: string;
  detail?: string;
  how: string;
  undone?: number;
  /** asked only because the mailbox was on trial: the agent does it by itself afterwards */
  trial?: boolean;
}

/** From Yes, No and Put back, and rules that take more than was meant. Needs no mailbox. */
export function fromAnswers(o: { activity: HabitActivity[]; noes: { at: number; from: string; kind?: string }[] }, w: HabitWorld): Suggestion[] {
  const out: Suggestion[] = [];
  const own = new Set(w.accounts.map((a) => a.address.toLowerCase()));
  const since = w.now - HABIT_DAYS * DAY;
  const moved = o.activity.filter((x) => (x.kind === "filed" || x.kind === "trashed") && x.at >= since);
  const push = (kind: Suggestion["kind"], rule: NewRule, from: HabitActivity[], why: string, change?: string) =>
    out.push({ id: idOf(kind, rule, change), kind, rule, ...(change ? { change } : {}), why, count: from.length, examples: from.slice(0, 4).map((x) => ({ account: x.account, from: x.from, to: "", subject: x.subject.slice(0, 160) })) });

  for (const r of w.rules) {
    if (!r.on || r.action === "leave") continue;
    // a rule for one's own address takes every note to oneself: what it was made for is usually one kind of mail
    if (isSenderRule(r) && r.from!.length === 1 && own.has(r.from![0])) {
      const took = moved.filter((x) => !x.undone && addressOf(x.from) === r.from![0] && (r.action === "trash" ? x.kind === "trashed" : x.kind === "filed" && (!r.folder || x.folder === r.folder)));
      const [core, l] = [...group(took, (x) => [subjectCore(x.subject)])].sort((x, y) => y[1].length - x[1].length)[0] ?? ["", []];
      if (core && l.length >= 3 && l.length >= took.length * 0.9) {
        const { id: _i, at: _a, ...rest } = r;
        push("narrow", { ...rest, subject: [core] }, l, `This rule takes everything you send from your own address, notes to yourself too. ${l.length === took.length ? `All ${plural(l.length)}` : `${l.length} of ${plural(took.length)}`} that went ${r.action === "trash" ? "to Trash" : "there"} had "${core}" in the subject.`, r.id);
        continue;
      }
    }
    // a sender on the Never touch list is safe from the rule already
    const did = moved.filter((x) => x.how === "rule" && x.at >= r.at && x.detail === `your rule: ${ruleLabel(r)}` && !protects(x.from, w.protectedSenders));
    const back = did.filter((x) => x.undone);
    // a rule for many senders isn't wrong because of one of them
    const wrong = (r.from ?? []).filter((f) => {
      const l = did.filter((x) => hasAddress(x.from, f));
      const b = l.filter((x) => x.undone);
      return b.length >= 2 && b.length * 2 >= l.length;
    });
    if (wrong.length && wrong.length < r.from!.length) {
      const { id: _i, at: _a, ...rest } = r;
      const l = back.filter((x) => wrong.some((f) => hasAddress(x.from, f)));
      out.push({ id: idOf("drop", { ...rest, from: wrong }, r.id), kind: "drop", rule: { ...rest, from: r.from!.filter((f) => !wrong.includes(f)) }, change: r.id, out: wrong, why: `You put back ${plural(l.length)} from ${wrong.length === 1 ? "this sender" : "these senders"}. The rule stays as it is for the other ${r.from!.length - wrong.length}.`, count: l.length, examples: l.slice(0, 4).map((x) => ({ account: x.account, from: x.from, to: "", subject: x.subject.slice(0, 160) })) });
      continue;
    }
    const oneOfMany = (r.from?.length ?? 0) > 1 && new Set(back.map((x) => addressOf(x.from))).size < 2;
    if (back.length >= 2 && back.length * 3 >= did.length && !oneOfMany) {
      const { id: _i, at: _a, ...rest } = r;
      push("off", { ...rest, on: false }, back, `You put back ${back.length === did.length ? `all ${plural(did.length)}` : `${back.length} of the ${plural(did.length)}`} this rule moved.`, r.id);
    }
  }

  const covered = (from: string) => protects(from, w.protectedSenders) || isVip(from, w.vips) || allOn(w.rules).some((r) => isSenderRule(r) && r.from!.some((f) => hasAddress(from, f)));
  const byAddr = (l: HabitActivity[]): [string, HabitActivity[]][] => [...group(l, (x) => [addressOf(x.from)])].filter(([a]) => a.includes("@") && !own.has(a) && !covered(a));
  // staying subscribed to someone says nothing about where their mail goes (rule 367)
  const noes = group(o.noes.filter((x) => x.at >= since && x.kind !== "unsubscribe"), (x) => [addressOf(x.from)]);
  const theirs = new Map(byAddr(moved.filter((x) => x.how !== "rule")));
  const kept = new Set<string>();
  for (const a of new Set([...theirs.keys(), ...noes.keys()])) {
    if (!a.includes("@") || own.has(a) || covered(a)) continue;
    const l = theirs.get(a) ?? [];
    const back = l.filter((x) => x.undone);
    const no = [...group(noes.get(a) ?? [], (x) => [String(x.at)]).values()].map((l) => l[0]); // "No to all" is one No (rule 367)
    if ((back.length < 2 && no.length < 3) || back.length + no.length <= l.length - back.length) continue;
    kept.add(a);
    const rule: NewRule = { on: true, from: [a], action: "leave" };
    const did = [...(back.length ? [`put ${plural(back.length)} from them back in the inbox`] : []), ...(no.length ? [`said No ${no.length === 1 ? "once" : `${no.length} times`}`] : [])];
    out.push({ id: idOf("keep", rule), kind: "keep", rule, why: `You ${did.join(" and ")}${back.length ? "" : " when asked to move their mail"}.`, count: back.length + no.length, examples: back.length ? back.slice(0, 4).map((x) => ({ account: x.account, from: x.from, to: "", subject: x.subject.slice(0, 160) })) : [{ account: "", from: no[0].from, to: "", subject: "" }] });
  }
  for (const [a, l] of byAddr(moved.filter((x) => x.how === "owner" && !x.trial && !x.undone)))
    for (const [where, k] of group(l, (x) => [x.kind === "trashed" ? "" : x.folder ?? ""])) {
      if (k.length < 3 || k.length < l.length || kept.has(a) || noes.has(a) || (k[0].kind === "filed" && cleanFolder(where) !== where)) continue;
      push("always", { on: true, from: [a], ...(k[0].kind === "trashed" ? { action: "trash" as const } : { action: "file" as const, folder: where }) }, k, `You said Yes to ${k.length} of their emails, and never No.`);
    }
  return out;
}

/** What the owner put back twice says more than where the mail was before: that sender is not offered to be moved. */
export function notPutBack(list: Suggestion[], activity: HabitActivity[], now: number): Suggestion[] {
  const n = new Map<string, number>();
  for (const x of activity) if (x.undone && x.at >= now - HABIT_DAYS * DAY) n.set(addressOf(x.from), (n.get(addressOf(x.from)) ?? 0) + 1);
  return list.filter((s) => !(s.rule.from ?? []).some((f) => (n.get(f) ?? 0) >= 2));
}

/** The ones still worth showing: not turned down, not covered by a rule made since, the rule they are about unchanged. */
export function stillOpen(list: Suggestion[], w: Pick<HabitWorld, "rules" | "protectedSenders" | "vips">, no: string[]): Suggestion[] {
  const rules = allOn(w.rules);
  const seen = new Set(no);
  const keep = new Set(list.filter((s) => s.kind === "keep" && !seen.has(s.id)).flatMap((s) => s.rule.from ?? []));
  return list.filter((s) => {
    if (seen.has(s.id)) return false;
    seen.add(s.id);
    // they said No to moving this sender's mail: not both
    if (s.kind !== "keep" && !s.change && s.rule.from?.some((f) => keep.has(f))) return false;
    if (s.change) {
      const r = w.rules.find((x) => x.id === s.change);
      const from = s.out ? r?.from?.filter((f) => !s.out!.includes(f)) : r?.from;
      return !!r?.on && !(s.out && from?.length === r.from?.length) && JSON.stringify([from, r.to, r.words, r.not, r.action, r.folder]) === JSON.stringify([s.rule.from, s.rule.to, s.rule.words, s.rule.not, s.rule.action, s.rule.folder]) && !(s.kind === "narrow" && r.subject?.length);
    }
    return s.examples.some((e) => !protects(e.from, w.protectedSenders) && !isVip(e.from, w.vips) && !firstRule(rules, mailOf(e)));
  });
}

/** Taking one: a new rule goes last, because it was worked out for mail that no rule of the owner's takes. */
export function withSuggestion(rules: MailRule[], s: Suggestion, id: string, at: number): MailRule[] {
  if (s.change) return rules.map((r) => (r.id === s.change ? { ...r, ...(s.kind === "off" ? { on: false } : s.kind === "drop" ? { from: s.rule.from } : { subject: s.rule.subject }), at } : r));
  return [...rules, { ...s.rule, id, at }];
}

// ─── many senders at once (rule 246) ───

/** What the rule for them is called. The owner may rename it: then it is theirs, and nothing is added to it by itself. */
export const TRASH_NAME = "Deleted without opening";
const groupName = (r: Pick<MailRule, "action" | "folder">) => (r.action === "trash" ? TRASH_NAME : `Filed in ${(r.folder ?? "").slice(-60).trim()}`);
const boxesOf = (r: Pick<MailRule, "accounts">) => [...(r.accounts ?? [])].sort().join();
const onlySender = (r: NewRule) => !!r.from?.length && !(r.to || r.subject || r.words || r.not || r.tell || r.read || r.security);
/** What can be taken with others that go to the same place: a suggestion about nothing but the sender. */
const placeOf = (s: Suggestion) => ((s.kind === "trash" || s.kind === "file") && onlySender(s.rule) ? `${s.rule.action} ${s.rule.folder ?? ""}` : null);
const takesMore = (r: MailRule, like: NewRule) => {
  const base = groupName(like);
  const rest = r.name?.startsWith(base) ? r.name.slice(base.length) : null;
  return rest !== null && /^( \d+)?$/.test(rest) && r.on && onlySender(r) && r.action === like.action && r.folder === like.folder && r.from!.length < MAX_TERMS && boxesOf(r) === boxesOf(like);
};
/** Whether there is a rule already that a suggestion would join. */
export const joinsRule = (rules: MailRule[], s: Suggestion) => placeOf(s) !== null && rules.some((r) => takesMore(r, s.rule));

/**
 * Taking the senders ticked in a list: one rule per place and set of mailboxes, not one per sender. The next ones found
 * join that rule while it has room. `made` / `joined`: what became of them, `left`: no room.
 */
export function withMany(rules: MailRule[], picked: Suggestion[], newId: () => string, at: number): { rules: MailRule[]; made: MailRule[]; joined: { rule: MailRule; added: number }[]; left: string[] } {
  const next = [...rules];
  const made: MailRule[] = [];
  const joined: { rule: MailRule; added: number }[] = [];
  const left: string[] = [];
  for (const list of group(picked.filter((s) => placeOf(s) !== null), (s) => [`${boxesOf(s.rule)} ${placeOf(s)}`]).values()) {
    const like = list[0].rule;
    let senders = [...new Set(list.flatMap((s) => s.rule.from ?? []))];
    for (let i = 0; i < next.length && senders.length; i++) {
      const r = next[i];
      if (!takesMore(r, like)) continue;
      const add = senders.filter((f) => !r.from!.includes(f)).slice(0, MAX_TERMS - r.from!.length);
      senders = senders.filter((f) => !r.from!.includes(f) && !add.includes(f));
      if (!add.length) continue;
      next[i] = { ...r, from: [...r.from!, ...add], at };
      joined.push({ rule: next[i], added: add.length });
    }
    while (senders.length) {
      if (next.length >= MAX_RULES) {
        left.push(...senders);
        break;
      }
      const base = groupName(like);
      const names = new Set(next.map((r) => r.name));
      let k = 1;
      while (names.has(k === 1 ? base : `${base} ${k}`)) k++;
      const rule: MailRule = { ...like, from: senders.splice(0, MAX_TERMS), id: newId(), at, name: k === 1 ? base : `${base} ${k}` };
      next.push(rule);
      made.push(rule);
    }
  }
  return { rules: next, made, joined, left };
}

/** Senders whose mail goes to the same place are shown and counted as one suggestion, from two of them. Trash first. */
export function together(items: Suggestion[], from = 2): Suggestion[][] {
  return [...group(items, (s) => [placeOf(s)])]
    .filter(([k, l]) => k !== null && l.length >= from)
    .map(([, l]) => l)
    .sort((x, y) => Number(y[0].kind === "trash") - Number(x[0].kind === "trash") || y.length - x.length);
}
export const howMany = (items: Suggestion[]) => items.length - together(items).reduce((n, l) => n + l.length - 1, 0);
