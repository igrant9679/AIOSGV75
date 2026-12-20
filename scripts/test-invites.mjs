import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

// Unit test for lib/inviteRules.ts (rule 141: meeting invites in email). Run: node scripts/test-invites.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "inviteRules.ts")).href);
let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};

const ICS = [
  "BEGIN:VCALENDAR",
  "PRODID:-//Google Inc//Google Calendar 70.9054//EN",
  "VERSION:2.0",
  "METHOD:REQUEST",
  "BEGIN:VTIMEZONE",
  "TZID:America/New_York",
  "END:VTIMEZONE",
  "BEGIN:VEVENT",
  "DTSTART;TZID=America/New_York:20261222T150000",
  "DTEND;TZID=America/New_York:20261222T160000",
  "DTSTAMP:20261220T120000Z",
  'ORGANIZER;CN="Sam Lee":mailto:Sam@Example.com',
  "UID:abc123@google.com",
  "ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;CN=me@x.com:mailto:me@x.com",
  "SEQUENCE:2",
  "SUMMARY:Design review\\, Q1",
  "LOCATION:https://meet.google.com/abc-defg-hij",
  "DESCRIPTION:Agenda:\\nfirst the numbers\\nthen the plan and a very long line that is folded",
  "  across two lines",
  "BEGIN:VALARM",
  "TRIGGER:-PT10M",
  "DESCRIPTION:alarm text",
  "END:VALARM",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

t("reads an event: title, zone, organizer, sequence, alarms left out", () => {
  const inv = R.parseIcs(ICS);
  assert.equal(inv.method, "REQUEST");
  assert.equal(inv.uid, "abc123@google.com");
  assert.equal(inv.title, "Design review, Q1");
  assert.equal(inv.start, Date.UTC(2026, 11, 22, 20, 0)); // 3 pm New York in December = 20:00 UTC
  assert.equal(inv.end, Date.UTC(2026, 11, 22, 21, 0));
  assert.equal(inv.allDay, false);
  assert.deepEqual(inv.organizer, { email: "sam@example.com", name: "Sam Lee" });
  assert.equal(inv.sequence, 2);
  assert.equal(inv.location, "https://meet.google.com/abc-defg-hij");
  assert.ok(inv.description.includes("\nfirst the numbers"));
  assert.ok(inv.description.endsWith("folded across two lines"), inv.description);
  assert.equal(inv.lines.dtstart, "DTSTART;TZID=America/New_York:20261222T150000");
});
t("summer time, UTC, Windows zone names, all-day and DURATION", () => {
  const one = (dt, extra = []) => R.parseIcs(["BEGIN:VCALENDAR", "METHOD:REQUEST", "BEGIN:VEVENT", "UID:u", dt, ...extra, "END:VEVENT", "END:VCALENDAR"].join("\n"));
  assert.equal(one("DTSTART;TZID=America/New_York:20260701T090000").start, Date.UTC(2026, 6, 1, 13, 0));
  assert.equal(one("DTSTART:20261222T200000Z").start, Date.UTC(2026, 11, 22, 20, 0));
  assert.equal(one('DTSTART;TZID="Eastern Standard Time":20261222T150000').start, Date.UTC(2026, 11, 22, 20, 0));
  assert.equal(one("DTSTART;TZID=GMT Standard Time:20260701T090000").start, Date.UTC(2026, 6, 1, 8, 0));
  const ad = one("DTSTART;VALUE=DATE:20261224", ["DTEND;VALUE=DATE:20261225"]);
  assert.equal(ad.allDay, true);
  assert.equal(ad.day, "2026-12-24");
  const d = one("DTSTART:20261222T200000Z", ["DURATION:PT1H30M"]);
  assert.equal(d.end - d.start, 90 * 60_000);
  const odd = one("DTSTART;TZID=Mars/Olympus:20261222T150000");
  assert.equal(odd.unknownZone, "Mars/Olympus");
  assert.equal(odd.start, new Date(2026, 11, 22, 15, 0).getTime());
  assert.equal(R.parseIcs("BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:no uid\nEND:VEVENT\nEND:VCALENDAR"), null);
  assert.equal(R.parseIcs("hello"), null);
});
t("finds the calendar part of a raw message: base64, quoted-printable, plain", () => {
  const b64 = Buffer.from(ICS).toString("base64").replace(/.{76}/g, "$&\r\n");
  const raw = [
    "From: Sam <sam@example.com>",
    'Content-Type: multipart/mixed; boundary="AAA"',
    "",
    "--AAA",
    'Content-Type: multipart/alternative; boundary="BBB"',
    "",
    "--BBB",
    "Content-Type: text/plain; charset=UTF-8",
    "",
    "You have been invited",
    "--BBB",
    'Content-Type: text/calendar; charset="UTF-8"; method=REQUEST',
    "Content-Transfer-Encoding: base64",
    "",
    b64,
    "--BBB--",
    "--AAA--",
  ].join("\r\n");
  assert.equal(R.parseIcs(R.findCalendar(raw)).uid, "abc123@google.com");
  const qp = ["Content-Type: text/calendar; method=REQUEST;", " charset=utf-8", "Content-Transfer-Encoding: quoted-printable", "", ICS.replace("Design review", "Caf=C3=A9 review"), "--x--"].join("\r\n");
  assert.equal(R.parseIcs(R.findCalendar(qp)).title, "Café review, Q1");
  assert.equal(R.parseIcs(R.findCalendar(`Subject: x\r\n\r\n${ICS}`)).uid, "abc123@google.com");
  assert.equal(R.findCalendar("Content-Type: text/plain\r\n\r\nhello"), null);
});
t("the reply: REPLY, the owner's answer, the organizer's own lines, folded", () => {
  const inv = R.parseIcs(ICS);
  const r = R.replyIcs(inv, { email: "me@x.com", name: "Idris" }, "ACCEPTED", Date.UTC(2026, 11, 20, 12, 0, 0));
  assert.ok(r.includes("METHOD:REPLY\r\n"));
  assert.ok(r.includes("UID:abc123@google.com\r\n"));
  assert.ok(r.includes("SEQUENCE:2\r\n"));
  assert.ok(r.includes("DTSTAMP:20261220T120000Z\r\n"));
  assert.ok(r.includes("DTSTART;TZID=America/New_York:20261222T150000\r\n"));
  assert.ok(r.includes('ATTENDEE;PARTSTAT=ACCEPTED;CN="Idris":mailto:me@x.com\r\n'));
  assert.ok(r.includes("ORGANIZER;CN=\"Sam Lee\":mailto:sam@example.com"));
  assert.ok(r.includes("SUMMARY:Design review\\, Q1"));
  assert.ok(r.split("\r\n").every((l) => Buffer.byteLength(l) <= 75), "every line folded to 75 octets");
  assert.ok(R.replyIcs(inv, { email: "me@x.com" }, "DECLINED").includes("PARTSTAT=DECLINED:mailto:me@x.com"));
  // a line that came in with a newline in it is not echoed (it could add properties)
  const bad = { ...inv, lines: { dtstart: "DTSTART:20261222T200000Z\r\nATTENDEE:mailto:evil@x.com" } };
  assert.ok(!R.replyIcs(bad, { email: "me@x.com" }, "ACCEPTED").includes("evil"));
});
t("local parts, when text and the cheap look for an invite", () => {
  const ms = new Date(2026, 11, 22, 15, 5).getTime();
  assert.deepEqual(R.localParts(ms), { date: "2026-12-22", time: "15:05" });
  assert.match(R.whenText({ start: ms, end: ms + 3600_000, allDay: false }), /22 Dec, 3:05 pm – 4:05 pm/);
  assert.match(R.whenText({ start: ms, allDay: true, day: "2026-12-22" }), /all day/);
  assert.equal(R.maybeInvite({ subject: "Invitation: Design review @ Tue Dec 22", body: "" }), true);
  assert.equal(R.maybeInvite({ subject: "Hello", contentType: "multipart/mixed", body: 'Content-Type: text/calendar; method=REQUEST' }), true);
  assert.equal(R.maybeInvite({ subject: "Your invoice", body: "Thanks" }), false);
});
console.log(`all ${n} invite tests passed`);
