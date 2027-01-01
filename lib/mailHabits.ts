import { randomBytes } from "crypto";
import fsp from "fs/promises";
import path from "path";
import { connectedAccounts, graphToken, imapFor, readSettings, saveSettings, type Activity, type MailAccount, type MailSettings } from "./mailAgent";
import { allSince, folderTree, wellKnownFolders, type GraphMessage } from "./mailGraph";
import type { Imap } from "./mailImap";
import { MAX_RULES, MAX_TERMS, doText, whenText, type MailRule } from "./mailFilterRules";
import { DEFAULT_FOLDERS, shownFolder } from "./mailRules";
import { readStored, replaceFile } from "./safeWrite";
import { HABIT_DAYS, fromAnswers, fromFolders, joinBoxes, openMail, joinsRule, notPutBack, stillOpen, together, withMany, withSuggestion, type HabitMail, type HabitWorld, type Suggestion } from "./mailHabitRules";

/**
 * Rule 245: the look through the owner's mailboxes that rule suggestions come from. On the agents' home only, once a
 * week per mailbox (and when the owner asks): the HEADERS of the last 180 days in every folder, never a message's text,
 * no model, nothing moved. The headers are counted and forgotten; data/mail-habits.json keeps only the suggestions.
 */
const FILE = path.join(process.cwd(), "data", "mail-habits.json");
const WEEK = 7 * 86_400_000;
const TRY_AGAIN = 6 * 3600_000;
/** the most mail looked at in one mailbox, in one folder, and in a server's "everything" folder */
const MOST = 8000;
const PER_FOLDER = 500;
const PER_ALL = 3000;
/** the most suggestions kept: senders whose mail goes to one place are one list on the page, and most of those go to Trash */
const KEPT = 40;
const KEPT_TRASH = 100;
const capped = (l: Suggestion[]) => {
  let a = 0, b = 0;
  return l.filter((s) => (s.kind === "trash" ? ++a <= KEPT_TRASH : ++b <= KEPT));
};

interface Box {
  /** the last look that worked, and the last one started */
  at?: number;
  tried: number;
  error?: string;
  read?: number;
  list: Suggestion[];
  /** which way of counting made the list: after a change it is made anew at once, not next week */
  v?: number;
}
const COUNTING = 3;
interface HabitFile {
  boxes: Record<string, Box>;
  /** "Not this one": their ids */
  no: string[];
}
const shared = globalThis as unknown as { __mcHabits?: { looking: boolean; write: Promise<void> } };
const busy = () => (shared.__mcHabits ??= { looking: false, write: Promise.resolve() });

async function read(): Promise<HabitFile> {
  try {
    return { boxes: {}, no: [], ...((await readStored(FILE)) as Partial<HabitFile>) };
  } catch {
    return { boxes: {}, no: [] };
  }
}
/** One change at a time: the look runs in the scheduler's copy of this file, the owner's taps in the pages'. */
function change(fn: (f: HabitFile) => void): Promise<void> {
  const b = busy();
  const next = b.write.then(async () => {
    const f = await read();
    fn(f);
    await fsp.mkdir(path.dirname(FILE), { recursive: true });
    await replaceFile(FILE, JSON.stringify({ ...f, no: f.no.slice(-1000) }, null, 1));
  });
  b.write = next.catch(() => {});
  return next;
}

export interface HabitState {
  settings: MailSettings;
  accounts: Pick<MailAccount, "id" | "address" | "label">[];
  activity: Activity[];
  noes: { at: number; from: string; kind?: string }[];
  wroteTo?: Record<string, { addrs?: string[] }>;
}
const worldOf = (o: HabitState): HabitWorld => ({ accounts: o.accounts.map((a) => ({ id: a.id, address: a.address.toLowerCase() })), rules: o.settings.rules, protectedSenders: o.settings.protectedSenders, vips: o.settings.vips, wroteTo: Object.fromEntries(o.accounts.map((a) => [a.id, o.wroteTo?.[a.id]?.addrs ?? null])), now: Date.now() });

