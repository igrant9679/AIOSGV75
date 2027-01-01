import { connectedAccounts, graphToken, habitState, imapFor, mailFolders, type MailAccount } from "./mailAgent";
import { modelFor } from "./aiModels";
import { fromAnywhere, inboxBriefs } from "./mailGraph";
import { HABIT_DAYS, type HabitMail } from "./mailHabitRules";
import { imapPlacesOf, outlookMail, outlookPlaces } from "./mailHabits";
import { ideasPrompt, parseIdeas, siteOf, unique, type WordIdea } from "./mailIdeaRules";
import { SHARED_DOMAINS, addressOf, domainOf } from "./mailRules";

/**
 * Rule 328: what the suggestions for a mail rule are counted from. On the agents' home only: the HEADERS of one sender's
 * and their company's mail in every folder, and of the inbox lately. Never a message's text, nothing moved; held in
 * memory for a few minutes (the form asks again when another sender is chosen), never written down.
 */
const DAY = 86_400_000;
const RECENT_DAYS = 30;
const RECENT = 400;
/** the most that goes to the page */
const RECENT_ALL = 600;
const THEIRS = 300;
/** a mailbox with hundreds of folders on a slow server: what was found until then is shown, and said to be a part */
const PATIENCE = 35_000;

export interface Ideas {
  mails: HabitMail[];
  recent: HabitMail[];
  own: string[];
  wrote: string[];
  days: number;
  /** how many days of the inbox `recent` covers */
  recentDays: number;
  partial: boolean;
  errors: string[];
}

const held = new Map<string, { at: number; v: Promise<unknown> }>();
/** The same question within a few minutes is answered from memory; a failed one is asked again. */
function hold<T>(key: string, ms: number, ask: () => Promise<T>): Promise<T> {
  for (const [k, x] of held) if (Date.now() - x.at > 600_000) held.delete(k);
  const had = held.get(key);
  if (had && Date.now() - had.at < ms) return had.v as Promise<T>;
  const v = ask();
  held.set(key, { at: Date.now(), v });
  v.catch(() => held.delete(key));
  return v;
}

const small = (m: HabitMail): HabitMail => ({ account: m.account, from: m.from.slice(0, 160), to: m.to.slice(0, 240), subject: m.subject.slice(0, 160), date: m.date, read: m.read, place: m.place });

