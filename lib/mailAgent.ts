import { counted } from "./countWords";
import { clip } from "./notifyLogRules";
import { modelFor } from "./aiModels";
import crypto from "crypto";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { Imap, IMAP_SERVERS, RCPT_HEADERS, type ImapMessage } from "./mailImap";
import { giveNames, nameless, rowsOf, unreadable } from "./mailNameRules";
import { GRAPH_SCOPES, answerEvent, createDraft, messageText, folderId, forgetFolders, inInbox, inboxHeaders, inboxIds, inboxSince, inviteEvent, messagesFrom, sendGraphMime, sentRecipients, folderTree, markRead, me as graphMe, moveTo, pollDeviceSignIn, refreshTokens, sendGraphMail, startDeviceSignIn } from "./mailGraph";
import { findCalendar, localParts, parseIcs, replyIcs, whenText, type Invite } from "./inviteRules";
import { buildMime } from "./mimeRules";
import { readStored, readToChange, replaceFile } from "./safeWrite";
import { smtpSend } from "./mailSmtp";
import {
  DEFAULT_FOLDERS,
  KINDS,
  addressOf,
  alertFor,
  bulkSenders,
  pairAsks,
  sameMail,
  LOOK_FRESH,
  classifyPrompt,
  SORTED_ON,
  cleanVips,
  isVip,
  looksBulk,
  cleanFolder,
  imapPlaces,
  insideInbox,
  shownFolder,
  cleanPolicy,
  domainOf,
  knownSender,
  parseUnsub,
  recipientsOf,
  groupPending,
  lookFor,
  beginning,
  mailTroubles,
  parseVerdicts,
  planFor,
  sortAll,
  type LookKind,
  type MailInput,
  type MailKind,
  type MailPolicy,
  type MailVerdict,
  type BulkHeader,
  type BulkSender,
  type PlannedAction,
  canPutBack,
  decodeWords,
  dueRow,
  paidRow,
  paymentTask,
  type MoneyRow,
} from "./mailRules";
import { SAID_BEFORE, onePerSender, saidYesBefore, unsubAsk, yesSays, type WasDone } from "./mailAskRules";
import { howMany } from "./mailHabitRules";
import { alarmOf, byMatter, byRule, heardOver, looksOver, matterOf, ownAllClear, saidOver, settled, spanWords, TOGETHER, toldTitle, type OverMark } from "./mailMatterRules";
import { downHabits, habitSays, habitTitle, outagesOf, reportsOf, stillDown, toTell, type Alarm, type DownHabit, type Moments } from "./outageRules";
import { alertKind, afterLook, backWords, isBack, lookDue, mayBeBack, siteIn, siteSays, type SiteAsked, type SiteLook } from "./siteLookRules";
import { fromMonitor } from "./incidentRules";
import { buildNotice, keptSubject } from "./buildNoticeRules";
import { notSpent, paysItself } from "./spendRules";
import { looksLikeMoney, moneyText } from "./lookBackRules";
import { cutWords } from "./plainAlertRules";
import type { Senders } from "./senderRules";
import { byPath, type FolderBox } from "./mailFolderRules";
import { MAX_RULES, cleanRule, cleanRuleList, firstRule, isSenderRule, looksSecurity, mergeSaved, movedRule, needsText, quietRule, ruleLabel, ruleMatches, ruleOutcome, tellingRule, withSenderRule, type MailRule, type RuleMail } from "./mailFilterRules";

/**
 * Rule 141: the email agent. It runs on the agents' home (`keyHome`: the Work home, Legion7), which alone holds the
 * mailbox sign-ins (data/mail-accounts.json: app passwords and Microsoft refresh tokens, never shared, logged, put in
 * the vault or sent through the web front). Every 15 minutes it reads each inbox's new mail, has Claude (every tool
 * off, the mail fenced as data) classify it, and acts by the owner's policy; once a day it reports everything it did.
 */

const DATA = path.join(process.cwd(), "data");
const ACCOUNTS = path.join(DATA, "mail-accounts.json");
const SETTINGS = path.join(DATA, "mail-agent.json");
const STATE = path.join(DATA, "mail-agent-state.json");
/** the marketing clear-out keeps its own file: a scan or a clear-out runs beside the 15-minute pass, which rewrites STATE */
const CLEANOUT = path.join(DATA, "mail-cleanout.json");
/** rule 243: one of the owner's rules being used on mail already in the inbox */
const RULERUN = path.join(DATA, "mail-rule-run.json");

export type Provider = "gmail" | "icloud" | "microsoft";
export interface MailAccount {
  id: string;
  label: string;
  provider: Provider;
  address: string;
  /** gmail / icloud: the app password (a credential) */
  secret?: string;
  /** microsoft: the refresh token (a credential) */
  refresh?: string;
  access?: { token: string; expiresAt: number };
  addedAt: number;
  enabled: boolean;
  lastRun?: number;
  lastError?: string;
  /** rule 244: since when it can't be read, and when the owner was told so */
  errorSince?: number;
  errorTold?: number;
  /** newest message time already read */
  seenUntil?: number;
  /** more new mail than one pass takes: the next ones go on from there */
  behind?: boolean;
  /** rule 151: a new mailbox only proposes (every action waits for the owner's OK) until the owner trusts it */
  trial?: boolean;
  /** Microsoft: 2 = signed in with Calendars.ReadWrite (2026-12-20: invites are answered in its own calendar) */
  scopes?: 2;
}

export interface MailSettings {
  enabled: boolean;
  /** the owner's Microsoft Entra app (public client) */
  clientId?: string;
  policy: MailPolicy;
  folders: Record<MailKind, string>;
  /** senders (addresses or @domains) that are never moved, trashed or unsubscribed */
  protectedSenders: string[];
  /** the daily report's hour, local time */
  reportHour: number;
  everyMinutes: number;
  /** senders (addresses or @domains) whose mail is always important */
  vips: string[];
  /** rule 244: senders (addresses or @domains) whose failure notices are told at once, like important mail */
  tellFailed: string[];
  /** tell the owner (phone + Telegram) when important mail arrives */
  alerts: boolean;
  /** rule 243: the owner's rules (sender, recipient, subject, words, mailbox), the first that fits counts */
  rules: MailRule[];
  /** 2026-12-20: payments in the mail go to LevelUp (a reminder task for one that is due; Money → "From your email") */
  money: { levelup: boolean };
  /** rule 245: suggest rules from how the owner sorts their mail (a weekly look at the headers in every folder) */
  suggest: boolean;
  /** rule 391: the mailbox (its id) that emails go from when nothing else is chosen; none = the first connected one */
  sender?: string;
}

export interface Activity {
  id: string;
  at: number;
  account: string;
  ref: string;
  from: string;
  subject: string;
  /** read / kept: one of the owner's rules only marked it as read, or had to leave it in the inbox (detail says why) */
  kind: "filed" | "trashed" | "unsubscribed" | "unsubscribe-link" | "failed" | "restored" | "read" | "kept";
  folder?: string;
  /** rule 367: the folder that was asked for, where the mailbox keeps it under another name */
  wanted?: string;
  detail?: string;
  how: "auto" | "owner" | "rule";
  /** rule 151: where the message went, so Put back can find it (a UID or Microsoft's new id) */
  where?: { folder?: string; uid?: number; graphId?: string };
  messageId?: string;
  /** when it was put back */
  undone?: number;
  /** a Yes to a question asked only because the mailbox was on trial */
  trial?: boolean;
  /** rule 330: it was moved while its sender couldn't be read, and this is what the owner's own settings say about it */
  ought?: string;
  /** where one of the owner's rules puts it: a folder, or TRASH */
  oughtTo?: string;
}
const TRASH = "\\Trash";

/** Rule 330: a mailbox whose emails were listed without a sender, and what was put right once they could be read. */
export interface Mend {
  at: number;
  tries: number;
  /** what had been sorted until then (dropped once it is done) */
  refs?: string[];
  done?: number;
  /** emails that got their sender back, those one of the owner's rules then took, VIP mail and invites found */
  named: number;
  ruled: number;
  found: number;
}

export interface Pending {
  id: string;
  at: number;
  /** the mail's own date (older ones don't have it) */
  date?: number;
  account: string;
  ref: string;
  from: string;
  subject: string;
  action: PlannedAction;
  unsub?: ReturnType<typeof parseUnsub>;
  messageId?: string;
  /** asked only because the mailbox is on trial (rule 151) */
  trial?: boolean;
  /** rule 367: how many emails of this sender ask the same (none = one) */
  times?: number;
}

export interface FollowUp {
  id: string;
  at: number;
  account: string;
  kind: "paid" | "due" | "asked";
  from: string;
  subject: string;
  text: string;
  amount?: string;
  by?: string;
  status: "open" | "done" | "dismissed";
  /** set once it went to LevelUp as a task (its id, or "yes" when LevelUp had it already) */
  levelup?: string;
  /** a payment that is due: who is paid, how often it renews, charged by itself (2026-12-20) */
  to?: string;
  repeats?: "monthly" | "yearly" | "weekly" | "quarterly";
  autopay?: boolean;
  /** the last try to send it to LevelUp failed: why, and how many tries */
  levelupError?: string;
  levelupTries?: number;
  /** the message it came in (older ones don't have it) */
  messageId?: string;
  /** an ask from someone the owner has never written to: listed on /mail only, never on the Board or in the report */
  stranger?: boolean;
}

/** 2026-12-20: mail worth telling the owner about now (kept in the inbox, on the Board, on the phone). */
export interface Important {
  id: string;
  /** the mail's date */
  at: number;
  account: string;
  ref: string;
  from: string;
  subject: string;
  why: string;
  vip?: boolean;
  /** rule 334: what the email says, in a line (`why` is only the name of the rule when a rule of the owner's has it told) */
  says?: string;
  /** rule 363: the id of that rule */
  rule?: string;
  /** over: a later email said that it is solved (`over`), so nobody has to press anything */
  status: "open" | "done" | "dismissed" | "over";
  over?: Solved;
  /** the owner opened it again: it stays open until they say so */
  kept?: number;
  /** when the phone / Telegram were told (unset while quiet hours hold it) */
  toldAt?: number;
  /** rule 354: its own words were asked whether it is over when it came */
  heard?: boolean;
  messageId?: string;
  /** a LevelUp task made from it */
  levelup?: string;
  build?: BuildStands;
  /** rule 355: the website it says is down, and what Daedalus found when it looked */
  about?: SiteAsked;
  site?: SiteLook;
  /** the last look that found nothing out (this machine's own connection was out, a certificate that couldn't be read) */
  tried?: number;
}

/** Rule 334: the email that settled it: when it came, what it says, and its mark's id. Rule 338: or GitHub did, with where to see it. */
export type Solved = {
  /** since when it is over */
  at: number;
  /** rule 354: an all-clear by itself: when the alarm it belongs to had come */
  since?: number;
  /** when that was found out: a machine that was off for days finds out later, and the lists show it from then on */
  seen?: number;
  says: string;
  by: string;
  url?: string;
};
const foundOut = (o: Solved | undefined) => o?.seen ?? o?.at ?? 0;
/** Rule 338: GitHub was asked about this build at `at`: it hasn't passed since. `url` is the run that failed. */
export type BuildStands = { at: number; url: string };

/** 2026-12-20: a meeting invite in the mail. Told once; answered only when the owner taps Accept or Decline. */
export interface MailInvite {
  id: string;
  /** the mail's date */
  at: number;
  account: string;
  ref: string;
  messageId?: string;
  from: string;
  subject: string;
  title: string;
  start: number | null;
  end: number | null;
  allDay: boolean;
  day: string | null;
  location: string;
  organizer: { email: string; name: string } | null;
  uid: string;
  /** Microsoft: the event in the mailbox's own calendar */
  eventId?: string;
  /** what the reply echoes (IMAP mailboxes) */
  ics?: Pick<Invite, "sequence" | "lines" | "uid" | "title" | "start" | "organizer">;
  status: "open" | "accepted" | "declined" | "dismissed" | "cancelled";
  toldAt?: number;
  answeredAt?: number;
  /** how the answer went: "in Outlook's calendar", "by email to the organizer" */
  how?: string;
  levelup?: string;
  unknownZone?: string;
  error?: string;
}

/** Rule 244: mail that may need the owner's eye. It stays in the inbox and is listed; it leaves the list with the mail. */
export interface Look {
  id: string;
  /** the mail's date */
  at: number;
  account: string;
  ref: string;
  messageId?: string;
  from: string;
  subject: string;
  kind: LookKind;
  why: string;
  status: "open" | "done" | "gone" | "over";
  over?: Solved;
  kept?: number;
  build?: BuildStands;
  about?: SiteAsked;
  site?: SiteLook;
  tried?: number;
}

/** Rule 145: every payment the classifier saw (the spend agent's ledger), kept two years. */
export interface Payment {
  id: string;
  /** the mail's date */
  at: number;
  account: string;
  ref: string;
  merchant: string;
  domain: string;
  amount?: string;
  when?: string;
  recurring?: boolean;
  subject: string;
  /** rule 375: neither is spending: it came to the owner, or it only pays off their own card */
  back?: boolean;
  card?: boolean;
  /** rule 375: the whole email was read, and it gives no amount */
  noAmount?: true;
  /** rule 379: what was paid for, as the email names it; or it was read whole, and doesn't say */
  what?: string;
  noWhat?: true;
}
/** Rule 145: per sender domain, when mail of each kind last came (so a subscription with only receipts can be asked about). */
export type DomainSeen = Record<string, { paid?: number; other?: number }>;

interface State {
  /** per account: the addresses the owner's sent mail went to (last year), read every 6 hours; local only */
  wroteTo?: Record<string, { at: number; addrs?: string[]; error?: string }>;
  payments?: Payment[];
  domains?: DomainSeen;
  /** refs a ledger-only look-back already read (kept apart from `seen` so sorting can still act on them) */
  ledgerSeen?: string[];
  /** rule 375: per mailbox, how often Claude's answer about its receipts without an amount couldn't be used */
  amountTries?: Record<string, number>;
  activity: Activity[];
  pending: Pending[];
  followups: FollowUp[];
  important?: Important[];
  invites?: MailInvite[];
  looks?: Look[];
  /** rule 334: emails that said something is over, or that a payment went through (30 days) */
  overs?: OverMark[];
  /** rule 358: per website that keeps going down: when the owner was told, and when they said Done (two lists: both may change at once) */
  downsTold?: Moments;
  downsDone?: Moments;
  /** messages Claude gave no answer about, and how many passes tried */
  tries?: Record<string, number>;
  /** the last money list sent to LevelUp (a hash of it, so an unchanged list isn't sent again) */
  moneySent?: { hash: string; at: number; error?: string };
  /** rule 245: the questions the owner said No to (the email itself is not kept) */
  noes?: { at: number; account: string; from: string; /** what it was about: file, trash, unsubscribe (rule 367) */ kind?: string }[];
  /** refs already classified (account:id) */
  seen: string[];
  /** rule 330: per mailbox, the emails that were sorted while their sender couldn't be read */
  mends?: Record<string, Mend>;
  /** rule 376: per Microsoft mailbox, the one second look: `over`, or how often it broke off, when it goes on and which emails (refs) it has behind it */
  again?: Record<string, { over?: true; tries?: number; next?: number; done?: string[] }>;
  /** rule 151: Message-IDs the owner put back: never moved again */
  keep?: string[];
  lastReport?: number;
  reports: { at: number; text: string }[];
  /** a Microsoft sign-in waiting for the owner on Microsoft's page */
  signIn?: { label: string; /** the mailbox being signed in to again */ again?: string; deviceCode: string; userCode: string; url: string; expiresAt: number; interval: number };
}

const DEFAULTS: MailSettings = { enabled: true, policy: cleanPolicy({}), folders: { ...DEFAULT_FOLDERS }, protectedSenders: [], reportHour: 7, everyMinutes: 15, vips: [], tellFailed: [], alerts: true, rules: [], money: { levelup: true }, suggest: true };

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return (await readStored(file)) as T;
  } catch {
    return fallback;
  }
}
/** replaceFile waits while Windows has the file open elsewhere: a lost save here is mail moved with no Put back. */
async function writeJson(file: string, v: unknown): Promise<string> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const text = JSON.stringify(v, null, 1);
  await replaceFile(file, text);
  return text;
}

export async function readSettings(): Promise<MailSettings> {
  const s = await readJson<Partial<MailSettings>>(SETTINGS, {});
  const folders = { ...DEFAULT_FOLDERS };
  for (const k of KINDS) if (s.folders && typeof s.folders[k] === "string") folders[k] = cleanFolder(s.folders[k]);
  return {
    enabled: s.enabled !== false,
    clientId: typeof s.clientId === "string" && /^[0-9a-f-]{36}$/i.test(s.clientId) ? s.clientId : undefined,
    policy: cleanPolicy(s.policy),
    folders,
    protectedSenders: Array.isArray(s.protectedSenders) ? s.protectedSenders.filter((x): x is string => typeof x === "string").map((x) => x.trim().toLowerCase()).filter(Boolean).slice(0, 200) : [],
    reportHour: typeof s.reportHour === "number" && s.reportHour >= 0 && s.reportHour <= 23 ? Math.round(s.reportHour) : DEFAULTS.reportHour,
    everyMinutes: typeof s.everyMinutes === "number" ? Math.max(5, Math.min(240, Math.round(s.everyMinutes))) : DEFAULTS.everyMinutes,
    vips: cleanVips(s.vips),
    tellFailed: cleanVips(s.tellFailed),
    alerts: s.alerts !== false,
    rules: cleanRuleList(s.rules),
    money: { levelup: (s.money as { levelup?: boolean } | undefined)?.levelup !== false },
    suggest: s.suggest !== false,
    ...(typeof s.sender === "string" && /^[\w-]{1,60}$/.test(s.sender) ? { sender: s.sender } : {}),
  };
}
export async function saveSettings(patch: Partial<MailSettings>): Promise<MailSettings> {
  const cur = await readSettings();
  const next = { ...cur, ...patch, policy: cleanPolicy({ ...cur.policy, ...(patch.policy ?? {}) }), folders: { ...cur.folders, ...(patch.folders ?? {}) } };
  await writeJson(SETTINGS, next);
  return readSettings();
}

const readAccounts = () => readJson<MailAccount[]>(ACCOUNTS, []);
/** Changes the list of mailboxes, one change at a time: with several, sign-ins are renewed while others are added. */
async function changeAccounts<T>(fn: (list: MailAccount[]) => { list: MailAccount[]; out: T }): Promise<T> {
  const b = busy();
  const next = (b.accounts ?? Promise.resolve()).then(async () => {
    const r = fn(await readAccounts());
    await writeJson(ACCOUNTS, r.list);
    return r.out;
  });
  b.accounts = next.then(() => {}, () => {});
  return next;
}
/**
 * Adds a mailbox, or renews the sign-in of one that is connected already: it stays the same mailbox, with its name,
 * its id (rules can be for one mailbox), what it may do by itself and where it had read to.
 */
const putAccount = (acc: MailAccount, typedLabel: string) =>
  changeAccounts((list) => {
    const old = list.find((a) => a.address === acc.address);
    if (!old) return { list: [...list, acc], out: { account: acc, again: false } };
    const { id, addedAt, trial, seenUntil, lastRun } = old;
    const kept: MailAccount = { ...acc, id, addedAt, trial, seenUntil, lastRun, label: typedLabel || old.label };
    return { list: list.map((a) => (a === old ? kept : a)), out: { account: kept, again: true } };
  });
/** The same id whenever the same address is connected, so a rule for one mailbox outlives a disconnect. */
const accountId = (address: string) => `m-${crypto.createHash("sha256").update(address).digest("hex").slice(0, 8)}`;
const typedName = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
const whole = (j: Partial<State>): State => ({ activity: [], pending: [], followups: [], seen: [], reports: [], ...j });
/** what the file held when a state was read: saving it keeps what others changed in the file since (`mergeSaved`) */
const readFrom = new WeakMap<State, string>();
/** Null when there is none yet. Busy: it says so ("try again"), never the empty state: everything the agent did and what waits for an answer is in here (rule 316). */
const rawState = async (): Promise<string | null> => {
  const j = (await readToChange(STATE)) as Partial<State> | undefined;
  return j === undefined ? null : JSON.stringify(j);
};
async function readState(): Promise<State> {
  const raw = (await rawState()) ?? "{}";
  const st = whole(JSON.parse(raw) as Partial<State>);
  readFrom.set(st, raw);
  return st;
}
/** One writer at a time in this process: the pass runs in the scheduler's copy of this file, the owner's taps in the pages'. */
const shared = globalThis as unknown as { __mcMail?: { write: Promise<void>; accounts?: Promise<void>; pass?: boolean; passAt?: number; rule?: boolean } };
const busy = () => (shared.__mcMail ??= { write: Promise.resolve() });
async function saveState(s: State): Promise<void> {
  const b = busy();
  const next = b.write.then(async () => {
    const base = readFrom.get(s);
    const now = await rawState();
    if (base !== undefined && now !== null && now !== base) {
      const m = mergeSaved(whole(JSON.parse(base) as Partial<State>), s, whole(JSON.parse(now) as Partial<State>));
      for (const k of Object.keys(s)) if (!(k in m)) delete (s as unknown as Record<string, unknown>)[k];
      Object.assign(s, m);
    }
    readFrom.set(s, JSON.stringify(JSON.parse(await writeState(s))));
  });
  b.write = next.catch(() => {});
  return next;
}
const writeState = (s: State): Promise<string> =>
  writeJson(STATE, { ...s, payments: (s.payments ?? []).filter((p) => p.at > Date.now() - 730 * 86_400_000).slice(0, 6000), domains: pruneDomains(s.domains ?? {}), ledgerSeen: (s.ledgerSeen ?? []).slice(-20000), activity: s.activity.slice(0, 3000), pending: s.pending.slice(0, 500), followups: s.followups.slice(0, 1000), important: (s.important ?? []).slice(0, 500), invites: (s.invites ?? []).slice(0, 300), looks: (s.looks ?? []).filter((x) => x.status === "open" || x.at > Date.now() - 30 * 86_400_000).slice(0, 500), overs: (s.overs ?? []).filter((x) => x.at > Date.now() - 30 * 86_400_000).slice(0, 400), tries: Object.fromEntries(Object.entries(s.tries ?? {}).slice(-1000)), noes: (s.noes ?? []).slice(0, 3000), seen: s.seen.slice(-8000), reports: s.reports.slice(0, 30) });

