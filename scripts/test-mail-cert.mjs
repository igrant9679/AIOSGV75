import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

// Unit test for lib/mailCertRules.ts (rule 141: an antivirus standing in for the mail server). Run: node scripts/test-mail-cert.mjs
const lib = (f) => path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "lib", f);
const C = await import(pathToFileURL(lib("mailCertRules.ts")).href);
const R = await import(pathToFileURL(lib("mailRules.ts")).href);
let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};

t("only a certificate that isn't trusted counts: other errors keep their own words", () => {
  for (const c of ["SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "DEPTH_ZERO_SELF_SIGNED_CERT"]) assert.equal(C.untrustedCert(c), true, c);
  for (const c of ["ECONNREFUSED", "ENOTFOUND", "CERT_HAS_EXPIRED", "ERR_TLS_CERT_ALTNAME_INVALID", undefined, 5]) assert.equal(C.untrustedCert(c), false, String(c));
});
t("a known antivirus is named, with the one part to switch off", () => {
  const s = C.certWords({ host: "imap.gmail.com", machine: "Office-PC", issuer: "Norton Web/Mail Shield Untrusted Root, Norton Web/Mail Shield" });
  assert.match(s, /^Norton on Office-PC scans email and stands in for imap\.gmail\.com\./);
  assert.match(s, /Email Protection/);
  assert.match(s, /the rest of Norton can stay on/);
  assert.match(s, /password was not sent/);
});
t("an unknown one is quoted, and none at all still reads well", () => {
  assert.match(C.certWords({ host: "imap.gmail.com", machine: "A", issuer: "Example Gateway CA" }), /“Example Gateway CA”/);
  const s = C.certWords({ host: "imap.gmail.com", machine: "A" });
  assert.ok(!/undefined|“/.test(s));
  assert.match(s, /usually an antivirus that scans email/);
});
t("the cause and the remedy fit in an alert, and the whole in the mailbox's line", () => {
  for (const issuer of ["Norton Web/Mail Shield Root", "avast! Web/Mail Shield Root", "AVG Web/Mail Shield Root", "Kaspersky Anti-Virus Personal Root", "Bitdefender Personal CA.Net-Defender", "ESET SSL Filter CA"]) {
    const s = C.certWords({ host: "imap.mail.me.com", machine: "A-MACHINE-NAME1", issuer });
    assert.ok(s.length <= 300, `${s.length}: ${s}`);
    assert.match(s.slice(0, 200), /Switch off only that part there \([^)]+\)/);
  }
});
t("it isn't taken for a sign-in that ended: the password isn't the trouble", () => {
  for (const issuer of ["Norton Web/Mail Shield Root", undefined]) assert.equal(R.signInTrouble(C.certWords({ host: "imap.gmail.com", machine: "A", issuer })), false);
});
t("certificates stay checked where a password is sent", () => {
  for (const f of ["mailImap.ts", "mailSmtp.ts"]) assert.ok(!/rejectUnauthorized/.test(fs.readFileSync(lib(f), "utf8")), f);
  const look = fs.readFileSync(lib("mailCert.ts"), "utf8");
  assert.ok(!/\.write\(|\.end\(/.test(look), "the second look sends nothing");
});
console.log(`\n${n} passed`);