/** Whom to look for: a company's whole domain, or the one address where everybody can have one. */
function lookFor(from: unknown): { who: string; addr: string; domain: string; fits: (addr: string) => boolean } | null {
  const a = typeof from === "string" ? addressOf(from.slice(0, 400)) : "";
  if (!/^[^\s@"<>\\]*@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(a)) return null;
  const domain = domainOf(a);
  const site = siteOf(domain);
  if (SHARED_DOMAINS.test(site)) return a.startsWith("@") ? null : { who: a, addr: a, domain, fits: (x) => x === a };
  return { who: site, addr: a.startsWith("@") ? "" : a, domain, fits: (x) => siteOf(domainOf(x)) === site };
}

type Part = { mails: HabitMail[]; recent: HabitMail[]; partial: boolean };
async function outlook(a: MailAccount, want: ReturnType<typeof lookFor>): Promise<Part> {
  const token = await graphToken(a);
  const now = Date.now();
  const [inbox, found] = await Promise.all([hold(`recent|${a.id}`, 180_000, () => inboxBriefs(token, now - RECENT_DAYS * DAY, RECENT)), want ? fromAnywhere(token, [...new Set(want.who.includes("@") ? [want.who] : [want.who, want.domain])], want.addr, THEIRS) : []]);
  const theirs = found.filter((m) => want!.fits(addressOf(m.from?.emailAddress?.address ?? "")) && Date.parse(m.receivedDateTime) > now - HABIT_DAYS * DAY);
  const placeOf = theirs.length ? await hold(`places|${a.id}`, 600_000, () => outlookPlaces(token)) : () => "inbox";
  return {
    recent: inbox.flatMap((m) => outlookMail(a.id, m, () => "inbox") ?? []),
    mails: theirs.flatMap((m) => outlookMail(a.id, m, placeOf) ?? []),
    partial: found.length >= THEIRS,
  };
}

async function imap(a: MailAccount, want: ReturnType<typeof lookFor>): Promise<Part> {
  const until = Date.now() + PATIENCE;
  const c = await imapFor(a);
  try {
    const list = await imapPlacesOf(c);
    const out: Part = { mails: [], recent: [], partial: false };
    const seen = new Set<string>();
    for (const f of list) {
      if (Date.now() > until || out.mails.length >= THEIRS) {
        out.partial = !!want;
        break;
      }
      if (f.place !== "inbox" && !want) break; // the inbox is the first of them
      await c.select(f.name);
      const as = (m: Awaited<ReturnType<typeof c.briefs>>[number]): HabitMail => ({ account: a.id, from: m.from, to: m.rcpt, subject: m.subject, date: m.date, read: m.seen, place: f.place });
      if (f.place === "inbox") out.recent = (await c.briefs((await c.searchSince(Date.now() - RECENT_DAYS * DAY)).sort((x, y) => x - y).slice(-RECENT))).map(as);
      if (!want) continue;
      const uids = (await c.searchFrom(want.who)).sort((x, y) => x - y).slice(-THEIRS);
      for (const m of uids.length ? await c.briefs(uids) : []) {
        const id = m.messageId?.trim();
        if (!want.fits(addressOf(m.from)) || m.date < Date.now() - HABIT_DAYS * DAY || (id && seen.has(id))) continue;
        if (id) seen.add(id);
        out.mails.push(as(m));
      }
    }
    return out;
  } finally {
    await c.close().catch(() => {});
  }
}

export async function ruleIdeas(from: unknown): Promise<Ideas> {
  const want = lookFor(from);
  return hold(`ideas|${want?.who ?? ""}|${want?.addr ?? ""}`, 120_000, async () => {
    const accounts = await connectedAccounts();
    const st = await habitState();
    const errors: string[] = [];
    const parts = await Promise.all(
      accounts.map((a) =>
        (a.provider === "microsoft" ? outlook(a, want) : imap(a, want)).catch((e: Error): Part => {
          errors.push(`${a.label}: ${e.message}`.slice(0, 200));
          return { mails: [], recent: [], partial: false };
        }),
      ),
    );
    const newest = (l: HabitMail[]) => unique(l).sort((x, y) => y.date - x.date);
    const recent = newest(parts.flatMap((p) => p.recent)).slice(0, RECENT_ALL).map(small);
    const wrote = new Set(Object.values(st.wroteTo ?? {}).flatMap((w) => w?.addrs ?? []).map((x) => x.toLowerCase()));
    return {
      mails: newest(parts.flatMap((p) => p.mails)).slice(0, THEIRS).map(small),
      recent,
      own: accounts.map((a) => a.address.toLowerCase()),
      wrote: want ? [...wrote].filter((x) => want.fits(x)).slice(0, 200) : [],
      days: HABIT_DAYS,
      recentDays: recent.length >= RECENT_ALL ? Math.max(1, Math.round((Date.now() - recent[recent.length - 1].date) / DAY)) : RECENT_DAYS,
      partial: parts.some((p) => p.partial),
      errors,
    };
  });
}

/** Rules written by Claude: from the owner's own words, or for the email one is being made from. Nothing is saved here. */
export async function ruleWords(o: { asked?: unknown; from?: unknown; subject?: unknown }): Promise<{ ideas: WordIdea[]; say: string }> {
  const text = (x: unknown, max: number) => (typeof x === "string" ? x.trim().slice(0, max) : "");
  const asked = text(o.asked, 600), from = text(o.from, 300), subject = text(o.subject, 300);
  if (!asked && !from) throw Object.assign(new Error("Say what the rule should do."), { status: 400 });
  const ask = async () => {
    const out = await (await import("./standIn")).claudeOut();
    if (out) throw Object.assign(new Error(out), { status: 503 });
    const [lists, seen] = await Promise.all([mailFolders(), ruleIdeas(from)]);
    const folders = [...new Set(lists.boxes.flatMap((b) => b.folders))];
    const { claudeNoTools, extractJson } = await import("./githubReport");
    const r = await claudeNoTools(ideasPrompt({ asked, from, subject, folders, mails: seen.mails, recent: seen.recent, own: seen.own }), modelFor("email"));
    if (r.error) throw Object.assign(new Error(`Claude couldn't write it: ${r.error}`), { status: 502 });
    const got = parseIdeas(extractJson(r.text), { asked, folders });
    if (!got.ideas.length && !got.say) got.say = asked ? "No rule came of that: say who it is from, or which words it has, and where it should go." : "";
    return got;
  };
  // the same email's ideas again within ten minutes: the form was closed and opened
  return asked ? ask() : hold(`words|${addressOf(from)}|${subject}`, 600_000, ask);
}