/** What the Rules tab shows. The part from the owner's answers is worked out now, the rest at the last look. */
export async function habitsView(o: HabitState): Promise<{ on: boolean; items: Suggestion[]; /** turned down, and would be offered otherwise */ no: number; at: number | null; looking: boolean; read: number; errors: string[] }> {
  const f = await read();
  const w = worldOf(o);
  const boxes = o.accounts.flatMap((a) => (f.boxes[a.id] ? [{ ...f.boxes[a.id], label: a.label }] : []));
  const looks = boxes.flatMap((b) => (b.at ? [b.at] : []));
  const all = o.settings.suggest ? [...fromAnswers({ activity: o.activity, noes: o.noes }, w), ...notPutBack(joinBoxes(boxes.flatMap((b) => b.list)), o.activity, w.now)] : [];
  const items = stillOpen(all, w, f.no);
  const no = new Set(f.no);
  return {
    on: o.settings.suggest,
    items: capped(items),
    no: f.no.length ? stillOpen(all.filter((s) => no.has(s.id)), w, []).length : 0,
    at: looks.length ? Math.max(...looks) : null,
    looking: busy().looking,
    read: boxes.reduce((n, b) => n + (b.read ?? 0), 0),
    errors: boxes.flatMap((b) => (b.error ? [`${b.label}: ${b.error}`] : [])),
  };
}
const stateNow = async () => (await import("./mailAgent")).habitState();

const openNow = async (st: HabitState) => (await habitsView(st)).items;
const newId = () => `r-${randomBytes(4).toString("hex")}`;

/** The owner takes several senders whose mail goes to one place: one rule for them all (rule 246). */
export async function takeMany(ids: string[]): Promise<{ said: string; rules: MailRule[] }> {
  const st = await stateNow();
  const want = new Set(ids);
  const picked = together(await openNow(st), 1).flat().filter((s) => want.has(s.id));
  if (!picked.length) throw Object.assign(new Error("Those suggestions are no longer there: a rule may cover them already."), { status: 404 });
  const t = withMany(st.settings.rules, picked, newId, Date.now());
  const put = [...t.made.map((r) => ({ r, add: r.from!.length, isNew: true })), ...t.joined.map((j) => ({ r: j.rule, add: j.added, isNew: false }))];
  if (!put.length) throw Object.assign(new Error(`That is ${MAX_RULES} rules already: remove some first.`), { status: 400 });
  const { rules } = await saveSettings({ rules: t.rules });
  const n = (k: number) => `${k} sender${k === 1 ? "" : "s"}`;
  const to = new Map<string, number>();
  for (const x of put) to.set(x.r.folder ?? "Trash", (to.get(x.r.folder ?? "Trash") ?? 0) + x.add);
  const goes = [...to].map(([place, k]) => `from ${n(k)} goes to ${place}`).join(", and ");
  const one = put[0];
  const where =
    put.length > 1 ? `They are in ${put.length} rules, because one rule is for one place, one set of mailboxes and up to ${MAX_TERMS} senders: ${put.map((x) => `"${x.r.name}" (${x.isNew ? "new" : `${n(x.r.from!.length)} now`})`).join(", ")}`
    : `${one.add === 1 ? "It is" : "They are"} in ${one.isNew ? `a new rule, "${one.r.name}"` : `your rule "${one.r.name}", which has ${n(one.r.from!.length)} now`}`;
  const gone = want.size - picked.length;
  return {
    said: `Saved. New mail ${goes} from now on. ${where}. To take one out again, press Edit there.${gone > 0 ? ` ${gone} you ticked ${gone === 1 ? "is" : "are"} no longer suggested and ${gone === 1 ? "was" : "were"} left out.` : ""}${t.left.length ? ` No room for ${n(t.left.length)}: that is ${MAX_RULES} rules already.` : ""}`,
    rules,
  };
}

/** The owner takes one: it becomes a rule, or changes the rule it is about. */
export async function takeSuggestion(id: string): Promise<{ said: string; rules: MailRule[] }> {
  const st = await stateNow();
  const s = (await openNow(st)).find((x) => x.id === id);
  if (s && (s.kind === "trash" || joinsRule(st.settings.rules, s))) return takeMany([id]);
  if (!s) throw Object.assign(new Error("That suggestion is no longer there: a rule may cover it already."), { status: 404 });
  if (!s.change && st.settings.rules.length >= MAX_RULES) throw Object.assign(new Error(`That is ${MAX_RULES} rules already: remove some first.`), { status: 400 });
  const { rules } = await saveSettings({ rules: withSuggestion(st.settings.rules, s, newId(), Date.now()) });
  const said =
    s.kind === "off" ? "Switched off. You can switch it on again in the list."
    : s.kind === "drop" ? `Changed: the rule leaves mail from ${s.out!.join(" and ")} alone now.`
    : s.kind === "narrow" ? `Changed: the rule only takes mail with ${s.rule.subject!.map((x) => `"${x}"`).join(" or ")} in the subject now.`
    : `Saved. ${whenText(s.rule)} → ${doText(s.rule)}, for new mail from now on.${s.rule.action === "leave" ? "" : " For what is in the inbox already, press Use on inbox next to the rule."}`;
  return { said, rules };
}
export async function dismissSuggestion(id: string): Promise<string> {
  if (!/^h-[a-z0-9]{1,30}$/.test(id)) throw Object.assign(new Error("No such suggestion."), { status: 400 });
  await change((f) => void (f.no.includes(id) || f.no.push(id)));
  return "It won't be suggested again.";
}