/** Accounts as the page may see them: never a secret or a token. */
export const publicAccount = (a: MailAccount) => ({ id: a.id, label: a.label, provider: a.provider, address: a.address, enabled: a.enabled, addedAt: a.addedAt, lastRun: a.lastRun, lastError: a.lastError, errorSince: a.errorSince, behind: a.behind === true, signedIn: a.provider === "microsoft" ? !!a.refresh : !!a.secret, trial: a.trial === true, ...(a.provider === "microsoft" ? { calendar: a.scopes === 2 } : {}) });

export async function mailHome(): Promise<{ host: string; label: string; isThis: boolean }> {
  const k = await (await import("./keyHome")).keyHome().catch(() => null);
  return k ? { host: k.host, label: k.label, isThis: k.isThis } : { host: os.hostname(), label: os.hostname(), isThis: true };
}

// ─── adding accounts ───

export async function addAppPasswordAccount(o: { provider: "gmail" | "icloud"; label?: string; address: string; secret: string }): Promise<{ account: ReturnType<typeof publicAccount>; said: string }> {
  const address = String(o.address ?? "").trim().toLowerCase();
  const secret = String(o.secret ?? "").replace(/\s+/g, "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw Object.assign(new Error("That isn't an email address."), { status: 400 });
  if (secret.length < 8) throw Object.assign(new Error("Paste the app password (16 letters for Gmail and Apple)."), { status: 400 });
  const srv = IMAP_SERVERS[o.provider];
  const c = new Imap({ host: srv.imap, user: address, pass: secret });
  await c.connect();
  await c.close();
  const typed = typedName(o.label);
  const r = await putAccount({ id: accountId(address), label: typed || address, provider: o.provider, address, secret, addedAt: Date.now(), enabled: true, seenUntil: Date.now() - 2 * 86_400_000, trial: true }, typed);
  return { account: publicAccount(r.account), said: r.again ? `${r.account.label} was connected already: its new password is saved and nothing else changed.` : `${r.account.label} is connected. It starts on trial: what it would do waits for your Yes. Add the next mailbox the same way.` };
}

export async function startMicrosoft(label: string, again?: string): Promise<{ userCode: string; url: string; expiresAt: number }> {
  const s = await readSettings();
  if (!s.clientId) throw Object.assign(new Error("Paste the Application (client) ID of your Microsoft app first (Settings on this page)."), { status: 400 });
  const d = await startDeviceSignIn(s.clientId);
  const st = await readState();
  const same = again ? (await readAccounts()).find((a) => a.id === again) : undefined;
  st.signIn = { label: same?.label ?? typedName(label), ...(same ? { again: same.id } : {}), deviceCode: d.device_code, userCode: d.user_code, url: d.verification_uri, expiresAt: Date.now() + d.expires_in * 1000, interval: d.interval };
  await saveState(st);
  return { userCode: d.user_code, url: d.verification_uri, expiresAt: st.signIn.expiresAt };
}

/** Polled by the page while the owner signs in on Microsoft's page. */
export async function finishMicrosoft(): Promise<{ done: boolean; account?: ReturnType<typeof publicAccount>; said?: string; error?: string }> {
  const s = await readSettings();
  const st = await readState();
  const p = st.signIn;
  if (!p || !s.clientId) return { done: false, error: "No sign-in is waiting." };
  if (Date.now() > p.expiresAt) {
    st.signIn = undefined;
    await saveState(st);
    return { done: false, error: "The code expired: start again." };
  }
  const t = await pollDeviceSignIn(s.clientId, p.deviceCode);
  if (!t) return { done: false };
  const who = await graphMe(t.access);
  const address = who.mail.toLowerCase();
  const meant = p.again ? (await readAccounts()).find((a) => a.id === p.again) : undefined;
  const other = !!meant && meant.address !== address; // another account was picked on Microsoft's page
  const r = await putAccount({ id: accountId(address), label: (!other && p.label) || address, provider: "microsoft", address, refresh: t.refresh, access: { token: t.access, expiresAt: t.expiresAt }, addedAt: Date.now(), enabled: true, seenUntil: Date.now() - 2 * 86_400_000, trial: true, scopes: 2 }, ""); // one that was connected already keeps its name: the typed one was meant for another
  st.signIn = undefined;
  await saveState(st);
  const a = r.account;
  const said = other
    ? `You signed in as ${address}, not ${meant!.address}${r.again ? "" : ", so it was added as a mailbox of its own"}. For ${meant!.label}, press Sign in again and choose "Use another account" on Microsoft's page.`
    : r.again
      ? `Signed in again: ${a.label} (${address}).${meant ? "" : ` That mailbox was connected already. To add another one, choose "Use another account" on Microsoft's page.`}`
      : `${a.label} (${address}) is connected. It starts on trial: what it would do waits for your Yes. Add the next mailbox the same way.`;
  return { done: true, account: publicAccount(a), said };
}

export async function removeAccount(id: string): Promise<void> {
  await changeAccounts((list) => ({ list: list.filter((a) => a.id !== id), out: undefined }));
}
export const setAccountEnabled = (id: string, on: boolean) => patchAccount(id, { enabled: on });
/** What the owner calls a mailbox: in lists, rules, alerts and the report. */
export async function renameAccount(id: string, label: unknown): Promise<string> {
  const name = typedName(label);
  if (!name) throw Object.assign(new Error("Type a name."), { status: 400 });
  if (!(await readAccounts()).some((a) => a.id === id)) throw Object.assign(new Error("No such mailbox."), { status: 404 });
  await patchAccount(id, { label: name });
  return `Now called ${name}.`;
}

// ─── one mailbox ───

interface Msg {
  ref: string;
  id: string;
  from: string;
  to: string;
  /** everyone it was sent to, aliases included (To, Cc and the delivered-to headers) */
  rcpt: string;
  subject: string;
  date: number;
  snippet: string;
  /** rule 375: an email about money, read whole: what the sorter gets of it in place of the snippet */
  money?: string;
  /** Microsoft: the whole message, when it came with the list (rule 376) */
  whole?: string;
  /** Microsoft: nobody opened it yet */
  unread?: boolean;
  /** the message itself, read only when one of the owner's rules looks for words in it */
  text?: string;
  unsub: ReturnType<typeof parseUnsub>;
  messageId?: string;
  /** IMAP: a calendar part is mentioned (read the whole message for an invite) */
  calendarHint?: boolean;
  /** Microsoft: the message's type ("#microsoft.graph.eventMessageRequest" for an invite) */
  graphType?: string;
}

/** Rule 144: meeting prep reads Microsoft mailboxes' calendars with the same sign-in. */
export async function connectedAccounts(): Promise<MailAccount[]> {
  return (await readAccounts()).filter((a) => a.enabled && (a.secret || a.refresh));
}
/** Rule 391: the mailboxes an email can go from, and the usual one: what a card or a page shows before the Yes. */
export async function senders(): Promise<Senders> {
  const [list, s] = await Promise.all([connectedAccounts(), readSettings()]);
  return { list: list.map(({ id, label, address }) => ({ id, label, address })), usual: (list.find((a) => a.id === s.sender) ?? list[0])?.id ?? "" };
}
/** The mailbox it goes from. One that was chosen and isn't connected is an error: an email must never leave from another address than the owner picked. */
async function senderFor(account?: string): Promise<MailAccount> {
  const [list, s] = await Promise.all([connectedAccounts(), readSettings()]);
  if (!list.length) throw Object.assign(new Error("No mailbox is connected yet: connect one under Email \u2192 Mailboxes & settings. Copy the text for now."), { status: 409 });
  const own = account ? list.find((x) => x.id === account || x.address === account) : undefined;
  if (account && !own) throw Object.assign(new Error("The mailbox this goes from isn't connected, or it is paused. Nothing was sent: see Email \u2192 Mailboxes & settings, or choose another one."), { status: 409 });
  return own ?? list.find((x) => x.id === s.sender) ?? list[0];
}
export async function graphToken(a: MailAccount): Promise<string> {
  if (a.access && a.access.expiresAt > Date.now() + 60_000) return a.access.token;
  const s = await readSettings();
  if (!s.clientId || !a.refresh) throw new Error("This mailbox isn't signed in.");
  const t = await refreshTokens(s.clientId, a.refresh, a.scopes === 2 ? GRAPH_SCOPES : undefined);
  await patchAccount(a.id, { refresh: t.refresh, access: { token: t.access, expiresAt: t.expiresAt } });
  a.refresh = t.refresh;
  a.access = { token: t.access, expiresAt: t.expiresAt };
  return t.access;
}

/**
 * A mailbox's inbox mail since a time, in the order it came. Of more than `max`: the newest, or with `oldest` the
 * oldest, so that nothing in between is passed over; `more` says there are others. `skip` leaves out what was read
 * before (it doesn't count for `max`); `text` = with the messages themselves; `sort` = to be sorted: more than Outlook's
 * preview of 255 characters is needed then (rule 376).
 */
async function readNew(a: MailAccount, o: { since: number; max: number; text?: boolean; sort?: boolean; oldest?: boolean; skip?: (ref: string) => boolean }): Promise<{ msgs: Msg[]; more: boolean; close: () => Promise<void>; imap?: Imap }> {
  const { since, max, text = false } = o;
  const skip = (id: string | number) => !!o.skip?.(`${a.id}:${id}`);
  if (a.provider === "microsoft") {
    const token = await graphToken(a);
    const ask = (whole: boolean) => inboxSince(token, since, { max, text: whole, oldest: o.oldest, skip });
    // Microsoft can't hand out that much at once: sorted on the preview, as good as nothing would be read otherwise
    const { list, more } = await ask(text || !!o.sort).catch((e: { graphStatus?: number }) => {
      if (text || !o.sort || (e.graphStatus ?? 504) < 500) throw e;
      return ask(false);
    });
    const msgs = list.map((m): Msg => {
      const h = (n: string) => m.internetMessageHeaders?.find((x) => x.name.toLowerCase() === n)?.value;
      // Outlook shows an alias as the mailbox's main address: the headers still have the one the sender wrote to
      const rcpt = [...[...(m.toRecipients ?? []), ...(m.ccRecipients ?? [])].map((r) => `${r.emailAddress?.name ?? ""} <${r.emailAddress?.address ?? ""}>`), ...RCPT_HEADERS.map((n) => decodeWords(h(n) ?? ""))].filter(Boolean).join(", ");
      const whole = (m.body?.content ?? "").slice(0, 40_000);
      return { ref: `${a.id}:${m.id}`, id: m.id, rcpt, ...(text ? { text: whole } : {}), ...(whole.trim() ? { whole } : {}), unread: m.isRead === false, from: `${m.from?.emailAddress?.name ?? ""} <${m.from?.emailAddress?.address ?? ""}>`, to: (m.toRecipients ?? []).map((r) => r.emailAddress?.address).join(", "), subject: m.subject ?? "", date: Date.parse(m.receivedDateTime) || Date.now(), snippet: beginning(whole.trim() ? whole : m.bodyPreview ?? ""), unsub: parseUnsub(h("list-unsubscribe"), h("list-unsubscribe-post")), messageId: m.internetMessageId, graphType: m["@odata.type"] };
    });
    return { msgs: o.oldest ? msgs : msgs.reverse(), more, close: async () => {} };
  }
  const srv = IMAP_SERVERS[a.provider];
  const c = new Imap({ host: srv.imap, user: a.address, pass: a.secret ?? "" });
  await c.connect();
  await c.select("INBOX");
  const all = (await c.searchSince(since)).filter((uid) => !skip(uid)).sort((x, y) => x - y);
  const got = await c.fetch("INBOX", o.oldest ? all.slice(0, max) : all.slice(-max), text);
  const msgs = got.map((m) => msgOf(a, m));
  // rule 330: nothing is sorted on a guess. Said like any other mailbox that can't be read, and read again next time.
  if (unreadable(msgs)) {
    await c.close().catch(() => {});
    throw new Error("The mail server's answer couldn't be read: its emails come without a sender. Nothing was sorted or moved.");
  }
  return { msgs, more: all.length > max, close: () => c.close(), imap: c };
}

const msgOf = (a: MailAccount, m: ImapMessage): Msg => ({ ref: `${a.id}:${m.uid}`, id: String(m.uid), rcpt: m.rcpt, text: m.text, from: m.from, to: m.to, subject: m.subject, date: m.date, snippet: m.snippet, unsub: parseUnsub(m.listUnsubscribe, m.listUnsubscribePost), messageId: m.messageId, calendarHint: m.calendarHint });

/** mailboxes whose server refused a folder inside the inbox */
const noInside = new Set<string>();
/** The server's own name for a folder path, made if it is missing. "Inbox/Clients" goes beside the inbox where it can't be in it. */
async function imapFolder(a: MailAccount, imap: Imap, folder: string): Promise<string> {
  const places = imapPlaces(a.provider, folder);
  const [first, beside] = noInside.has(a.id) ? places.slice(-1) : places;
  try {
    await imap.create(first);
    return first;
  } catch (e) {
    if (!beside || !(e as { refused?: boolean }).refused) throw e;
    await imap.create(beside);
    noInside.add(a.id);
    return beside;
  }
}

/** A message that isn't in the inbox any more: the owner moved or deleted it themselves, so there is nothing to do. */
const goneError = () => Object.assign(new Error("you already moved or deleted it"), { gone: true });
const isGone = (e: unknown) => (e as { gone?: boolean }).gone === true;
const mailId = (ref: string) => ref.slice(ref.indexOf(":") + 1);

/** Moves one Outlook message, wherever its id went; a folder that was deleted meanwhile is made again. */
async function graphMove(a: MailAccount, m: { id: string; messageId?: string }, dest: (token: string) => Promise<string>): Promise<string | undefined> {
  const token = await graphToken(a);
  try {
    return await moveTo(token, m.id, await dest(token));
  } catch (e) {
    // 404 is said of the message and of the folder alike
    if ((e as { graphStatus?: number }).graphStatus !== 404) throw e;
    const now = await inInbox(token, m);
    if (!now) throw goneError();
    forgetFolders(a.id);
    return moveTo(token, now, await dest(token));
  }
}

/**
 * Which of these messages are in the selected folder, and under which UID: by UID and Message-ID together, else found by
 * the Message-ID (`search` at most so many). `unsure` weren't looked for.
 */
async function stillHere(imap: Imap, list: { id: string; messageId?: string }[], search = 40): Promise<{ at: Map<string, number>; unsure: Set<string> }> {
  const has = await imap.messageIds(list.map((x) => Number(x.id)).filter((n) => Number.isInteger(n) && n > 0));
  const at = new Map<string, number>();
  const unsure = new Set<string>();
  for (const x of list) {
    const uid = Number(x.id);
    const mid = has.get(uid);
    if (mid !== undefined && (!mid || !x.messageId || mid.trim() === x.messageId.trim())) at.set(x.id, uid);
    else if (x.messageId) {
      if (search-- <= 0) unsure.add(x.id);
      else {
        const found = (await imap.searchMessageId(x.messageId)).pop();
        if (found) at.set(x.id, found);
      }
    }
  }
  return { at, unsure };
}
const uidNow = async (imap: Imap, m: { id: string; messageId?: string }): Promise<number> => {
  const uid = (await stillHere(imap, [m])).at.get(m.id);
  if (!uid) throw goneError();
  return uid;
};

async function doAction(a: MailAccount, imap: Imap | undefined, m: { id: string; messageId?: string; from: string; subject: string; unsub?: ReturnType<typeof parseUnsub> }, act: PlannedAction): Promise<{ kind: Activity["kind"]; detail?: string; folder?: string; where?: Activity["where"] }> {
  // rule 151: a move remembers where the message went (its new id / UID), so Put back can find it again
  if (act.kind === "file" && act.folder) {
    if (a.provider === "microsoft") {
      const graphId = await graphMove(a, m, (token) => folderId(token, a.id, act.folder!));
      return { kind: "filed", folder: act.folder, where: { folder: act.folder, graphId } };
    }
    const from = await uidNow(imap!, m);
    const folder = await imapFolder(a, imap!, act.folder);
    const [uid] = await imap!.move([from], folder);
    return { kind: "filed", folder: shownFolder(folder), where: { folder, uid } };
  }
  if (act.kind === "trash") {
    if (a.provider === "microsoft") return { kind: "trashed", folder: "Trash", where: { folder: "Deleted Items", graphId: await graphMove(a, m, async () => "deleteditems") } };
    const from = await uidNow(imap!, m);
    const folder = await imap!.trashFolder(IMAP_SERVERS[a.provider].trash);
    const [uid] = await imap!.move([from], folder);
    return { kind: "trashed", folder: "Trash", where: { folder, uid } };
  }
  // unsubscribe: only through the List-Unsubscribe header (never a link in the body)
  const u = m.unsub;
  if (!u) throw new Error("no unsubscribe header");
  if (u.oneClick) {
    const host = new URL(u.oneClick).hostname;
    const { privateHost } = await import("./webWatchRules");
    if (privateHost(host)) throw new Error("the unsubscribe address is private; not called");
    const r = await fetch(u.oneClick, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click", redirect: "manual", signal: AbortSignal.timeout(20_000) });
    if (r.status >= 400) throw new Error(`the sender's unsubscribe page answered ${r.status}`);
    return { kind: "unsubscribed", detail: `one-click (${host})` };
  }
  if (u.mailto) {
    await sendFrom(a, { to: u.mailto.to, subject: u.mailto.subject || "unsubscribe", text: "Please unsubscribe this address from this list." });
    return { kind: "unsubscribed", detail: `by email to ${u.mailto.to}` };
  }
  return { kind: "unsubscribe-link", detail: u.link };
}

type OutMail = { to: string; subject: string; text: string; html?: string; files?: { name: string; type: string; data: Buffer }[] };
async function sendFrom(a: MailAccount, m: OutMail): Promise<void> {
  if (a.provider === "microsoft") return sendGraphMail(await graphToken(a), m);
  const srv = IMAP_SERVERS[a.provider];
  return smtpSend({ host: srv.smtp, port: srv.smtpPort, user: a.address, pass: a.secret ?? "", from: a.address, to: m.to, subject: m.subject, text: m.text, html: m.html, files: m.files });
}

/** Rule 191: a message's whole text (an alert's facts are below the preview). */
async function fullTextOf(a: MailAccount, imap: Imap | undefined, m: Msg): Promise<string> {
  if (m.whole) return m.whole;
  if (a.provider === "microsoft") return messageText(await graphToken(a), m.id);
  if (!imap) return m.snippet;
  const { mimeText } = await import("./incidentRules");
  return mimeText(await imap.fetchRaw(Number(m.id), 200_000));
}

/**
 * Rule 191: put a note in one of the owner's mailboxes' own Drafts folder; nothing is sent. Microsoft: a Graph draft;
 * Gmail / iCloud: an IMAP APPEND to the folder the server marks \Drafts. The owner opens it there and sends it.
 */
export async function draftAsOwner(m: { account?: string; to?: string; subject: string; text: string }): Promise<{ account: string; label: string }> {
  const a = await senderFor(m.account);
  if (a.provider === "microsoft") await createDraft(await graphToken(a), { to: m.to, subject: m.subject, text: m.text });
  else {
    const c = await imapFor(a);
    try {
      await c.append(await c.draftsFolder(), buildMime({ from: a.address, to: m.to ?? "", subject: m.subject, text: m.text }).replace(/^To: *\r?\n/m, ""));
    } finally {
      await c.close().catch(() => {});
    }
  }
  return { account: a.id, label: a.label };
}

/** Send an email from one of the owner's accounts (the website watcher's drafts, the owner's own sends). */
export async function sendAsOwner(m: Omit<OutMail, "to"> & { to?: string; toSelf?: boolean; account?: string }): Promise<{ from: string }> {
  const a = await senderFor(m.account);
  // toSelf: the owner's own mailbox, so no address is kept anywhere else (rule 190)
  const to = m.toSelf ? a.address : m.to;
  if (!to) throw new Error("No recipient.");
  await sendFrom(a, { ...m, to });
  return { from: a.address };
}

const isProtected = (from: string, list: string[]) => {
  const addr = addressOf(from);
  return list.some((p) => (p.startsWith("@") ? addr.endsWith(p) : addr === p));
};

function pruneDomains(d: DomainSeen): DomainSeen {
  const keep = Object.entries(d).filter(([, v]) => Math.max(v.paid ?? 0, v.other ?? 0) > Date.now() - 400 * 86_400_000);
  return Object.fromEntries(keep.sort((a, b) => Math.max(b[1].paid ?? 0, b[1].other ?? 0) - Math.max(a[1].paid ?? 0, a[1].other ?? 0)).slice(0, 4000));
}
/** Rule 145: what a verdict adds to the spend ledger and the per-sender record. */
function noteSpend(st: State, a: Pick<MailAccount, "id">, m: Pick<Msg, "ref" | "from" | "subject" | "date" | "money">, v: MailVerdict): void {
  const domain = domainOf(addressOf(m.from));
  if (domain) {
    st.domains ??= {};
    const d = (st.domains[domain] ??= {});
    const k = v.kind === "paid" ? "paid" : "other";
    if (!d[k] || d[k]! < m.date) d[k] = m.date;
  }
  if (!v.paid) return;
  const more = { ...(v.paid.back ? { back: true } : v.paid.card ? { card: true } : {}), ...(m.money !== undefined && !v.paid.amount ? { noAmount: true as const } : {}) };
  const what = v.paid.what ? { what: v.paid.what } : m.money !== undefined ? { noWhat: true as const } : {};
  // the same email lies under another number in another folder (the look back reads them all): its time and sender say it is the same
  const had = (st.payments ?? []).find((p) => p.ref === m.ref || (p.account === a.id && p.at === m.date && p.domain === domain));
  if (!had) (st.payments ??= []).unshift({ id: `pay-${crypto.randomBytes(4).toString("hex")}`, at: m.date, account: a.id, ref: m.ref, merchant: (v.paid.to ?? domain).slice(0, 100), domain, amount: v.paid.amount, when: v.paid.when, recurring: v.paid.recurring, subject: m.subject.slice(0, 200), ...more, ...what });
  else {
    if (!hasDigit(had.amount)) Object.assign(had, more, v.paid.amount ? { amount: v.paid.amount } : {}, v.paid.recurring ? { recurring: true } : {}); // read whole this time
    if (!had.what) Object.assign(had, what);
  }
}
/** "unknown" was kept for an amount until 2027-01-02 */
const hasDigit = (amount?: string): boolean => /\d/.test(amount ?? "");
/** Rules 375, 379: the payments noted without their amount, or without what they were for, whose email wasn't read whole for it yet, newest first. */
export async function halfKnown(): Promise<Payment[]> {
  return ((await readState()).payments ?? []).filter((p) => (!hasDigit(p.amount) && !p.noAmount) || (!p.what && !p.noWhat && !notSpent(p))).sort((x, y) => y.at - x.at);
}
/** …and these were read now: what one still doesn't say, or one that is gone from the mailbox, isn't looked for again. */
export async function amountsRead(ids: string[]): Promise<void> {
  const st = await readState();
  for (const p of st.payments ?? []) if (ids.includes(p.id) && !hasDigit(p.amount)) Object.assign(p, { amount: undefined, noAmount: true });
  for (const p of st.payments ?? []) if (ids.includes(p.id) && !p.what) p.noWhat = true;
  for (const p of st.payments ?? []) if (ids.includes(p.id) && st.amountTries) delete st.amountTries[p.account];
  await saveState(st);
}
/** Claude gave no answer about these that can be used: after the third time they stay as they are. Its limit and a sign-in that ran out don't count. */
export async function amountsFailed(account: string, ids: string[], why: string): Promise<void> {
  if (await claudeWaits(why)) return;
  const st = await readState();
  const n = ((st.amountTries ??= {})[account] = (st.amountTries[account] ?? 0) + 1);
  await saveState(st);
  if (n >= 3) await amountsRead(ids);
}
/** Is it only that Claude can't be asked just now: its limit, or a sign-in that ran out? */
async function claudeWaits(why: string): Promise<boolean> {
  const [{ isLimitError }, { isAuthExpired }] = await Promise.all([import("./fallbackPlan"), import("./signInRules")]);
  return isLimitError(why) || isAuthExpired(why);
}
/** Rules 375, 379: new mail that looks like money is read whole: the amount and what it was for often stand far below its first lines. */
async function readMoney(a: MailAccount, imap: Imap | undefined, list: Msg[]): Promise<void> {
  for (const m of list) {
    if (!looksLikeMoney(m.subject, m.from)) continue;
    const text = await fullTextOf(a, imap, m).catch(() => ""); // then the first lines have to do
    if (text.trim()) m.money = m.unsub ? moneyText(text) : moneyText(text, SORTED_ON.person, 1150);
  }
}

/** Read again from a little earlier each time: a message can turn up a few minutes after the time it carries. */
const OVERLAP = 10 * 60_000;
/** New mail in one go, and how many goes a mailbox gets in one pass when it is behind (the next pass carries on). */
const PART = 120;
const PARTS = 2;
/** Some mailboxes keep no folder inside their Inbox, so "Inbox/News" became "News": what was asked about stays known (rule 367). */
const wantedOf = (act: PlannedAction, done: { kind: string; folder?: string }): { wanted?: string } => (done.kind === "filed" && act.folder && act.folder !== done.folder ? { wanted: act.folder } : {});
const row = (x: Omit<Activity, "id" | "at">): Activity => ({ id: crypto.randomBytes(5).toString("hex"), at: Date.now(), ...x });

interface Pass {
  o: { force?: boolean; backlogDays?: number };
  s: MailSettings;
  st: State;
  seen: Set<string>;
  /** `busy`: another pass or rule was at work, so nothing was looked at */
  out: { read: number; acted: number; asked: number; important: number; invites: number; looks: number; more: boolean; errors: string[]; busy?: true };
  ask: (part: Msg[]) => Promise<MailVerdict[]>;
  /** senders the owner left through Clean out (rule 367): that page keeps a list of its own */
  left: WasDone[];
}

/** Claude reads these emails and says what each one is. */
async function sorter(s: MailSettings): Promise<(part: Pick<Msg, "ref" | "from" | "to" | "subject" | "date" | "snippet" | "money" | "unsub">[]) => Promise<MailVerdict[]>> {
  const { claudeNoTools, extractJson } = await import("./githubReport");
  return async (part) => {
    const items: MailInput[] = part.map((m) => ({ ref: m.ref, from: m.from, to: m.to, subject: m.subject, date: m.date, snippet: m.money ?? m.snippet, hasUnsub: !!m.unsub }));
    const r = await claudeNoTools(classifyPrompt(items, s.folders), modelFor("email"));
    if (r.error) throw new Error(`Claude couldn't sort the new mail: ${r.error}`); // a limit or a sign-in, not an answer: the mail is read at the next pass
    let j: unknown = null;
    try {
      j = extractJson(r.text);
    } catch {
      /* not readable: asked again in smaller parts */
    }
    return parseVerdicts(j, part.map((m) => m.ref), s.folders);
  };
}

/** One email of the look back over the year (rule 145, lib/lookBack.ts). */
export interface MoneyMail {
  account: string;
  /** the same in any folder */
  key: string;
  at: number;
  from: string;
  subject: string;
  /** what the sorter gets of it (`moneyText`) */
  money: string;
}
/** Which of them were read before: in an earlier look back, or as a payment when they came in. */
export async function moneyKnown(): Promise<(key: string, account: string, at: number, from: string) => boolean> {
  const st = await readState();
  const keys = new Set(st.ledgerSeen ?? []);
  const paid = new Set((st.payments ?? []).map((p) => `${p.account} ${p.at} ${p.domain}`));
  return (key, account, at, from) => keys.has(key) || paid.has(`${account} ${at} ${domainOf(addressOf(from))}`);
}
/**
 * Reads what `load` brings for what was paid; nothing is moved, asked or listed. `keys`: all that count as read after it, also those that are gone by now.
 * `others`: when other mail than receipts last came, by domain. False: the mail is being read just now, nothing was done.
 * The mail agent looks each minute, in the same second as the spend agent, whether there is anything to do: that moment is waited for
 * (given up at once, the two missed each other minute after minute, and no amount was filled in).
 */
export async function noteMoney(load: () => Promise<MoneyMail[]>, keys: string[], others: Map<string, number> = new Map()): Promise<boolean> {
  const b = busy();
  for (let i = 0; (b.pass || b.rule) && i < 15; i++) await new Promise((f) => setTimeout(f, 200));
  if (b.pass || b.rule) return false;
  b.pass = true;
  b.passAt = Date.now();
  try {
    const mails = (await load()).map((x, i) => ({ ref: `m${i + 1}`, from: x.from, to: "", subject: x.subject, date: x.at, snippet: "", money: x.money, unsub: null, x }));
    const r = await sortAll(mails, await sorter(await readSettings()));
    if (r.silent) throw new Error("Claude's answer about these emails couldn't be read.");
    const st = await readState();
    for (const v of r.verdicts) {
      const { x, ...m } = mails.find((y) => y.ref === v.ref)!;
      noteSpend(st, { id: x.account }, { ...m, ref: x.key }, v);
    }
    for (const [domain, at] of others) {
      const d = ((st.domains ??= {})[domain] ??= {});
      if (!d.other || d.other < at) d.other = at;
    }
    st.ledgerSeen = [...(st.ledgerSeen ?? []), ...keys];
    await saveState(st);
    return true;
  } finally {
    b.pass = false;
  }
}

/** One pass over every mailbox. */
export async function runMail(o: Pass["o"] = {}): Promise<Pass["out"]> {
  const b = busy();
  const out: Pass["out"] = { read: 0, acted: 0, asked: 0, important: 0, invites: 0, looks: 0, more: false, errors: [] };
  if (b.pass || b.rule) return { ...out, busy: true, errors: [b.rule ? "one of your rules is being used on the inbox: try again in a minute" : "a pass is already running"] };
  b.pass = true;
  b.passAt = Date.now();
  try {
    const s = await readSettings();
    const accounts = (await readAccounts()).filter((a) => a.enabled && (a.secret || a.refresh));
    const st = await readState();
    const seen = new Set(st.seen);
    const ask = await sorter(s);
    const left = (await readClean()).done.flatMap((d): WasDone[] => (d.unsubscribed || d.link ? [{ at: d.at, account: d.account, from: d.sender, kind: d.unsubscribed ? "unsubscribed" : "unsubscribe-link", how: "owner" }] : []));
    const pass: Pass = { o, s, st, seen, out, ask, left };
    for (const a of accounts) {
      if (!o.force && a.lastRun && Date.now() - a.lastRun < s.everyMinutes * 60_000) continue;
      try {
        await readMailbox(pass, a);
      } catch (e) {
        out.errors.push(`${a.label}: ${(e as Error).message}`);
        await patchAccount(a.id, { lastRun: Date.now(), lastError: (e as Error).message.slice(0, 300), errorSince: a.errorSince ?? Date.now() });
      }
      settleOver(st);
      st.pending = onePerSender(st.pending, st.noes ?? [], [...left, ...st.activity], Date.now()); // rule 367
      await saveState(st); // after each one: a restart (every update) must not forget what was moved
    }
  } finally {
    b.pass = false;
  }
  return out;
}

async function readMailbox(p: Pass, a: MailAccount): Promise<void> {
  const { o, st } = p;
  const fine = () => ({ lastRun: Date.now(), lastError: undefined, errorSince: undefined });
  const start = a.seenUntil ?? Date.now() - 2 * 86_400_000;
  await refreshWroteTo(a, st);
  await mendNames(p, a).catch((e) => console.error("[mail] the emails without a sender wait for the next pass:", (e as Error).message));
  await dropGone(p, a).catch(() => {}); // tidying the lists must not keep the mail from being read
  await lookAgain(p, a).catch((e) => console.error("[mail] the second look waits for the next pass:", (e as Error).message));
  if (o.backlogDays) {
    const r = await readPart(p, a, Date.now() - o.backlogDays * 86_400_000);
    if (r.more) p.out.more = true;
    return patchAccount(a.id, { ...fine(), seenUntil: a.seenUntil ?? start });
  }
  let until = start;
  let more = true;
  for (let i = 0; more && i < PARTS; i++) {
    ({ until, more } = await readPart(p, a, until));
    await saveState(st);
    await patchAccount(a.id, { ...fine(), seenUntil: until, behind: more || undefined });
  }
  if (more) p.out.more = true;
}

/**
 * Reads and handles one part of a mailbox's mail. New mail oldest first, so after days away nothing is passed over: what
 * isn't reached is still ahead of `until`. Sorting past days: the newest that weren't sorted yet.
 */
async function readPart(p: Pass, a: MailAccount, since: number): Promise<{ until: number; more: boolean }> {
  const { o, s, st, seen, out } = p;
  const isNew = !o.backlogDays;
  const conn = await readNew(a, {
    since: isNew ? since - OVERLAP : since,
    max: isNew ? PART : 400,
    text: needsText(s.rules),
    sort: true,
    oldest: isNew,
    skip: (ref: string) => seen.has(ref),
  });
  const take = (m: Msg) => {
    seen.add(m.ref);
    st.seen.push(m.ref);
  };
  try {
    const keep = new Set(st.keep ?? []);
    for (const m of conn.msgs) {
      if (!m.messageId) continue;
      // it was moved, and is in the inbox again: the owner dragged it back. That says the same as Put back (rule 151).
      // (Older than the move, or it is a new email from a sender that repeats its Message-IDs.)
      const was = st.activity.find((x) => x.messageId === m.messageId && x.account === a.id && (x.kind === "filed" || x.kind === "trashed") && !x.undone && m.date <= x.at);
      if (was) {
        was.undone = Date.now();
        keep.add(m.messageId);
        st.keep = [...(st.keep ?? []).filter((k) => k !== m.messageId), m.messageId].slice(-2000);
        st.activity.unshift(row({ account: a.id, ref: m.ref, from: m.from, subject: m.subject, kind: "restored", folder: "Inbox", detail: "you moved it back yourself: it stays there", how: "owner" }));
      }
      if (keep.has(m.messageId)) take(m); // never classified or moved again
    }
    let fresh = conn.msgs.filter((m) => !seen.has(m.ref));
    out.read += fresh.length;
    // rule 330: one email without a sender and a subject stays where it is, and is listed
    for (const m of fresh.filter(nameless)) {
      take(m);
      if (Date.now() - m.date < LOOK_FRESH) await noteLook(p, a, conn.imap, m, "unsorted", "Its sender and subject couldn't be read, so it stayed where it is.");
    }
    fresh = fresh.filter((m) => !seen.has(m.ref));
    // meeting invites (2026-12-20): listed and told, left in the inbox, never classified or moved
    for (const m of fresh) {
      if (!ofCalendar(m)) continue;
      if (await noteInvite(st, a, conn.imap, m, !isNew).catch(() => false)) {
        take(m);
        out.invites++;
      }
    }
    fresh = fresh.filter((m) => !seen.has(m.ref));
    // rule 191: an app's failure alert becomes an incident and stays in the inbox, never classified or moved
    if (isNew) {
      const inc = await import("./incidents");
      for (const m of fresh) if (await inc.takeMailAlert({ account: a.id, ref: m.ref, from: m.from, subject: m.subject, snippet: m.snippet.slice(0, a.provider === "microsoft" ? 255 : 1200), date: m.date }, () => fullTextOf(a, conn.imap, m)).catch(() => false)) take(m);
      fresh = fresh.filter((m) => !seen.has(m.ref));
    }
    await readMoney(a, conn.imap, fresh);
    for (let i = 0; i < fresh.length; i += 20) {
      const batch = fresh.slice(i, i + 20);
      const r = await sortAll(batch, p.ask);
      for (const v of r.verdicts) {
        const m = batch.find((x) => x.ref === v.ref)!;
        take(m);
        noteSpend(st, a, m, v);
        await handle(p, a, conn.imap, m, heardOver(v, m));
      }
      // no answer at all: Claude, not the mail. It is tried at the next passes, and given up on after the third.
      const tries = (st.tries ??= {});
      const given = r.silent ? r.left.filter((m) => (tries[m.ref] = (tries[m.ref] ?? 0) + 1) >= 3) : r.left;
      for (const m of given) {
        take(m);
        await handleUnsorted(p, a, conn.imap, m);
      }
      for (const m of batch) if (seen.has(m.ref)) delete tries[m.ref];
      await saveState(st);
      if (given.length < r.left.length) throw new Error("Claude's answer about the new mail couldn't be read; it is asked again at the next pass.");
    }
    const newest = Math.min(Date.now(), Math.max(since, ...conn.msgs.map((m) => m.date)));
    // an IMAP server lists by day, not by time: until the last part is read it stays where it was, and `seen` does the rest
    return { until: conn.more && a.provider !== "microsoft" ? since : newest, more: conn.more };
  } finally {
    await conn.close().catch(() => {});
  }
}

/** What happens with one sorted message: lists and alerts, then the owner's rule, then what stays, then the policy. */
async function handle(p: Pass, a: MailAccount, imap: Imap | undefined, m: Msg, v: MailVerdict): Promise<void> {
  const { o, s, st, out } = p;
  const known = knownSender(m.from, { wroteTo: st.wroteTo?.[a.id]?.addrs ?? null, own: [a.address], protectedSenders: s.protectedSenders });
  noteFollowUp(st, a, m, v, !known);
  // rule 334: which earlier email it settles is looked up when the whole mailbox has been read (settleOver)
  if (v.over || (v.paid?.amount && !v.paid.back)) (st.overs ??= []).unshift({ id: `o-${crypto.randomBytes(4).toString("hex")}`, at: m.date, account: a.id, from: m.from, subject: m.subject.slice(0, 200), messageId: m.messageId, says: cutWords(v.summary, 160), ...(v.over ? {} : { amount: v.paid!.amount }), ...(o.backlogDays ? { toldAt: 0 } : {}) });
  const vip = isVip(m.from, s.vips);
  const alert = alertFor(v, { vip, known, protectedSender: isProtected(m.from, s.protectedSenders), tellFailed: isVip(m.from, s.tellFailed) });
  // rule 243: the owner's own rule for it, the first that fits
  const rule = firstRule(s.rules, ruleMail(a, m));
  if (alert.alert || rule?.tell) {
    const own = !alert.alert ? { rule: rule!.id } : {};
    if (!alert.alert) alert.why = `your rule: ${ruleLabel(rule!)}`;
    (st.important ??= []).unshift({ id: `i-${crypto.randomBytes(4).toString("hex")}`, at: m.date, account: a.id, ref: m.ref, from: m.from, subject: keptSubject(m.from, m.subject), why: cutWords(alert.why, 200), ...own, ...(v.summary && v.summary !== alert.why ? { says: cutWords(v.summary, 160) } : {}), ...(vip ? { vip: true } : {}), status: "open", heard: true, messageId: m.messageId, ...(await siteOf(a, imap, m, !!rule?.tell || isVip(m.from, s.tellFailed))), ...(o.backlogDays ? { toldAt: 0 } : {}) });
    out.important++;
  }
  // what the owner set comes first, on a mailbox on trial too: it goes where the rule says and is never asked about
  if (rule) {
    if (await doRule(st, s, a, imap, m, rule, { security: v.kind === "security" || looksSecurity(m.subject), important: alert.alert && v.important === true, kindFolder: v.folder || s.folders.promo })) out.acted++;
    return;
  }
  // without a rule, important mail stays in the inbox, whatever its kind: nothing below moves it
  if (alert.alert) return;
  // rule 244: nor does a notice that something broke, or an important one from a stranger. Listed, not rung about.
  const look = lookFor(v, { alert: false, at: m.date });
  if (look) {
    if (look.list) await noteLook(p, a, imap, m, look.kind, look.why);
    return;
  }
  for (const act of planFor(v, s.policy, { protectedSender: isProtected(m.from, s.protectedSenders), hasUnsub: !!m.unsub })) {
    // rule 367: an answer holds. Not asked again (nor done again) after a No or a fresh unsubscribe…
    if (act.kind === "unsubscribe") {
      const may = unsubAsk({ account: a.id, from: m.from, date: m.date }, st.noes ?? [], [...p.left, ...st.activity], Date.now());
      if (!may.ask) continue;
      if (may.after) act.why = `still writes, ${may.after} days after you unsubscribed`;
    }
    // …and what got a Yes every time is done, where the owner lets it file by itself
    const before = act.kind === "file" && act.mode === "ask" && !a.trial && s.policy.file === "auto" && saidYesBefore({ account: a.id, from: m.from, folder: act.folder }, st.noes ?? [], st.activity, Date.now());
    if ((act.mode === "ask" && !before) || a.trial) {
      st.pending.unshift({ id: `p-${crypto.randomBytes(4).toString("hex")}`, at: Date.now(), date: m.date, account: a.id, ref: m.ref, from: m.from, subject: m.subject, action: act, unsub: m.unsub, messageId: m.messageId, ...(act.mode !== "ask" ? { trial: true } : {}) });
      out.asked++;
      continue;
    }
    try {
      const done = await doAction(a, imap, m, act);
      st.activity.unshift(row({ account: a.id, ref: m.ref, from: m.from, subject: m.subject, kind: done.kind, folder: done.folder, ...wantedOf(act, done), detail: before ? SAID_BEFORE : done.detail, how: "auto", where: done.where, messageId: m.messageId }));
      out.acted++;
      if (act.kind === "trash" || act.kind === "file") break; // the message has left the inbox
    } catch (e) {
      if (isGone(e)) break; // the owner was quicker
      st.activity.unshift(row({ account: a.id, ref: m.ref, from: m.from, subject: m.subject, kind: "failed", detail: `${act.kind}: ${(e as Error).message}`.slice(0, 300), how: "auto" }));
    }
  }
}

/** An invitation, an answer to one, a cancellation: the calendar's, not the sorter's. */
const ofCalendar = (m: Msg): boolean => !!m.calendarHint || (m.graphType ?? "").startsWith("#microsoft.graph.eventMessage");

/** Rule 376: the second look: how many days back, the most emails (fewer when Microsoft can't hand out that many), how often it is tried, and the time between. */
const AGAIN = { days: 7, most: [150, 60, 25], tries: 6, wait: 3_600_000 };
/**
 * Rule 376: until 2 January 2027 mail in Outlook was sorted on its first 255 characters, so what stood below them was missed. Once per mailbox,
 * what came in the week before and still lies unread in the inbox is read again, whole: what somebody asks, what is due, what failed. It is
 * listed like new mail, but rings nobody, and nothing is moved. Left out: newsletters, the calendar's own, what one of the owner's rules
 * takes, and what is on a list or in an incident already.
 */
async function lookAgain(p: Pass, a: MailAccount): Promise<void> {
  const { st, s, seen } = p;
  if (a.provider !== "microsoft") return;
  const again = (st.again ??= {});
  const way = (again[a.id] ??= {});
  if (way.over || (way.next ?? 0) > Date.now()) return;
  const end = () => void (again[a.id] = { over: true });
  if (!a.seenUntil) return end(); // connected just now: all of it is read whole the first time
  const tries = way.tries ?? 0;
  const done = new Set(way.done);
  const through = (list: Msg[]) => {
    for (const m of list) done.add(m.ref);
    way.done = [...done];
  };
  let bad = undefined as Error | undefined; // what Claude had to say instead of an answer
  try {
    // `text`: the emails themselves or nothing; the previews, good enough for new mail on a bad day, were read already
    const conn = await readNew(a, { since: Date.now() - AGAIN.days * 86_400_000, max: AGAIN.most[Math.min(tries, AGAIN.most.length - 1)], text: true, skip: (ref) => !seen.has(ref) || done.has(ref) });
    const key = (x: { messageId?: string; from: string; subject: string }) => x.messageId || `${addressOf(x.from)} ${x.subject}`;
    const listed = new Set([...(st.important ?? []), ...(st.looks ?? []), ...st.pending, ...st.followups, ...(st.invites ?? [])].filter((x) => x.account === a.id).map(key));
    const incidents = await (await import("./incidents")).mailsOfIncidents();
    const list = conn.msgs.filter((m) => m.unread && !m.unsub && !ofCalendar(m) && !incidents.has(m.ref) && !listed.has(key(m)) && !(m.messageId && st.keep?.includes(m.messageId)) && !firstRule(s.rules, ruleMail(a, m)));
    const size = Math.ceil(20 / 2 ** tries); // one email Claude can't take must not keep the others from being looked at
    let before = false;
    for (let i = 0; i < list.length; i += size) {
      const batch = list.slice(i, i + size);
      const r = await sortAll(batch, p.ask).catch((e: Error) => e);
      if (r instanceof Error || r.silent) {
        bad = r instanceof Error ? r : new Error("Claude's answer couldn't be read");
        if (before || (await claudeWaits(bad.message))) throw bad; // two in a row: it isn't the emails
        before = true;
        continue;
      }
      before = false;
      for (const said of r.verdicts) {
        const m = batch.find((x) => x.ref === said.ref)!;
        const v = heardOver(said, m);
        const known = knownSender(m.from, { wroteTo: st.wroteTo?.[a.id]?.addrs ?? null, own: [a.address], protectedSenders: s.protectedSenders });
        noteFollowUp(st, a, m, { ...v, paid: undefined }, !known);
        const vip = isVip(m.from, s.vips);
        const alert = alertFor(v, { vip, known, protectedSender: isProtected(m.from, s.protectedSenders), tellFailed: isVip(m.from, s.tellFailed) });
        const look = lookFor(v, { alert: alert.alert, at: m.date });
        if (alert.alert) {
          (st.important ??= []).unshift({ id: `i-${crypto.randomBytes(4).toString("hex")}`, at: m.date, account: a.id, ref: m.ref, from: m.from, subject: keptSubject(m.from, m.subject), why: cutWords(alert.why, 200), ...(v.summary && v.summary !== alert.why ? { says: cutWords(v.summary, 160) } : {}), ...(vip ? { vip: true } : {}), status: "open", heard: true, messageId: m.messageId, toldAt: 0, ...(await siteOf(a, undefined, m, isVip(m.from, s.tellFailed))) });
          p.out.important++;
        } else if (look?.list) await noteLook(p, a, undefined, m, look.kind, look.why);
      }
      through(batch);
      await saveState(st);
    }
    if (bad) throw bad;
    through(conn.msgs);
    if (!conn.more || done.size >= AGAIN.most[0]) end(); // fewer at once: the rest at the next pass
  } catch (e) {
    // no try: Claude's limit, no network, a sign-in that ran out, "too many requests". Tried again in an hour, with what is left
    const { name, graphStatus } = e as Error & { graphStatus?: number };
    const failed = bad ? !(await claudeWaits(bad.message)) : (graphStatus ?? 0) >= 500 || name === "TimeoutError";
    way.next = Date.now() + AGAIN.wait;
    if (failed && (way.tries = tries + 1) >= AGAIN.tries) end();
    throw e;
  }
}

/** A message Claude gave no answer for: the owner's rules still count (they need no model), else it stays and is listed. */
async function handleUnsorted(p: Pass, a: MailAccount, imap: Imap | undefined, m: Msg): Promise<void> {
  const rule = firstRule(p.s.rules, ruleMail(a, m));
  if (!rule) {
    if (Date.now() - m.date < LOOK_FRESH) await noteLook(p, a, imap, m, "unsorted", "");
    return;
  }
  if (rule.tell) {
    (p.st.important ??= []).unshift({ id: `i-${crypto.randomBytes(4).toString("hex")}`, at: m.date, account: a.id, ref: m.ref, from: m.from, subject: keptSubject(m.from, m.subject), why: `your rule: ${ruleLabel(rule)}`.slice(0, 200), rule: rule.id, status: "open", messageId: m.messageId, ...(await siteOf(a, imap, m, true)), ...(p.o.backlogDays ? { toldAt: 0 } : {}) });
    p.out.important++;
  }
  if (await doRule(p.st, p.s, a, imap, m, rule, { security: looksSecurity(m.subject), kindFolder: p.s.folders.promo })) p.out.acted++;
}

async function noteLook(p: Pass, a: MailAccount, imap: Imap | undefined, m: Msg, kind: LookKind, why: string): Promise<void> {
  (p.st.looks ??= []).unshift({ id: `l-${crypto.randomBytes(4).toString("hex")}`, at: m.date, account: a.id, ref: m.ref, messageId: m.messageId, from: m.from, subject: keptSubject(m.from, m.subject), kind, why: cutWords(why, 200), status: "open", ...(await siteOf(a, imap, m, false)) });
  p.out.looks++;
}

/**
 * Rule 355: the website an alert is about, when it comes from a monitoring service or a sender the owner wants to hear
 * of. Such an alert is read whole, once: "Checked URL: …" stands below the few KB that the sorter gets.
 */
async function siteOf(a: MailAccount, imap: Imap | undefined, m: Msg, wanted: boolean): Promise<{ about?: SiteAsked }> {
  if (!(wanted || fromMonitor(m.from)) || !alertKind({ subject: m.subject, text: m.snippet })) return {};
  const text = await fullTextOf(a, imap, m).catch(() => "");
  const about = siteIn({ subject: m.subject, text: text || m.snippet, from: m.from, whole: !!text && !!(imap || a.provider === "microsoft") });
  return about ? { about } : {};
}

/**
 * Rule 334: what a later email says is over leaves the lists: "it works again" settles the alert about the same matter,
 * a receipt the notice that this payment had failed. The email that says so needs nothing from the owner either. Done
 * after a whole mailbox was read, so it doesn't matter which of the two was handled first. Returns how many it settled.
 */
function settleOver(st: State): number {
  let n = 0;
  // rule 354: what an earlier version listed as an alarm although it says that it is over; it rang then, so nothing is told now
  for (const x of st.important ?? [])
    if (looksOver(x) && !(st.overs ?? []).some((o) => sameMail(o, x))) (st.overs ??= []).unshift({ id: `o-${crypto.randomBytes(4).toString("hex")}`, at: x.at, account: x.account, from: x.from, subject: x.subject, messageId: x.messageId, says: x.says!, ...(x.toldAt === undefined ? {} : { toldAt: 0 }) });
  const over = settled([...(st.important ?? []), ...(st.looks ?? [])], st.overs ?? []);
  for (const { x, by } of over) {
    Object.assign(x, { status: "over", over: { at: by.at, seen: Date.now(), says: by.says, by: by.id } satisfies Solved });
    n++;
    const own = by.amount || by.looked ? undefined : (st.important ?? []).find((y) => y.status === "open" && !y.kept && sameMail(y, by));
    if (own) own.status = "done";
    if (wantsAllClear(x) || (own && own.toldAt === undefined)) by.was ??= { subject: x.subject, from: x.from, at: x.at };
  }
  // rule 354: and one that settled nothing, because the owner had put the alarm away already, is no alarm of its own
  for (const x of [...(st.important ?? [])].sort((a, b) => a.at - b.at)) {
    const by = ownAllClear(x, st.overs ?? []);
    if (!by) continue;
    const alarm = alarmOf(by, [...(st.important ?? []), ...(st.looks ?? [])], st.overs ?? []);
    Object.assign(x, { status: "over", over: { at: x.at, seen: Date.now(), says: by.says, by: by.id, ...(alarm ? { since: alarm.at } : {}) } satisfies Solved });
    n++;
    if (x.toldAt === undefined && !saidOver(by, alarm?.at ?? x.at - TOGETHER, st.overs ?? [])) by.was ??= alarm ? { subject: alarm.subject, from: alarm.from, at: alarm.at } : { subject: x.subject, from: x.from, at: x.at };
  }
  return n;
}

/** The all-clear goes to who was alarmed, or asked to hear of every one of these (a VIP, a rule of the owner's). */
function wantsAllClear(x: Important | Look): boolean {
  if (!x.id.startsWith("i-")) return false; // what may need a look never rang
  const i = x as Important;
  return !!i.toldAt || (i.toldAt === undefined && (!!i.vip || byRule(i.why)));
}

/**
 * Rule 338: a failed build that has passed since leaves the lists too. GitHub writes when a build fails and never when
 * the next one passes, so GitHub itself is asked (lib/buildNotices.ts). The state is read again after the answer: the
 * owner may have pressed Done meanwhile.
 */
export async function settleBuilds(): Promise<number> {
  if (busy().pass || !(await import("./modules")).moduleOn("github")) return 0;
  const notices = (st: State) => [...(st.important ?? []), ...(st.looks ?? [])].filter((x) => x.status === "open" && !x.kept && buildNotice(x.from, x.subject));
  const open = notices(await readState());
  if (!open.length) return 0;
  const says = await (await import("./buildNotices")).askBuilds(open);
  if (!says.size || busy().pass) return 0;
  const st = await readState();
  let over = 0;
  for (const x of notices(st)) {
    const a = says.get(x.id);
    if (!a) continue;
    if (!a.over) {
      x.build = { at: Date.now(), url: a.url };
      continue;
    }
    over++;
    Object.assign(x, { status: "over", build: undefined, over: { at: a.at, seen: Date.now(), says: a.says, by: "github", url: a.url } satisfies Solved });
    // no subject: this mark is only there for the all-clear, it settles nothing else
    if (wantsAllClear(x)) (st.overs ??= []).unshift({ id: `o-${crypto.randomBytes(4).toString("hex")}`, at: a.at, account: x.account, from: x.from, subject: "", says: a.says, was: { subject: x.subject, from: x.from, at: x.at } });
  }
  await saveState(st);
  return over;
}

/** What is open and about a website; one listed by an earlier version says so in its subject: not the whole email, so nothing ends by it. */
const aboutSite = (x: Important | Look): SiteAsked | null => x.about ?? (fromMonitor(x.from) || (x.id.startsWith("i-") && byRule(x.why)) ? siteIn({ subject: x.subject, from: x.from }) : null);

/**
 * Rule 355: an alert that a website is down is looked at before it rings, and for as long as it is open: does the site
 * answer now? Twice in a row, and the alert is over, whether the service's own all-clear comes or not. One look is for
 * every open alert about that website. The state is read again after the looking, as in settleBuilds.
 */
export async function settleSites(): Promise<number> {
  if (busy().pass) return 0;
  const key = (s: SiteAsked) => `${s.kind} ${s.host}`;
  const open = (st: State) => [...(st.important ?? []), ...(st.looks ?? [])].flatMap((x) => ((about) => (about ? [{ x, about }] : []))(x.status === "open" ? aboutSite(x) : null));
  const sites = new Map(open(await readState()).filter(({ x, about }) => lookDue(x, Date.now(), about.kind)).map(({ about }) => [key(about), about]));
  if (!sites.size) return 0;
  const { lookAtSite } = await import("./siteLook");
  const found = new Map(await Promise.all([...sites].slice(0, 8).map(async ([k, s]) => [k, await lookAtSite(s).catch(() => null)] as const)));
  if (busy().pass) return 0;
  const st = await readState(), now = Date.now();
  let over = 0, changed = false;
  const told = new Set<string>();
  const all = open(st);
  /** what was known of a website before this look, for an alert that came since: a look from before it says nothing about it */
  const known = new Map<string, SiteLook>();
  for (const { x, about } of all) if (x.site && x.site.at > (known.get(key(about))?.at ?? 0)) known.set(key(about), x.site);
  for (const { x, about } of all) {
    const k = key(about), f = found.get(k);
    if (f === undefined) continue; // not asked this time
    changed = true;
    if (!f) {
      x.tried = now; // nothing found out: not asked again at once
      continue;
    }
    delete x.tried;
    const before = known.get(k);
    x.site = afterLook(x.site ?? (before && before.at >= x.at ? before : undefined), about, f, now);
    if (x.kept || !isBack(x.site)) continue;
    over++;
    const w = backWords(x.site), wants = wantsAllClear(x);
    Object.assign(x, { status: "over", over: { at: x.site.ok!, seen: now, says: w.says, by: "look" } satisfies Solved });
    // heard within the hour, and this one never rang: the same news
    if (!wants || (!(x as Important).toldAt && (st.overs ?? []).some((o) => o.looked === w.title && now - (o.toldAt || o.at) < 3_600_000))) continue;
    // one website is one message; an outage of days ago is none
    const say = !told.has(key(about)) && now - x.at < 86_400_000;
    if (say) told.add(key(about));
    (st.overs ??= []).unshift({ id: `o-${crypto.randomBytes(4).toString("hex")}`, at: x.site.ok!, account: x.account, from: x.from, subject: x.subject, says: w.says, looked: w.title, was: { subject: x.subject, from: x.from, at: x.at }, ...(say ? {} : { toldAt: 0 }) });
  }
  if (changed) await saveState(st);
  return over;
}

/**
 * Rule 330: emails that were sorted while their sender couldn't be read (every Gmail one, until 31 December 2026). Once
 * per mailbox: what is listed gets its sender and subject back, wherever the email lies now, and what is still in the
 * inbox goes past everything that needs a sender: the owner's own rules, VIPs, meeting invites. Nothing rings, Claude
 * isn't asked again, and what the owner had moved stays where it is: if one of their rules wanted it elsewhere, its row
 * says so.
 */
async function mendNames(p: Pass, a: MailAccount): Promise<void> {
  const { st, s } = p;
  if (a.provider === "microsoft") return;
  const mends = (st.mends ??= {});
  if (!mends[a.id]) {
    if (!unreadable(rowsOf(st, a.id))) return;
    mends[a.id] = { at: Date.now(), tries: 0, refs: st.seen.filter((r) => r.startsWith(`${a.id}:`)).slice(-1000), named: 0, ruled: 0, found: 0 };
  }
  const job = mends[a.id];
  if (job.done || job.tries >= 5) return;
  job.tries++;
  const text = needsText(s.rules);
  const imap = await imapFor(a);
  try {
    const read = async (folder: string, uids: number[]) => {
      await imap.select(folder);
      const out: ImapMessage[] = [];
      for (let i = 0; i < uids.length; i += 50) out.push(...(await imap.fetch(folder, uids.slice(i, i + 50), text)));
      if (unreadable(out)) throw new Error("they still come without a sender");
      return out.map((m) => msgOf(a, m)).filter((m) => !nameless(m));
    };
    const mail = new Map<string, Msg>(); // by the ref each was listed under
    const moved = st.activity.filter((x) => x.account === a.id && nameless(x) && x.where?.folder && x.where.uid);
    for (const folder of new Set(moved.map((x) => x.where!.folder!))) {
      const there = moved.filter((x) => x.where!.folder === folder);
      const got = new Map((await read(folder, [...new Set(there.map((x) => x.where!.uid!))]).catch((): Msg[] => [])).map((m) => [Number(m.id), m])); // a folder the owner deleted
      for (const x of there) {
        const m = got.get(x.where!.uid!);
        if (!m) continue;
        mail.set(x.ref, m);
        if (x.undone || (x.kind !== "filed" && x.kind !== "trashed")) continue;
        const rule = firstRule(s.rules, ruleMail(a, m));
        const never = isProtected(m.from, s.protectedSenders);
        const does = rule && ruleOutcome(rule, { protectedSender: never, vip: isVip(m.from, s.vips), security: looksSecurity(m.subject) });
        const name = rule ? `Your rule “${ruleLabel(rule).slice(0, 160)}”` : "";
        if (never) x.ought = "Its sender is on your Never touch list.";
        else if (!rule || !does || does.kept) continue;
        else if (does.action === "leave") x.ought = `${name} leaves it in the inbox.`;
        else if (does.action === "trash" && x.kind !== "trashed") Object.assign(x, { ought: `${name} moves it to Trash.`, oughtTo: TRASH });
        else if (does.action === "file" && rule.folder && !imapPlaces(a.provider, rule.folder).includes(x.where!.folder!)) Object.assign(x, { ought: `${name} files it in ${rule.folder}.`, oughtTo: rule.folder });
      }
    }
    const here = await read("INBOX", (job.refs ?? []).map((r) => Number(mailId(r))).filter((n) => Number.isInteger(n) && n > 0));
    for (const m of here) mail.set(m.ref, m);
    const wrote = st.wroteTo?.[a.id]?.addrs ?? null;
    job.named += giveNames(st, a.id, mail, (from) => knownSender(from, { wroteTo: wrote, own: [a.address], protectedSenders: s.protectedSenders }));
    await saveState(st);
    const keep = new Set(st.keep ?? []);
    for (const m of here) {
      if (m.messageId && keep.has(m.messageId)) continue;
      if (m.calendarHint && !(st.invites ?? []).some((x) => x.account === a.id && x.ref === m.ref) && (await noteInvite(st, a, imap, m, true).catch(() => false))) {
        job.found++;
        continue;
      }
      const rule = firstRule(s.rules, ruleMail(a, m));
      const vip = isVip(m.from, s.vips);
      if ((vip || rule?.tell) && !(st.important ?? []).some((x) => x.ref === m.ref)) {
        (st.important ??= []).unshift({ id: `i-${crypto.randomBytes(4).toString("hex")}`, at: m.date, account: a.id, ref: m.ref, from: m.from, subject: keptSubject(m.from, m.subject), why: vip ? "from someone on your Always important list" : `your rule: ${ruleLabel(rule!)}`.slice(0, 200), ...(vip ? { vip: true } : { rule: rule!.id }), status: "open", messageId: m.messageId, toldAt: 0 });
        job.found++;
      }
      if (rule && (await doRule(st, s, a, imap, m, rule, { security: looksSecurity(m.subject), important: (st.important ?? []).some((x) => x.ref === m.ref && x.status === "open" && !x.why.startsWith("your rule: ")), kindFolder: s.folders.promo }))) {
        job.ruled++;
        await saveState(st); // moved: a restart must not forget where
      }
    }
    job.done = Date.now();
    delete job.refs;
  } finally {
    await imap.close().catch(() => {});
  }
}

/**
 * Questions and "may need a look" about mail the owner has moved or deleted meanwhile answer themselves: they leave the
 * lists. One that was moved out and back has a new id: it is followed.
 */
async function dropGone(p: Pass, a: MailAccount): Promise<void> {
  const { st, seen } = p;
  const list = [...st.pending.filter((q) => q.account === a.id && q.action.kind !== "unsubscribe").map((x) => ({ x, date: x.date ?? x.at - 95 * 86_400_000 })), ...(st.looks ?? []).filter((l) => l.account === a.id && l.status === "open").map((x) => ({ x, date: x.at }))];
  if (!list.length) return;
  const now = new Map<string, string>(); // the ref a message has now
  const unsure = new Set<string>();
  if (a.provider === "microsoft") {
    const token = await graphToken(a);
    const ids = await inboxIds(token, Math.min(...list.map((y) => y.date)) - 60_000);
    if (!ids) return;
    let look = 40;
    for (const { x } of list) {
      if (ids.has(mailId(x.ref))) now.set(x.ref, x.ref);
      else if (now.has(x.ref) || !x.messageId) continue;
      else if (look-- <= 0) unsure.add(x.ref);
      else {
        const id = await inInbox(token, { id: mailId(x.ref), messageId: x.messageId });
        if (id) now.set(x.ref, `${a.id}:${id}`);
      }
    }
  } else {
    const imap = await imapFor(a);
    try {
      await imap.select("INBOX");
      const r = await stillHere(imap, list.map(({ x }) => ({ id: mailId(x.ref), messageId: x.messageId })));
      for (const { x } of list) {
        const uid = r.at.get(mailId(x.ref));
        if (uid) now.set(x.ref, `${a.id}:${uid}`);
        else if (r.unsure.has(mailId(x.ref))) unsure.add(x.ref);
      }
    } finally {
      await imap.close().catch(() => {});
    }
  }
  const mine = new Set(list.map(({ x }) => x.ref));
  st.pending = st.pending.filter((q) => !mine.has(q.ref) || q.action.kind === "unsubscribe" || now.has(q.ref) || unsure.has(q.ref));
  for (const l of st.looks ?? []) if (mine.has(l.ref) && l.status === "open" && !now.has(l.ref) && !unsure.has(l.ref)) l.status = "gone";
  for (const x of [...st.pending, ...(st.looks ?? [])]) {
    const to = now.get(x.ref);
    if (to && to !== x.ref) {
      x.ref = to;
      st.seen.push(to);
      seen.add(to); // or this same pass reads it as new mail and asks again
    }
  }
}

// ─── the owner's rules (rule 243) ───

const ruleMail = (a: MailAccount, m: Msg): RuleMail => ({ account: a.id, from: m.from, to: m.rcpt || m.to, subject: m.subject, text: m.text ?? m.snippet });

/** Does what a rule says with one message, and lists it under What it did. True when something was done to it. */
async function doRule(st: State, s: MailSettings, a: MailAccount, imap: Imap | undefined, m: Msg, r: MailRule, o: { security?: boolean; important?: boolean; kindFolder?: string }): Promise<boolean> {
  const protectedSender = isProtected(m.from, s.protectedSenders);
  const out = ruleOutcome(r, { protectedSender, vip: isVip(m.from, s.vips), security: o.security, important: o.important });
  const did = (x: Pick<Activity, "kind"> & Partial<Activity>) => st.activity.unshift(row({ account: a.id, ref: m.ref, from: m.from, subject: m.subject, how: "rule", messageId: m.messageId, ...x }));
  const name = `your rule: ${ruleLabel(r)}`;
  if (out.kept) {
    did({ kind: "kept", detail: `${name}, but ${out.kept}` });
    return false;
  }
  try {
    if (r.read && !protectedSender) {
      if (a.provider === "microsoft") await markRead(await graphToken(a), m.id);
      else await imap!.markSeen([Number(m.id)]);
    }
    const folder = r.folder || o.kindFolder;
    const act: PlannedAction | null = out.action === "trash" ? { ref: m.ref, kind: "trash", mode: "auto", why: name } : out.action === "file" && folder ? { ref: m.ref, kind: "file", folder, mode: "auto", why: name } : null;
    // whatever was still being asked about this email is settled by the rule
    st.pending = st.pending.filter((p) => p.ref !== m.ref);
    if (!act) {
      if (r.read && !protectedSender) did({ kind: "read", detail: name });
      return !!r.read && !protectedSender;
    }
    const done = await doAction(a, imap, m, act);
    did({ kind: done.kind, folder: done.folder, detail: name, where: done.where });
    return true;
  } catch (e) {
    if (isGone(e) || (e as { graphStatus?: number }).graphStatus === 404) return false; // the owner moved or deleted it first
    did({ kind: "failed", detail: `${name}: ${(e as Error).message}`.slice(0, 300) });
    return false;
  }
}

/** The mailboxes a rule covers, or why there is none to look in. */
async function ruleMailboxes(r: Pick<MailRule, "accounts">): Promise<MailAccount[]> {
  const all = (await readAccounts()).filter((a) => a.enabled && (a.secret || a.refresh));
  const list = r.accounts?.length ? all.filter((a) => r.accounts!.includes(a.id)) : all;
  if (!list.length) throw Object.assign(new Error(r.accounts?.length ? "That mailbox isn't connected, or it is paused." : "No mailbox is connected yet: add one under Mailboxes & settings."), { status: 400 });
  return list;
}
const RULE_READ = 300;
const cleanRuleDays = (d: unknown) => (typeof d === "number" && Number.isFinite(d) ? Math.max(1, Math.min(90, Math.round(d))) : 30);

export interface RuleTry {
  days: number;
  scanned: number;
  /** a mailbox had more mail than was read: the newest were looked at */
  partial: boolean;
  matched: number;
  /** how many it would act on (not taken by a rule above it, not kept in the inbox) */
  takes: number;
  items: { at: number; account: string; from: string; subject: string; takenBy?: string; kept?: string }[];
  /** mail the agent already filed or trashed that fits; null when that can't be told (its text and recipients aren't kept) */
  filed: { count: number; items: { at: number; from: string; subject: string; folder?: string }[] } | null;
  errors: string[];
}
/** Which mail a rule would take, from the inbox as it is now. Nothing is changed, and no model is asked. */
export async function tryRule(input: unknown, days?: number): Promise<RuleTry> {
  const c = cleanRule({ ...(input && typeof input === "object" ? input : {}), on: true });
  if (!c.rule) throw Object.assign(new Error(c.error), { status: 400 });
  const rule = c.rule;
  const s = await readSettings();
  const st = await readState();
  const at = rule.id ? s.rules.findIndex((r) => r.id === rule.id) : -1;
  const above = at > 0 ? s.rules.slice(0, at) : [];
  const d = cleanRuleDays(days);
  const since = Date.now() - d * 86_400_000;
  const out: RuleTry = { days: d, scanned: 0, partial: false, matched: 0, takes: 0, items: [], filed: null, errors: [] };
  for (const a of await ruleMailboxes(rule)) {
    let conn: Awaited<ReturnType<typeof readNew>> | null = null;
    try {
      conn = await readNew(a, { since, max: RULE_READ, text: needsText([...above, rule]) });
      const msgs = conn.msgs.filter((m) => m.date >= since);
      out.scanned += msgs.length;
      if (conn.more) out.partial = true;
      for (const m of msgs) {
        const mail = ruleMail(a, m);
        if (!ruleMatches(rule, mail)) continue;
        out.matched++;
        const first = firstRule(above, mail);
        const kept = first ? undefined : keptBack(st, m) ?? ruleOutcome(rule, outcomeOf(st, s, m)).kept;
        if (!first && !kept) out.takes++;
        out.items.push({ at: m.date, account: a.id, from: m.from, subject: m.subject.slice(0, 200), ...(first ? { takenBy: ruleLabel(first) } : {}), ...(kept ? { kept } : {}) });
      }
    } catch (e) {
      out.errors.push(clip(`${a.label}: ${(e as Error).message}`, 400));
    } finally {
      await conn?.close().catch(() => {});
    }
  }
  out.items = out.items.sort((x, y) => y.at - x.at).slice(0, 100);
  if (!rule.to && !rule.words && !rule.not) {
    const hits = st.activity.filter((x) => (x.kind === "filed" || x.kind === "trashed") && !x.undone && x.at >= since && ruleMatches(rule, { account: x.account, from: x.from, to: "", subject: x.subject, text: "" }));
    out.filed = { count: hits.length, items: hits.slice(0, 20).map((x) => ({ at: x.at, from: x.from, subject: x.subject.slice(0, 200), folder: x.folder })) };
  }
  return out;
}
/** What is known, without asking a model, about a message already in the inbox. */
const outcomeOf = (st: State, s: MailSettings, m: Msg) => ({ protectedSender: isProtected(m.from, s.protectedSenders), vip: isVip(m.from, s.vips), security: looksSecurity(m.subject), important: (st.important ?? []).some((x) => x.status === "open" && x.ref === m.ref && !x.why.startsWith("your rule: ")) });
const keptBack = (st: State, m: Msg) => (m.messageId && (st.keep ?? []).includes(m.messageId) ? "you put it back in the inbox" : undefined);

interface RuleRun {
  id: string;
  name: string;
  at: number;
  total: number;
  done: number;
  finished?: number;
  said?: string;
  error?: string;
}
/** Uses one saved rule on the mail already in the inbox (the owner's press). In the background: the page shows how far. */
export async function runRule(id: string, days?: number): Promise<string> {
  const s = await readSettings();
  const rule = s.rules.find((r) => r.id === id);
  if (!rule) throw Object.assign(new Error("That rule is no longer there."), { status: 404 });
  if (!rule.on) throw Object.assign(new Error("That rule is switched off: switch it on first."), { status: 400 });
  const boxes = await ruleMailboxes(rule);
  const b = busy();
  if (b.pass || b.rule) throw Object.assign(new Error(b.rule ? "A rule is already being used on the inbox: wait for it to finish." : "Your mail is being read right now: try again in a minute."), { status: 409 });
  b.rule = true;
  const run: RuleRun = { id, name: ruleLabel(rule), at: Date.now(), total: 0, done: 0 };
  await writeJson(RULERUN, run).catch(() => {});
  void (async () => {
    const since = run.at - cleanRuleDays(days) * 86_400_000;
    let moved = 0;
    const errors: string[] = [];
    try {
      for (const a of boxes) {
        let conn: Awaited<ReturnType<typeof readNew>> | null = null;
        const st = await readState();
        const failedBefore = st.activity.filter((x) => x.kind === "failed").length;
        try {
          conn = await readNew(a, { since, max: RULE_READ, text: needsText(s.rules) });
          if (conn.more) errors.push(`${a.label}: only the newest ${RULE_READ} emails were looked at`);
          const list = conn.msgs.filter((m) => m.date >= since && firstRule(s.rules, ruleMail(a, m))?.id === rule.id && !keptBack(st, m) && !ruleOutcome(rule, outcomeOf(st, s, m)).kept);
          run.total += list.length;
          for (const m of list) {
            if (await doRule(st, s, a, conn.imap, m, rule, outcomeOf(st, s, m))) moved++;
            if (++run.done % 10 === 0) {
              await saveState(st);
              await writeJson(RULERUN, run).catch(() => {});
            }
          }
          const failed = st.activity.filter((x) => x.kind === "failed").length - failedBefore;
          if (failed > 0) errors.push(`${a.label}: ${failed} couldn't be done (see What it did)`);
        } catch (e) {
          errors.push(clip(`${a.label}: ${(e as Error).message}`, 400));
        } finally {
          await saveState(st).catch(() => {});
          await conn?.close().catch(() => {});
        }
      }
      run.said = `${moved} email${moved === 1 ? "" : "s"} done.`;
      if (errors.length) run.error = errors.join("; ");
    } finally {
      run.finished = Date.now();
      b.rule = false;
      await writeJson(RULERUN, run).catch(() => {});
    }
  })();
  return "Started: how far it is shows here.";
}
async function ruleRunView(): Promise<RuleRun | null> {
  const r = await readJson<RuleRun | null>(RULERUN, null);
  if (!r?.at) return null;
  if (!r.finished && !busy().rule) return { ...r, finished: r.at, error: "It stopped (the server restarted): use the rule again." };
  return r;
}

/** Adds a rule at the top of the list, or changes the one with its id where it stands. */
export async function putRule(input: unknown): Promise<{ rule: MailRule; rules: MailRule[] }> {
  const c = cleanRule(input);
  if (!c.rule) throw Object.assign(new Error(c.error), { status: 400 });
  const s = await readSettings();
  const ids = c.rule.accounts?.length ? new Set((await readAccounts()).map((a) => a.id)) : null;
  if (ids && !c.rule.accounts!.some((x) => ids.has(x))) throw Object.assign(new Error("That mailbox isn't connected."), { status: 400 });
  const i = c.rule.id ? s.rules.findIndex((r) => r.id === c.rule!.id) : -1;
  if (i < 0 && s.rules.length >= MAX_RULES) throw Object.assign(new Error(`That is ${MAX_RULES} rules already: remove some first.`), { status: 400 });
  const rule: MailRule = { ...c.rule, id: i >= 0 ? c.rule.id : `r-${crypto.randomBytes(4).toString("hex")}`, at: Date.now() };
  const rules = i >= 0 ? s.rules.map((r, k) => (k === i ? rule : r)) : [rule, ...s.rules];
  return { rule, rules: (await saveSettings({ rules })).rules };
}
const hasRule = (rules: MailRule[], id: string) => {
  if (!rules.some((r) => r.id === id)) throw Object.assign(new Error("That rule is no longer there."), { status: 404 });
};
export async function moveRule(id: string, dir: "up" | "down" | "top"): Promise<MailRule[]> {
  const s = await readSettings();
  hasRule(s.rules, id);
  return (await saveSettings({ rules: movedRule(s.rules, id, dir) })).rules;
}
export async function setRuleOn(id: string, on: boolean): Promise<MailRule[]> {
  const s = await readSettings();
  hasRule(s.rules, id);
  return (await saveSettings({ rules: s.rules.map((r) => (r.id === id ? { ...r, on } : r)) })).rules;
}

/**
 * The folders to choose from (rule 253): every mailbox's own, and the ones Daedalus files into. A mailbox is asked at
 * most every 10 minutes: an older list answers at once and is read again behind it; `fresh` waits for a new one.
 */
const folderLists = new Map<string, { at: number; names: string[]; odd: string[] }>();
const folderReads = new Map<string, Promise<{ names: string[]; odd: string[] }>>();
function readFolderList(a: MailAccount): Promise<{ names: string[]; odd: string[] }> {
  const under = folderReads.get(a.id);
  if (under) return under;
  const read = (async () => {
    const odd: string[] = [];
    let names: string[];
    if (a.provider === "microsoft") names = (await folderTree(await graphToken(a), odd)).map((f) => f.path);
    else {
      const c = await imapFor(a);
      try {
        names = (await c.folders()).filter((f) => !f.flags.some((x) => /^\\(noselect|trash|sent|drafts|junk|all|flagged|important)$/i.test(x))).map((f) => f.name);
      } finally {
        await c.close().catch(() => {});
      }
    }
    const l = { names, odd };
    folderLists.set(a.id, { at: Date.now(), ...l });
    return l;
  })().finally(() => folderReads.delete(a.id));
  folderReads.set(a.id, read);
  return read;
}
const NOT_A_PLACE = /^(inbox|deleted items|deleted messages|drafts|outbox|sent items|sent messages|sent|junk( email)?|spam|trash|conversation history|sync issues.*|rss feeds|search folders)$/i;
export async function mailFolders(fresh = false): Promise<{ folders: string[]; extra: string[]; boxes: FolderBox[]; errors: string[] }> {
  const s = await readSettings();
  const extra = [...new Set([...Object.values(s.folders), ...s.rules.map((r) => r.folder ?? "")].filter(Boolean))];
  const errors: string[] = [];
  const boxes = await Promise.all(
    (await readAccounts())
      .filter((x) => x.enabled && (x.secret || x.refresh))
      .map(async (a): Promise<FolderBox | null> => {
        const had = folderLists.get(a.id);
        let l: { names: string[]; odd: string[] } | undefined = fresh ? undefined : had;
        if (l && Date.now() - had!.at > 600_000) void readFolderList(a).catch(() => {});
        try {
          l ??= await readFolderList(a);
        } catch (e) {
          errors.push(clip(`${a.label}: ${(e as Error).message}`, 400));
          l = had;
          if (!l) return null;
        }
        const own = l.names.map(shownFolder).filter((n) => !/^inbox$/i.test(n) && (insideInbox(n) !== null || !NOT_A_PLACE.test(n.split("/")[0])));
        const odd = [...own.filter((n) => cleanFolder(n) !== n), ...l.odd.filter((n) => insideInbox(n) !== null || !NOT_A_PLACE.test(n.split("/")[0]))];
        return { id: a.id, label: a.label, folders: own.filter((n) => cleanFolder(n) === n), ...(odd.length ? { odd: odd.slice(0, 50) } : {}) };
      }),
  );
  const own = boxes.filter((b): b is FolderBox => !!b);
  // `folders` is what a page from before rule 253 reads
  return { folders: [...new Set([...extra, ...own.flatMap((b) => b.folders)])].sort(byPath), extra, boxes: own, errors };
}

const patchAccount = (id: string, p: Partial<MailAccount>): Promise<void> => changeAccounts((list) => ({ list: list.map((a) => (a.id === id ? { ...a, ...p } : a)), out: undefined }));

const WROTE_EVERY = 6 * 3600_000;
const WROTE_BACK = 365 * 86_400_000;

/**
 * 2026-12-20, the owner: "Asked of you" only for people they deal with. Reads the To / Cc lines of the sent
 * mail (headers only, last year, up to 1,000 messages), at most every 6 hours per mailbox, and re-judges the
 * open asks from that mailbox. A mailbox whose sent mail can't be read keeps the classifier's judgement alone.
 */
async function refreshWroteTo(a: MailAccount, st: State): Promise<void> {
  const prev = st.wroteTo?.[a.id];
  if (prev && Date.now() - prev.at < (prev.error ? 3600_000 : WROTE_EVERY)) return;
  let lines: string[] | null = null;
  let error: string | undefined;
  try {
    if (a.provider === "microsoft") lines = await sentRecipients(await graphToken(a), Date.now() - WROTE_BACK, 1000);
    else {
      const srv = IMAP_SERVERS[a.provider];
      const c = new Imap({ host: srv.imap, user: a.address, pass: a.secret ?? "" });
      await c.connect();
      try {
        const all = await c.folders();
        const sent = all.find((f) => f.flags.some((x) => /^\\Sent$/i.test(x))) ?? all.find((f) => /(^|\/)(sent( mail| items| messages)?)$/i.test(f.name));
        if (!sent) error = "no Sent folder found";
        else {
          await c.select(sent.name);
          lines = await c.recipients((await c.searchSince(Date.now() - WROTE_BACK)).slice(-1000));
        }
      } finally {
        await c.close().catch(() => {});
      }
    }
  } catch (e) {
    error = (e as Error).message.slice(0, 200);
  }
  const addrs = lines ? recipientsOf(lines).filter((x) => x !== a.address.toLowerCase()) : prev?.addrs ?? null;
  if (!addrs) {
    (st.wroteTo ??= {})[a.id] = { at: Date.now(), error: error ?? "unread" }; // unknown, not "nobody": the classifier decides alone
    return;
  }
  (st.wroteTo ??= {})[a.id] = { at: Date.now(), addrs, ...(error ? { error } : {}) };
  const s = await readSettings();
  for (const f of st.followups)
    if (f.kind === "asked" && f.status === "open" && f.account === a.id) {
      const stranger = !knownSender(f.from, { wroteTo: addrs, own: [a.address], protectedSenders: s.protectedSenders });
      if (stranger) f.stranger = true;
      else delete f.stranger;
    }
}

function noteFollowUp(st: State, a: MailAccount, m: Msg, v: MailVerdict, stranger = false): void {
  const base = { id: `f-${crypto.randomBytes(4).toString("hex")}`, at: m.date, account: a.id, from: m.from, subject: m.subject, status: "open" as const, ...(m.messageId ? { messageId: m.messageId } : {}) };
  if (v.paid) st.followups.unshift({ ...base, kind: "paid", text: `${v.paid.to ?? domainOf(addressOf(m.from))}${v.paid.back ? " (money back)" : v.paid.when ? ` (${v.paid.when})` : ""}`, amount: v.paid.amount });
  if (v.due) st.followups.unshift({ ...base, kind: "due", text: v.due.what, amount: v.due.amount, by: v.due.by, ...(v.due.to ? { to: v.due.to } : {}), ...(v.due.repeats ? { repeats: v.due.repeats } : {}), ...(v.due.autopay || paysItself(m.subject, v.due.what) ? { autopay: true } : {}) });
  if (v.asked && !v.cold) st.followups.unshift({ ...base, kind: "asked", text: `${v.asked.who}: ${v.asked.what}`, by: v.asked.by, ...(stranger ? { stranger: true } : {}) });
}

// ─── the owner's taps ───

/**
 * Does what these waiting emails of one mailbox ask, on one connection. Each leaves the list when it is done or when the
 * owner had moved the mail already; one that couldn't be done stays, to be answered again.
 */
async function carryOut(st: State, a: MailAccount, list: Pending[]): Promise<{ done: Set<string>; gone: Set<string>; failed: Map<string, string>; /** senders that were told */ left: number; /** senders that only let you leave on their own page */ links: number; link?: string }> {
  const out: Awaited<ReturnType<typeof carryOut>> = { done: new Set(), gone: new Set(), failed: new Map(), left: 0, links: 0 };
  const did = (q: Pending, r: { kind: Activity["kind"]; detail?: string; folder?: string; where?: Activity["where"] }) => {
    out.done.add(q.id);
    if (r.kind === "unsubscribed") out.left++;
    if (r.kind === "unsubscribe-link") (out.links++, (out.link = r.detail));
    st.activity.unshift(row({ account: a.id, ref: q.ref, from: q.from, subject: q.subject, kind: r.kind, folder: r.folder, ...wantedOf(q.action, r), detail: r.detail, how: "owner", where: r.where, messageId: q.messageId, ...(q.trial ? { trial: true } : {}) }));
  };
  const couldnt = (q: Pending, e: unknown) => {
    if (isGone(e)) return void out.gone.add(q.id);
    const why = (e as Error).message;
    out.failed.set(q.id, why);
    st.activity.unshift(row({ account: a.id, ref: q.ref, from: q.from, subject: q.subject, kind: "failed", detail: `${q.action.kind}: ${why}`.slice(0, 300), how: "owner" }));
  };
  const imap = a.provider === "microsoft" ? undefined : await imapFor(a);
  try {
    let one = list;
    if (imap) {
      await imap.select("INBOX");
      // moves on an IMAP server go together, one per folder
      const moves = list.filter((q) => q.action.kind !== "unsubscribe");
      one = list.filter((q) => q.action.kind === "unsubscribe");
      const here = await stillHere(imap, moves.map((q) => ({ id: mailId(q.ref), messageId: q.messageId })), moves.length);
      for (const g of groupPending(moves, 1).groups) {
        const there = g.items.filter((q) => here.at.has(mailId(q.ref)) || (couldnt(q, goneError()), false));
        if (!there.length) continue;
        try {
          const folder = g.kind === "trash" ? await imap.trashFolder(IMAP_SERVERS[a.provider as "gmail" | "icloud"].trash) : await imapFolder(a, imap, g.folder!);
          const went = await imap.moveEach([...new Set(there.map((q) => here.at.get(mailId(q.ref))!))].sort((x, y) => x - y), folder);
          for (const q of there) did(q, { kind: g.kind === "trash" ? "trashed" : "filed", folder: g.kind === "trash" ? "Trash" : shownFolder(folder), where: { folder, uid: went.get(here.at.get(mailId(q.ref))!) } });
        } catch (e) {
          for (const q of there) couldnt(q, e);
        }
      }
    }
    for (const q of one)
      try {
        did(q, await doAction(a, imap, { id: mailId(q.ref), messageId: q.messageId, from: q.from, subject: q.subject, unsub: q.unsub }, q.action));
      } catch (e) {
        couldnt(q, e);
      }
  } finally {
    await imap?.close().catch(() => {});
  }
  st.pending = st.pending.filter((x) => !out.done.has(x.id) && !out.gone.has(x.id));
  return out;
}

/**
 * The owner's answer to a waiting email. remember (2026-12-20): "always" does it now AND saves a rule, so mail from
 * this sender is handled the same way from then on without asking (and the other waiting emails from this sender
 * in the same mailbox are done now too); "never" leaves it and saves a rule to never touch or ask about this sender.
 * folder (rule 253): yes, but into this folder instead of the one that was suggested.
 */
export async function decidePending(id: string, yes: boolean, remember?: "always" | "never", folder?: string): Promise<string> {
  const into = yes ? otherFolder(folder) : null;
  const st = await readState();
  const p = st.pending.find((x) => x.id === id);
  if (!p) throw Object.assign(new Error("That is no longer waiting."), { status: 404 });
  const sender = addressOf(p.from);
  if (remember === "never" || (!yes && !remember)) {
    // without a sender "never" can only mean this one: every other email without one isn't from the same person (rule 330)
    st.pending = st.pending.filter((x) => (remember === "never" && sender ? !(addressOf(x.from) === sender && x.account === p.account) : x.id !== id));
    if (!remember) st.noes = [{ at: Date.now(), account: p.account, from: p.from, kind: p.action.kind }, ...(st.noes ?? [])];
    await saveState(st);
    if (remember === "never" && sender) {
      await saveRule({ sender, action: "leave", at: Date.now() });
      return `Left as it is. Nothing from ${sender} will be moved or asked about again (the Rules tab to change it).`;
    }
    return p.action.kind === "unsubscribe" && sender ? `You stay subscribed to ${sender}, and aren't asked about it again for half a year.` : "Left as it is.";
  }
  const a = (await readAccounts()).find((x) => x.id === p.account);
  if (!a) throw new Error("That mailbox was removed.");
  // the rule first: whatever becomes of this email, "from now on" was said
  let always = "";
  if (remember === "always" && sender) {
    const s = await readSettings();
    // an unsubscribe can't repeat: "always" then files what still comes from them with the promotions
    const does = into ? into(p).action : p.action;
    const rule: Parameters<typeof saveRule>[0] = does.kind === "trash" ? { sender, action: "trash", at: Date.now() } : { sender, action: "file", folder: does.kind === "file" ? does.folder : s.folders.promo, at: Date.now() };
    await saveRule(rule);
    always = ` From now on, mail from ${sender} ${rule.action === "trash" ? "goes to Trash" : `is filed in ${rule.folder}`} without asking (the Rules tab to change it).`;
  }
  // with "always", the other emails waiting from this sender in this mailbox, for the same kind of step, go too
  const batch = remember === "always" && sender ? st.pending.filter((x) => x.account === p.account && addressOf(x.from) === sender && x.action.kind === p.action.kind) : [p];
  let r: Awaited<ReturnType<typeof carryOut>>;
  try {
    r = await carryOut(st, a, into ? batch.map(into) : batch);
  } catch (e) {
    throw new Error(`${(e as Error).message}${always && ` The rule is saved.${always}`}`);
  }
  await saveState(st);
  if (r.failed.has(p.id)) throw new Error(`${r.failed.get(p.id)} It is still waiting: try again, or press No.${always && ` The rule is saved.${always}`}`);
  const first = r.gone.has(p.id) ? "You already moved or deleted that email: nothing left to do." : r.link ? `${sender || "This sender"} only lets you leave on its own page: ${r.link}` : r.left ? `Unsubscribed from ${sender || "this sender"}.` : into ? `Moved to ${st.activity.find((x) => x.ref === p.ref)?.folder ?? folder!.trim()}${batch.length > 1 ? ` (${r.done.size} emails)` : ""}.` : batch.length > 1 ? `Done (${r.done.size} emails).` : "Done.";
  return first + always;
}

/** The waiting email as the owner wants it: filed in the folder they picked. Null when they picked none. */
function otherFolder(folder?: string): ((q: Pending) => Pending) | null {
  if (!folder?.trim()) return null;
  const to = cleanFolder(folder);
  if (!to) throw Object.assign(new Error("That folder can't be used: pick another, or leave quotes and signs like < > * % out of its name."), { status: 400 });
  // a copy: what couldn't be moved keeps its own question
  return (q) => ({ ...q, action: { ...q.action, kind: "file", folder: to } });
}

/** One answer for several waiting emails ("File in Newsletters, 38 emails: Yes to all"), at most 100 at a time. */
export async function decideMany(ids: string[], yes: boolean, folder?: string): Promise<{ said: string; done: number; gone: number; failed: number; left: number; links: number }> {
  const into = yes ? otherFolder(folder) : null;
  const st = await readState();
  const want = new Set(ids);
  const list = st.pending.filter((p) => want.has(p.id)).slice(0, 100);
  const out = { said: "", done: 0, gone: 0, failed: 0, left: 0, links: 0 };
  if (!list.length) return { ...out, said: "Those are no longer waiting." };
  const emails = (n: number) => `${n} email${n === 1 ? "" : "s"}`;
  if (!yes) {
    st.pending = st.pending.filter((p) => !list.includes(p));
    // rule 367: a No is remembered, also one for many (at one moment: it is one answer). For an unsubscribe it is about the sender
    const stay = list.filter((p) => p.action.kind === "unsubscribe");
    const at = Date.now();
    st.noes = [...list.map((p) => ({ at, account: p.account, from: p.from, kind: p.action.kind })), ...(st.noes ?? [])];
    await saveState(st);
    const left = list.length - stay.length;
    return { ...out, done: list.length, said: [left ? `Left ${emails(left)} as ${left === 1 ? "it is" : "they are"}.` : "", stay.length ? `You stay subscribed to ${stay.length === 1 ? "that sender" : `those ${stay.length} senders`}, and aren't asked about ${stay.length === 1 ? "it" : "them"} again for half a year.` : ""].filter(Boolean).join(" ") };
  }
  const accounts = await readAccounts();
  const why = new Set<string>();
  for (const id of new Set(list.map((p) => p.account))) {
    const mine = list.filter((p) => p.account === id);
    const a = accounts.find((x) => x.id === id);
    try {
      if (!a) throw new Error("that mailbox was removed");
      const r = await carryOut(st, a, into ? mine.map(into) : mine);
      out.done += r.done.size;
      out.gone += r.gone.size;
      out.failed += r.failed.size;
      out.left += r.left;
      out.links += r.links;
      for (const w of r.failed.values()) why.add(w);
    } catch (e) {
      out.failed += mine.length;
      why.add(`${a?.label ?? "A mailbox"}: ${(e as Error).message}`);
    }
    await saveState(st);
  }
  out.said = [yesSays(out), ...(out.gone ? [`${emails(out.gone)} you had already moved or deleted.`] : []), ...(out.failed ? [`${emails(out.failed)} couldn't be done and still wait${out.failed === 1 ? "s" : ""}: ${[...why].slice(0, 2).join("; ")}`] : [])].join(" ");
  return out;
}

// ─── mail that may need a look (rule 244) ───

/** The owner has looked: these leave the list (the emails stay where they are). */
export async function lookDone(ids: string[]): Promise<string> {
  const st = await readState();
  const mine = (st.looks ?? []).filter((x) => x.status === "open" && ids.includes(x.id));
  for (const x of mine) x.status = "done";
  await saveState(st);
  return "Off the list. The email stays in your inbox.";
}

/** "Tell me next time": this sender's failure notices ring at once from now on; the ones listed are settled. */
export async function tellNextTime(id: string): Promise<string> {
  const st = await readState();
  const x = (st.looks ?? []).find((y) => y.id === id);
  if (!x) throw Object.assign(new Error("That email is no longer listed."), { status: 404 });
  const sender = addressOf(x.from);
  if (!sender) throw Object.assign(new Error("Its sender couldn't be read, so there is nobody to watch for."), { status: 400 });
  const s = await readSettings();
  if (!isVip(x.from, s.tellFailed)) await saveSettings({ tellFailed: [...s.tellFailed, sender] });
  for (const y of st.looks ?? []) if (y.status === "open" && y.kind === "failed" && addressOf(y.from) === sender) y.status = "done";
  await saveState(st);
  return `From now on you're told at once when ${sender} writes that something failed (Mailboxes & settings to change it).`;
}

/** Adds or replaces the owner's rule for one sender (Always and Never). */
export async function saveRule(r: { sender: string; action: MailRule["action"]; folder?: string; at: number }): Promise<MailRule[]> {
  const s = await readSettings();
  const next = withSenderRule(s.rules, r, `r-${crypto.randomBytes(4).toString("hex")}`);
  if (!next) throw Object.assign(new Error("That isn't an address or @domain, or the rule isn't file, trash or leave."), { status: 400 });
  return (await saveSettings({ rules: next })).rules;
}
/** By its id, or a one-sender rule by its sender. */
export async function removeRule(which: { id?: string; sender?: string }): Promise<MailRule[]> {
  const s = await readSettings();
  const sender = String(which.sender ?? "").trim().toLowerCase();
  const gone = (r: MailRule) => (which.id ? r.id === which.id : !!sender && isSenderRule(r) && r.from!.length === 1 && r.from![0] === sender);
  if (!s.rules.some(gone)) throw Object.assign(new Error("That rule is no longer there."), { status: 404 });
  return (await saveSettings({ rules: s.rules.filter((r) => !gone(r)) })).rules;
}

// ─── rule 151: Put back and the trial ───

/** Moves a filed / trashed message back to the inbox and makes sure the agent never moves it again. */
export async function putBack(id: string, keepSender = false): Promise<string> {
  const st = await readState();
  const act = st.activity.find((x) => x.id === id);
  if (!act || !canPutBack(act)) throw Object.assign(new Error("That can't be put back: it is already back, more than 30 days old, or was moved before Daedalus kept track of where."), { status: 400 });
  const a = (await readAccounts()).find((x) => x.id === act.account);
  if (!a) throw new Error("That mailbox was removed.");
  let newRef: string | undefined;
  if (a.provider === "microsoft") {
    const nid = await moveTo(await graphToken(a), act.where!.graphId!, "inbox");
    if (nid) newRef = `${a.id}:${nid}`;
  } else {
    const imap = new Imap({ host: IMAP_SERVERS[a.provider].imap, user: a.address, pass: a.secret ?? "" });
    await imap.connect();
    try {
      await imap.select(act.where!.folder!);
      let uids = act.messageId ? await imap.searchMessageId(act.messageId) : [];
      if (!uids.length && act.where?.uid) uids = [act.where.uid];
      if (!uids.length) throw new Error(`It isn't in ${act.where!.folder} any more (moved or deleted since).`);
      const [uid] = await imap.move(uids.slice(0, 1), "INBOX");
      if (uid) newRef = `${a.id}:${uid}`;
    } finally {
      await imap.close().catch(() => {});
    }
  }
  act.undone = Date.now();
  delete act.ought;
  delete act.oughtTo;
  if (act.messageId) st.keep = [...(st.keep ?? []).filter((k) => k !== act.messageId), act.messageId].slice(-2000);
  if (newRef) st.seen.push(newRef);
  st.activity.unshift({ id: crypto.randomBytes(5).toString("hex"), at: Date.now(), account: a.id, ref: newRef ?? act.ref, from: act.from, subject: act.subject, kind: "restored", folder: "Inbox", detail: keepSender ? "its sender is now never moved" : undefined, how: "owner" });
  await saveState(st);
  if (keepSender) {
    const who = addressOf(act.from);
    const s = await readSettings();
    if (who && !s.protectedSenders.includes(who)) await saveSettings({ protectedSenders: [...s.protectedSenders, who] });
  }
  return `Back in ${a.label}'s inbox; it won't be moved again${keepSender ? `, and nothing from ${addressOf(act.from)} will be` : ""}.`;
}

/** Rule 330: emails moved while their sender couldn't be read go on to where the owner's own rule puts them. Put back still works. */
export async function moveOught(ids: string[]): Promise<{ said: string; done: number }> {
  const st = await readState();
  const list = st.activity.filter((x) => ids.includes(x.id) && x.oughtTo && !x.undone && x.where?.folder);
  if (!list.length) throw Object.assign(new Error("Those are where they belong already."), { status: 404 });
  const accounts = await readAccounts();
  const why = new Set<string>();
  let done = 0, gone = 0;
  for (const id of new Set(list.map((x) => x.account))) {
    const a = accounts.find((x) => x.id === id);
    if (!a || a.provider === "microsoft") continue;
    const imap = await imapFor(a);
    try {
      const ways = new Map<string, Activity[]>();
      for (const x of list) if (x.account === id) ways.set(`${x.where!.folder}\n${x.oughtTo}`, [...(ways.get(`${x.where!.folder}\n${x.oughtTo}`) ?? []), x]);
      for (const g of ways.values())
        try {
          await imap.select(g[0].where!.folder!);
          const at = (await stillHere(imap, g.map((x) => ({ id: String(x.where!.uid ?? ""), messageId: x.messageId })), g.length)).at;
          const there = g.filter((x) => at.has(String(x.where!.uid ?? "")));
          const trash = g[0].oughtTo === TRASH;
          const folder = trash ? await imap.trashFolder(IMAP_SERVERS[a.provider].trash) : await imapFolder(a, imap, g[0].oughtTo!);
          const went = await imap.moveEach([...new Set(there.map((x) => at.get(String(x.where!.uid))!))].sort((x, y) => x - y), folder);
          for (const x of g) {
            if (there.includes(x)) Object.assign(x, { kind: trash ? "trashed" : "filed", folder: trash ? "Trash" : shownFolder(folder), where: { folder, uid: went.get(at.get(String(x.where!.uid))!) }, detail: "moved on to where your rule puts it" });
            delete x.ought;
            delete x.oughtTo;
          }
          done += there.length;
          gone += g.length - there.length;
          await saveState(st);
        } catch (e) {
          why.add((e as Error).message);
        }
    } finally {
      await imap.close().catch(() => {});
    }
  }
  const n = (k: number) => `${k} email${k === 1 ? "" : "s"}`;
  if (!done && !gone) throw new Error([...why][0] ?? "That mailbox was removed.");
  return { done, said: [`${n(done)} moved to where your rules put ${done === 1 ? "it" : "them"}.`, gone ? `${n(gone)} you had already moved or deleted.` : "", why.size ? `Some couldn't be moved: ${[...why][0]}` : ""].filter(Boolean).join(" ") };
}

/** Ends a mailbox's trial: from now on it acts by the owner's policy (new mailboxes start on trial). */
export async function trustAccount(id: string): Promise<string> {
  const a = (await readAccounts()).find((x) => x.id === id);
  if (!a) throw Object.assign(new Error("No such mailbox."), { status: 404 });
  await patchAccount(id, { trial: false });
  return `${a.label} now acts on its own by your settings. Everything it does is under What it did, each with Put back.`;
}

/** ids: every email the line stands for (rule 334) */
export async function setImportant(ids: string[], status: "open" | "done" | "dismissed"): Promise<void> {
  const st = await readState();
  for (const f of (st.important ?? []).filter((x) => ids.includes(x.id))) {
    f.status = status;
    if (status === "open") Object.assign(f, { kept: Date.now(), toldAt: f.toldAt ?? 0 }); // opened again: no later email settles it (rule 334), and the phone doesn't ring for the owner's own tap
    // rule 271: what it asked for is on the same card, so one tap settles both
    for (const g of st.followups) if (g.kind === "asked" && g.status === "open" && sameMail(f, g)) g.status = status;
  }
  await saveState(st);
}

/** Rule 363: the owner's own rule has emails of this sender told, and they don't want that: they go on going where they went. */
export async function stopTelling(id: string): Promise<string> {
  const st = await readState();
  const x = (st.important ?? []).find((y) => y.id === id);
  if (!x) throw Object.assign(new Error("That email is no longer listed."), { status: 404 });
  const { rules } = await readSettings();
  const rule = tellingRule(rules, x);
  if (!rule) throw Object.assign(new Error("No rule of yours has these told any more."), { status: 409 });
  const sender = addressOf(x.from);
  const next = quietRule(rules, rule.id, sender, `r-${crypto.randomBytes(4).toString("hex")}`, Date.now());
  if (!next) throw Object.assign(new Error("The sender's address couldn't be read. Change the rule itself on the Email page, under Rules."), { status: 400 });
  if (next.rules.length > MAX_RULES) throw Object.assign(new Error(`That is ${MAX_RULES} rules already: remove some first.`), { status: 400 });
  await saveSettings({ rules: next.rules });
  for (const f of (st.important ?? []).filter((y) => y.status === "open" && (y.id === id || y.why === x.why || (!!y.rule && y.rule === x.rule)) && addressOf(y.from) === sender)) {
    f.status = "done";
    for (const g of st.followups) if (g.kind === "asked" && g.status === "open" && sameMail(f, g)) g.status = "done";
  }
  await saveState(st);
  const where = rule.action === "trash" ? "still go to Trash" : rule.action === "file" ? `still go to ${rule.folder ?? "the folder for their kind"}` : "stay in your inbox";
  return `Done. Emails from ${who(x.from) || sender} ${where}, and you are told only if one is important by itself. To change it back: Email, Rules, ${next.made ? `“${ruleLabel(next.rules.find((r) => !rules.some((o) => o.id === r.id))!)}”` : `“${ruleLabel(rule)}”`}.`;
}

/** Rule 334: it isn't over after all: back on its list, until the owner says Done. */
export async function notOver(id: string): Promise<string> {
  const st = await readState();
  const x = [...(st.important ?? []), ...(st.looks ?? [])].find((y) => y.id === id && y.status === "over");
  if (!x) throw Object.assign(new Error("That email is no longer listed."), { status: 404 });
  Object.assign(x, { status: "open", kept: Date.now(), over: undefined });
  if (x.id.startsWith("i-")) (x as Important).toldAt ??= 0; // the owner has it in front of them: nothing rings for their own tap
  await saveState(st);
  return "Back on the list. It stays there until you press Done.";
}

/**
 * Tells the owner about important mail not told yet: one phone notification and one Telegram message for all of
 * them, held through Talos's quiet hours (told when they end, if still open and under a day old). A look-back
 * (Sort the last 30 days) records its finds as already told: old mail is listed, never rung about.
 */
async function tellImportant(st: State, s: MailSettings, accounts: MailAccount[]): Promise<boolean> {
  // rule 355: a website that has just answered is looked at once more, a minute later, before anything rings
  const fresh = (st.important ?? []).filter((x) => x.status === "open" && x.toldAt === undefined && !mayBeBack(x.site, Date.now()));
  if (!fresh.length) return false;
  const stale = fresh.filter((x) => Date.now() - x.at > 86_400_000);
  for (const x of stale) x.toldAt = 0;
  const tell = fresh.filter((x) => !stale.includes(x));
  if (!tell.length) return true;
  if (!s.alerts) {
    for (const x of tell) x.toldAt = 0;
    return true;
  }
  const { readTalosSettings, inQuiet } = await import("./talosNotify");
  const t = await readTalosSettings().catch(() => null);
  if (t && inQuiet(new Date(), t.quietFrom, t.quietTo)) return stale.length > 0;
  const name = (id: string) => accounts.find((a) => a.id === id)?.label ?? "";
  const line = (x: Important) => `${who(x.from)}: ${cutWords(x.subject, 90)}${byRule(x.why) ? (x.says ? ` (${cutWords(x.says, 120)})` : say.length > 1 ? ` (${cutWords(x.why, 120)})` : "") : x.why ? ` (${cutWords(x.why, 120)})` : ""}${x.site ? `. ${siteSays(x.site, Date.now())}` : ""}`;
  const say = byMatter(tell); // rule 334: two emails about one matter are one line
  const title = toldTitle(say.map((x) => ({ why: x.why, about: aboutSite(x) })), name(say[0].account));
  await import("./push").then((m) => m.sendPush({ title, body: cutWords(line(say[0]), 280) + (say.length > 1 ? ` (and ${say.length - 1} more)` : ""), tag: "mail-important", url: "/mail" })).catch(() => {});
  await import("./telegram").then((m) => m.sendTelegram([`❗ ${title}`, ...say.slice(0, 8).map((x) => `- ${line(x)}`), ...(say.length > 8 ? [`- and ${say.length - 8} more: open Email in Daedalus`] : [])].join("\n"), { pushed: true })).catch(() => {});
  for (const x of tell) x.toldAt = Date.now();
  return true;
}

/** Rule 358: every email that said a website is down, whatever became of it since, with when it was over. One about a part of it ("Checkout on …") isn't. */
function downReports(st: State) {
  const alarms = [...(st.important ?? []), ...(st.looks ?? [])].flatMap((x): Alarm[] => {
    const s = aboutSite(x);
    if (s?.kind !== "down" || s.piece || siteIn({ subject: x.subject, from: x.from, whole: true })?.piece) return [];
    const mail = x.status === "over" && x.over && x.over.by !== "look" ? { over: x.over.at } : {};
    return [{ account: x.account, messageId: x.messageId, from: x.from, subject: x.subject, at: x.at, host: s.host, ...mail, ...(x.site?.ok && x.site.row > 1 ? { seen: x.site.ok, out: x.site.out } : {}) }];
  });
  return reportsOf(alarms, st.overs ?? []);
}
/** The websites that keep going down; `on`: the last outage isn't over, as far as anyone knows, and has a card of its own. */
const keepsDown = (st: State, now = Date.now()): (DownHabit & { on?: true })[] =>
  downHabits(downReports(st), st.downsDone ?? {}, now).map((h) => (stillDown(h, now) ? { ...h, on: true as const } : h));
/** Told once, when the last outage is over: while one goes on, its own alert is what rings. */
async function tellKeepsDown(st: State, s: MailSettings): Promise<boolean> {
  const tell = s.alerts ? toTell(keepsDown(st), st.downsTold ?? {}, Date.now()) : [];
  if (!tell.length) return false;
  const { readTalosSettings, inQuiet } = await import("./talosNotify");
  const t = await readTalosSettings().catch(() => null);
  if (t && inQuiet(new Date(), t.quietFrom, t.quietTo)) return false;
  const title = tell.length === 1 ? `${tell[0].host} keeps going down` : `${tell.length} websites keep going down`;
  const line = (h: DownHabit) => `${habitTitle(h)}. ${habitSays(h, Date.now())}`;
  await import("./push").then((m) => m.sendPush({ title, body: cutWords(line(tell[0]), 280) + (tell.length > 1 ? ` (and ${tell.length - 1} more)` : ""), tag: "mail-keeps-down", url: "/mail#keeps-going-down" })).catch(() => {});
  await import("./telegram").then((m) => m.sendTelegram([`🔁 ${title}`, ...tell.slice(0, 8).map((h) => `- ${line(h)}`)].join("\n"), { pushed: true })).catch(() => {});
  for (const h of tell) (st.downsTold ??= {})[h.host] = Date.now();
  return true;
}
/** The owner knows: off the lists until the website was reported down three more times. */
export async function keepsDownDone(host: string): Promise<string> {
  const st = await readState();
  if (!keepsDown(st).some((h) => h.host === host)) throw Object.assign(new Error("That website is no longer listed."), { status: 404 });
  (st.downsDone ??= {})[host] = Date.now();
  await saveState(st);
  return `Done. It comes back if ${host} is reported down three more times within a week.`;
}

/** Rule 334: the all-clear, once, to who was alarmed: held through quiet hours like the alarm, and under a day old. */
async function tellOver(st: State, s: MailSettings): Promise<boolean> {
  const fresh = (st.overs ?? []).filter((x) => x.was && x.toldAt === undefined);
  if (!fresh.length) return false;
  const old = fresh.filter((x) => !s.alerts || Date.now() - x.at > 86_400_000);
  for (const x of old) x.toldAt = 0;
  const tell = fresh.filter((x) => !old.includes(x));
  if (!tell.length) return true;
  const { readTalosSettings, inQuiet } = await import("./talosNotify");
  const t = await readTalosSettings().catch(() => null);
  if (t && inQuiet(new Date(), t.quietFrom, t.quietTo)) return old.length > 0;
  const line = (x: OverMark) => `${who(x.was!.from)}: ${cutWords(x.was!.subject, 90)}${x.says ? ` (${cutWords(x.says, 120)})` : ""}`;
  const title = tell.length > 1 ? `${tell.length} problems are over` : tell[0].amount ? "The payment went through" : tell[0].looked ? tell[0].looked : tell[0].at > tell[0].was!.at ? `Solved after ${spanWords(tell[0].at - tell[0].was!.at)}` : "Solved";
  await import("./push").then((m) => m.sendPush({ title, body: cutWords(line(tell[0]), 280) + (tell.length > 1 ? ` (and ${tell.length - 1} more)` : ""), tag: "mail-over", url: "/mail" })).catch(() => {});
  await import("./telegram").then((m) => m.sendTelegram([`✅ ${title}`, ...tell.slice(0, 8).map((x) => `- ${line(x)}`)].join("\n"), { pushed: true })).catch(() => {});
  for (const x of tell) x.toldAt = Date.now();
  return true;
}

/**
 * Rule 244: a mailbox that can't be read any more is a silence nobody notices. Told once (a sign-in that ended at once,
 * a server that doesn't answer after two hours), and again only when it starts anew at least a day later.
 */
async function tellTrouble(s: MailSettings, accounts: MailAccount[]): Promise<void> {
  if (!s.alerts) return;
  const told = (id: string) => accounts.find((a) => a.id === id)?.errorTold;
  const tell = mailTroubles(accounts).filter((t) => {
    const at = told(t.id);
    return at === undefined || (at < t.since && Date.now() - at > 86_400_000);
  });
  if (!tell.length) return;
  const { readTalosSettings, inQuiet } = await import("./talosNotify");
  const q = await readTalosSettings().catch(() => null);
  if (q && inQuiet(new Date(), q.quietFrom, q.quietTo)) return;
  for (const t of tell) await patchAccount(t.id, { errorTold: Date.now() });
  const title = tell.length === 1 ? `${tell[0].label} isn't being read` : `${tell.length} mailboxes aren't being read`;
  const line = (t: (typeof tell)[number]) => `${tell.length > 1 ? `${t.label}: ` : ""}${t.signIn ? "its sign-in ended. Sign in again under Email, Mailboxes & settings." : t.error.slice(0, 200)}`;
  await import("./push").then((m) => m.sendPush({ title, body: cutWords(line(tell[0]), 280) + (tell.length > 1 ? ` (and ${tell.length - 1} more)` : ""), tag: "mail-trouble", url: tell.every((t) => t.signIn) ? "/mail?tab=settings" : "/mail" })).catch(() => {});
  await import("./telegram").then((m) => m.sendTelegram([`📭 ${title}`, ...tell.slice(0, 8).map((t) => `- ${line(t)}`)].join("\n"), { pushed: true })).catch(() => {});
}

export async function setFollowUp(id: string, status: FollowUp["status"]): Promise<void> {
  const st = await readState();
  const f = st.followups.find((x) => x.id === id);
  if (f) {
    f.status = status;
    if (f.kind === "asked") for (const x of st.important ?? []) if (x.status === "open" && sameMail(x, f)) x.status = status; // rule 271
  }
  await saveState(st);
}

// ─── meeting invites (2026-12-20) ───

const who = (from: string) => (/^\s*"?([^"<]+?)"?\s*</.exec(from)?.[1] ?? addressOf(from)).trim().slice(0, 60);
const hash16 = (s: string) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);

