// Tests for lib/mimeRules.ts and the report email parts of lib/projectReportRules.ts (rule 190). Run: node scripts/test-mime.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const M = await import(pathToFileURL(path.join(here, "..", "lib", "mimeRules.ts")).href);
const R = await import(pathToFileURL(path.join(here, "..", "lib", "projectReportRules.ts")).href);
let n = 0;
const t = (name, fn) => { fn(); n++; console.log(`ok ${n} - ${name}`); };
const unb64 = (s) => Buffer.from(s.replace(/\r\n/g, ""), "base64").toString("utf8");

t("plain text alone is one part", () => {
  const m = M.buildMime({ from: "a@x.com", to: "b@y.com", subject: "Hi", text: "one\ntwo", boundary: "B" });
  assert.match(m, /Content-Type: text\/plain; charset=utf-8/);
  assert.doesNotMatch(m, /multipart/);
  assert.equal(unb64(m.split("\r\n\r\n")[1]), "one\r\ntwo");
});

t("text + HTML + a file: mixed around alternative, the file named and intact", () => {
  const data = Buffer.from([0, 1, 2, 250, 251, 252]);
  const m = M.buildMime({ from: "a@x.com", to: "b@y.com", subject: "Weekly report, 8 to 14 December", text: "t", html: "<p>h</p>", files: [{ name: "Daedalus - Weekly report.docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", data }], boundary: "B" });
  assert.match(m, /Content-Type: multipart\/mixed; boundary="mix-B"/);
  assert.match(m, /Content-Type: multipart\/alternative; boundary="alt-B"/);
  assert.ok(m.indexOf("text/plain") < m.indexOf("text/html"), "plain before HTML, so HTML is preferred");
  assert.match(m, /filename="Daedalus - Weekly report.docx"/);
  const part = m.split('filename="Daedalus - Weekly report.docx"')[1].split("\r\n\r\n")[1].split("\r\n--mix-B")[0];
  assert.deepEqual(Buffer.from(part.replace(/\r\n/g, ""), "base64"), data);
  assert.ok(m.trimEnd().endsWith("--mix-B--"));
});

t("headers: non-ASCII subjects encoded, no line breaks smuggled through a file name", () => {
  assert.equal(M.encWord("plain"), "plain");
  assert.match(M.encWord("café"), /^=\?UTF-8\?B\?/);
  assert.equal(M.fileParam('a"b\r\nBcc: x@y.com.docx'), '"abBcc: x@y.com.docx"');
});

t("base64 lines are 76 characters at most; dots doubled at line starts", () => {
  const lines = M.b64Lines(Buffer.alloc(500, 7)).split("\r\n");
  assert.ok(lines.every((l) => l.length <= 76));
  assert.equal(M.dotStuff(".a\r\n.b\r\nc."), "..a\r\n..b\r\nc.");
});

t("report HTML escapes every word the model wrote", () => {
  const h = R.reportHtml([{ t: "title", text: "<script>x</script>" }, { t: "bullet", text: "a & b" }, { t: "bullet", text: "c" }, { t: "p", text: "end" }, { t: "table", head: ["A"], rows: [["<b>"]] }], "note");
  assert.doesNotMatch(h, /<script>/);
  assert.match(h, /&lt;script&gt;/);
  assert.match(h, /a &amp; b/);
  assert.equal((h.match(/<ul/g) ?? []).length, 1, "two bullets in one list");
  assert.match(h, /&lt;b&gt;/);
});

t("email settings: on by default, extra addresses cleaned", () => {
  assert.deepEqual(R.cleanSettings({}).email, { on: true, extra: [], mode: "digest" });
  assert.equal(R.cleanSettings({ email: { mode: "each" } }).email.mode, "each");
  assert.equal(R.cleanSettings({ email: { mode: "weird" } }).email.mode, "digest");
  assert.deepEqual(R.cleanSettings({ email: { on: false, extra: "Info@Example.com, bad, x@y.org\nx@y.org" } }).email, { on: false, extra: ["info@example.com", "x@y.org"], mode: "digest" });
  assert.deepEqual(R.cleanExtra(["a@b.co\r\nBcc: c@d.com"]), []);
});

