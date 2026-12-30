import tls from "tls";
import { mailLineError } from "./mailCert";
import { copyUidMap, copyUids, decodeWords, fromImapName, mailText, toImapName, trashAmong } from "./mailRules";

/**
 * Rule 141: a small IMAP client (RFC 3501 + MOVE, UIDPLUS) for the owner's Gmail and Apple accounts, which accept an
 * app password. No package: an update installs on every machine, and a mail library is a lot to add for LOGIN, LIST,
 * SELECT, SEARCH, FETCH, CREATE and MOVE. TLS only (port 993), certificates checked.
 */

export interface ImapConfig {
  host: string;
  port?: number;
  user: string;
  pass: string;
}

export interface ImapMessage {
  uid: number;
  folder: string;
  date: number;
  from: string;
  to: string;
  subject: string;
  messageId?: string;
  listUnsubscribe?: string;
  listUnsubscribePost?: string;
  snippet: string;
  /** everyone it was sent to, as the headers say: To, Cc and the address it was delivered to (an alias, a forward) */
  rcpt: string;
  /** the message as plain text, when asked for (the owner's rules look for words in it) */
  text?: string;
  seen: boolean;
  /** the headers or the first 8 KB mention a calendar part: worth reading the whole message for an invite */
  calendarHint?: boolean;
}

type Resp = { lines: string[]; literals: Buffer[] };

/** The headers that say who a message was sent to; the last four are how an alias or a forwarded address shows. */
export const RCPT_HEADERS = ["to", "cc", "delivered-to", "x-original-to", "x-forwarded-to", "envelope-to"];