/** Reads a meeting invite from a message and records it. True when the message was an invite (or its cancellation). */
async function noteInvite(st: State, a: MailAccount, imap: Imap | undefined, m: Msg, backlog: boolean): Promise<boolean> {
  let method = "REQUEST";
  let inv: Omit<MailInvite, "id" | "at" | "account" | "ref" | "messageId" | "from" | "subject" | "status"> | null = null;
  if (a.provider === "microsoft") {
    const r = await inviteEvent(await graphToken(a), m.id);
    if (!/eventMessage/i.test(r.type) || !r.event) return false;
    if (/Cancel/i.test(r.type) || r.event.isCancelled) method = "CANCEL";
    else if (!/Request/i.test(r.type)) return false; // someone else's answer to the owner's meeting: not an invite
    const e = r.event;
    const ms = (x?: { dateTime: string }) => (x?.dateTime ? Date.parse(`${x.dateTime.slice(0, 19)}Z`) : NaN);
    const start = ms(e.start), end = ms(e.end);
    const org = e.organizer?.emailAddress;
    inv = {
      title: (e.subject ?? m.subject).slice(0, 300) || "(no title)",
      start: Number.isFinite(start) ? start : null,
      end: Number.isFinite(end) ? end : null,
      allDay: !!e.isAllDay,
      // an all-day event's date is the day itself, whatever the zone
      day: e.isAllDay && e.start?.dateTime ? e.start.dateTime.slice(0, 10) : null,
      location: (e.location?.displayName ?? "").slice(0, 300),
      organizer: org?.address ? { email: org.address.toLowerCase(), name: (org.name ?? "").slice(0, 100) } : null,
      uid: (e.iCalUId ?? e.id).slice(0, 400),
      eventId: e.id,
    };
  } else {
    if (!imap) return false;
    const cal = findCalendar(await imap.fetchRaw(Number(m.id)));
    const p = cal ? parseIcs(cal) : null;
    if (!p) return false;
    method = p.method || "REQUEST";
    if (method !== "REQUEST" && method !== "CANCEL") return false; // a REPLY or a published calendar: not an invite
    inv = { title: p.title, start: p.start, end: p.end, allDay: p.allDay, day: p.day, location: p.location, organizer: p.organizer, uid: p.uid, ics: { sequence: p.sequence, lines: p.lines, uid: p.uid, title: p.title, start: p.start, organizer: p.organizer }, ...(p.unknownZone ? { unknownZone: p.unknownZone } : {}) };
  }
  const list = (st.invites ??= []);
  if (method === "CANCEL") {
    for (const x of list) if (x.uid === inv.uid && x.account === a.id && x.status === "open") x.status = "cancelled";
    return true;
  }
  // an update to an invite still open replaces it (the time may have moved)
  const i = list.findIndex((x) => x.uid === inv!.uid && x.account === a.id && x.status === "open");
  if (i >= 0) list.splice(i, 1);
  const past = inv.start != null && inv.start < Date.now();
  list.unshift({ id: `v-${crypto.randomBytes(4).toString("hex")}`, at: m.date, account: a.id, ref: m.ref, messageId: m.messageId, from: m.from, subject: m.subject.slice(0, 200), ...inv, status: "open", ...(backlog || past ? { toldAt: 0 } : {}) });
  return true;
}

