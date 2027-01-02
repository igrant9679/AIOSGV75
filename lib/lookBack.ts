import { amountsFailed, amountsRead, connectedAccounts, graphToken, imapFor, noteMoney, moneyKnown, halfKnown, type MailAccount, type MoneyMail, type Payment } from "./mailAgent";
import { cameAt, messageText, throughMail } from "./mailGraph";
import { mimeText } from "./incidentRules";
import { imapPlacesOf, outlookPlaces } from "./mailHabits";
import { looksLikeMoney, MOST_READ, moneyText } from "./lookBackRules";
import { addressOf, domainOf } from "./mailRules";

/**
 * Rule 145: "Look back 12 months" on Subscriptions & spend. First every mailbox is looked through, a whole year, in every folder but Trash,
 * Spam, Sent and Drafts: sender and subject only, no model. Then what looks like money is read, newest first and PART at a time, so new mail
 * never waits long for its turn. Nothing is moved, asked or listed. (Until 2027-01-01 it took the newest 2,000 emails of each inbox, filtered
 * those and called it a year: on the owner's mailboxes that reached back two months, and nothing said so.)
 * What is found is kept in memory (the scheduler instance runs all of it, rule 1): after a restart it is looked for again, and what was read
 * is known by then.
 */
const PART = 80;
const YEAR = 365 * 86_400_000;

interface Found {
  a: MailAccount;
  /** the same email in any folder, now and after a restart */
  key: string;
  at: number;
  from: string;
  subject: string;
  folder?: string;
  uid?: number;
  gid?: string;
}
interface Look {
  asked: number;
  todo: Found[];
  found: number;
  left: number;
  trouble: string[];
  /** when a sender of receipts last wrote about something else: "nothing but receipts" is judged by it */
  others?: Map<string, number>;
}
const kept = globalThis as unknown as { __mcLookBack?: Look; /** mailboxes that didn't answer about the amounts, and when they are asked again */ __mcAmounts?: Map<string, number>; /** …and why */ __mcAmountsWhy?: Map<string, string> };

async function through(a: MailAccount, since: number, take: (m: Omit<Found, "a" | "key"> & { mid?: string }) => void): Promise<void> {
  if (a.provider === "microsoft") {
    const token = await graphToken(a);
    const placeOf = await outlookPlaces(token);
    await throughMail(token, since, (m) => {
      const place = m.isDraft ? null : placeOf(m.parentFolderId ?? "");
      if (place === null || place === "trash") return;
      take({ at: Date.parse(m.receivedDateTime), from: `${m.from?.emailAddress?.name ?? ""} <${m.from?.emailAddress?.address ?? ""}>`, subject: m.subject ?? "", gid: m.id, mid: m.internetMessageId });
    });
    return;
  }
  const imap = await imapFor(a);
  try {
    const places = (await imapPlacesOf(imap)).filter((f) => f.place !== "trash");
    // Gmail keeps everything but Trash and Spam in one place
    const all = imap.saysLabels ? places.find((f) => f.place === "archive") : undefined;
    for (const f of all ? [all] : places.slice(0, 200)) {
      await imap.select(f.name);
      const uids = await imap.searchSince(since);
      for (const m of await imap.briefs(uids)) take({ at: m.date, from: m.from, subject: m.subject, folder: f.name, uid: m.uid, mid: m.messageId });
    }
  } finally {
    await imap.close().catch(() => {});
  }
}

async function lookThrough(asked: number): Promise<Look> {
  const known = await moneyKnown();
  const look: Look = { asked, todo: [], found: 0, left: 0, trouble: [] };
  const accounts = await connectedAccounts();
  const own = new Set(accounts.map((a) => a.address.toLowerCase()));
  const list = new Map<string, Found>();
  const others = new Map<string, number>();
  for (const a of accounts)
    await through(a, Date.now() - YEAR, ({ mid, ...m }) => {
      const who = addressOf(m.from);
      if (own.has(who)) return;
      if (!looksLikeMoney(m.subject, m.from)) return void (m.at > (others.get(domainOf(who)) ?? 0) && others.set(domainOf(who), m.at));
      const key = `${a.id}:${mid?.trim() || `${m.at}:${addressOf(m.from)}:${m.subject.slice(0, 60)}`}`;
      if (!list.has(key) && !known(key, a.id, m.at, m.from)) list.set(key, { a, key, ...m });
    }).catch((e: Error) => look.trouble.push(`${a.label} couldn't be looked through to the end: ${e.message}`));
  const all = [...list.values()].sort((x, y) => y.at - x.at);
  look.todo = all.slice(0, MOST_READ);
  look.found = look.todo.length;
  look.left = all.length - look.found;
  const theirs = new Set(look.todo.map((x) => domainOf(addressOf(x.from))));
  look.others = new Map([...others].filter(([d]) => d && theirs.has(d)));
  return look;
}

