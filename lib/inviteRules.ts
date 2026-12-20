/**
 * Meeting invites in email (2026-12-20, rule 141). Pure: scripts/test-invites.mjs.
 *
 * An invite is an email with a calendar part (text/calendar or an .ics file, iTIP METHOD:REQUEST). Reading it:
 * `findCalendar` pulls that part out of a raw message, `parseIcs` reads its first event. Answering it (only when
 * the owner taps Accept or Decline): `replyIcs` writes the iTIP REPLY that goes back to the organizer.
 * Times: an ICS time is UTC ("Z"), a floating local time, or local to a TZID (IANA, or a Windows zone name as
 * Outlook writes them), turned into an instant with Intl (no package). `localParts` gives the day and HH:MM on
 * THIS machine's clock, which is the owner's (the mail home is the owner's PC).
 */

export interface Invite {
  method: string;
  uid: string;
  title: string;
  /** instant (ms); null when the start couldn't be read */
  start: number | null;
  end: number | null;
  allDay: boolean;
  /** YYYY-MM-DD for an all-day event */
  day: string | null;
  location: string;
  organizer: { email: string; name: string } | null;
  sequence: number;
  /** the DTSTART / DTEND / RECURRENCE-ID lines as sent, echoed in a reply */
  lines: { dtstart?: string; dtend?: string; recurrenceId?: string };
  description: string;
  /** the time zone named but not known (the start was read as this machine's local time) */
  unknownZone?: string;
}

const unfold = (s: string) => s.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "");

function decodeQp(s: string): string {
  const bytes: number[] = [];
  const t = s.replace(/=\r?\n/g, "");
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(t.slice(i + 1, i + 3))) {
      bytes.push(parseInt(t.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(t.charCodeAt(i) & 0xff);
  }
  return Buffer.from(bytes).toString("utf8");
}

/** The calendar text in a raw message (headers + body), or null. Looks at text/calendar and .ics parts. */
export function findCalendar(raw: string): string | null {
  if (!raw) return null;
  const re = /content-type:\s*(text\/calendar|application\/ics)[^\n]*(?:\n[ \t][^\n]*)*/gi;
  let m: RegExpExecArray | null;
  const norm = raw.replace(/\r\n/g, "\n");
  while ((m = re.exec(norm))) {
    // the part's headers run from the start of its line to the first blank line
    const lineStart = norm.lastIndexOf("\n", m.index) + 1;
    const blank = norm.indexOf("\n\n", m.index);
    if (blank < 0) continue;
    const headers = norm.slice(lineStart, blank);
    const enc = /content-transfer-encoding:\s*([\w-]+)/i.exec(headers)?.[1]?.toLowerCase() ?? "7bit";
    const rest = norm.slice(blank + 2);
    const endAt = rest.search(/\n--[^\n]*/);
    const body = endAt >= 0 ? rest.slice(0, endAt) : rest;
    const text = enc === "base64" ? Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf8") : enc === "quoted-printable" ? decodeQp(body) : body;
    if (/BEGIN:VCALENDAR/i.test(text)) return text.slice(text.search(/BEGIN:VCALENDAR/i));
  }
  // a message whose whole body is the calendar
  const at = norm.search(/^BEGIN:VCALENDAR/im);
  if (at >= 0) {
    const end = norm.search(/^END:VCALENDAR/im);
    return norm.slice(at, end > at ? end + "END:VCALENDAR".length : undefined);
  }
  return null;
}

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
  line: string;
}
function props(block: string): Prop[] {
  const out: Prop[] = [];
  for (const line of unfold(block).split("\n")) {
    if (!line.trim()) continue;
    // NAME;P=V;P="a:b":value — the first colon outside quotes ends the name and parameters
    let q = false, cut = -1;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '"') q = !q;
      else if (line[i] === ":" && !q) {
        cut = i;
        break;
      }
    }
    if (cut < 0) continue;
    const [name, ...ps] = line.slice(0, cut).split(";");
    const params: Record<string, string> = {};
    for (const p of ps) {
      const eq = p.indexOf("=");
      if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
    }
    out.push({ name: name.toUpperCase(), params, value: line.slice(cut + 1), line: line.trimEnd() });
  }
  return out;
}
const text = (v: string) => v.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim();

