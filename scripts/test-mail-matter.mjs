import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Rule 334: one matter, one card; what is over takes its card away.
// Run: node --experimental-transform-types scripts/test-mail-matter.mjs
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { matterOf, sameMatter, byMatter, settles, settled, spanWords, byRule, heardOver, ownAllClear, looksOver, alarmOf, saidOver, toldTitle } = await import("../lib/mailMatterRules.ts");

const H = 3_600_000, D = 24 * H, now = Date.parse("2026-12-31T12:00:00Z");
let n = 0;
const mail = (from, subject, hoursAgo, o = {}) => ({ id: `i-${++n}`, account: "m-1", from, subject, at: now - hoursAgo * H, messageId: `<${n}@x.example>`, status: "open", why: "", ...o });
const WATCH = "Lookout <alerts@lookout.example>";

// 1. what a subject is about
const same = (a, b) => assert.equal(matterOf(a), matterOf(b), `${a} | ${b}`);
const other = (a, b) => assert.notEqual(matterOf(a), matterOf(b), `${a} | ${b}`);
same("garden.example Went Down Incident #1055 - 30/12/2026 21:47:59 - critical", "garden.example Is Back Incident #1055 - 30/12/2026 22:47:59 - resolved");
other("garden.example Went Down Incident #1055 - critical", "garden.example Went Down Incident #1054 - critical");
same("[DOWN] garden.example", "[UP] garden.example");
same("Monitor is DOWN: Garden shop", "Monitor is UP: Garden shop");
other("Monitor is DOWN: Garden shop", "Monitor is UP: Seed shop");
same("Nightly backup failed on NAS, 2026-12-30", "Nightly backup completed successfully on NAS, 2026-12-31 02:10");
same("Re: Lease for plot 14", "RE: Fwd: Lease for plot 14");
other("Lease for plot 14", "Lease for plot 15");
other("Your receipt from Seed Ltd. #2101-4768-3351", "Your receipt from Seed Ltd. #2101-9921-0007");
same("Ticket #48213 has been opened", "Your ticket 48213: solved");
same("Datensicherung fehlgeschlagen: Gärtnerei", "Re: Datensicherung fehlgeschlagen: Gärtnerei");
for (const s of ["", "Hello", "Re: hi", "ALERT", "Error", "12/30/2026", "Critical problem!"]) assert.equal(matterOf(s), "", s);
assert.equal(matterOf("[DOWN] shop"), "shop");

// 2. one sender's only, and never somebody nobody could read
assert.ok(sameMatter({ from: WATCH, subject: "[DOWN] shop" }, { from: "alerts@lookout.example", subject: "[UP] shop" }));
assert.ok(!sameMatter({ from: WATCH, subject: "[DOWN] shop" }, { from: "alerts@other.example", subject: "[UP] shop" }));
assert.ok(!sameMatter({ from: "", subject: "[DOWN] shop" }, { from: "", subject: "[UP] shop" }));
assert.ok(!sameMatter({ from: WATCH, subject: "Alert" }, { from: WATCH, subject: "Alert" }), "nothing says it is the same one");

// 3. a line for each matter
{
  const a = mail(WATCH, "garden.example Went Down Incident #1054 - critical", 30), b = mail(WATCH, "garden.example Went Down Incident #1054 - critical", 29);
  const c = mail(WATCH, "garden.example Went Down Incident #1055 - critical", 15), d = mail("Nina <nina@fernhill.example>", "Lease for plot 14", 20), e = mail("Nina <nina@fernhill.example>", "Re: Lease for plot 14", 2);
  const g = byMatter([a, b, c, d, e]);
  assert.deepEqual(g.map((x) => x.ids), [[e.id, d.id], [c.id], [b.id, a.id]]);
  assert.equal(g[0].first, d.at);
  assert.equal(g[0].subject, "Re: Lease for plot 14");
  assert.ok(!("ids" in e), "what was given stays as it was");
  // an email that asks for something of its own stays a line of its own
  assert.deepEqual(byMatter([d, e], (x) => x.id === d.id).map((x) => x.ids), [[e.id], [d.id]]);
  assert.deepEqual(byMatter([d, e], (x) => x.id === e.id).map((x) => x.ids), [[e.id], [d.id]]);
  // months apart: not one matter; told every other day for a week: one
  assert.equal(byMatter([mail(WATCH, "Certificate for shop ends soon", 0), mail(WATCH, "Certificate for shop ends soon", 24 * 40)]).length, 2);
  assert.equal(byMatter([0, 2, 4, 6].map((k) => mail(WATCH, "Certificate for shop ends soon", 24 * k))).length, 1);
  assert.deepEqual(byMatter([]), []);
}

