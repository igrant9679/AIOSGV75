import { modelFor } from "./aiModels";
import { isAuthExpired } from "./signInRules";
import { mustRead, readStored, replaceFile } from "./safeWrite";
import { draftHref } from "./draftRules";
import crypto from "crypto";
import fsp from "fs/promises";
import path from "path";
import { realLinks, shownText } from "./mailRules";
import { briefPrompt, briefWhy, followUpPrompt, meetingLink, othersIn, parseDraft, parseIcs, seriesOf, wantsBrief, type BriefChoice, type CalEvent, type Person } from "./meetingRules";
import { wholeText } from "./wholeText";
import { senders } from "./mailSend";

/**
 * Rule 144: meeting prep. Runs on the agents' home (lib/agentHome.ts) with the email agent. Calendars are read from
 * (a) a calendar's secret iCalendar address (Google's "Secret address in iCal format", Outlook's published ICS,
 * an iCloud public link): credential-like, kept only in data/meeting-calendars.json on the home, added at a machine's
 * own screen, never shown back in full; and (b) the email agent's Microsoft mailboxes (Calendars.Read, same sign-in).
 * Shortly before a meeting with someone else, Claude (tools off, everything fenced as data) writes a brief from what
 * Daedalus already knows: the email agent's notes on those addresses, session notes and what was said, Work items for
 * the client. Sent to the phone and Telegram. After the meeting a follow-up email is drafted; only the owner's Send
 * sends it. Background work is held by the fleet pause (rule 32). The route only leaves requests; the scheduler's
 * instance carries them out (rule 1).
 */

const DATA = path.join(process.cwd(), "data");
const FILE = path.join(DATA, "meetings.json");
const CALS = path.join(DATA, "meeting-calendars.json");
const AHEAD_MS = 36 * 3600e3;
const BEHIND_MS = 12 * 3600e3;
const REFRESH_MS = 10 * 60_000;
const MAX_BRIEFS_A_DAY = 20;

export interface MeetingSettings {
  leadMinutes: number;
  briefs: boolean;
  followups: boolean;
  /** only meetings with someone else in them (or a call link) */
  onlyWithOthers: boolean;
}
interface Calendar {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  addedAt: number;
  lastOk?: number;
  lastError?: string;
  events?: number;
}
export interface Brief {
  key: string;
  title: string;
  start: number;
  end: number;
  others: Person[];
  client?: string | null;
  text?: string;
  error?: string;
  at: number;
  sources: string[];
  notes?: string;
  followUp?: { to: string; subject: string; text: string; at: number; sentAt?: number; sentFrom?: string; error?: string };
  followUpTried?: number;
  dismissed?: boolean;
  /** rule 391: the mailbox whose calendar it stood in */
  mailbox?: string;
  /** rule 321: the owner asked for this brief, the entry itself is no meeting: no follow-up by itself */
  onlyAsked?: true;
}
interface Store {
  settings: MeetingSettings;
  events: CalEvent[];
  refreshedAt?: number;
  sourceErrors: { source: string; error: string }[];
  briefs: Brief[];
  /** event keys asked for on the page: brief now */
  asked: string[];
  /** brief keys asked to draft the follow-up again (with the owner's notes) */
  redraft: string[];
  refreshAsked?: number;
  /** rule 321: the owner's own word per entry's name (`seriesOf`), newest last */
  choices: Record<string, BriefChoice>;
}
const DEFAULTS: MeetingSettings = { leadMinutes: 60, briefs: true, followups: true, onlyWithOthers: true };

async function readJson<T>(f: string, fallback: T): Promise<T> {
  try {
    return (await readStored(f)) as T;
  } catch {
    return fallback;
  }
}
async function writeJson(f: string, v: unknown): Promise<void> {
  await fsp.mkdir(DATA, { recursive: true });
  await replaceFile(f, JSON.stringify(v, null, 1));
}
async function read(): Promise<Store> {
  const j = await readJson<Partial<Store>>(FILE, {});
  return { settings: { ...DEFAULTS, ...(j.settings ?? {}) }, events: j.events ?? [], refreshedAt: j.refreshedAt, sourceErrors: j.sourceErrors ?? [], briefs: j.briefs ?? [], asked: j.asked ?? [], redraft: j.redraft ?? [], refreshAsked: j.refreshAsked, choices: j.choices ?? {} };
}
/** Read-modify-write, so the route's small changes and the tick's long work don't overwrite each other. */
async function update(fn: (s: Store) => void): Promise<Store> {
  const s = await read();
  mustRead(FILE);
  fn(s);
  s.briefs = s.briefs.filter((b) => b.start > Date.now() - 60 * 86_400_000).sort((a, b) => b.start - a.start).slice(0, 300);
  await writeJson(FILE, s);
  return s;
}
const readCals = async () => (await readJson<{ calendars?: Calendar[] }>(CALS, {})).calendars ?? [];
const saveCals = (calendars: Calendar[]) => writeJson(CALS, { calendars });