t("what is still to email: done, recent, unsent, hourly, 6 tries", () => {
  const now = 10 * 86_400_000;
  const list = [
    { id: "a", state: "done", at: now - 1000 },
    { id: "b", state: "done", at: now - 1000, emailedAt: now },
    { id: "c", state: "failed", at: now - 1000 },
    { id: "d", state: "done", at: now - 4 * 86_400_000 },
    { id: "e", state: "done", at: now - 1000, emailTries: 2, emailTriedAt: now - 10 * 60_000 },
    { id: "f", state: "done", at: now - 1000, emailTries: 6, emailTriedAt: 0 },
    { id: "g", state: "done", at: now - 1000, emailTries: 2, emailTriedAt: now - 2 * 3_600_000 },
  ];
  assert.deepEqual(R.emailDue(list, now).map((x) => x.id), ["a", "g"]);
  assert.equal(R.reportSubject("MissionCommand", "weekly", "8 to 14 December 2026"), "MissionCommand: weekly report, 8 to 14 December 2026");
});

t("the daily email: after the hour, once a day, when written or late, hourly retries", () => {
  const at = (h, m = 0) => new Date(2026, 11, 19, h, m).getTime();
  const base = { hour: 7, allWritten: true, waiting: 3, state: {} };
  assert.equal(R.digestNow({ ...base, now: at(6) }), false, "before the hour");
  assert.equal(R.digestNow({ ...base, now: at(9) }), true);
  assert.equal(R.digestNow({ ...base, now: at(9), waiting: 0 }), false, "nothing waiting");
  assert.equal(R.digestNow({ ...base, now: at(9), allWritten: false }), false, "reports still coming");
  assert.equal(R.digestNow({ ...base, now: at(18, 5), allWritten: false }), true, "late: goes anyway");
  assert.equal(R.digestNow({ ...base, now: at(12), state: { day: R.dayKey(at(9)) } }), false, "once a day");
  assert.equal(R.digestNow({ ...base, now: at(9, 30), state: { triedAt: at(9) } }), false, "tried 30 minutes ago");
  assert.equal(R.digestNow({ ...base, now: at(10, 1), state: { triedAt: at(9) } }), true, "an hour later");
});

t("the daily email's content: In short pulled out, every word escaped", () => {
  const md = "# P\n\n**What changed**\n\n## In short\n\nFirst <b>point</b>.\n\nSecond.\n\n| A | B |\n## 1. Next\n";
  assert.deepEqual(R.inShortOf(md), ["First <b>point</b>.", "Second."]);
  assert.deepEqual(R.inShortOf("no section"), []);
  const items = [{ project: "Velocity <x>", kind: "daily", label: "18 December 2026", commits: 4, sessions: 0, inShort: R.inShortOf(md), attached: true }, { project: "LevelUp", kind: "weekly", label: "8 to 14 December 2026", inShort: [], attached: false, where: "LevelUp\\Project reports" }];
  const h = R.digestHtml(items, { now: new Date(2026, 11, 19).getTime() });
  assert.doesNotMatch(h, /<b>point|<x>/);
  assert.match(h, /First &lt;b&gt;point/);
  assert.match(h, /4 commits, 0 sessions/);
  assert.match(h, /The Word file is in Project outputs/);
  assert.equal(R.digestSubject(items, new Date(2026, 11, 19).getTime()), "Project reports, 19 December 2026: 2 reports");
  assert.match(R.digestText(items, { now: 0 }), /Velocity <x> · Daily report, 18 December 2026 \(4 commits, 0 sessions\)/);
});

console.log(`\n${n} passed`);