/** An Outlook email's whole text; null: it was moved or deleted meanwhile. */
const textOf = (token: string, id: string): Promise<string | null> =>
  messageText(token, id).catch((e: { graphStatus?: number }) => {
    if (e.graphStatus !== 404) throw e;
    return null;
  });
/** the emails themselves, as far as they are still where they were */
async function load(part: Found[]): Promise<MoneyMail[]> {
  const out: MoneyMail[] = [];
  for (const a of new Map(part.map((x) => [x.a.id, x.a])).values()) {
    const mine = part.filter((x) => x.a.id === a.id);
    const as = (x: Found, text: string): MoneyMail => ({ account: a.id, key: x.key, at: x.at, from: x.from, subject: x.subject, money: moneyText(text) });
    if (a.provider === "microsoft") {
      const token = await graphToken(a);
      for (const x of mine) {
        const text = await textOf(token, x.gid!);
        if (text !== null) out.push(as(x, text));
      }
      continue;
    }
    const imap = await imapFor(a);
    try {
      for (const folder of new Set(mine.map((x) => x.folder!))) {
        await imap.select(folder);
        const here = new Map(mine.filter((x) => x.folder === folder).map((x) => [x.uid!, x]));
        for (const m of await imap.fetch(folder, [...here.keys()], true)) if (here.has(m.uid)) out.push(as(here.get(m.uid)!, m.text ?? m.snippet));
      }
    } finally {
      await imap.close().catch(() => {});
    }
  }
  return out;
}

/**
 * One step of the look back that was asked for at `asked`: the first looks through the mailboxes, each later one reads a part. Null: the mail
 * agent is at work just now, try again in a minute. `done`: nothing is left to read. Throws when Claude or a mailbox doesn't answer.
 */
export async function lookBackStep(asked: number): Promise<{ found: number; read: number; left: number; trouble: string[]; done: boolean; looked?: true } | null> {
  const before = kept.__mcLookBack;
  const look = before?.asked === asked ? before : (kept.__mcLookBack = await lookThrough(asked));
  const says = (read: number) => ({ found: look.found, read, left: look.left, trouble: look.trouble, done: !look.todo.length });
  if (look !== before) return { ...says(0), looked: true };
  const part = look.todo.slice(0, PART);
  if (!(await noteMoney(() => load(part), part.map((x) => x.key), look.others))) return null;
  look.others = undefined; // noted with the first part
  look.todo = look.todo.slice(PART);
  return says(part.length);
}
/** One that can't be opened, twice, doesn't keep the others: it is tried again with the next ones. */
type NotOpened = (p: Payment, e: Error) => void;
const twice = <T,>(f: () => Promise<T>): Promise<T> => f().catch(f);
async function outlookReceipts(a: MailAccount, mine: Payment[], not: NotOpened): Promise<MoneyMail[]> {
  const token = await graphToken(a);
  const out: MoneyMail[] = [];
  for (const p of mine) {
    const from = (m: { from?: { emailAddress?: { name?: string; address?: string } } }) => `${m.from?.emailAddress?.name ?? ""} <${m.from?.emailAddress?.address ?? ""}>`;
    const there = (await cameAt(token, p.at)).filter((m) => domainOf(addressOf(from(m))) === p.domain);
    const m = there.find((x) => (x.subject ?? "").slice(0, 200) === p.subject); // never another one's amount
    const text = m && (await twice(() => textOf(token, m.id)).catch((e: Error) => void not(p, e)));
    if (m && text) out.push({ account: a.id, key: p.ref, at: p.at, from: from(m), subject: p.subject, money: moneyText(text) });
  }
  return out;
}
/** …and Gmail's and iCloud's (rule 379), by their sender's mail since the day of the oldest: a server can't be asked for a second. */
async function imapReceipts(a: MailAccount, mine: Payment[], not: NotOpened): Promise<MoneyMail[]> {
  const imap = await imapFor(a);
  const out: MoneyMail[] = [];
  let todo = mine;
  let closed: Error | undefined; // a folder that can't be opened: what isn't found elsewhere may lie in it
  try {
    const places = (await imapPlacesOf(imap)).filter((f) => f.place !== "trash");
    const all = imap.saysLabels ? places.find((f) => f.place === "archive") : undefined;
    for (const f of all ? [all] : places.slice(0, 60)) {
      if (!todo.length) break;
      if (!(await imap.select(f.name).then(() => true, (e: Error) => void (closed = e)))) continue;
      for (const domain of new Set(todo.map((p) => p.domain))) {
        const theirs = todo.filter((p) => p.domain === domain);
        const uids = await imap.searchFrom(domain, Math.min(...theirs.map((p) => p.at)) - 86_400_000);
        for (const m of await imap.briefs(uids)) {
          const p = theirs.find((x) => x.at === m.date && m.subject.slice(0, 200) === x.subject && domainOf(addressOf(m.from)) === domain);
          if (!p || !todo.includes(p)) continue;
          todo = todo.filter((x) => x !== p);
          const text = await twice(() => imap.fetchRaw(m.uid, 200_000)).then(mimeText, (e: Error) => void not(p, e));
          if (text?.trim()) out.push({ account: a.id, key: p.ref, at: p.at, from: m.from, subject: p.subject, money: moneyText(text) });
        }
      }
    }
    for (const p of closed ? todo : []) not(p, closed!);
    return out;
  } finally {
    await imap.close().catch(() => {});
  }
}
/**
 * Rules 375, 379: receipts that were noted without their amount, or without what they were for, are read whole once, a part a minute. Each is found
 * again by the second it came in: it lies in another folder by now, under another number. One mailbox that doesn't answer, or Claude, is asked again
 * half an hour later.
 */