/** What the page may see of a calendar: never its secret address. */
const publicCal = (c: Calendar) => {
  let host = "";
  try {
    host = new URL(c.url).hostname;
  } catch {}
  return { id: c.id, name: c.name, host, enabled: c.enabled, addedAt: c.addedAt, lastOk: c.lastOk, lastError: c.lastError, events: c.events };
};

// ─── reading calendars ───

async function getIcs(url0: string): Promise<string> {
  const { privateHost } = await import("./webWatchRules");
  let url = url0.replace(/^webcal:\/\//i, "https://");
  for (let hop = 0; hop < 5; hop++) {
    const u = new URL(url);
    if (u.protocol !== "https:") throw new Error("Calendar addresses must start with https:// (or webcal://).");
    if (privateHost(u.hostname)) throw new Error("That address is on a private network.");
    const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(30_000), headers: { "user-agent": "Daedalus-calendar/1", accept: "text/calendar,*/*" } });
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
      url = new URL(r.headers.get("location")!, url).toString();
      continue;
    }
    if (!r.ok) throw new Error(`The calendar answered ${r.status}${r.status === 404 || r.status === 401 || r.status === 403 ? " (the secret address may have been reset: copy it again)" : ""}.`);
    const t = await r.text();
    if (t.length > 20 * 1024 * 1024) throw new Error("That calendar is over 20 MB.");
    if (!/BEGIN:VCALENDAR/.test(t)) throw new Error("That address didn't return a calendar (iCal) file.");
    return t;
  }
  throw new Error("Too many redirects.");
}

function fromGraph(e: import("./mailGraph").GraphEvent, source: string): CalEvent | null {
  const st = e.start?.dateTime ? Date.parse(`${e.start.dateTime.replace(/Z?$/, "")}Z`) : NaN;
  const en = e.end?.dateTime ? Date.parse(`${e.end.dateTime.replace(/Z?$/, "")}Z`) : NaN;
  if (!Number.isFinite(st)) return null;
  const text = realLinks(e.body?.content?.trim() || e.bodyPreview || "");
  const p = (x?: { emailAddress?: { name?: string; address?: string } }): Person => ({ name: x?.emailAddress?.name?.slice(0, 80), email: x?.emailAddress?.address?.toLowerCase().slice(0, 120) });
  return {
    key: `${e.id}|${st}`,
    uid: e.id,
    title: (e.subject ?? "(no title)").slice(0, 200),
    start: st,
    end: Number.isFinite(en) ? en : st,
    allDay: Boolean(e.isAllDay),
    location: e.location?.displayName?.slice(0, 300),
    description: shownText(text).slice(0, 3000) || undefined,
    organizer: e.organizer ? p(e.organizer) : undefined,
    attendees: (e.attendees ?? []).map((a): Person => ({ ...p(a), ...(a.status?.response === "declined" ? { no: true as const } : {}) })).filter((x) => x.email || x.name).slice(0, 60),
    link: meetingLink(e.onlineMeeting?.joinUrl, realLinks(e.location?.displayName ?? ""), text),
    cancelled: Boolean(e.isCancelled),
    ...(e.responseStatus?.response === "declined" ? { declined: true } : {}),
    source,
  };
}