/** Open invites for meetings that haven't ended (or whose time is unknown). */
const liveInvites = (st: State) => (st.invites ?? []).filter((x) => x.status === "open" && (x.start == null || (x.end ?? x.start) > Date.now() - 3600_000));

/** The LevelUp event for an invite. */
function inviteEventCapture(x: MailInvite): Capture | null {
  if (x.start == null && !x.day) return null;
  const ref = `mail:inv:${hash16(`${x.uid}|${x.start ?? x.day}`)}`;
  const notes = [`Invited by ${x.organizer ? `${x.organizer.name || x.organizer.email} <${x.organizer.email}>` : who(x.from)}.`, "Added by Daedalus from the invite email."].join(" ");
  if (x.allDay) return { kind: "event", ref, title: x.title, date: x.day ?? localParts(x.start!).date, allDay: true, ...(x.location ? { location: x.location } : {}), notes };
  const s0 = localParts(x.start!), e0 = x.end != null ? localParts(x.end) : null;
  return { kind: "event", ref, title: x.title, date: s0.date, start: s0.time, ...(e0 && e0.date === s0.date ? { end: e0.time } : {}), ...(x.location ? { location: x.location } : {}), notes };
}
type Capture = import("./levelup").Capture;

/**
 * The owner's answer to an invite: accept / decline (sent to the organizer: in the mailbox's own calendar when it
 * may, else by an iTIP email), dismiss, or "levelup" (only put it on LevelUp's calendar). An accepted invite also
 * goes on LevelUp's calendar unless levelup is false. Only ever from the owner's tap (or their yes to a card).
 */
