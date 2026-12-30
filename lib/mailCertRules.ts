/**
 * The pure half of lib/mailCert.ts (rule 141). No imports: scripts/test-mail-cert.mjs uses it.
 *
 * An antivirus that scans email sits between this machine and the mail server and shows a certificate of its own. When
 * that one isn't trusted, the connection ends before anything is sent, with "self-signed certificate in certificate
 * chain": words that say nothing to the owner, who then doubts the app password they typed.
 */

const CERT_CODES = new Set(["SELF_SIGNED_CERT_IN_CHAIN", "DEPTH_ZERO_SELF_SIGNED_CERT", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "CERT_UNTRUSTED", "CERT_SIGNATURE_FAILURE", "INVALID_CA"]);
/** The other side showed a certificate this machine doesn't trust. (An expired one, or a wrong name, says so itself.) */
export const untrustedCert = (code: unknown): boolean => typeof code === "string" && CERT_CODES.has(code);

/** The programs known for this, and what each calls its email scanning. */
const SCANNERS: [RegExp, string, string][] = [
  [/norton/i, "Norton", "Email Protection"],
  [/avast/i, "Avast", "Mail Shield"],
  [/\bavg\b/i, "AVG", "Email Shield"],
  [/kaspersky/i, "Kaspersky", "Mail Anti-Virus"],
  [/bitdefender/i, "Bitdefender", "its email scanning"],
  [/\beset\b/i, "ESET", "Email client protection"],
];

/** What the owner reads. The cause and the remedy come first: an alert shows only the first 200 characters. */
export function certWords(o: { host: string; machine: string; issuer?: string }): string {
  const known = SCANNERS.find(([re]) => re.test(o.issuer ?? ""));
  if (known) return `${known[1]} on ${o.machine} scans email and stands in for ${o.host}. Switch off only that part there (${known[2]}); the rest of ${known[1]} can stay on. Then try again. Your password was not sent.`;
  const who = (o.issuer ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  return `Something on ${o.machine} or its network stands in for ${o.host}${who ? ` (it calls itself “${who}”)` : ""}: usually an antivirus that scans email. Switch off that part there, then try again. Your password was not sent.`;
}