// 4. what settles what
const over = (from, subject, hoursAgo, o = {}) => ({ ...mail(from, subject, hoursAgo), says: "It works again", ...o });
{
  const down = mail(WATCH, "garden.example Went Down Incident #1055 - critical", 15);
  assert.ok(settles(over(WATCH, "garden.example Went Down Incident #1055 - critical", 14), down));
  assert.ok(!settles(over(WATCH, "garden.example Went Down Incident #1055 - critical", 16), down), "said before it broke again");
  assert.ok(!settles(over(WATCH, "garden.example Went Down Incident #1054 - critical", 14), down));
  assert.ok(!settles({ ...down, says: "" }, down), "an email doesn't settle itself");
  assert.ok(!settles(over(WATCH, "[UP] garden.example", 15 - 24 * 31), { ...down, subject: "[DOWN] garden.example" }), "a month later: another time");
}
// a receipt settles the payment that had failed
{
  const SEED = "Seed Ltd. <receipts+acct_1@pay.example>", FAIL = "Seed Ltd. <failed-payments@pay.example>";
  const failed = mail(FAIL, "$22.00 payment to Seed Ltd. was unsuccessful again", 5, { why: "Your $22 payment failed; update the card." });
  const paid = (amount, o = {}) => over(SEED, "Your receipt from Seed Ltd. #2101-4768-3351", 4, { amount, ...o });
  assert.ok(settles(paid("$22.00"), failed) && settles(paid("USD 22"), failed));
  assert.ok(!settles(paid("$23.00"), failed) && !settles(paid("€22.00"), failed) && !settles(paid("free"), failed));
  assert.ok(!settles(paid("$22.00", { from: "Other Shop <receipts@pay.example>" }), failed), "another company's receipt");
  assert.ok(!settles(paid("$22.00"), { ...failed, subject: "Your 22.00 kg of seed are on their way", why: "" }));
  assert.ok(!settles(paid("$1.00"), { ...failed, subject: "Update your card, 1 day left", why: "" }), "a number that isn't money");
  assert.ok(settles(paid("$1,350.00"), { ...failed, subject: "Invoice: $1,350.00 is due on Monday", why: "" }));
}

// 5. which are over: only open ones, not what the owner took back, by the first that says so
{
  const a = mail(WATCH, "[DOWN] shop", 10), b = mail(WATCH, "[DOWN] shop", 9, { kept: now }), c = mail(WATCH, "[DOWN] shop", 8, { status: "done" }), d = mail(WATCH, "[DOWN] barn", 8);
  const first = over(WATCH, "[UP] shop", 7), again = over(WATCH, "[UP] shop", 3);
  assert.deepEqual(settled([a, b, c, d], [again, first]).map((r) => [r.x.id, r.by.id]), [[a.id, first.id]]);
  assert.deepEqual(settled([a], []), []);
}