export async function answerInvite(id: string, answer: "accept" | "decline" | "dismiss" | "levelup", levelup = true): Promise<string> {
  const st = await readState();
  const x = (st.invites ?? []).find((y) => y.id === id);
  if (!x) throw Object.assign(new Error("That invite is no longer listed."), { status: 404 });
  if (answer === "dismiss") {
    x.status = "dismissed";
    await saveState(st);
    return "Dismissed. Nothing was sent.";
  }
  const parts: string[] = [];
  if (answer === "accept" || answer === "decline") {
    if (x.status === "cancelled") throw Object.assign(new Error("The organizer cancelled this meeting."), { status: 409 });
    const a = (await readAccounts()).find((y) => y.id === x.account);
    if (!a) throw new Error("That mailbox was removed.");
    try {
      x.how = await sendAnswer(a, x, answer);
      x.status = answer === "accept" ? "accepted" : "declined";
      x.answeredAt = Date.now();
      x.error = undefined;
      parts.push(`${answer === "accept" ? "Accepted" : "Declined"} (${x.how}).`);
    } catch (e) {
      x.error = (e as Error).message.slice(0, 300);
      await saveState(st);
      throw e;
    }
  }
  if ((answer === "accept" && levelup) || answer === "levelup") {
    const c = inviteEventCapture(x);
    if (!c) parts.push("It names no time, so it wasn't put on LevelUp's calendar.");
    else
      try {
        const { levelupCapture } = await import("./levelup");
        const r = await levelupCapture(c);
        x.levelup = r.id ?? "yes";
        parts.push(r.onCalendar ? "It was already on your LevelUp calendar." : r.existed ? "It was already added to LevelUp." : "Added to your LevelUp calendar.");
      } catch (e) {
        parts.push(`Not added to LevelUp: ${(e as Error).message}`);
      }
    if (answer === "levelup" && x.status === "open") x.status = "dismissed";
  }
  await saveState(st);
  return parts.join(" ");
}

