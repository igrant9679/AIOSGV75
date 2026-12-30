import os from "os";
import tls from "tls";
import { certWords, untrustedCert } from "./mailCertRules";

/**
 * Rule 141: a mail connection that ended over its certificate, in words the owner can act on. Certificates stay
 * checked: this never lets a connection through, it only says who stood in for the mail server.
 */
export async function mailLineError(e: unknown, host: string, port: number): Promise<Error> {
  const err = e instanceof Error ? e : new Error(String(e));
  if (!untrustedCert((err as { code?: unknown }).code)) return err;
  return Object.assign(new Error(certWords({ host, machine: os.hostname(), issuer: await issuerOf(host, port) })), { status: 502, code: (err as { code?: string }).code });
}

/**
 * Who signed the certificate that was shown. A second look that accepts any certificate, because the one to read is the
 * one that was refused; NOTHING is ever written to it (no name, no password), and it is closed as soon as it is read.
 */
function issuerOf(host: string, port: number): Promise<string | undefined> {
  if (port !== 993 && port !== 465) return Promise.resolve(undefined); // the others start as plain text
  return new Promise((resolve) => {
    const s = tls.connect({ host, port, servername: host, rejectUnauthorized: false }, () => done(name(s.getPeerCertificate()?.issuer)));
    const t = setTimeout(() => done(undefined), 6000);
    const done = (v: string | undefined) => {
      clearTimeout(t);
      s.destroy();
      resolve(v);
    };
    s.on("error", () => done(undefined));
  });
}
const name = (i?: { O?: string | string[]; CN?: string | string[] }) => [i?.CN, i?.O].flat().filter(Boolean).join(", ") || undefined;