// 6. words
assert.deepEqual([20_000, 12 * 60_000, 61 * 60_000, 47 * H, 50 * H, 5 * D].map(spanWords), ["1 min", "12 min", "1 h", "47 h", "2 days", "5 days"]);
// rule 363: what the phone says first
{
  const own = (name) => ({ why: `your rule: ${name}` }), down = { kind: "down", host: "garden.example" };
  assert.equal(toldTitle([{ why: "Sign by Friday" }], "Home"), "Important email · Home");
  assert.equal(toldTitle([{ why: "Sign by Friday" }], ""), "Important email");
  assert.equal(toldTitle([own("Receipts")], "Home"), "Your rule “Receipts” · Home");
  assert.equal(toldTitle([{ ...own("Lookout"), about: down }], "Home"), "garden.example is reported down · Home");
  assert.equal(toldTitle([{ why: "The website is down", about: down }], ""), "garden.example is reported down");
  assert.equal(toldTitle([{ ...own("Lookout"), about: { ...down, piece: true } }], ""), "Your rule “Lookout”", "a part of it isn't the website");
  assert.equal(toldTitle([{ ...own("Lookout"), about: { kind: "cert", host: "garden.example" } }], ""), "The certificate of garden.example");
  assert.equal(toldTitle([own("Receipts"), own("Receipts")], "Home"), "2 emails by your rule “Receipts”");
  assert.equal(toldTitle([own("Receipts"), own("Lookout")], ""), "2 emails your rules tell you about");
  assert.equal(toldTitle([own("Receipts"), { why: "Sign by Friday" }], ""), "2 important emails");
  assert.ok(toldTitle([own("x".repeat(190))], "Home").length < 80);
}
assert.ok(byRule("your rule: Notifications") && !byRule("Your plan ends: your rule: x"));
// 6. rule 354: what the sorter took for the alarm again, though the email says that it is over
{
  const SAYS = { subject: "garden.example Went Down Incident #1059 - critical", snippet: "Went Down Incident Resolved garden.example Incident has been resolved after 15 minutes" };
  const v = (o) => ({ ref: "h:1", kind: "notice", folder: "", sure: 0.9, summary: "s", ...o });
  const r = heardOver(v({ failed: true, important: true, why: "It is down" }), SAYS);
  assert.deepEqual([r.over, r.failed, r.important, r.why, r.summary], [true, undefined, undefined, undefined, "s"]);
  assert.equal(heardOver(v({}), SAYS).over, true);
  assert.equal(heardOver(v({ kind: "work", failed: true }), SAYS).over, true);
  // still down, or only spoken of; somebody who writes themselves; what asks, bills or warns of a sign-in
  for (const m of [{ ...SAYS, snippet: "garden.example is down" }, { ...SAYS, snippet: "You are told when the incident has been resolved" }]) assert.equal(heardOver(v({ failed: true }), m).over, undefined, m.snippet);
  assert.equal(heardOver(v({ failed: true }), { subject: "Closed: ticket #7", snippet: "We closed it" }).over, undefined, "closed isn't solved");
  for (const o of [{ kind: "work" }, { kind: "personal" }, { kind: "asked", asked: { who: "Nina", what: "look" } }, { kind: "due", failed: true, due: { what: "x" } }, { kind: "paid", paid: {} }, { kind: "security" }, { cold: true }, { kind: "junk", junk: true }]) {
    const given = v(o);
    assert.equal(heardOver(given, SAYS), given, JSON.stringify(o));
  }
}

// 7. rule 354: an all-clear that a rule listed as news is no alarm of its own, and which alarm it belongs to
{
  const S = (n) => `garden.example Went Down Incident #${n} - critical`;
  const down = mail(WATCH, S(1059), 2, { status: "done", why: "your rule: Lookout" }), again = mail(WATCH, S(1059), 1.5, { status: "done", why: "your rule: Lookout" });
  const clear = mail(WATCH, S(1059), 1, { why: "your rule: Lookout", says: "garden.example is back up: incident #1059 is marked resolved." });
  const mark = { ...clear, id: "o-1", status: undefined, why: undefined }, all = [clear, again, down, mail(WATCH, S(1058), 1.2)];
  assert.equal(ownAllClear(clear, [mark]), mark);
  assert.equal(ownAllClear(down, [mark]), undefined);
  for (const o of [{ status: "done" }, { kept: now }, { why: "Nina waits for you" }]) assert.equal(ownAllClear({ ...clear, ...o }, [mark]), undefined, JSON.stringify(o));
  assert.equal(ownAllClear(clear, [{ ...mark, amount: "$5" }]), undefined, "a receipt is no all-clear");
  assert.ok(looksOver(clear));
  for (const o of [{ says: "garden.example is down" }, { says: undefined }, { status: "done" }, { kept: now }, { why: "Nina waits for you" }, { heard: true }, { subject: "Roses for Sunday" }]) assert.ok(!looksOver({ ...clear, ...o }), JSON.stringify(o));
  assert.equal(alarmOf(mark, all, [mark]), again, "the newest before it");
  assert.equal(alarmOf(mark, all, [mark, { ...again, id: "o-0", says: "" }]), down, "not another all-clear");
  assert.equal(alarmOf(mark, [clear], [mark]), undefined);
  assert.equal(alarmOf(mark, [{ ...down, at: now - 31 * D }], [mark]), undefined, "another time");
  const first = { ...mark, id: "o-0", at: mark.at - 60_000, messageId: "<first@x.example>", was: { subject: S(1059), from: WATCH, at: down.at } };
  assert.ok(saidOver(mark, down.at, [mark, first]), "said twice, heard once");
  assert.ok(!saidOver(mark, down.at, [mark, { ...first, was: undefined }]) && !saidOver(mark, down.at, [mark, { ...first, subject: S(1058) }]) && !saidOver(mark, down.at, [mark, { ...first, at: down.at - H }]) && !saidOver(first, down.at, [first]));
}

console.log("one matter, one card: ok");