/** a folder as the server wants it: in IMAP's own alphabet, quoted */
const box = (folder: string) => q(toImapName(folder));
const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const imapDate = (ts: number) => {
  const d = new Date(ts);
  return `${d.getUTCDate()}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
};

export class Imap {
  private sock: tls.TLSSocket | null = null;
  private buf = Buffer.alloc(0);
  private tag = 0;
  private waiting: { tag: string; resolve: (r: Resp) => void; reject: (e: Error) => void; lines: string[]; literals: Buffer[]; cont?: () => void } | null = null;
  private greeting: ((ok: boolean) => void) | null = null;
  caps: string[] = [];
  /** folders made or found on this connection already */
  made = new Set<string>();
  private trashName: string | null = null;

  constructor(private cfg: ImapConfig) {}

  async connect(): Promise<void> {
    const port = this.cfg.port ?? 993;
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`No answer from ${this.cfg.host}.`)), 20_000);
      this.greeting = (ok) => {
        clearTimeout(t);
        ok ? resolve() : reject(new Error(`${this.cfg.host} refused the connection.`));
      };
      this.sock = tls.connect({ host: this.cfg.host, port, servername: this.cfg.host }, () => {});
      this.sock.on("data", (d: Buffer) => this.onData(d));
      this.sock.on("error", (e) => {
        clearTimeout(t);
        reject(e);
        this.waiting?.reject(e);
        this.waiting = null;
      });
      this.sock.on("close", () => {
        this.waiting?.reject(new Error("The mail server closed the connection."));
        this.waiting = null;
      });
    }).catch(async (e) => {
      throw await mailLineError(e, this.cfg.host, port);
    });
    const r = await this.cmd(`LOGIN ${q(this.cfg.user)} ${q(this.cfg.pass)}`).catch((e: Error) => {
      throw new Error(/AUTHENTICATIONFAILED|Invalid credentials|LOGIN failed|authentication failed/i.test(e.message) ? "The mail server refused the sign-in: check the address and the app password." : e.message);
    });
    const capLine = r.lines.find((l) => /\[CAPABILITY /i.test(l));
    this.caps = capLine ? capLine.replace(/^.*\[CAPABILITY /i, "").replace(/\].*$/, "").toUpperCase().split(" ") : [];
    if (!this.caps.length) {
      const c = await this.cmd("CAPABILITY");
      this.caps = (c.lines.find((l) => l.startsWith("* CAPABILITY")) ?? "").slice(13).toUpperCase().split(" ");
    }
  }

  private onData(d: Buffer) {
    this.buf = Buffer.concat([this.buf, d]);
    for (;;) {
      const nl = this.buf.indexOf("\r\n");
      if (nl < 0) return;
      let line = this.buf.subarray(0, nl).toString("utf8");
      const lit = /\{(\d+)\}$/.exec(line);
      if (lit) {
        const n = Number(lit[1]);
        if (this.buf.length < nl + 2 + n) return; // wait for the whole literal
        const data = this.buf.subarray(nl + 2, nl + 2 + n);
        this.waiting?.literals.push(Buffer.from(data));
        line = line.replace(/\{\d+\}$/, `{#${(this.waiting?.literals.length ?? 1) - 1}}`);
        // the rest of the line continues after the literal: splice it back as one logical line
        const restStart = nl + 2 + n;
        const restNl = this.buf.indexOf("\r\n", restStart);
        if (restNl < 0) {
          // keep the logical line pending: put the marker line back in front of the remainder
          this.buf = Buffer.concat([Buffer.from(line), this.buf.subarray(restStart)]);
          return;
        }
        this.buf = Buffer.concat([Buffer.from(line), this.buf.subarray(restStart)]);
        continue;
      }
      this.buf = this.buf.subarray(nl + 2);
      this.onLine(line);
    }
  }

  private onLine(line: string) {
    if (this.greeting) {
      const g = this.greeting;
      this.greeting = null;
      g(/^\* (OK|PREAUTH)/i.test(line));
      return;
    }
    const w = this.waiting;
    if (!w) return;
    // the server is ready for a literal we announced (APPEND): send it once
    if (line.startsWith("+") && w.cont) {
      const c = w.cont;
      w.cont = undefined;
      c();
      return;
    }
    if (line.startsWith(`${w.tag} `)) {
      this.waiting = null;
      if (/^\S+ OK/i.test(line)) w.resolve({ lines: [...w.lines, line], literals: w.literals });
      else w.reject(Object.assign(new Error(line.replace(/^\S+ (NO|BAD) /i, "").slice(0, 300)), { refused: true })); // the server said no, as opposed to not answering
    } else w.lines.push(line);
  }

  cmd(c: string, timeoutMs = 60_000, literal?: Buffer): Promise<Resp> {
    if (!this.sock) return Promise.reject(new Error("not connected"));
    if (this.waiting) return Promise.reject(new Error("busy"));
    const tag = `A${++this.tag}`;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.waiting = null;
        reject(new Error("The mail server took too long to answer."));
      }, timeoutMs);
      this.waiting = {
        tag,
        resolve: (r) => {
          clearTimeout(t);
          resolve(r);
        },
        reject: (e) => {
          clearTimeout(t);
          reject(e);
        },
        lines: [],
        literals: [],
        ...(literal ? { cont: () => void this.sock!.write(Buffer.concat([literal, Buffer.from("\r\n")])) } : {}),
      };
      this.sock!.write(`${tag} ${c}${literal ? ` {${literal.length}}` : ""}\r\n`);
    });
  }

  /** Every folder, with its flags (\Trash, \Junk, \Sent… where the server says). */
  async folders(): Promise<{ name: string; flags: string[] }[]> {
    const r = await this.cmd(`LIST "" "*"`);
    const out: { name: string; flags: string[] }[] = [];
    for (let i = 0; i < r.lines.length; i++) {
      const m = /^\* LIST \(([^)]*)\) (?:"[^"]*"|NIL) (.*)$/i.exec(r.lines[i]);
      if (!m) continue;
      let name = m[2].trim();
      const lit = /^\{#(\d+)\}$/.exec(name);
      if (lit) name = r.literals[Number(lit[1])]?.toString("utf8") ?? name;
      else if (name.startsWith('"')) name = name.slice(1, -1).replace(/\\(.)/g, "$1");
      out.push({ name: fromImapName(name), flags: m[1].split(" ").filter(Boolean) });
    }
    return out;
  }

  async select(folder: string): Promise<void> {
    await this.cmd(`SELECT ${box(folder)}`);
  }

  /** The mailbox's own Trash by the server's own mark (Gmail calls it Bin in some countries), else its usual name. */
  async trashFolder(usual: string): Promise<string> {
    return (this.trashName ??= trashAmong(await this.folders(), usual));
  }

  /**
   * Which of these messages are still in the selected folder, with their Message-IDs. A UID alone proves little hours
   * later: moving one that is gone answers OK, and a server that renumbers its messages gives it to another one.
   */
  async messageIds(uids: number[]): Promise<Map<number, string>> {
    const out = new Map<number, string>();
    for (let i = 0; i < uids.length; i += 400) {
      const r = await this.cmd(`UID FETCH ${uids.slice(i, i + 400).join(",")} (UID BODY.PEEK[HEADER.FIELDS (MESSAGE-ID)])`, 120_000);
      for (const line of r.lines) {
        if (!/^\* \d+ FETCH/i.test(line)) continue;
        const uid = Number(/UID (\d+)/i.exec(line)?.[1]);
        const lit = /\{#(\d+)\}/.exec(line);
        if (Number.isFinite(uid)) out.set(uid, parseHeaders(lit ? r.literals[Number(lit[1])]?.toString("utf8") ?? "" : "")["message-id"] ?? "");
      }
    }
    return out;
  }

  async searchSince(ts: number): Promise<number[]> {
    const r = await this.cmd(`UID SEARCH SINCE ${imapDate(ts)}`);
    const l = r.lines.find((x) => x.startsWith("* SEARCH"));
    return l ? l.slice(8).trim().split(/\s+/).filter(Boolean).map(Number).filter(Number.isFinite) : [];
  }

  /** Headers and the first few KB of the body (30 KB with `text`), without marking anything read. */
  async fetch(folder: string, uids: number[], text = false): Promise<ImapMessage[]> {
    if (!uids.length) return [];
    const r = await this.cmd(`UID FETCH ${uids.join(",")} (UID FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM TO CC DELIVERED-TO X-ORIGINAL-TO X-FORWARDED-TO ENVELOPE-TO SUBJECT DATE MESSAGE-ID LIST-UNSUBSCRIBE LIST-UNSUBSCRIBE-POST CONTENT-TYPE CONTENT-TRANSFER-ENCODING)] BODY.PEEK[TEXT]<0.${text ? 30000 : 8000}>)`, 120_000);
    const out: ImapMessage[] = [];
    for (const line of r.lines) {
      if (!/^\* \d+ FETCH/i.test(line)) continue;
      const uid = Number(/UID (\d+)/i.exec(line)?.[1]);
      const flags = /FLAGS \(([^)]*)\)/i.exec(line)?.[1] ?? "";
      const date = Date.parse(/INTERNALDATE "([^"]+)"/i.exec(line)?.[1] ?? "") || Date.now();
      const lits = [...line.matchAll(/\{#(\d+)\}/g)].map((m) => r.literals[Number(m[1])]?.toString("utf8") ?? "");
      const head = lits[0] ?? "";
      const body = lits[1] ?? "";
      const h = parseHeaders(head);
      const plain = mailText(body, h["content-type"] ?? "", h["content-transfer-encoding"] ?? "");
      out.push({
        uid,
        folder,
        date,
        from: decodeWords(h["from"] ?? ""),
        to: decodeWords(h["to"] ?? ""),
        subject: decodeWords(h["subject"] ?? ""),
        messageId: h["message-id"],
        listUnsubscribe: h["list-unsubscribe"],
        listUnsubscribePost: h["list-unsubscribe-post"],
        rcpt: RCPT_HEADERS.map((k) => h[k]).filter(Boolean).map((x) => decodeWords(x)).join(", "),
        snippet: plain.slice(0, 1200),
        ...(text ? { text: plain } : {}),
        seen: /\\Seen/i.test(flags),
        calendarHint: /text\/calendar|application\/ics|method=request|BEGIN:VCALENDAR|\.ics\b/i.test(`${h["content-type"] ?? ""}\n${body}`),
      });
    }
    return out;
  }

  /** One whole message (headers and body, at most `max` bytes), without marking it read: an invite's calendar part. */
  async fetchRaw(uid: number, max = 400_000): Promise<string> {
    const r = await this.cmd(`UID FETCH ${uid} (UID BODY.PEEK[]<0.${max}>)`, 120_000);
    for (const line of r.lines) {
      if (!/^\* \d+ FETCH/i.test(line)) continue;
      const m = /\{#(\d+)\}/.exec(line);
      if (m) return r.literals[Number(m[1])]?.toString("utf8") ?? "";
    }
    return "";
  }

  /** The To and Cc lines of these messages in the selected folder (the owner's sent mail), nothing else. */
  async recipients(uids: number[]): Promise<string[]> {
    if (!uids.length) return [];
    const r = await this.cmd(`UID FETCH ${uids.join(",")} (UID BODY.PEEK[HEADER.FIELDS (TO CC)])`, 120_000);
    const out: string[] = [];
    for (const line of r.lines) {
      if (!/^\* \d+ FETCH/i.test(line)) continue;
      const lit = /\{#(\d+)\}/.exec(line);
      const h = parseHeaders(lit ? r.literals[Number(lit[1])]?.toString("utf8") ?? "" : "");
      out.push([h["to"], h["cc"]].filter(Boolean).map((x) => decodeWords(x!)).join(", "));
    }
    return out;
  }

  /**
   * The clear-out's scan: sender, subject, date and the bulk-mail headers of these messages in the selected folder,
   * nothing else (no body), in chunks so a big inbox doesn't make one huge answer.
   */
  async headers(uids: number[]): Promise<{ uid: number; from: string; subject: string; date: number; listUnsubscribe?: string; listUnsubscribePost?: string; raw: string }[]> {
    const out: { uid: number; from: string; subject: string; date: number; listUnsubscribe?: string; listUnsubscribePost?: string; raw: string }[] = [];
    for (let i = 0; i < uids.length; i += 400) {
      const part = uids.slice(i, i + 400);
      const r = await this.cmd(`UID FETCH ${part.join(",")} (UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM SUBJECT LIST-UNSUBSCRIBE LIST-UNSUBSCRIBE-POST LIST-ID PRECEDENCE FEEDBACK-ID X-CAMPAIGN X-MAILCHIMP-ID X-SES-OUTGOING X-MAILGUN-SID X-SG-EID)])`, 180_000);
      for (const line of r.lines) {
        if (!/^\* \d+ FETCH/i.test(line)) continue;
        const uid = Number(/UID (\d+)/i.exec(line)?.[1]);
        const date = Date.parse(/INTERNALDATE "([^"]+)"/i.exec(line)?.[1] ?? "") || 0;
        const lit = /\{#(\d+)\}/.exec(line);
        const raw = lit ? r.literals[Number(lit[1])]?.toString("utf8") ?? "" : "";
        const h = parseHeaders(raw);
        if (!Number.isFinite(uid)) continue;
        out.push({ uid, date, from: decodeWords(h["from"] ?? ""), subject: decodeWords(h["subject"] ?? ""), listUnsubscribe: h["list-unsubscribe"], listUnsubscribePost: h["list-unsubscribe-post"], raw });
      }
    }
    return out;
  }

  /** Rule 245: who, to whom, what and whether it was opened, for these messages in the selected folder. No text. */
  async briefs(uids: number[]): Promise<{ from: string; rcpt: string; subject: string; date: number; seen: boolean; messageId?: string }[]> {
    const out: Awaited<ReturnType<Imap["briefs"]>> = [];
    for (let i = 0; i < uids.length; i += 400) {
      const r = await this.cmd(`UID FETCH ${uids.slice(i, i + 400).join(",")} (UID FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM ${RCPT_HEADERS.join(" ").toUpperCase()} SUBJECT MESSAGE-ID)])`, 120_000);
      for (const line of r.lines) {
        if (!/^\* \d+ FETCH/i.test(line)) continue;
        const lit = /\{#(\d+)\}/.exec(line);
        const h = parseHeaders(lit ? r.literals[Number(lit[1])]?.toString("utf8") ?? "" : "");
        out.push({ from: decodeWords(h["from"] ?? ""), rcpt: RCPT_HEADERS.map((k) => h[k]).filter(Boolean).map((x) => decodeWords(x)).join(", "), subject: decodeWords(h["subject"] ?? ""), date: Date.parse(/INTERNALDATE "([^"]+)"/i.exec(line)?.[1] ?? "") || 0, seen: /\\Seen/i.test(/FLAGS \(([^)]*)\)/i.exec(line)?.[1] ?? ""), messageId: h["message-id"] });
      }
    }
    return out;
  }

  /** UIDs in the selected folder whose From contains this address (the server matches a substring: check the answer). */
  async searchFrom(address: string): Promise<number[]> {
    const a = address.replace(/["\\\r\n]/g, "").slice(0, 200);
    if (!a) return [];
    const r = await this.cmd(`UID SEARCH FROM "${a}"`, 60_000);
    const l = r.lines.find((x) => x.startsWith("* SEARCH"));
    return l ? l.slice(8).trim().split(/\s+/).filter(Boolean).map(Number).filter(Number.isFinite) : [];
  }

  async create(folder: string): Promise<void> {
    if (this.made.has(folder)) return;
    await this.cmd(`CREATE ${box(folder)}`).catch((e: Error) => {
      if (!/ALREADYEXISTS|already exists/i.test(e.message)) throw e;
    });
    this.made.add(folder);
  }

  /** Move to another folder: MOVE where the server has it, else copy + delete flag + expunge of those messages only. */
  async move(uids: number[], to: string): Promise<number[]> {
    return uids.length ? copyUids(await this.moveLines(uids, to)) : [];
  }
  /** The same for several, saying where each one went (nothing for a server that doesn't tell). */
  async moveEach(uids: number[], to: string): Promise<Map<number, number>> {
    return uids.length ? copyUidMap(await this.moveLines(uids, to)) : new Map();
  }
  private async moveLines(uids: number[], to: string): Promise<string[]> {
    const set = uids.join(",");
    if (this.caps.includes("MOVE")) return (await this.cmd(`UID MOVE ${set} ${box(to)}`, 120_000)).lines;
    const lines = (await this.cmd(`UID COPY ${set} ${box(to)}`, 120_000)).lines;
    await this.cmd(`UID STORE ${set} +FLAGS.SILENT (\\Deleted)`);
    if (this.caps.includes("UIDPLUS")) await this.cmd(`UID EXPUNGE ${set}`);
    return lines;
  }

  /** Marks messages in the selected folder as read. */
  async markSeen(uids: number[]): Promise<void> {
    if (uids.length) await this.cmd(`UID STORE ${uids.join(",")} +FLAGS.SILENT (\\Seen)`);
  }

  /** Rule 151: the message with this Message-ID in the selected folder (how Put back finds it again). */
  async searchMessageId(messageId: string): Promise<number[]> {
    const id = messageId.replace(/["\\\r\n]/g, "").slice(0, 400);
    if (!id) return [];
    const r = await this.cmd(`UID SEARCH HEADER Message-ID "${id}"`);
    const l = r.lines.find((x) => x.startsWith("* SEARCH"));
    return l ? l.slice(8).trim().split(/\s+/).filter(Boolean).map(Number).filter(Number.isFinite) : [];
  }

  /** The folder the server marks \\Drafts (Gmail: [Gmail]/Drafts), else one named Drafts. */
  async draftsFolder(): Promise<string> {
    const list = await this.folders();
    return list.find((f) => f.flags.some((x) => /\\drafts/i.test(x)))?.name ?? list.find((f) => /(^|\/)drafts$/i.test(f.name))?.name ?? "Drafts";
  }

  /** Add a whole message to a folder (a draft: flagged \\Draft and \\Seen). */
  async append(folder: string, raw: string, flags = "(\\Draft \\Seen)"): Promise<void> {
    await this.cmd(`APPEND ${box(folder)} ${flags}`, 60_000, Buffer.from(raw.replace(/\r?\n/g, "\r\n"), "utf8"));
  }

  async close(): Promise<void> {
    try {
      await this.cmd("LOGOUT", 5_000);
    } catch {
      /* gone already */
    }
    this.sock?.destroy();
    this.sock = null;
  }
}

/** Header block → lower-case name → value (folded lines unfolded; the first of a repeated header kept). */
export function parseHeaders(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  const unfolded = block.replace(/\r?\n[ \t]+/g, " ");
  for (const l of unfolded.split(/\r?\n/)) {
    const i = l.indexOf(":");
    if (i <= 0) continue;
    const k = l.slice(0, i).trim().toLowerCase();
    if (!(k in out)) out[k] = l.slice(i + 1).trim();
  }
  return out;
}

/** The well-known servers for the accounts that take an app password. */
export const IMAP_SERVERS = {
  gmail: { imap: "imap.gmail.com", smtp: "smtp.gmail.com", smtpPort: 465, trash: "[Gmail]/Trash", junk: "[Gmail]/Spam" },
  icloud: { imap: "imap.mail.me.com", smtp: "smtp.mail.me.com", smtpPort: 587, trash: "Deleted Messages", junk: "Junk" },
} as const;