async function sendAnswer(a: MailAccount, x: MailInvite, answer: "accept" | "decline"): Promise<string> {
  if (a.provider === "microsoft" && a.scopes === 2 && x.eventId) {
    await answerEvent(await graphToken(a), x.eventId, answer);
    return "in that mailbox's calendar; the organizer is told";
  }
  if (!x.organizer) throw Object.assign(new Error("This invite names no organizer to answer. Answer it in the mailbox."), { status: 409 });
  const inv: Invite = { method: "REQUEST", uid: x.uid, title: x.title, start: x.start, end: x.end, allDay: x.allDay, day: x.day, location: x.location, organizer: x.organizer, sequence: x.ics?.sequence ?? 0, lines: x.ics?.lines ?? {}, description: "" };
  const ics = replyIcs(inv, { email: a.address }, answer === "accept" ? "ACCEPTED" : "DECLINED");
  const subject = `${answer === "accept" ? "Accepted" : "Declined"}: ${x.title}`.slice(0, 250);
  const text = `${a.address} has ${answer === "accept" ? "accepted" : "declined"} this invitation.`;
  if (a.provider === "microsoft") {
    await sendGraphMime(await graphToken(a), buildMime({ from: a.address, to: x.organizer.email, subject, text, calendar: { method: "REPLY", text: ics } }));
    return "by email to the organizer; reconnect this mailbox to have its own calendar marked too";
  }
  const srv = IMAP_SERVERS[a.provider];
  await smtpSend({ host: srv.smtp, port: srv.smtpPort, user: a.address, pass: a.secret ?? "", from: a.address, to: x.organizer.email, subject, text, calendar: { method: "REPLY", text: ics } });
  return "by email to the organizer";
}

