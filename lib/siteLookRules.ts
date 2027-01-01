/**
 * Rule 355: an email says that a website is down, and by the time the owner reads it nobody knows whether it still is.
 * Daedalus looks itself: before it rings, and while the card waits. Here is which website an email is about, how often
 * it is looked at, and what is said. Pure, no imports (scripts/test-site-look.mjs). The looking: lib/siteLook.ts.
 */

const DOWN = /\b(?:went|goes|is|are|was|gone) (?:now |currently )?(?:down|offline|unreachable|unavailable|not responding|not reachable)\b|\b(?:doesn['’]t|does not|not|stopped) (?:answer|respond)(?:ing)?\b|\[DOWN\]|^\s*down\s*[:|]|\b(?:downtime|outage)\b/i;
const CERT = /\b(?:ssl|tls|https?|security)? ?certificates?\b|\bssl\b|\btls\b/i;
const ENDS = /\bexpir\w*|\b(?:ends|ending|run(?:s|ning)? out|renew\w*)\b/i;
/** ends like a domain, but is a file or a library: "index.php", "node.js" */
const NO_DOMAIN = new Set("js ts jsx tsx mjs md txt html htm css json xml yml yaml csv pdf png jpg jpeg gif svg webp zip exe dll log php py rb sh bat cmd ps doc docx xls xlsx ppt pptx eml ics aspx jsp sql ini cfg conf map lock".split(" "));
const HOST = /(^|[^\p{L}\p{N}@._/-])((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){1,4}[a-z]{2,24})(?![\p{L}\p{N}@_-]|\.[a-z0-9])/giu;
const LINK = /\bhttps?:\/\/([a-z0-9.-]{4,120})/gi;

/** what a front page says nothing about: a mail server, a port of its own, a word that should stand on a page */
const OTHER = /\bport:? ?#?(?!80\b|443\b)\d{2,5}\b|\b(?:keyword|smtp|imap|pop3|ftp|sftp|ssh|dns|heartbeat|cron)\b/i;
const OTHER_SUBJECT = /\b(?:api|endpoint|webhook|database|server error)\b/i;
/** "Checked URL: https://garden.example": what the service really looks at; its subject has only the name somebody gave it */
const LABELLED = /\b(?:url|web ?site|site|address|host(?:name)?|domain|target)\b[^\n:]{0,20}(?::|\n)[ \t\n|]{0,6}([^\s|<>]{4,200})/gi;
/** "garden.example/login", "garden.example:8443": one page or one door of it, not the website */
const partOf = (host: string, text: string) => new RegExp(`(?:^|[^a-z0-9.-])(?:www\\.)?${host.replace(/[.]/g, "\\.")}(?::(?!80\\b|443\\b)\\d|(?::\\d{2,3})?/[a-z0-9_~.-])`, "i").test(text);

const plain = (h: string) => h.toLowerCase().replace(/^www\./, "");
const under = (h: string, d: string) => !!d && (h === d || h.endsWith(`.${d}`));
/** the sender's own domain, without what its mail is sent from ("mail.lookout.example" → "lookout.example") */
const ownerOf = (from: string) => {
  const d = (/@([a-z0-9.-]+)/i.exec(/<([^>]+)>/.exec(from)?.[1] ?? from)?.[1] ?? "").toLowerCase();
  return d.split(".").slice(-2).join(".");
};
const hosts = (text: string, from: string, links: boolean): string[] => {
  const own = ownerOf(from);
  const found = [...[...text.matchAll(HOST)].map((m) => m[2]), ...(links ? [...text.matchAll(LINK)].map((m) => m[1].replace(/\.+$/, "")) : [])].map(plain);
  return [...new Set(found)].filter((h) => h.includes(".") && !NO_DOMAIN.has(h.split(".").pop()!) && !under(h, own));
};

export type SiteKind = "down" | "cert";
export interface SiteAsked {
  host: string;
  kind: SiteKind;
  /** the alert is about one page, a port or a word on it: that the front page answers is worth saying, and settles nothing */
  part?: true;
}

/** Does this email say that a website is down, or that its certificate runs out? */
export function alertKind(m: { subject: string; text?: string }): SiteKind | null {
  const subject = m.subject.slice(0, 300), text = (m.text ?? "").slice(0, 600);
  if (CERT.test(subject) && ENDS.test(`${subject} ${text}`)) return "cert";
  return DOWN.test(subject) || (/\b(?:alert|incident|monitor|critical)\b/i.test(subject) && DOWN.test(text)) ? "down" : null;
}

/**
 * Which website an alert is about: the one address its text calls the URL (or the site, the host), else the one its
 * subject names, else the only one at the start of its text. Never the sender's own address, and no guess between two.
 */
export function siteIn(m: { subject: string; text?: string; from: string }): SiteAsked | null {
  const kind = alertKind(m);
  if (!kind) return null;
  const subject = m.subject.slice(0, 300), text = (m.text ?? "").slice(0, 20_000);
  const values = [...text.matchAll(LABELLED)].map((x) => x[1]), links = values.filter((v) => /^https?:/i.test(v));
  const called = [...new Set((links.length ? links : values).flatMap((v) => hosts(v, m.from, true)))];
  const named = hosts(subject, m.from, false);
  const told = called.length === 1 ? called : named.length ? named : hosts(text.slice(0, 600), m.from, true);
  if (told.length !== 1) return null;
  const all = `${subject}\n${text}`;
  return { host: told[0], kind, ...(kind === "down" && (OTHER.test(all) || OTHER_SUBJECT.test(subject) || partOf(told[0], all)) ? { part: true as const } : {}) };
}

/** What one look found. `until`: when its certificate ends. */
export interface Found { ok: boolean; what: string; until?: number }
export interface SiteLook extends SiteAsked {
  /** the last look */
  at: number;
  what: string;
  /** since when it has answered, and how many looks in a row said so */
  ok?: number;
  row: number;
  /** when the certificate ends; `first`: when it ended at the first look */
  until?: number;
  first?: number;
}

const MIN = 60_000, H = 60 * MIN, DAY = 24 * H;
/** a certificate that lasts this long yet is one that was renewed already */
const RENEWED = 45 * DAY;

export function afterLook(prev: SiteLook | undefined, site: SiteAsked, f: Found, now: number): SiteLook {
  const first = prev?.first ?? f.until;
  // a certificate ends later than it did: it was renewed
  const ok = site.kind === "down" ? f.ok : !!f.until && (f.until - now >= RENEWED || (!!first && f.until - first > 5 * DAY && f.until > now));
  const what = site.kind === "down" || !f.until ? f.what : `its certificate ${f.until > now ? "ends" : "ended"} ${new Date(f.until).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
  return { ...site, at: now, what, ...(ok ? { ok: prev?.ok ?? now } : {}), row: ok ? (prev?.ok ? prev.row : 0) + 1 : 0, ...(f.until ? { until: f.until, first } : {}) };
}

/** It answered twice in a row, for one answer may be luck; a renewed certificate is one. */
const sure = (s: SiteLook) => !!s.ok && s.row >= (s.kind === "cert" ? 1 : 2);
/** Over, unless the alert is about something the front page says nothing of. */
export const isBack = (s: SiteLook | undefined): boolean => !!s && !s.part && sure(s);
/** It answered once, a moment ago: the alarm waits for the second look. */
export const mayBeBack = (s: SiteLook | undefined, now: number): boolean => !!s?.ok && !s.part && !sure(s) && now - s.at < 5 * MIN;

/** Is it time for a look? At once, then often in the first hour and seldom after a day; a certificate four times a day. */
export function lookDue(x: { at: number; site?: SiteLook }, now: number): boolean {
  const age = now - x.at, s = x.site;
  if (age > (s?.kind === "cert" ? 45 : 7) * DAY) return false;
  if (!s) return true;
  const every = s.kind === "cert" ? 6 * H : s.ok && !sure(s) ? MIN / 2 : age < H ? 5 * MIN : age < 6 * H ? 15 * MIN : age < DAY ? H : 3 * H;
  return now - s.at >= every;
}

const clock = (t: number, now: number) => {
  const d = new Date(t), day = d.toDateString() === new Date(now).toDateString() ? {} : ({ month: "short", day: "numeric" } as const);
  return d.toLocaleString("en-US", { ...day, hour: "numeric", minute: "2-digit" });
};
/** What the last look found, in a line. "" before the first. */
export function siteSays(s: SiteLook | undefined, now: number): string {
  if (!s) return "";
  if (s.kind === "cert") return s.ok ? `The certificate of ${s.host} was renewed (${clock(s.at, now)})` : `Daedalus looked at ${clock(s.at, now)}: ${s.what}`;
  if (s.ok && s.part) return `The front page of ${s.host} answers (Daedalus looked, ${clock(s.at, now)}); the email is about another part of it`;
  return s.ok ? `${s.host} answers now (Daedalus looked, ${clock(s.at, now)})` : `${s.host} doesn't answer Daedalus either (${s.what}, ${clock(s.at, now)})`;
}
/** The same for a card, with how often this website was reported down. "" when there is nothing to say. */
export const siteWords = (s: SiteLook | undefined, times: number | undefined, now: number): string =>
  [siteSays(s, now), times ? `reported down ${times} times in 7 days` : ""].filter(Boolean).join(" · ");
/** The line for the phone once it is over, and its heading. */
export const backWords = (s: SiteLook): { title: string; says: string } =>
  s.kind === "cert" ? { title: `The certificate of ${s.host} was renewed`, says: `It was renewed: ${s.what}` } : { title: `${s.host} answers again`, says: "It answers again, Daedalus looked" };

/**
 * How often was this website reported down in the last seven days? An incident with a number is one however many emails
 * it sends; without one, reports less than half an hour apart are one.
 */
export function timesDown(list: { at: number; subject: string; from: string }[], host: string, matter: (subject: string) => string, now: number): number {
  const numbered = new Set<string>();
  let loose = 0, last = -Infinity;
  for (const x of [...list].sort((a, b) => a.at - b.at)) {
    if (now - x.at > 7 * DAY || x.at > now) continue;
    const s = siteIn({ subject: x.subject, from: x.from });
    if (s?.host !== host || s.kind !== "down") continue;
    const m = matter(x.subject);
    if (/^[a-z]+ [a-z]*-?\d+$/.test(m)) numbered.add(m);
    else {
      if (x.at - last >= H / 2) loose++;
      last = x.at;
    }
  }
  return numbered.size + loose;
}
