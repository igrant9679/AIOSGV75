import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Rule 334: one matter, one card; what is over takes its card away.
// Run: node --experimental-transform-types scripts/test-mail-matter.mjs
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { matterOf, sameMatter, byMatter, settles, settled, spanWords, byRule } = await import("../lib/mailMatterRules.ts");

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
assert.ok(byRule("your rule: Notifications") && !byRule("Your plan ends: your rule: x"));
console.log("one matter, one card: ok");