/** Tells the owner about new invites once (phone + Telegram), held through quiet hours, like important mail. */
async function tellInvites(st: State, s: MailSettings, accounts: MailAccount[]): Promise<boolean> {
  const fresh = (st.invites ?? []).filter((x) => x.status === "open" && x.toldAt === undefined);
  if (!fresh.length) return false;
  const stale = fresh.filter((x) => Date.now() - x.at > 86_400_000 || (x.start != null && x.start < Date.now()));
  for (const x of stale) x.toldAt = 0;
  const tell = fresh.filter((x) => !stale.includes(x));
  if (!tell.length) return true;
  if (!s.alerts) {
    for (const x of tell) x.toldAt = 0;
    return true;
  }
  const { readTalosSettings, inQuiet } = await import("./talosNotify");
  const t = await readTalosSettings().catch(() => null);
  if (t && inQuiet(new Date(), t.quietFrom, t.quietTo)) return stale.length > 0;
  const name = (id: string) => accounts.find((a) => a.id === id)?.label ?? "";
  const line = (x: MailInvite) => `${cutWords(x.title, 90)}: ${whenText(x)}, from ${x.organizer?.name || who(x.from)}`;
  const title = tell.length === 1 ? `Meeting invite${name(tell[0].account) ? ` · ${name(tell[0].account)}` : ""}` : `${tell.length} meeting invites`;
  await import("./push").then((m) => m.sendPush({ title, body: cutWords(line(tell[0]), 280) + (tell.length > 1 ? ` (and ${tell.length - 1} more)` : ""), tag: "mail-invite", url: "/mail" })).catch(() => {});
  await import("./telegram").then((m) => m.sendTelegram([`📅 ${title}`, ...tell.slice(0, 8).map((x) => `- ${line(x)}`), "Accept or decline on the Board or in Email (Daedalus); Accept also puts it on your LevelUp calendar."].join("\n"), { pushed: true })).catch(() => {});
  for (const x of tell) x.toldAt = Date.now();
  return true;
}

// ─── LevelUp (2026-12-20) ───

/** One email item as a LevelUp task (or, for an invite, a calendar event without answering it). */
export async function sendToLevelup(what: "important" | "followup" | "invite", id: string): Promise<string> {
  if (what === "invite") return answerInvite(id, "levelup");
  const st = await readState();
  const accounts = await readAccounts();
  const label = (aid: string) => accounts.find((a) => a.id === aid)?.label ?? "your mail";
  const { levelupCapture } = await import("./levelup");
  const { dayOf } = await import("./mailRules");
  if (what === "important") {
    const x = (st.important ?? []).find((y) => y.id === id);
    if (!x) throw Object.assign(new Error("That email is no longer listed."), { status: 404 });
    const r = await levelupCapture({ kind: "task", ref: `mail:imp:${x.id}`, title: cutWords(`${who(x.from)}: ${x.subject || "(no subject)"}`, 300), notes: [x.why, "", `From ${x.from} (${label(x.account)}), flagged important by Daedalus.`].join("\n").trim(), tags: ["email"], priority: "High" });
    x.levelup = r.id ?? "yes";
    for (const g of st.followups) if (g.kind === "asked" && !g.levelup && sameMail(x, g)) g.levelup = x.levelup; // rule 271
    await saveState(st);
    return r.existed ? "It was already in LevelUp." : "Added to LevelUp as a task.";
  }
  const f = st.followups.find((y) => y.id === id);
  if (!f) throw Object.assign(new Error("That is no longer listed."), { status: 404 });
  const due = dayOf(f.by, f.at) ?? undefined;
  const c: Capture =
    f.kind === "due"
      ? paymentTask(f, label(f.account))
      : { kind: "task", ref: `mail:fu:${f.id}`, title: cutWords(f.kind === "asked" ? `Reply to ${f.text}` : `Check: ${f.text}`, 300), notes: `From the email "${f.subject.slice(0, 200)}" (${label(f.account)}), found by Daedalus.`, ...(due ? { due } : {}), tags: ["email"], priority: f.kind === "asked" ? "High" : "Medium" };
  const r = await levelupCapture(c);
  f.levelup = r.id ?? "yes";
  f.levelupError = undefined;
  if (f.kind === "asked") for (const x of st.important ?? []) if (!x.levelup && sameMail(x, f)) x.levelup = f.levelup; // rule 271
  await saveState(st);
  return r.existed ? "It was already in LevelUp." : `Added to LevelUp as a task${c.kind === "task" && c.due ? ` due ${c.due}` : ""}.`;
}

/**
 * Payments in the mail, to LevelUp (each pass; the owner's setting, on by default): a payment that is due gets a
 * reminder task (once, due that day, reminded the morning before; not for one already past), and the list of what is
 * due or was paid goes to Money → "From your email" when it changed (at most every 10 minutes). Nothing is changed
 * in Money itself: the owner taps Mark paid or Add as bill there.
 */
async function syncLevelupMoney(st: State, s: MailSettings, accounts: MailAccount[]): Promise<boolean> {
  if (!s.money.levelup) return false;
  const lu = await import("./levelup");
  if (!(await lu.levelupConnected())) return false;
  const label = (id: string) => accounts.find((a) => a.id === id)?.label ?? "";
  const today = localParts(Date.now()).date;
  let changed = false;
  const todo = st.followups.filter((f) => f.kind === "due" && f.status === "open" && !f.levelup && !f.stranger && (f.levelupTries ?? 0) < 5 && Date.now() - f.at < 45 * 86_400_000);
  for (const f of todo.slice(0, 10)) {
    const t = paymentTask(f, label(f.account));
    if (t.due && t.due < today) continue; // already past: listed on Money, no reminder
    try {
      const r = await lu.levelupCapture(t);
      f.levelup = r.id ?? "yes";
      f.levelupError = undefined;
    } catch (e) {
      f.levelupTries = (f.levelupTries ?? 0) + 1;
      f.levelupError = (e as Error).message.slice(0, 200);
    }
    changed = true;
  }
  const rows: MoneyRow[] = [
    ...st.followups.filter((f) => f.kind === "due" && f.status !== "dismissed" && !f.stranger && Date.now() - f.at < 120 * 86_400_000).map((f) => dueRow(f, label(f.account))),
    ...(st.payments ?? []).filter((p) => Date.now() - p.at < 90 * 86_400_000 && notSpent(p) !== "back").map((p) => paidRow(p, label(p.account))),
  ].slice(0, 300);
  const hash = hash16(JSON.stringify(rows));
  const last = st.moneySent;
  if (hash !== last?.hash && Date.now() - (last?.at ?? 0) > 10 * 60_000) {
    try {
      await lu.levelupMoney(rows);
      st.moneySent = { hash, at: Date.now() };
    } catch (e) {
      st.moneySent = { hash: last?.hash ?? "", at: Date.now(), error: (e as Error).message.slice(0, 200) };
    }
    changed = true;
  }
  return changed;
}

// ─── the daily report ───

export function reportText(st: Pick<State, "activity" | "pending" | "followups" | "important" | "looks"> & { keeps?: DownHabit[] }, accounts: (Pick<MailAccount, "id" | "label"> & Partial<MailAccount>)[], since: number, suggested = 0): string {
  const name = (id: string) => accounts.find((a) => a.id === id)?.label ?? "a removed mailbox";
  const recent = st.activity.filter((x) => x.at >= since);
  const count = (k: Activity["kind"]) => recent.filter((x) => x.kind === k);
  const trashed = count("trashed");
  const filed = count("filed");
  const unsub = count("unsubscribed");
  const failed = count("failed");
  const open = st.followups.filter((f) => f.status === "open");
  const newPaid = st.followups.filter((f) => f.kind === "paid" && f.at >= since);
  const all = (st.important ?? []).filter((x) => x.status === "open");
  const { asks, rest } = pairAsks(all, open); // rule 271: a message is one line
  const important = byMatter(all, (x) => asks.has(x.id)); // rule 334: and so is a matter
  const solved = [...(st.important ?? []), ...(st.looks ?? [])].filter((x) => x.status === "over" && foundOut(x.over) >= since);
  const looks = (st.looks ?? []).filter((x) => x.status === "open");
  const unread = mailTroubles(accounts.map((a) => ({ ...a, enabled: a.enabled !== false })));
  const lines: string[] = [`Email, the last ${Math.round((Date.now() - since) / 3_600_000)} hours: ${unread.length ? `${unread.map((t) => t.label).join(", ")} not read (${unread.some((t) => t.signIn) ? "sign in again" : "no answer"}), ` : ""}${important.length ? `${important.length} important, ` : ""}${looks.length ? `${looks.length} to look at, ` : ""}${filed.length} filed, ${trashed.length} moved to Trash, ${unsub.length} unsubscribed, ${st.pending.length} waiting for you.`];
  if (important.length) lines.push("", "Important:", ...important.slice(0, 15).map((x) => `- ${name(x.account)}: ${addressOf(x.from)}: "${cutWords(x.subject, 80)}"${x.why ? `: ${cutWords(byRule(x.why) && x.says ? x.says : x.why, 120)}` : ""}${asks.has(x.id) ? `. Asked of you: ${asks.get(x.id)!.text}${asks.get(x.id)!.by ? ` (by ${asks.get(x.id)!.by})` : ""}` : ""}`), ...(important.length > 15 ? [`- and ${important.length - 15} more`] : []));
  if (st.keeps?.length) lines.push("", "Keeps going down:", ...st.keeps.slice(0, 5).map((h) => `- ${habitTitle(h)}. ${habitSays(h, Date.now())}`));
  if (solved.length) lines.push("", "Over by itself:", ...solved.slice(0, 15).map((x) => `- ${addressOf(x.from)}: "${cutWords(x.subject, 80)}"${x.over?.says ? `: ${cutWords(x.over.says, 120)}` : ""}`), ...(solved.length > 15 ? [`- and ${solved.length - 15} more`] : []));
  if (unread.length) lines.push("", "Not being read:", ...unread.map((t) => `- ${t.label}, since ${new Date(t.since).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}: ${t.error.slice(0, 160)}`));
  if (looks.length) lines.push("", "May need a look (left in the inbox):", ...looks.slice(0, 15).map((x) => `- ${name(x.account)}: ${addressOf(x.from)}: "${cutWords(x.subject, 80)}"${x.kind === "failed" ? `: ${cutWords(x.why, 120)}` : x.kind === "unknown" ? ": says it is important, from someone you never wrote to" : ": couldn't be sorted"}`), ...(looks.length > 15 ? [`- and ${looks.length - 15} more`] : []));
  if (trashed.length) lines.push("", "Moved to Trash (recoverable for about 30 days):", ...trashed.slice(0, 40).map((x) => `- ${name(x.account)}: ${addressOf(x.from)}: "${cutWords(x.subject, 80)}"`), ...(trashed.length > 40 ? [`- and ${trashed.length - 40} more`] : []));
  if (unsub.length) lines.push("", "Unsubscribed:", ...unsub.map((x) => `- ${addressOf(x.from)} (${x.detail ?? ""})`));
  if (newPaid.length) lines.push("", "Paid:", ...newPaid.map((f) => `- ${f.text}${f.amount ? `: ${f.amount}` : ""}`));
  const due = open.filter((f) => f.kind === "due");
  if (due.length) lines.push("", "Due:", ...due.slice(0, 20).map((f) => `- ${f.text}${f.amount ? `: ${f.amount}` : ""}${f.by ? ` by ${f.by}` : ""}`));
  const asked = rest.filter((f) => f.kind === "asked" && !f.stranger);
  if (asked.length) lines.push("", "Asked of you:", ...asked.slice(0, 20).map((f) => `- ${f.text}${f.by ? ` (by ${f.by})` : ""}`));
  if (st.pending.length) lines.push("", `Waiting for your OK: ${st.pending.length} (unsubscribes and anything it wasn't sure of). Open Email in Daedalus.`);
  if (suggested) lines.push("", `${suggested === 1 ? "One new rule" : `${suggested} new rules`} suggested from how you sort your mail: Email → Rules.`);
  if (failed.length) lines.push("", `Couldn't do ${failed.length}: ${failed.slice(0, 3).map((x) => x.detail).join("; ")}`);
  return lines.join("\n");
}

