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
const OTHER_SUBJECT =
  /\b(?:api|endpoint|webhooks?|database|server error|check-?out|log-?in|sign-?in|e-?mail|delivery|traffic|payments?|search|sync|gateway|queue|backups?|jobs?|workers?|cdn|cache|admin|uploads?|downloads?|ftp|forms?)\b/i;
/** a host that is no website: "mail.garden.example", "ns1.garden.example" */
const OTHER_HOST = /^(?:mail|smtp|imap|pop3?|mx|ftp|sftp|ns|dns|vpn|db|sql|ssh)\d{0,2}\./;
/** less of something, or an outage that is planned: no website that went down */
const LESS = /\bdown (?:by |from |to )?\d+(?:[.,]\d+)? ?(?:%|percent\b|points?\b)|\bdown (?:by|from) /i;
const PLANNED = /\b(?:planned|scheduled|upcoming)\b|\bwill (?:be|go) (?:down|offline|unavailable)\b/i;
/** a certificate that is wrong, not one that ends: when it ends says nothing about that */
const WRONG_CERT = /\b(?:mismatch\w*|invalid|self-?signed|untrusted|not trusted|revoked|wrong|chain|hostname)\b/i;
/** "Checked URL: https://garden.example": what the service really looks at; its subject has only the name somebody gave it */
const LABELLED = /\b(url|web ?site|site|address|host(?:name)?|domain|target)\b([^\n:]{0,20})(?::|\n)[ \t\n|]{0,6}([^\s|<>]{4,200})/gi;
const STRONG_BEFORE = /\b(?:checked|monitored|tested|watched|affected|failing)$/i;
/** an address that only leads somewhere: "Incident URL", "Status page URL", "Login site" */
const LEADS = /\b(?:incident|alert|event|status|report|details?|dashboard|log-?in|sign-?in|manage|support|help|docs|documentation|our|company|view|settings|preferences|unsubscribe|public|contact|account|billing|short|webhook|callback|ip|e-?mail|mail|source|image|logo)(?: page| link)?$/i;
/** "garden.example/login", "garden.example:8443": one page or one door of it, not the website */
const PORT = "(?::(?!80\\b|443\\b)\\d)", PAGE = "(?:(?::\\d{2,3})?/[a-z0-9_~.-])";
const partOf = (host: string, text: string, kind: SiteKind) => new RegExp(`(?:^|[^a-z0-9.-])(?:www\\.)?${esc(host)}(?:${kind === "cert" ? PORT : `${PORT}|${PAGE}`})`, "i").test(text); // one certificate is for every page

const esc = (h: string) => h.replace(/[.]/g, "\\.");
const plain = (h: string) => h.toLowerCase().replace(/^www\./, "");
const under = (h: string, d: string) => !!d && (h === d || h.endsWith(`.${d}`));
/** the sender's own domain, without what its mail is sent from ("mail.lookout.example" → "lookout.example") */
const ownerOf = (from: string) => {
  const d = (/@([a-z0-9.-]+)/i.exec(/<([^>]+)>/.exec(from)?.[1] ?? from)?.[1] ?? "").toLowerCase();
  return d.split(".").slice(-2).join(".");
};
const ours = (found: string[], from: string): string[] => {
  const own = ownerOf(from);
  return [...new Set(found.map(plain))].filter((h) => h.includes(".") && !NO_DOMAIN.has(h.split(".").pop()!) && !under(h, own));
};
const hosts = (text: string, from: string): string[] => ours([...[...text.matchAll(HOST)].map((m) => m[2]), ...[...text.matchAll(LINK)].map((m) => m[1].replace(/\.+$/, ""))], from);

