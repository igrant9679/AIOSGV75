/**
 * An email as MIME text (rule 190; pure, scripts/test-mime.mjs). Plain text alone, or text + HTML as alternatives,
 * with files attached. Used by lib/mailSmtp.ts; Microsoft Graph takes the same parts as JSON instead.
 */

export interface MailFile {
  name: string;
  type: string;
  data: Buffer;
}

export interface MimeInput {
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  files?: MailFile[];
  /** an iTIP calendar part (a meeting reply, 2026-12-20): sent beside the text as text/calendar; method=… */
  calendar?: { method: string; text: string };
  date?: Date;
  id?: string;
  boundary?: string;
}

/** A header value in plain ASCII, or as RFC 2047 UTF-8. */
export const encWord = (s: string): string => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=`);

/** Base64 in 76-character lines, as MIME wants. */
export const b64Lines = (b: Buffer): string => b.toString("base64").replace(/.{76}/g, "$&\r\n").replace(/\r\n$/, "");

/** A file name that is safe inside a quoted header parameter. */
export const fileParam = (name: string): string => {
  const plain = name.replace(/["\\\r\n]/g, "").slice(0, 180);
  return /^[\x20-\x7e]*$/.test(plain) ? `"${plain}"` : `"${encWord(plain)}"`;
};

const crlf = (s: string) => s.replace(/\r?\n/g, "\r\n");

/** The whole message, lines ending CRLF, without the SMTP end-of-data dot. Lines starting "." are doubled by the sender. */
export function buildMime(m: MimeInput): string {
  const tag = m.boundary ?? `mc${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  const head = [
    `From: ${m.from}`,
    `To: ${m.to}`,
    `Subject: ${encWord(m.subject)}`,
    `Date: ${(m.date ?? new Date()).toUTCString()}`,
    `Message-ID: <${m.id ?? `${tag}`}@daedalus.local>`,
    "MIME-Version: 1.0",
  ];
  const textPart = ["Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64", "", b64Lines(Buffer.from(crlf(m.text)))];
  const htmlPart = m.html ? ["Content-Type: text/html; charset=utf-8", "Content-Transfer-Encoding: base64", "", b64Lines(Buffer.from(crlf(m.html)))] : null;
  const files = (m.files ?? []).filter((f) => f.data.length);

  // the readable body: text alone, or text and HTML as alternatives
  const alt = `alt-${tag}`;
  const method = m.calendar && /^[A-Z-]{1,20}$/.test(m.calendar.method) ? m.calendar.method : "REPLY";
  const calPart = m.calendar ? [`Content-Type: text/calendar; charset=utf-8; method=${method}`, "Content-Transfer-Encoding: base64", "", b64Lines(Buffer.from(crlf(m.calendar.text)))] : null;
  const alts = [textPart, ...(htmlPart ? [htmlPart] : []), ...(calPart ? [calPart] : [])];
  const body = alts.length > 1 ? [`Content-Type: multipart/alternative; boundary="${alt}"`, "", ...alts.flatMap((x) => [`--${alt}`, ...x]), `--${alt}--`] : textPart;
  if (!files.length) return [...head, ...body].join("\r\n");

  const mix = `mix-${tag}`;
  const out = [...head, `Content-Type: multipart/mixed; boundary="${mix}"`, "", `--${mix}`, ...body];
  for (const f of files) {
    const type = /^[a-z]+\/[a-z0-9.+-]+$/i.test(f.type) ? f.type : "application/octet-stream";
    out.push(`--${mix}`, `Content-Type: ${type}; name=${fileParam(f.name)}`, `Content-Disposition: attachment; filename=${fileParam(f.name)}`, "Content-Transfer-Encoding: base64", "", b64Lines(f.data));
  }
  out.push(`--${mix}--`);
  return out.join("\r\n");
}

/** SMTP's transparency rule (RFC 5321 4.5.2): a line that starts with a dot gets another. */
export const dotStuff = (msg: string): string => msg.replace(/(^|\r\n)\./g, "$1..");
