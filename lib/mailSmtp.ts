import net from "net";
import tls from "tls";
import { mailLineError } from "./mailCert";
import { buildMime, dotStuff, type MailFile } from "./mimeRules";

/**
 * Rule 141: sending from a Gmail or Apple account with its app password (SMTP: implicit TLS on 465, or STARTTLS on
 * 587; certificates checked; AUTH PLAIN). Plain text, or text + HTML with files attached (lib/mimeRules.ts, rule 190). No package, for the same reason as lib/mailImap.ts.
 */
export async function smtpSend(o: { host: string; port: number; user: string; pass: string; from: string; to: string; subject: string; text: string; html?: string; files?: MailFile[]; calendar?: { method: string; text: string } }): Promise<void> {
  let sock: net.Socket | tls.TLSSocket = o.port === 465 ? tls.connect({ host: o.host, port: o.port, servername: o.host }) : net.connect({ host: o.host, port: o.port });
  let buf = "";
  let wait: ((line: string) => void) | null = null;
  const attach = (s: net.Socket) => {
    s.setEncoding("utf8");
    s.on("data", (d: string) => {
      buf += d;
      // a reply is complete at a line "NNN text" (a dash after the code means more lines follow)
      const lines = buf.split("\r\n");
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^\d{3} /.test(lines[i])) {
          const reply = lines.slice(0, i + 1).join("\n");
          buf = lines.slice(i + 1).join("\r\n");
          const w = wait;
          wait = null;
          w?.(reply);
          return;
        }
      }
    });
  };
  attach(sock);
  const read = () => new Promise<string>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${o.host} took too long to answer.`)), 30_000);
    wait = (l) => {
      clearTimeout(t);
      resolve(l);
    };
    sock.once("error", (e) => {
      clearTimeout(t);
      reject(e);
    });
  });
  const send = async (line: string, expect: RegExp, what: string) => {
    sock.write(`${line}\r\n`);
    const r = await read();
    if (!expect.test(r)) throw new Error(`${what}: ${r.split("\n").pop()?.slice(0, 200)}`);
    return r;
  };
  try {
    const hello = await read();
    if (!/^220/.test(hello)) throw new Error(`${o.host} refused: ${hello.slice(0, 200)}`);
    await send(`EHLO daedalus.local`, /^250/m, "EHLO");
    if (o.port !== 465) {
      await send("STARTTLS", /^220/, "STARTTLS");
      sock = await new Promise<tls.TLSSocket>((resolve, reject) => {
        const s = tls.connect({ socket: sock as net.Socket, servername: o.host }, () => resolve(s));
        s.once("error", reject);
      });
      attach(sock);
      await send(`EHLO daedalus.local`, /^250/m, "EHLO");
    }
    const plain = Buffer.from(`\0${o.user}\0${o.pass}`).toString("base64");
    await send(`AUTH PLAIN ${plain}`, /^235/, "The mail server refused the sign-in (check the app password)");
    await send(`MAIL FROM:<${o.from}>`, /^250/, "MAIL FROM");
    // several recipients: "a@x.com, b@y.com"
    for (const to of o.to.split(",").map((x) => x.trim()).filter(Boolean)) await send(`RCPT TO:<${to}>`, /^25[01]/, `The recipient ${to} was refused`);
    await send("DATA", /^354/, "DATA");
    const msg = dotStuff(buildMime({ from: o.from, to: o.to, subject: o.subject, text: o.text, html: o.html, files: o.files, calendar: o.calendar }));
    await send(`${msg}\r\n.`, /^250/, "The message was refused");
    sock.write("QUIT\r\n");
  } catch (e) {
    throw await mailLineError(e, o.host, o.port);
  } finally {
    setTimeout(() => sock.destroy(), 500);
  }
}