/** Words that say how something stands, when, or that it is a website at all: what is left names something else. */
const COMMON = new Set(
  ("up down back again online offline reachable unreachable available unavailable working responding answering answer respond stopped gone went goes is was are were has have been not doesn does did new started opened triggered detected reported " +
    "monitor monitors monitoring monitored website websites site web page host domain url server alert alerts alarm incident incidents outage downtime critical warning high error errors problem issue notice notification urgent failed fails failing failure check checks checked status http https www " +
    "ssl tls security certificate certificates cert expiration expires expire expiring expired expiry ends ended ending end soon will run runs running out renewal renew left valid timeout timed connection refused code " +
    "since for at on in of the an your our to from by and or no now currently still after it its this that we noticed hello hi re fw fwd " +
    "min mins minute minutes hour hours hr hrs sec second seconds day days week weeks today utc gmt est edt cet cest am pm jan feb mar apr may jun jul aug sep sept oct nov dec january february march april june july august september october november december mon tue wed thu fri sat sun monday tuesday wednesday thursday friday saturday sunday").split(" "),
);
const letters = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** What a sentence speaks of besides the website itself: "Checkout on garden.example is down" → checkout. Its own name and the sender's don't count. */
function besides(sentence: string, host: string, from: string): string[] {
  const own = letters(`${from.split("<")[0]} ${ownerOf(from)}`), its = letters(host);
  return (sentence.replace(LINK, " ").replace(HOST, " ").toLowerCase().match(/\p{L}+/gu) ?? []).filter((w) => w.length > 1 && !COMMON.has(w) && !its.includes(w) && !own.includes(w));
}
/** The websites a subject names. "Socket.io gateway" is the name of a program, not a website that is down. */
function named(subject: string, from: string): string[] {
  const list = [...subject.matchAll(HOST)].filter((m) => {
    const next = /^ +([\p{L}-]+)/u.exec(subject.slice(m.index + m[0].length))?.[1].toLowerCase();
    return !next || COMMON.has(next);
  });
  return ours(list.map((m) => m[2]), from);
}
/** Is some part of the host's own name in the subject? "Garden shop is down" and garden-shop.example */
const nameIn = (host: string, subject: string) => host.split(".").slice(0, -1).some((l) => l.length > 3 && letters(subject).includes(letters(l)));

export type SiteKind = "down" | "cert";
export interface SiteAsked {
  host: string;
  kind: SiteKind;
  /** the alert is about one page, a port or a word on it, or may be: that the front page answers is worth saying, and settles nothing */
  part?: true;
}

/** Does this email say that a website is down, or that its certificate runs out? */
export function alertKind(m: { subject: string; text?: string }): SiteKind | null {
  const subject = m.subject.slice(0, 300), text = (m.text ?? "").slice(0, 600);
  if (PLANNED.test(subject) || /\b(?:planned|scheduled) (?:maintenance|downtime|outage|work)\b|\bwill be (?:down|offline|unavailable)\b/i.test(text) || LESS.test(subject)) return null;
  if (CERT.test(subject) && ENDS.test(subject)) return WRONG_CERT.test(subject) ? null : "cert";
  return DOWN.test(subject) || (/\b(?:alert|incident|monitor|critical)\b/i.test(subject) && DOWN.test(text) && !LESS.test(text)) ? "down" : null;
}

/**
 * Which website an alert is about: the one address its text calls the checked URL, when the subject names no other; else
 * the one its subject names; else the one its text says is down. Never the sender's own address, and no guess between two.
 * `part` unless it is sure to be about the website as a whole, and that takes the whole email (`whole`).
 */
export function siteIn(m: { subject: string; text?: string; from: string; whole?: boolean }): SiteAsked | null {
  const kind = alertKind(m);
  if (!kind) return null;
  const subject = m.subject.slice(0, 300), text = (m.text ?? "").slice(0, 20_000), all = `${subject}\n${text}`;
  const labels = [...text.matchAll(LABELLED)].flatMap((x) => {
    const before = (text.slice(Math.max(0, x.index - 40), x.index).split(/[:\n|]/).pop() ?? "").trim();
    return LEADS.test(before) || LEADS.test(x[2].trim()) ? [] : [{ strong: /^(?:url|target)$/i.test(x[1]) || STRONG_BEFORE.test(before), value: x[3] }];
  });
  const called = (strong: boolean) => {
    const values = labels.filter((l) => l.strong === strong).map((l) => l.value), links = values.filter((v) => /^https?:/i.test(v));
    return [...new Set((links.length ? links : values).flatMap((v) => hosts(v, m.from)))];
  };
  const inSubject = named(subject, m.from), strong = called(true);
  if (inSubject.length > 1) return null;
  const says = (host: string, sure: boolean): SiteAsked => ({
    host,
    kind,
    ...(!m.whole || !sure || OTHER_HOST.test(`${host}.`) || OTHER.test(all) || OTHER_SUBJECT.test(subject.replace(LINK, " ").replace(HOST, " ")) || partOf(host, all, kind) ? { part: true as const } : {}),
  });
  const own = inSubject[0];
  if (strong.length === 1 && (!own || under(own, strong[0]) || under(strong[0], own))) return says(strong[0], true);
  if (own) return !strong.length || DOWN.test(subject) || kind === "cert" ? says(own, !besides(subject, own, m.from).length) : null;
  if (strong.length) return null;
  const weak = called(false).filter((h) => nameIn(h, subject));
  if (weak.length === 1) return says(weak[0], true);
  // "garden.example went down": the text says it in so many words, and names no other
  const start = text.slice(0, 600), only = hosts(start, m.from);
  if (only.length !== 1) return null;
  const at = kind === "cert" ? CERT : new RegExp(`(?:^|[^a-z0-9.-])(?:www\\.)?${esc(only[0])}(?:[/?:]\\S*)?[)"”'>]? +(?:web ?site |site )?(?:${DOWN.source})`, "i");
  const sentence = start.split(/[.!?]\s|[\r\n]+/).find((x) => hosts(x, m.from).length === 1 && at.test(x) && (kind === "down" || ENDS.test(x)));
  return sentence ? says(only[0], !besides(sentence, only[0], m.from).length) : null;
}