export async function amountsStep(): Promise<void> {
  const again = (kept.__mcAmounts ??= new Map());
  const why = (kept.__mcAmountsWhy ??= new Map());
  const missing = await halfKnown();
  if (!missing.length) return;
  for (const a of await connectedAccounts()) {
    const mine = missing.filter((p) => p.account === a.id).slice(0, PART);
    if (!mine.length || (again.get(a.id) ?? 0) > Date.now()) continue;
    again.set(a.id, Date.now() + 30 * 60_000);
    const shut = new Map<string, Error>();
    let loaded = false;
    const load = async (): Promise<MoneyMail[]> => {
      shut.clear();
      const out = await (a.provider === "microsoft" ? outlookReceipts : imapReceipts)(a, mine, (p, e) => shut.set(p.id, e));
      if (shut.size && !out.length) throw [...shut.values()][0];
      loaded = true;
      console.log(`[spend] ${out.length} of ${mine.length} receipts found again and read whole`);
      return out;
    };
    const done = await noteMoney(load, []).catch(async (e: Error) => {
      console.error(`[spend] ${mine.length} receipts wait to be read whole:`, e.message);
      why.set(a.id, e.message);
      if (loaded || shut.size) await amountsFailed(a.id, loaded ? mine.map((p) => p.id) : [...shut.keys()], e.message);
    });
    if (done === false) again.delete(a.id); // the mail agent is at work just now
    if (!done) continue;
    await amountsRead(mine.filter((p) => !shut.has(p.id)).map((p) => p.id));
    why.delete(a.id);
    if (!shut.size) again.delete(a.id);
    else {
      why.set(a.id, [...shut.values()][0].message);
      await amountsFailed(a.id, [...shut.keys()], [...shut.values()][0].message);
    }
  }
}
/** How many receipts still wait to be read whole, and why the last try failed: the page says it. */
export async function amountsWaiting(): Promise<{ count: number; why?: string } | null> {
  const theirs = new Set((await connectedAccounts()).map((a) => a.id));
  const list = (await halfKnown()).filter((p) => theirs.has(p.account));
  return list.length ? { count: list.length, why: list.map((p) => kept.__mcAmountsWhy?.get(p.account)).find(Boolean) } : null;
}
/** It has ended: nothing of it stays in memory. */
export const forgetLookBack = (): void => void delete kept.__mcLookBack;
