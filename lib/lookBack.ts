import { connectedAccounts, graphToken, imapFor, noteMoney, moneyKnown, type MailAccount, type MoneyMail } from "./mailAgent";
import { messageText, throughMail } from "./mailGraph";
import { imapPlacesOf, outlookPlaces } from "./mailHabits";
import { looksLikeMoney, MOST_READ } from "./lookBackRules";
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
const kept = globalThis as unknown as { __mcLookBack?: Look };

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

/** the emails themselves, as far as they are still where they were */
async function load(part: Found[]): Promise<MoneyMail[]> {
  const out: MoneyMail[] = [];
  for (const a of new Map(part.map((x) => [x.a.id, x.a])).values()) {
    const mine = part.filter((x) => x.a.id === a.id);
    const as = (x: Found, snippet: string): MoneyMail => ({ account: a.id, key: x.key, at: x.at, from: x.from, subject: x.subject, snippet });
    if (a.provider === "microsoft") {
      const token = await graphToken(a);
      for (const x of mine) {
        const text = await messageText(token, x.gid!).catch((e: { graphStatus?: number }) => {
          if (e.graphStatus !== 404) throw e;
          return null; // moved or deleted meanwhile
        });
        if (text !== null) out.push(as(x, text.replace(/<https?:[^>\s]*>|https?:\/\/\S+/g, " ").replace(/\s+/g, " ").trim().slice(0, 1200)));
      }
      continue;
    }
    const imap = await imapFor(a);
    try {
      for (const folder of new Set(mine.map((x) => x.folder!))) {
        await imap.select(folder);
        const here = new Map(mine.filter((x) => x.folder === folder).map((x) => [x.uid!, x]));
        for (const m of await imap.fetch(folder, [...here.keys()])) if (here.has(m.uid)) out.push(as(here.get(m.uid)!, m.snippet));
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
/** It has ended: nothing of it stays in memory. */
export const forgetLookBack = (): void => void delete kept.__mcLookBack;