/** What one look found. `until`: when its certificate ends. `unsure`: it answered a program in a way that says nothing ("it says 403"). `valid` false: a certificate nobody vouches for. */
export interface Found { ok: boolean; what: string; until?: number; unsure?: boolean; valid?: boolean }
export interface SiteLook extends SiteAsked {
  /** the last look */
  at: number;
  what: string;
  /** the last look couldn't tell */
  unsure?: true;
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
  const ok = site.kind === "down" ? f.ok && !f.unsure : !!f.until && f.valid !== false && (f.until - now >= RENEWED || (!!first && f.until - first > 5 * DAY && f.until > now));
  const what = site.kind === "down" || !f.until ? f.what : `its certificate ${f.until > now ? "ends" : "ended"} ${new Date(f.until).toLocaleDateString("en-US", { month: "short", day: "numeric" })}${f.valid === false && f.until > now ? ", but nobody vouches for it" : ""}`;
  return { ...site, at: now, what, ...(f.unsure ? { unsure: true as const } : {}), ...(ok ? { ok: prev?.ok ?? now } : {}), row: ok ? (prev?.ok ? prev.row : 0) + 1 : 0, ...(f.until ? { until: f.until, first } : {}) };
}

/** It answered twice in a row, for one answer may be luck; a renewed certificate is one. */
const sure = (s: SiteLook) => !!s.ok && s.row >= (s.kind === "cert" ? 1 : 2);
/** Over, unless the alert is about something the front page says nothing of. */
export const isBack = (s: SiteLook | undefined): boolean => !!s && !s.part && sure(s);
/** It answered once, a moment ago: the alarm waits for the second look. */
export const mayBeBack = (s: SiteLook | undefined, now: number): boolean => !!s?.ok && !s.part && !sure(s) && now - s.at < 5 * MIN;

/** Is it time for a look? At once, then often in the first hour and seldom after a day; a certificate four times a day. `tried`: a look that found nothing out. */
export function lookDue(x: { at: number; site?: SiteLook; tried?: number }, now: number, kind = x.site?.kind): boolean {
  const age = now - x.at, s = x.site;
  if (age > (kind === "cert" ? 45 : 7) * DAY) return false;
  if (x.tried && now - x.tried < (kind === "cert" ? 6 * H : 5 * MIN)) return false;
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
  if (s.kind === "cert" && s.part) return `Daedalus looked at the website ${s.host} at ${clock(s.at, now)}: ${s.what}; the email may be about another certificate`;
  if (s.kind === "cert") return s.ok ? `The certificate of ${s.host} was renewed (${clock(s.at, now)})` : `Daedalus looked at ${clock(s.at, now)}: ${s.what}`;
  if (s.unsure) return `Daedalus can't tell whether ${s.host} is up (${s.what} to a program, ${clock(s.at, now)})`;
  if (s.ok && s.part) return `The front page of ${s.host} answers (Daedalus looked, ${clock(s.at, now)}); the email may be about another part of it`;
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
    const s = siteIn({ subject: x.subject, from: x.from, whole: true });
    if (s?.host !== host || s.kind !== "down" || s.part) continue;
    const m = matter(x.subject);
    if (/^[a-z]+ [a-z]*-?\d+$/.test(m)) numbered.add(m);
    else {
      if (x.at - last >= H / 2) loose++;
      last = x.at;
    }
  }
  return numbered.size + loose;
}