/** Windows zone names Outlook writes as a TZID, for the common ones. */
export const WIN_ZONES: Record<string, string> = {
  "eastern standard time": "America/New_York", "us eastern standard time": "America/Indianapolis", "central standard time": "America/Chicago",
  "mountain standard time": "America/Denver", "us mountain standard time": "America/Phoenix", "pacific standard time": "America/Los_Angeles",
  "alaskan standard time": "America/Anchorage", "hawaiian standard time": "Pacific/Honolulu", "atlantic standard time": "America/Halifax",
  "gmt standard time": "Europe/London", "greenwich standard time": "Atlantic/Reykjavik", "w. europe standard time": "Europe/Berlin",
  "romance standard time": "Europe/Paris", "central europe standard time": "Europe/Budapest", "central european standard time": "Europe/Warsaw",
  "e. europe standard time": "Europe/Chisinau", "fle standard time": "Europe/Kiev", "gtb standard time": "Europe/Bucharest",
  "south africa standard time": "Africa/Johannesburg", "india standard time": "Asia/Kolkata", "china standard time": "Asia/Shanghai",
  "tokyo standard time": "Asia/Tokyo", "aus eastern standard time": "Australia/Sydney", "singapore standard time": "Asia/Singapore",
  "arabian standard time": "Asia/Dubai", "sa pacific standard time": "America/Bogota", "e. south america standard time": "America/Sao_Paulo",
  "utc": "UTC", "coordinated universal time": "UTC",
};
export function ianaZone(tzid: string | undefined): string | null {
  if (!tzid) return null;
  const t = tzid.replace(/^\/+/, "").trim();
  const win = WIN_ZONES[t.toLowerCase()];
  const z = win ?? t;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: z });
    return z;
  } catch {
    return null;
  }
}
/** The UTC instant of a wall-clock time in a zone. */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, zone: string): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const offset = (at: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(at)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at;
  };
  const first = guess - offset(guess);
  return guess - offset(first);
}

function icsTime(p: Prop | undefined): { ms: number | null; allDay: boolean; day: string | null; unknownZone?: string } {
  if (!p) return { ms: null, allDay: false, day: null };
  const v = p.value.trim();
  const dm = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (dm || p.params.VALUE === "DATE") {
    const m = dm ?? /^(\d{4})(\d{2})(\d{2})/.exec(v);
    return m ? { ms: new Date(+m[1], +m[2] - 1, +m[3]).getTime(), allDay: true, day: `${m[1]}-${m[2]}-${m[3]}` } : { ms: null, allDay: true, day: null };
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/.exec(v);
  if (!m) return { ms: null, allDay: false, day: null };
  const [y, mo, d, h, mi, s] = [+m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] ?? 0)];
  if (m[7]) return { ms: Date.UTC(y, mo - 1, d, h, mi, s), allDay: false, day: null };
  const zone = ianaZone(p.params.TZID);
  if (zone) return { ms: zonedToUtc(y, mo, d, h, mi, s, zone), allDay: false, day: null };
  // floating, or a zone we don't know: read as this machine's local time
  return { ms: new Date(y, mo - 1, d, h, mi, s).getTime(), allDay: false, day: null, ...(p.params.TZID ? { unknownZone: p.params.TZID.slice(0, 60) } : {}) };
}
function duration(v: string | undefined): number {
  const m = v && /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return 0;
  return ((+(m[1] ?? 0) * 7 + +(m[2] ?? 0)) * 86400 + +(m[3] ?? 0) * 3600 + +(m[4] ?? 0) * 60 + +(m[5] ?? 0)) * 1000;
}