async function refresh(): Promise<void> {
  const now = Date.now();
  const from = now - BEHIND_MS, to = now + AHEAD_MS;
  const events: CalEvent[] = [];
  const errors: { source: string; error: string }[] = [];
  const cals = await readCals();
  for (const c of cals.filter((x) => x.enabled)) {
    try {
      const evs = parseIcs(await getIcs(c.url), from, to, c.name).map((x) => (x.link ? x : { ...x, link: meetingLink(realLinks(x.location ?? ""), realLinks(x.description ?? "")) }));
      events.push(...evs);
      c.lastOk = Date.now();
      c.lastError = undefined;
      c.events = evs.length;
    } catch (e) {
      c.lastError = (e as Error).message.slice(0, 300);
      errors.push({ source: c.name, error: c.lastError });
    }
  }
  if (cals.length) await saveCals(cals);
  // Microsoft mailboxes the email agent signed in to
  try {
    const { connectedAccounts, graphToken } = await import("./mailAgent");
    const { calendarView } = await import("./mailGraph");
    for (const a of (await connectedAccounts()).filter((x) => x.provider === "microsoft")) {
      try {
        const list = await calendarView(await graphToken(a), from, to);
        for (const g of list) {
          const e = fromGraph(g, a.label);
          if (e) events.push({ ...e, mailbox: a.id });
        }
      } catch (e) {
        const m = (e as Error).message;
        errors.push({ source: a.label, error: /403|denied|scope|Forbidden/i.test(m) ? "Sign this mailbox in again in Email (the calendar permission is new)." : m.slice(0, 300) });
      }
    }
  } catch {}
  // one meeting in two calendars: same title and start
  const seen = new Set<string>();
  const unique = events.filter((e) => {
    const k = `${e.title.toLowerCase()}|${e.start}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  await update((s) => {
    s.events = unique.sort((a, b) => a.start - b.start).slice(0, 400);
    s.refreshedAt = Date.now();
    s.sourceErrors = errors;
    s.refreshAsked = undefined;
  });
}

// ─── the brief ───

async function ownAddresses(): Promise<string[]> {
  try {
    const { connectedAccounts } = await import("./mailAgent");
    return (await connectedAccounts()).map((a) => a.address.toLowerCase());
  } catch {
    return [];
  }
}

async function gather(e: CalEvent, others: Person[]): Promise<{ ctx: { label: string; text: string }[]; client: string | null; sources: string[] }> {
  const ctx: { label: string; text: string }[] = [];
  const sources: string[] = [];
  const { clientInText } = await import("./outputsRules");
  const { areaNames } = await import("./levelup");
  const extra = areaNames().filter((n) => n !== "Personal");
  const domains = others.map((p) => p.email?.split("@")[1]?.split(".")[0] ?? "").filter(Boolean);
  const client = clientInText([e.title, e.description ?? "", ...others.map((p) => p.name ?? ""), ...domains].join(" "), extra);
  // the email agent's notes on these people
  const addrs = others.map((p) => p.email).filter((x): x is string => !!x);
  if (addrs.length) {
    try {
      const { mailAbout } = await import("./mailAgent");
      const m = await mailAbout(addrs);
      const lines = [
        ...m.followups.map((f) => `${new Date(f.at).toDateString()} ${f.kind} from ${f.from}: ${f.subject}: ${f.text}${f.amount ? ` (${f.amount})` : ""}${f.by ? ` by ${f.by}` : ""}`),
        ...m.activity.map((a) => `${new Date(a.at).toDateString()} mail from ${a.from}: ${a.subject}`),
      ];
      if (lines.length) {
        ctx.push({ label: "email (what the email agent noted)", text: lines.join("\n").slice(0, 5000) });
        sources.push(`${lines.length} emails`);
      }
    } catch {}
  }
  // session notes and what was said
  const words = [e.title, client ?? "", ...others.map((p) => p.name ?? "")].join(" ").replace(/[^\p{L}\p{N} .'-]/gu, " ").replace(/\s+/g, " ").trim();
  try {
    const { searchNotes } = await import("./sessionIndex");
    const q = client ?? e.title;
    const r = await searchNotes({ q, days: 120, limit: 8 });
    const lines = r.hits.map((h) => `[session note: ${h.project}, ${h.last.slice(0, 10)}] ${h.title}: ${h.summary ?? ""}${h.open?.length ? ` Open: ${h.open.join("; ")}` : ""}`);
    if (lines.length) {
      ctx.push({ label: "session notes", text: lines.join("\n").slice(0, 6000) });
      sources.push(`${lines.length} session notes`);
    }
  } catch {}
  try {
    const { recallPassages } = await import("./talos");
    const said = await recallPassages(words);
    if (said.trim()) {
      ctx.push({ label: "what was said in chats and sessions", text: said.slice(0, 7000) });
      sources.push("past chats");
    }
  } catch {}
  // Work items for the client
  if (client) {
    try {
      const [{ readTasks }, { readAreas }, { areaOfRepo }] = await Promise.all([import("./repoTasks"), import("./levelup"), import("./levelupRules")]);
      const map = readAreas().repos;
      const tasks = (await readTasks()).filter((t) => t.status !== "dismissed" && t.closedBy !== "source" && (t.area === client || areaOfRepo(t.repo, map) === client) && (t.status !== "done" || t.updatedAt > Date.now() - 30 * 86_400_000));
      const lines = tasks.slice(0, 25).map((t) => `${t.status}: ${t.title} (${t.repo})`);
      if (lines.length) {
        ctx.push({ label: `Work items for ${client}`, text: lines.join("\n") });
        sources.push(`${lines.length} Work items`);
      }
    } catch {}
  }
  return { ctx, client, sources };
}

async function tell(title: string, body: string, tag: string, url = "/meetings"): Promise<void> {
  await import("./push").then((m) => m.sendPush({ title, body, tag, url })).catch(() => {});
  await import("./telegram").then((m) => m.sendTelegram(`📅 ${title}\n\n${body}`.slice(0, 3800), { pushed: true })).catch(() => {});
}

async function makeBrief(e: CalEvent, mine: string[], asked: boolean): Promise<void> {
  const others = othersIn(e, mine);
  const { ctx, client, sources } = await gather(e, others);
  const { claudeNoTools } = await import("./githubReport");
  const r = await claudeNoTools(briefPrompt(e, others, ctx, client), modelFor("meetings"));
  // rule 261: Claude's sign-in ran out just now: not this meeting's only try, it is made when Claude can write again
  if (!asked && isAuthExpired(r.error)) return;
  const text = r.text.trim().slice(0, 6000);
  const b: Brief = { key: e.key, title: e.title, start: e.start, end: e.end, others, client, text: text || undefined, error: text ? undefined : r.error || "No answer came back.", at: Date.now(), sources, ...(e.mailbox ? { mailbox: e.mailbox } : {}) };
  await update((s) => {
    if (asked && !wantsBrief(e, mine, s.settings.onlyWithOthers, s.choices[seriesOf(e.title)])) b.onlyAsked = true;
    s.briefs = [b, ...s.briefs.filter((x) => x.key !== e.key)];
    s.asked = s.asked.filter((k) => k !== e.key);
  });
  if (text) {
    const at = new Date(e.start).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    await tell(`Brief: ${e.title} at ${at}`, text, `meeting-${e.key.slice(-20)}`);
  }
}

async function makeFollowUp(b: Brief): Promise<void> {
  const { claudeNoTools, extractJson } = await import("./githubReport");
  const e: CalEvent = { key: b.key, uid: b.key, title: b.title, start: b.start, end: b.end, allDay: false, attendees: b.others, source: "" };
  const r = await claudeNoTools(followUpPrompt(e, b.others, b.text ?? "", b.notes ?? "", (await import("./draftRewrite")).wishesFor("meeting")), modelFor("meetings"));
  if (!b.followUp && isAuthExpired(r.error)) return; // tried again, like a brief
  const d = parseDraft(extractJson(r.text));
  const to = b.others.map((p) => p.email).filter(Boolean).join(", ");
  await update((s) => {
    const x = s.briefs.find((y) => y.key === b.key);
    if (!x) return;
    x.followUpTried = Date.now();
    x.followUp = d ? { to, subject: d.subject, text: d.text, at: Date.now() } : { to, subject: `Following up: ${b.title}`, text: "", at: Date.now(), error: r.error || "The draft didn't come back in the expected form." };
    s.redraft = s.redraft.filter((k) => k !== b.key);
  });
  if (d && !b.followUp) await tell(`Follow-up ready: ${b.title}`, `A draft to ${to || "the attendees"} is waiting for you to look over and send.`, `meeting-fu-${b.key.slice(-20)}`, draftHref(`meeting:${b.key}`));
}

let busy = false;
export async function meetingsTick(): Promise<void> {
  if (busy) return;
  const { agentHome } = await import("./agentHome");
  if (!(await agentHome()).isThis) return;
  const { moduleOn } = await import("./modules");
  if (!moduleOn("meetings")) return;
  busy = true;
  try {
    let s = await read();
    const hasSource = (await readCals()).some((c) => c.enabled) || (await import("./mailAgent").then((m) => m.connectedAccounts()).catch(() => [])).some((a) => a.provider === "microsoft");
    if (!hasSource) return;
    if (s.refreshAsked || !s.refreshedAt || Date.now() - s.refreshedAt > REFRESH_MS) {
      await refresh();
      s = await read();
    }
    const { isPaused } = await import("./fleetPause");
    if (await isPaused()) return;
    const now = Date.now();
    const mine = await ownAddresses();
    const done = new Set(s.briefs.map((b) => b.key));
    const today = s.briefs.filter((b) => b.at > now - 86_400_000).length;
    // a brief asked for on the page, else the next meeting within its lead time (one per minute)
    const asked = s.events.find((e) => s.asked.includes(e.key));
    const due = s.settings.briefs && today < MAX_BRIEFS_A_DAY ? s.events.find((e) => !done.has(e.key) && e.start > now - 5 * 60_000 && e.start - now <= s.settings.leadMinutes * 60_000 && wantsBrief(e, mine, s.settings.onlyWithOthers, s.choices[seriesOf(e.title)])) : undefined;
    // rule 261: what comes by itself waits while nothing can write; what was just asked for says why it can't
    const out = asked || !(due || s.settings.followups) ? null : await import("./standIn").then((m) => m.claudeOut());
    const next = asked ?? (out ? undefined : due);
    if (next) {
      await makeBrief(next, mine, !!asked);
      return;
    }
    // follow-ups: 10 minutes after the end (within 6 hours), or asked again with notes
    const fu = s.briefs.find((b) => s.redraft.includes(b.key)) ?? (s.settings.followups && !out ? s.briefs.find((b) => !b.dismissed && !b.followUp && !b.followUpTried && !b.onlyAsked && s.choices[seriesOf(b.title)] !== "never" && b.text && now > b.end + 10 * 60_000 && now < b.end + 6 * 3600e3 && b.others.some((p) => p.email)) : undefined);
    if (fu) await makeFollowUp(fu);
  } finally {
    busy = false;
  }
}

// ─── page ───

export async function meetingsView() {
  const s = await read();
  const cals = await readCals();
  let microsoft: { label: string }[] = [];
  try {
    microsoft = (await (await import("./mailAgent")).connectedAccounts()).filter((a) => a.provider === "microsoft").map((a) => ({ label: a.label }));
  } catch {}
  const mine = await ownAddresses();
  const now = Date.now();
  const briefKeys = new Set(s.briefs.map((b) => b.key));
  return {
    settings: s.settings,
    senders: await senders(),
    calendars: cals.map(publicCal),
    microsoft,
    refreshedAt: s.refreshedAt ?? null,
    sourceErrors: s.sourceErrors,
    upcoming: s.events.filter((e) => e.end > now - 6 * 3600e3).slice(0, 80).map((e) => ({ key: e.key, title: e.title, start: e.start, end: e.end, allDay: e.allDay, cancelled: e.cancelled, link: e.link, location: e.location, source: e.source, others: othersIn(e, mine).slice(0, 12), ...briefWhy(e, mine, s.settings.onlyWithOthers, s.choices[seriesOf(e.title)]), briefed: briefKeys.has(e.key), asked: s.asked.includes(e.key) })),
    briefs: s.briefs.filter((b) => !b.dismissed).slice(0, 60).map((b) => ({ ...b, choice: s.choices[seriesOf(b.title)] })),
    redraft: s.redraft,
  };
}

export async function meetingsPost(b: Record<string, unknown>): Promise<unknown> {
  const key = String(b.key ?? "").slice(0, 400);
  switch (b.action) {
    case "settings": {
      const v = (b.settings ?? {}) as Partial<MeetingSettings>;
      await update((s) => {
        s.settings = {
          leadMinutes: Math.min(24 * 60, Math.max(5, Math.round(Number(v.leadMinutes ?? s.settings.leadMinutes)) || 60)),
          briefs: v.briefs === undefined ? s.settings.briefs : Boolean(v.briefs),
          followups: v.followups === undefined ? s.settings.followups : Boolean(v.followups),
          onlyWithOthers: v.onlyWithOthers === undefined ? s.settings.onlyWithOthers : Boolean(v.onlyWithOthers),
        };
      });
      return { ok: true };
    }
    case "calendar-add": {
      const url = String(b.url ?? "").trim().replace(/^webcal:\/\//i, "https://");
      if (!/^https:\/\/\S+$/i.test(url)) throw Object.assign(new Error("Paste the calendar's secret address: it starts with https:// or webcal://."), { status: 400 });
      const cals = await readCals();
      if (cals.length >= 12) throw Object.assign(new Error("Twelve calendars at most."), { status: 400 });
      const name = String(b.name ?? "").trim().slice(0, 60) || new URL(url).hostname;
      await getIcs(url).catch((e: Error) => {
        throw Object.assign(new Error(`That calendar couldn't be read: ${e.message}`), { status: 400 });
      });
      cals.push({ id: crypto.randomBytes(5).toString("hex"), name, url, enabled: true, addedAt: Date.now() });
      await saveCals(cals);
      await update((s) => void (s.refreshAsked = Date.now()));
      return { ok: true };
    }
    case "calendar-toggle":
    case "calendar-remove": {
      const cals = await readCals();
      const c = cals.find((x) => x.id === b.id);
      if (!c) throw Object.assign(new Error("No such calendar."), { status: 404 });
      if (b.action === "calendar-remove") cals.splice(cals.indexOf(c), 1);
      else c.enabled = !c.enabled;
      await saveCals(cals);
      await update((s) => void (s.refreshAsked = Date.now()));
      return { ok: true };
    }
    case "refresh":
      await update((s) => void (s.refreshAsked = Date.now()));
      return { ok: true };
    case "brief":
      await update((s) => {
        if (!s.asked.includes(key)) s.asked.push(key);
      });
      return { ok: true };
    case "choice": {
      // rule 321: the owner's own word on entries of this name, from now on
      const series = seriesOf(String(b.title ?? ""));
      const choice = b.choice === "always" || b.choice === "never" ? b.choice : null;
      if (!series || !choice) throw Object.assign(new Error("Which entry, and always or never?"), { status: 400 });
      await update((s) => {
        delete s.choices[series];
        s.choices = Object.fromEntries([...Object.entries(s.choices), [series, choice] as const].slice(-300));
      });
      return { ok: true };
    }
    case "notes":
      await update((s) => {
        const x = s.briefs.find((y) => y.key === key);
        if (x) x.notes = wholeText(b.notes, 4000, "a note on a meeting");
      });
      return { ok: true };
    case "redraft":
      await update((s) => {
        const x = s.briefs.find((y) => y.key === key);
        if (x && typeof b.notes === "string") x.notes = wholeText(b.notes, 4000, "a note on a meeting");
        if (x && !s.redraft.includes(key)) s.redraft.push(key);
      });
      return { ok: true };
    case "followup-edit":
      // rule 247: the words of a drafted follow-up, changed from the Inbox's card
      await update((s) => {
        const x = s.briefs.find((y) => y.key === key);
        if (!x?.followUp) throw Object.assign(new Error("No such follow-up."), { status: 404 });
        if (x.followUp.sentAt) throw Object.assign(new Error("It was sent already."), { status: 409 });
        if (typeof b.subject === "string") x.followUp.subject = b.subject.trim().slice(0, 200);
        x.followUp.text = wholeText(b.text, 8000, "a follow-up") || x.followUp.text;
      });
      return { ok: true, said: "Saved." };
    case "dismiss":
      await update((s) => {
        const x = s.briefs.find((y) => y.key === key);
        if (x) x.dismissed = true;
      });
      return { ok: true };
    case "send": {
      const s = await read();
      const x = s.briefs.find((y) => y.key === key);
      if (!x) throw Object.assign(new Error("No such meeting."), { status: 404 });
      const to = String(b.to ?? "").split(",").map((t) => t.trim()).filter((t) => /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(t)).slice(0, 20).join(", ");
      const subject = String(b.subject ?? "").trim().slice(0, 200);
      const text = wholeText(b.text, 8000, "a follow-up");
      if (!to || !subject || !text) throw Object.assign(new Error("A recipient, a subject and the text are all needed."), { status: 400 });
      if (/\[(what we agreed|next steps)\]/i.test(text)) throw Object.assign(new Error("Fill in the [placeholders] first."), { status: 400 });
      return (await import("./drafts")).sendOnce(`meeting:${key}`, async () => {
        if ((await read()).briefs.find((y) => y.key === key)?.followUp?.sentAt) throw Object.assign(new Error("It was sent already."), { status: 409 });
        const m = await import("./mailAgent");
        const { fromView } = await import("./senderRules");
        // rule 391: from the mailbox the owner saw, else the one the meeting stood in
        const r = await m.sendAsOwner({ to, subject, text, account: typeof b.from === "string" && b.from ? b.from : fromView(await m.senders(), x.mailbox).id });
        await update((st) => {
          const y = st.briefs.find((z) => z.key === key);
          if (y) y.followUp = { ...(y.followUp ?? { at: Date.now() }), to, subject, text, sentAt: Date.now(), sentFrom: r.from, error: undefined };
        });
        return { ok: true, from: r.from, said: `Sent to ${to} from ${r.from}.` };
      });
    }
  }
  throw Object.assign(new Error("Unknown action."), { status: 400 });
}