export async function mailTick(): Promise<void> {
  const home = await mailHome();
  if (!home.isThis) return;
  const { moduleOn } = await import("./modules");
  if (!moduleOn("mail")) return;
  const s = await readSettings();
  if (!s.enabled) return;
  const paused = await import("./fleetPause").then((m) => m.isPaused()).catch(() => false);
  if (!paused) await runMail().catch((e: Error) => console.error(`[mission-control] mail: ${e.message}`));
  if (!paused) await settleBuilds().catch((e: Error) => console.error(`[mission-control] mail, failed builds: ${e.message}`)); // before anything rings
  if (!paused) await settleSites().catch((e: Error) => console.error(`[mission-control] mail, websites said to be down: ${e.message}`));
  const st = await readState();
  const accs = await readAccounts();
  if (!paused) await tellTrouble(s, accs).catch(() => {});
  const habits = await import("./mailHabits");
  if (!paused) await habits.habitsTick().catch((e: Error) => console.error(`[mission-control] mail suggestions: ${e.message}`));
  // rule 354: while the mail is being read (the owner pressed Read now) the all-clear of what was just listed may be the next email: told when it is done
  const reading = !!busy().pass && Date.now() - (busy().passAt ?? 0) < 10 * 60_000;
  const late = !reading && settleOver(st) > 0;
  const told = !reading && (await tellImportant(st, s, accs).catch(() => false));
  const toldOver = !reading && (await tellOver(st, s).catch(() => false));
  const toldDowns = !reading && (await tellKeepsDown(st, s).catch(() => false));
  const toldInv = await tellInvites(st, s, accs).catch(() => false);
  const money = paused ? false : await syncLevelupMoney(st, s, accs).catch((e: Error) => (console.error(`[mission-control] mail → LevelUp: ${e.message}`), false));
  if (late || told || toldOver || toldDowns || toldInv || money) await saveState(st);
  // the daily report, once, after the hour
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), s.reportHour).getTime();
  if (now.getTime() >= today && (st.lastReport ?? 0) < today && (await readAccounts()).length) {
    const since = Math.max(st.lastReport ?? 0, today - 86_400_000);
    const suggested = await habits.habitsView(habitsOf(s, accs, st)).then((x) => howMany(x.items.filter((i) => (i.at ?? 0) >= since))).catch(() => 0);
    const text = reportText({ ...st, keeps: keepsDown(st) }, await readAccounts(), since, suggested);
    st.lastReport = Date.now();
    st.reports.unshift({ at: Date.now(), text });
    await saveState(st);
    // rule 238: made shortly before the morning message, its first line is in that message (lib/agentWaiting.ts)
    if (await import("./morning").then((m) => m.inMorningMessage(s.reportHour * 60)).catch(() => false)) return;
    const first = text.split("\n")[0];
    await import("./push").then((m) => m.sendPush({ title: "Your email report", body: first, tag: "mail-report", url: "/mail" })).catch(() => {});
    await import("./telegram").then((m) => m.sendTelegram(`📬 ${text.slice(0, 3500)}`, { pushed: true })).catch(() => {});
  }
}

/** Rule 145: the spend agent reads these (on this machine). */
export async function spendData(): Promise<{ payments: Payment[]; domains: DomainSeen; dues: FollowUp[]; accounts: { id: string; label: string }[] }> {
  const [st, accounts] = await Promise.all([readState(), readAccounts()]);
  return { payments: st.payments ?? [], domains: st.domains ?? {}, dues: st.followups.filter((f) => f.kind === "due"), accounts: accounts.map((a) => ({ id: a.id, label: a.label })) };
}
/** Rule 144: what the email agent knows about these addresses (open follow-ups and recent activity), for a meeting brief. */
export async function mailAbout(addresses: string[]): Promise<{ followups: FollowUp[]; activity: Activity[] }> {
  const set = new Set(addresses.map((x) => x.toLowerCase()));
  const st = await readState();
  const hit = (from: string) => set.has(addressOf(from));
  return { followups: st.followups.filter((f) => f.status === "open" && hit(f.from)).slice(0, 15), activity: st.activity.filter((x) => hit(x.from)).slice(0, 15) };
}

/** Rule 245: what suggestions are made from (lib/mailHabits.ts). */
const habitsOf = (settings: MailSettings, accounts: MailAccount[], st: State) => ({ settings, accounts, activity: st.activity, noes: st.noes ?? [], wroteTo: st.wroteTo });
export async function habitState() {
  const [s, accounts, st] = await Promise.all([readSettings(), readAccounts(), readState()]);
  return habitsOf(s, accounts, st);
}

export async function mailView() {
  const [s, accounts, st] = await Promise.all([readSettings(), readAccounts(), readState()]);
  // rule 271: what an important message asks is told with it, not as a second item
  const important = (st.important ?? []).filter((x) => x.status === "open").slice(0, 100);
  const { asks, rest } = pairAsks(important, st.followups.filter((f) => f.status === "open"));
  // rule 334: where a rule of the owner's put it, so nobody looks for it in the inbox
  const went = new Map(st.activity.filter((x) => (x.kind === "filed" || x.kind === "trashed") && !x.undone).map((x) => [x.ref, x.kind === "trashed" ? "Trash" : x.folder ?? ""]));
  const over = [...(st.important ?? []).map((x) => ({ x, look: false })), ...(st.looks ?? []).map((x) => ({ x, look: true }))].filter(({ x }) => x.status === "over" && Date.now() - foundOut(x.over) < 3 * 86_400_000).sort((a, b) => foundOut(b.x.over) - foundOut(a.x.over));
  // rule 355: how often the website of an alert was reported down lately, counted as in `keeps` (rule 358)
  const reports = downReports(st);
  const downs = (x: Important | Look) => {
    const s = aboutSite(x), n = s?.kind === "down" ? outagesOf(reports.filter((r) => r.host === s.host && Date.now() - r.at < 7 * 86_400_000)).length : 0;
    return n > 2 ? { times: n } : {};
  };
  return {
    settings: s,
    suggest: await import("./mailHabits").then((m) => m.habitsView(habitsOf(s, accounts, st))),
    accounts: accounts.map(publicAccount),
    // not the address to unsubscribe at: it holds a key of its own, and nobody who reads this list needs it (rule 367)
    pending: st.pending.slice(0, 200).map(({ unsub: _, ...x }) => x),
    followups: rest.slice(0, 200),
    important: byMatter(important, (x) => asks.has(x.id)).map((x) => {
      const a = asks.get(x.id);
      return { ...x, ...(went.get(x.ref) ? { went: went.get(x.ref) } : {}), ...downs(x), ...(tellingRule(s.rules, x) && addressOf(x.from).includes("@") ? { quiet: true as const } : {}), ...(a ? { ask: { id: a.id, text: a.text, by: a.by } } : {}) };
    }),
    /** rule 334: for three days, what a later email settled by itself */
    over: over.slice(0, 30).map(({ x }) => ({ id: x.id, at: x.at, account: x.account, from: x.from, subject: x.subject, overAt: x.over!.at, says: x.over!.says, ...(x.over!.since ? { since: x.over!.since } : {}), ...(x.over!.url ? { url: x.over!.url } : {}) })),
    looks: (st.looks ?? []).filter((x) => x.status === "open").slice(0, 100).map((x) => ({ id: x.id, at: x.at, account: x.account, from: x.from, subject: x.subject, kind: x.kind, why: x.why, ...(x.build ? { build: x.build } : {}), ...(x.site ? { site: x.site } : {}), ...downs(x) })),
    troubles: mailTroubles(accounts),
    /** rule 358: websites that keep going down, each as one matter with all its times */
    keeps: keepsDown(st),
    /** rule 330: for three days, what was put right in a mailbox whose senders couldn't be read */
    mended: Object.entries(st.mends ?? {}).flatMap(([account, m]) => (m.done && Date.now() - m.done < 3 * 86_400_000 && accounts.some((a) => a.id === account) ? [{ account, at: m.done, named: m.named, ruled: m.ruled, found: m.found, ought: st.activity.filter((x) => x.account === account && x.ought && !x.undone).length }] : [])),
    invites: liveInvites(st).slice(0, 50).map((x) => ({ id: x.id, at: x.at, account: x.account, from: x.from, subject: x.subject, title: x.title, start: x.start, end: x.end, allDay: x.allDay, day: x.day, location: x.location, organizer: x.organizer, when: whenText(x), status: x.status, levelup: x.levelup, error: x.error, unknownZone: x.unknownZone, inCalendar: !!x.eventId })),
    answeredInvites: (st.invites ?? []).filter((x) => x.status === "accepted" || x.status === "declined").slice(0, 10).map((x) => ({ id: x.id, title: x.title, when: whenText(x), status: x.status, how: x.how, levelup: x.levelup })),
    levelup: { connected: await import("./levelup").then((m) => m.levelupConnected()).catch(() => false), moneySent: st.moneySent ?? null },
    cleanout: await cleanoutView(),
    ruleRun: await ruleRunView(),
    /** a Yes may name another folder (rule 253): a page only offers it when the machine that does it knows how */
    otherFolder: true,
    /** rule 328: this machine can say what to offer while a rule is made */
    ideas: true,
    activity: st.activity.slice(0, 300).map((x) => ({ ...x, canPutBack: canPutBack(x) })),
    reports: st.reports.slice(0, 7),
    signIn: st.signIn ? { label: st.signIn.label, again: !!st.signIn.again, userCode: st.signIn.userCode, url: st.signIn.url, expiresAt: st.signIn.expiresAt } : null,
    running: !!busy().pass,
  };
}

// ─── the marketing clear-out (2026-12-20) ───

/**
 * The owner picks a mailbox and presses Scan: Daedalus reads the HEADERS of its inbox (sender, subject, date, the
 * bulk-mail headers; never a body) for the last N days, and lists the bulk senders by count, leaving out anyone the
 * owner writes to, protects or marks important. The owner ticks senders and presses one button: each is unsubscribed
 * once (only through its List-Unsubscribe header, like the 15-minute pass) and every message from it in the inbox is
 * moved to the Promotions folder (never deleted). Each sender's clear-out can be put back as a whole for 30 days.
 * Runs in the background (a big inbox takes minutes); the page polls the progress. Its own file (CLEANOUT).
 */
export interface CleanScan {
  at: number;
  days: number;
  scanned: number;
  senders: BulkSender[];
  /** sender key → its newest List-Unsubscribe headers */
  unsubs: Record<string, { u?: string; p?: string }>;
  error?: string;
}
export interface CleanDone {
  id: string;
  at: number;
  account: string;
  sender: string;
  name: string;
  moved: number;
  folder: string;
  unsubscribed?: string;
  /** the sender only unsubscribes on its own page: the owner opens it */
  link?: string;
  error?: string;
  undone?: number;
}
interface CleanFile {
  scans: Record<string, CleanScan>;
  job?: { kind: "scan" | "clear" | "put-back"; account: string; at: number; total: number; done: number; finished?: number; said?: string; error?: string };
  done: CleanDone[];
}
const readClean = async (): Promise<CleanFile> => ({ scans: {}, done: [], ...(await readJson<Partial<CleanFile>>(CLEANOUT, {})) });
const saveClean = (c: CleanFile) => writeJson(CLEANOUT, { ...c, done: c.done.slice(0, 1000) });
let cleaning = false;

export async function cleanoutView() {
  const c = await readClean();
  const job = c.job && !c.job.finished && !cleaning && Date.now() - c.job.at > 3 * 3600_000 ? { ...c.job, finished: c.job.at, error: "It stopped (the server restarted): start it again." } : c.job;
  const scans: Record<string, Omit<CleanScan, "unsubs">> = {};
  for (const [k, v] of Object.entries(c.scans)) scans[k] = { at: v.at, days: v.days, scanned: v.scanned, senders: v.senders, error: v.error };
  return { scans, job: job ?? null, done: c.done.slice(0, 200).map((d) => ({ ...d, canPutBack: !d.undone && d.moved > 0 && Date.now() - d.at < 30 * 86_400_000 })), running: cleaning };
}

async function startClean(kind: NonNullable<CleanFile["job"]>["kind"], account: string, total: number, work: (c: CleanFile, step: () => Promise<void>) => Promise<string>): Promise<string> {
  if (cleaning) throw Object.assign(new Error("A scan or clear-out is already running: wait for it to finish."), { status: 409 });
  cleaning = true;
  const c = await readClean();
  c.job = { kind, account, at: Date.now(), total, done: 0 };
  await saveClean(c);
  void (async () => {
    try {
      const said = await work(c, async () => {
        c.job!.done++;
        if (c.job!.done % 5 === 0) await saveClean(c);
      });
      c.job = { ...c.job!, finished: Date.now(), said };
    } catch (e) {
      c.job = { ...c.job!, finished: Date.now(), error: (e as Error).message.slice(0, 300) };
    } finally {
      cleaning = false;
      await saveClean(c).catch(() => {});
    }
  })();
  return kind === "scan" ? "Scanning: the list appears here in a minute or two." : "Started: progress shows here.";
}

async function cleanAccount(id: string): Promise<MailAccount> {
  const a = (await readAccounts()).find((x) => x.id === id && (x.secret || x.refresh));
  if (!a) throw Object.assign(new Error("No such connected mailbox."), { status: 404 });
  return a;
}
export const imapFor = async (a: MailAccount) => {
  const c = new Imap({ host: IMAP_SERVERS[a.provider as "gmail" | "icloud"].imap, user: a.address, pass: a.secret ?? "" });
  await c.connect();
  return c;
};

export async function cleanoutScan(account: string, days = 180): Promise<string> {
  const a = await cleanAccount(account);
  const d = Math.max(7, Math.min(730, Math.round(days)));
  return startClean("scan", a.id, 0, async (c) => {
    const since = Date.now() - d * 86_400_000;
    const heads: (BulkHeader & { u?: string; p?: string })[] = [];
    if (a.provider === "microsoft") {
      for (const m of await inboxHeaders(await graphToken(a), since, 3000)) {
        const hs = m.internetMessageHeaders ?? [];
        const h = (n: string) => hs.find((x) => x.name.toLowerCase() === n)?.value;
        heads.push({ from: `${m.from?.emailAddress?.name ?? ""} <${m.from?.emailAddress?.address ?? ""}>`, subject: m.subject ?? "", date: Date.parse(m.receivedDateTime) || 0, hasUnsub: !!h("list-unsubscribe"), bulk: looksBulk(hs.map((x) => `${x.name}: ${x.value}`).join("\n")), u: h("list-unsubscribe"), p: h("list-unsubscribe-post") });
      }
    } else {
      const imap = await imapFor(a);
      try {
        await imap.select("INBOX");
        const uids = (await imap.searchSince(since)).slice(-3000);
        c.job!.total = uids.length;
        for (const m of await imap.headers(uids)) heads.push({ from: m.from, subject: m.subject, date: m.date, hasUnsub: !!m.listUnsubscribe, bulk: looksBulk(m.raw), u: m.listUnsubscribe, p: m.listUnsubscribePost });
      } finally {
        await imap.close().catch(() => {});
      }
    }
    c.job!.done = heads.length;
    const s = await readSettings();
    const st = await readState();
    const wrote = st.wroteTo?.[a.id]?.addrs ?? null;
    const senders = bulkSenders(heads, { known: (from) => wrote !== null && knownSender(from, { wroteTo: wrote, own: [a.address], protectedSenders: s.protectedSenders }), protectedSenders: s.protectedSenders, vips: s.vips });
    const unsubs: CleanScan["unsubs"] = {};
    const newest = [...heads].sort((x, y) => y.date - x.date);
    for (const x of senders) {
      const h = newest.find((m) => m.u && addressOf(m.from) === x.key);
      if (h) unsubs[x.key] = { u: h.u, p: h.p };
    }
    c.scans[a.id] = { at: Date.now(), days: d, scanned: heads.length, senders, unsubs };
    return `Scanned ${counted(heads.length, "message")}: ${counted(senders.length, "bulk sender")}, ${counted(senders.reduce((n, x) => n + x.count, 0), "message")} from them.`;
  });
}

export async function cleanoutApply(account: string, keys: string[], unsubscribe: boolean): Promise<string> {
  const a = await cleanAccount(account);
  const c0 = await readClean();
  const scan = c0.scans[a.id];
  if (!scan) throw Object.assign(new Error("Scan this mailbox first."), { status: 400 });
  const pick = scan.senders.filter((x) => keys.includes(x.key));
  if (!pick.length) throw Object.assign(new Error("Tick at least one sender."), { status: 400 });
  const s = await readSettings();
  const wanted = s.folders.promo || DEFAULT_FOLDERS.promo;
  return startClean("clear", a.id, pick.length, async (c, step) => {
    let moved = 0;
    let unsubbed = 0;
    const imap = a.provider === "microsoft" ? undefined : await imapFor(a);
    let folder = wanted;
    try {
      if (imap) {
        folder = await imapFolder(a, imap, wanted);
        await imap.select("INBOX");
      }
      const token = a.provider === "microsoft" ? await graphToken(a) : "";
      const dest = token ? await folderId(token, a.id, folder) : "";
      for (const x of pick) {
        const row: CleanDone = { id: crypto.randomBytes(5).toString("hex"), at: Date.now(), account: a.id, sender: x.key, name: x.name, moved: 0, folder };
        try {
          const h = scan.unsubs[x.key];
          if (unsubscribe && h?.u) {
            const done = await doAction(a, imap, { id: "", from: x.key, subject: "", unsub: parseUnsub(h.u, h.p) }, { ref: "", kind: "unsubscribe", mode: "auto", why: "clear-out" });
            if (done.kind === "unsubscribed") {
              row.unsubscribed = done.detail;
              unsubbed++;
            } else row.link = done.detail;
          }
          if (imap) {
            const found = await imap.searchFrom(x.key);
            // the server matches a substring ("news@x.com" also finds "breakingnews@x.com"): keep exact senders only
            const exact = found.length ? (await imap.headers(found)).filter((m) => addressOf(m.from) === x.key).map((m) => m.uid) : [];
            for (let i = 0; i < exact.length; i += 200) await imap.move(exact.slice(i, i + 200), folder);
            row.moved = exact.length;
          } else {
            for (const id of await messagesFrom(token, "inbox", x.key, 2000)) {
              await moveTo(token, id, dest);
              row.moved++;
            }
          }
        } catch (e) {
          row.error = (e as Error).message.slice(0, 200);
        }
        moved += row.moved;
        c.done.unshift(row);
        await step();
      }
    } finally {
      await imap?.close().catch(() => {});
    }
    const sc = c.scans[a.id];
    if (sc) sc.senders = sc.senders.filter((x) => !keys.includes(x.key));
    return `Moved ${counted(moved, "message")} from ${pick.length} sender${pick.length === 1 ? "" : "s"} to ${shownFolder(folder)}${unsubscribe ? `, unsubscribed from ${unsubbed}` : ""}.`;
  });
}

/** Moves one sender's cleared-out mail back from the folder to the inbox (only that sender's, only from that folder). */
export async function cleanoutPutBack(id: string): Promise<string> {
  const c0 = await readClean();
  const d = c0.done.find((x) => x.id === id);
  if (!d || d.undone || !d.moved) throw Object.assign(new Error("That can't be put back."), { status: 400 });
  const a = await cleanAccount(d.account);
  return startClean("put-back", a.id, 1, async (c, step) => {
    let n = 0;
    if (a.provider === "microsoft") {
      const token = await graphToken(a);
      for (const mid of await messagesFrom(token, await folderId(token, a.id, d.folder), d.sender, 2000)) {
        await moveTo(token, mid, "inbox");
        n++;
      }
    } else {
      const imap = await imapFor(a);
      try {
        await imap.select(d.folder);
        const found = await imap.searchFrom(d.sender);
        const exact = found.length ? (await imap.headers(found)).filter((m) => addressOf(m.from) === d.sender).map((m) => m.uid) : [];
        for (let i = 0; i < exact.length; i += 200) await imap.move(exact.slice(i, i + 200), "INBOX");
        n = exact.length;
      } finally {
        await imap.close().catch(() => {});
      }
    }
    const row = c.done.find((x) => x.id === id);
    if (row) row.undone = Date.now();
    await step();
    return `Put ${counted(n, "message")} from ${d.sender} back in the inbox${d.unsubscribed ? " (the unsubscribe stays: subscribe again on their site if you want it back)" : ""}.`;
  });
}