/** The first event of a calendar, or null. */
export function parseIcs(cal: string): Invite | null {
  if (!cal || !/BEGIN:VEVENT/i.test(cal)) return null;
  const all = unfold(cal);
  const method = /^METHOD:(.+)$/im.exec(all)?.[1]?.trim().toUpperCase() ?? "";
  const ev = /BEGIN:VEVENT\n([\s\S]*?)\nEND:VEVENT/i.exec(all.replace(/\r/g, ""))?.[1];
  if (!ev) return null;
  // properties of the event itself (not its alarms)
  const own = ev.replace(/BEGIN:VALARM[\s\S]*?END:VALARM\n?/gi, "");
  const ps = props(own);
  const get = (n: string) => ps.find((p) => p.name === n);
  const uid = get("UID")?.value.trim() ?? "";
  if (!uid) return null;
  const st = icsTime(get("DTSTART"));
  const dtend = get("DTEND");
  let end = icsTime(dtend).ms;
  if (end == null && st.ms != null) {
    const dur = duration(get("DURATION")?.value);
    end = dur ? st.ms + dur : null;
  }
  const org = get("ORGANIZER");
  const email = org ? org.value.replace(/^mailto:/i, "").trim().toLowerCase() : "";
  return {
    method,
    uid: uid.slice(0, 400),
    title: text(get("SUMMARY")?.value ?? "").slice(0, 300) || "(no title)",
    start: st.ms,
    end: end != null && st.ms != null && end > st.ms ? end : null,
    allDay: st.allDay,
    day: st.day,
    location: text(get("LOCATION")?.value ?? "").slice(0, 300),
    organizer: email && /^[^\s@]+@[^\s@]+$/.test(email) ? { email, name: (org?.params.CN ?? "").slice(0, 100) } : null,
    sequence: Number.parseInt(get("SEQUENCE")?.value ?? "0", 10) || 0,
    lines: { dtstart: get("DTSTART")?.line, dtend: dtend?.line, recurrenceId: get("RECURRENCE-ID")?.line },
    description: text(get("DESCRIPTION")?.value ?? "").slice(0, 1500),
    ...(st.unknownZone ? { unknownZone: st.unknownZone } : {}),
  };
}

const icsEsc = (s: string) => s.replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\r?\n/g, "\\n");
const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
/** RFC 5545 lines are at most 75 octets: longer ones go on as lines that start with a space. */
export function fold(line: string): string {
  const out: string[] = [];
  let cur = "";
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch) > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
    }
    cur += ch;
  }
  out.push(cur);
  return out.join("\r\n ");
}
const SAFE_LINE = /^[A-Z-]+(;[^\r\n]*)?:[^\r\n]*$/;

/** The iTIP REPLY for an invite: the owner's answer, sent to the organizer only when the owner taps it. */
export function replyIcs(inv: Invite, me: { email: string; name?: string }, answer: "ACCEPTED" | "DECLINED", now = Date.now()): string {
  const keep = (l: string | undefined) => (l && SAFE_LINE.test(l) ? l : undefined);
  const lines = [
    "BEGIN:VCALENDAR",
    "PRODID:-//Daedalus//Email agent//EN",
    "VERSION:2.0",
    "METHOD:REPLY",
    "BEGIN:VEVENT",
    `UID:${inv.uid.replace(/[\r\n]/g, "")}`,
    `DTSTAMP:${stamp(now)}`,
    `SEQUENCE:${inv.sequence}`,
    ...(keep(inv.lines.recurrenceId) ? [inv.lines.recurrenceId!] : []),
    ...(keep(inv.lines.dtstart) ? [inv.lines.dtstart!] : inv.start != null ? [`DTSTART:${stamp(inv.start)}`] : []),
    ...(keep(inv.lines.dtend) ? [inv.lines.dtend!] : []),
    `SUMMARY:${icsEsc(inv.title)}`,
    ...(inv.organizer ? [`ORGANIZER${inv.organizer.name ? `;CN="${inv.organizer.name.replace(/["\r\n]/g, "")}"` : ""}:mailto:${inv.organizer.email}`] : []),
    `ATTENDEE;PARTSTAT=${answer}${me.name ? `;CN="${me.name.replace(/["\r\n]/g, "")}"` : ""}:mailto:${me.email}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(fold).join("\r\n") + "\r\n";
}

const pad = (n: number) => String(n).padStart(2, "0");
/** The day and HH:MM of an instant on this machine's clock. */
export function localParts(ms: number): { date: string; time: string } {
  const d = new Date(ms);
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}
/** "Tue 22 Dec, 3:00 pm – 4:00 pm" (or "Tue 22 Dec, all day"), for a notice. */
export function whenText(inv: Pick<Invite, "start" | "end" | "allDay" | "day">): string {
  if (inv.start == null) return "time not given";
  const d = new Date(inv.start);
  const day = d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  if (inv.allDay) return `${day}, all day`;
  const t = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase();
  return `${day}, ${t(inv.start)}${inv.end ? ` – ${t(inv.end)}` : ""}`;
}

/** Does this message look like it might carry an invite (worth reading the whole message to find out)? */
export function maybeInvite(o: { subject: string; contentType?: string; body?: string }): boolean {
  return /text\/calendar|application\/ics|method=request|BEGIN:VCALENDAR|\.ics\b/i.test(`${o.contentType ?? ""}\n${o.body ?? ""}`) || /^(updated )?invitation( \(updated\))?:|^invite:|invitation from google calendar/i.test(o.subject.trim());
}