/** The ones turned down are offered again. */
export async function bringBack(): Promise<string> {
  await change((f) => void (f.no = []));
  return "They are in the list again.";
}

/** Once a week per mailbox, by itself. Never waits for the look: it can take a minute. */
export async function habitsTick(): Promise<void> {
  if (busy().looking || !(await readSettings()).suggest) return;
  const f = await read();
  const now = Date.now();
  const due = (await connectedAccounts()).filter((a) => {
    const b = f.boxes[a.id];
    // a new mailbox first has its new mail read
    if (!a.lastRun || now - a.addedAt < 1800_000) return false;
    // counted the old way: at once, unless the last look failed
    if (b?.v !== COUNTING && !b?.error) return true;
    return (now - (b?.at ?? 0) > WEEK || b?.v !== COUNTING) && now - (b?.tried ?? 0) > TRY_AGAIN;
  });
  if (due.length) void look(due).catch((e: Error) => console.error(`[mission-control] mail suggestions: ${e.message}`));
}
/** "Look again": every mailbox, now. */
export async function lookNow(): Promise<string> {
  if (busy().looking) return "It is looking already: the list changes when it is done.";
  const all = await connectedAccounts();
  if (!all.length) throw Object.assign(new Error("No mailbox is connected yet: add one under Mailboxes & settings."), { status: 400 });
  void look(all).catch((e: Error) => console.error(`[mission-control] mail suggestions: ${e.message}`));
  return "Looking through your folders: the list changes when it is done, in a few minutes.";
}

async function look(accounts: MailAccount[]): Promise<void> {
  const b = busy();
  if (b.looking) return;
  b.looking = true;
  try {
    for (const a of accounts) {
      const tried = Date.now();
      try {
        const mails = await readPlaces(a, tried - HABIT_DAYS * 86_400_000);
        const st = await stateNow();
        const w = worldOf(st);
        const theirs = await withoutAgents(mails, st);
        const open: HabitMail[] = [];
        // in parts: hundreds of rules and thousands of emails must not hold up everything else here
        for (let i = 0; i < theirs.length; i += 400) {
          open.push(...openMail(theirs.slice(i, i + 400), w));
          await new Promise((f) => setImmediate(f));
        }
        const list = fromFolders(open, w);
        await change((f) => {
          const had = new Map((f.boxes[a.id]?.list ?? []).map((s) => [s.id, s.at]));
          f.boxes[a.id] = { v: COUNTING, at: Date.now(), tried, read: mails.length, list: capped(list).map((s) => ({ ...s, at: had.get(s.id) ?? Date.now() })) };
        });
      } catch (e) {
        await change((f) => void (f.boxes[a.id] = { ...(f.boxes[a.id] ?? { list: [] }), tried, error: (e as Error).message.slice(0, 200) }));
      }
    }
    const still = new Set((await stateNow()).accounts.map((a) => a.id));
    await change((f) => void (f.boxes = Object.fromEntries(Object.entries(f.boxes).filter(([id]) => still.has(id)))));
  } finally {
    b.looking = false;
  }
}

export type Found = HabitMail & { messageId?: string };

/** Without the mail the agent moved, and without the folders it sorts into: they say nothing about the owner. */
async function withoutAgents(mails: Found[], st: HabitState): Promise<HabitMail[]> {
  const its = new Set([...Object.values(st.settings.folders), ...Object.values(DEFAULT_FOLDERS)].filter(Boolean).map((x) => x.toLowerCase()));
  const moved = new Set(st.activity.filter((x) => (x.kind === "filed" || x.kind === "trashed") && !x.undone && x.messageId).map((x) => `${x.account}|${x.messageId!.trim()}`));
  return mails.filter((m) => m.place === "inbox" || (!its.has(m.place.toLowerCase()) && !(m.messageId && moved.has(`${m.account}|${m.messageId.trim()}`))));
}

/** Where every message of the last months is: sender, recipients, subject, date and whether it was opened. */
async function readPlaces(a: MailAccount, since: number): Promise<Found[]> {
  return a.provider === "microsoft" ? readOutlook(a, since) : readImap(a, since);
}

/** Where a folder's mail counts as lying, by the folder's id: "inbox", "archive", "trash", the owner's own folder, or null for what isn't their hand. */
export async function outlookPlaces(token: string): Promise<(id: string) => string | null> {
  const known = await wellKnownFolders(token);
  const tree = await folderTree(token);
  const pathOf = new Map(tree.map((f) => [f.id, f.path]));
  const bin = tree.find((f) => known.get(f.id) === "deleteditems")?.path;
  const its = tree.filter((f) => !["inbox", "archive", "deleteditems"].includes(known.get(f.id) ?? "inbox")).map((f) => `${f.path}/`);
  return (id) => {
    const k = known.get(id);
    if (k === "inbox" || k === "archive") return k;
    if (k === "deleteditems") return "trash";
    if (k) return null; // sent, drafts, junk, and what Outlook fills by itself (Clutter): not the owner's hand
    const p = pathOf.get(id);
    if (!p) return "elsewhere";
    if (its.some((x) => p.startsWith(x))) return null;
    return bin && p.startsWith(`${bin}/`) ? "trash" : p;
  };
}
/** Microsoft's answer as one of the emails looked at here; null for a draft and for what no one filed. */
export function outlookMail(account: string, m: GraphMessage & { isDraft?: boolean }, placeOf: (id: string) => string | null): Found | null {
  const place = m.isDraft ? null : placeOf(m.parentFolderId ?? "");
  const line = (l?: { emailAddress?: { name?: string; address?: string } }[]) => (l ?? []).map((r) => r.emailAddress?.address ?? "").filter(Boolean);
  return place === null ? null : { account, from: `${m.from?.emailAddress?.name ?? ""} <${m.from?.emailAddress?.address ?? ""}>`, to: [...line(m.toRecipients), ...line(m.ccRecipients)].join(", "), subject: m.subject ?? "", date: Date.parse(m.receivedDateTime) || 0, read: m.isRead === true, place, messageId: m.internetMessageId };
}
async function readOutlook(a: MailAccount, since: number): Promise<Found[]> {
  const token = await graphToken(a);
  const placeOf = await outlookPlaces(token);
  return (await allSince(token, since, MOST)).flatMap((m) => outlookMail(a.id, m, placeOf) ?? []);
}

const NOT_THEIRS = /^(sent|sent (mail|items|messages)|drafts|outbox|junk|junk e?-?mail|spam|notes|clutter|conversation history|sync issues|rss (feeds|subscriptions)|chats|starred|important|\[g(oogle )?mail\])$/i;
/** The folders of an IMAP mailbox where the owner's mail lies, and what each counts as. A message with two labels is one message: the inbox counts first, then the deepest folder. */
export async function imapPlacesOf(imap: Imap): Promise<{ name: string; place: string; rank: number }[]> {
  const usual = await imap.trashFolder("Trash");
  const list = (await imap.folders()).flatMap((f) => {
    const has = (x: string) => f.flags.some((y) => y.toLowerCase() === `\\${x}`);
    const leaf = f.name.replace(/^\[g(oogle )?mail\]\//i, "");
    if (/^inbox$/i.test(f.name)) return [{ name: f.name, place: "inbox", rank: 0 }];
    if (f.name === usual || f.name.startsWith(`${usual}/`)) return [{ name: f.name, place: "trash", rank: 2 }];
    // Gmail keeps everything in "All Mail" too: what is nowhere else was archived
    if (has("all") || has("archive") || /^(archive|all mail)$/i.test(leaf)) return has("noselect") ? [] : [{ name: f.name, place: "archive", rank: 3 }];
    if (["noselect", "sent", "drafts", "junk", "flagged", "important"].some(has) || NOT_THEIRS.test(leaf) || leaf !== f.name) return [];
    return [{ name: f.name, place: shownFolder(f.name), rank: 1 }];
  });
  return list.sort((x, y) => x.rank - y.rank || y.name.split("/").length - x.name.split("/").length || x.name.localeCompare(y.name));
}
async function readImap(a: MailAccount, since: number): Promise<Found[]> {
  const imap = await imapFor(a);
  try {
    const list = await imapPlacesOf(imap);
    const out: Found[] = [];
    const seen = new Set<string>();
    for (const f of list.slice(0, 120)) {
      if (out.length >= MOST) break;
      await imap.select(f.name);
      const uids = (await imap.searchSince(since)).sort((x, y) => x - y).slice(-(f.place === "archive" ? PER_ALL : PER_FOLDER));
      for (const m of await imap.briefs(uids)) {
        const mid = m.messageId?.trim();
        if (mid && seen.has(mid)) continue;
        if (mid) seen.add(mid);
        out.push({ account: a.id, from: m.from, to: m.rcpt, subject: m.subject, date: m.date, read: m.seen, place: f.place, messageId: mid });
      }
    }
    return out;
  } finally {
    await imap.close().catch(() => {});
  }
}
