import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
const here = path.dirname(fileURLToPath(import.meta.url));
const load = (f) => import(pathToFileURL(path.join(here, "..", "lib", f)).href);
let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};
// Unit test for lib/spendRules.ts (rule 145: subscriptions & spend). Run: node scripts/test-spend.mjs
const R = await load("spendRules.ts");
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 10, 12);

t("amounts in many forms", () => {
  assert.deepEqual(R.parseAmount("$12.99"), { value: 12.99, currency: "USD" });
  assert.deepEqual(R.parseAmount("£5"), { value: 5, currency: "GBP" });
  assert.deepEqual(R.parseAmount("USD 1,200.00"), { value: 1200, currency: "USD" });
  assert.deepEqual(R.parseAmount("12,50 €"), { value: 12.5, currency: "EUR" });
  assert.deepEqual(R.parseAmount("€1.234,56"), { value: 1234.56, currency: "EUR" });
  assert.deepEqual(R.parseAmount("A$20"), { value: 20, currency: "AUD" });
  assert.equal(R.parseAmount("no number"), null);
});
t("one merchant name; payment processors use the sender's domain", () => {
  assert.equal(R.merchantKey("Netflix, Inc."), "netflix");
  assert.equal(R.merchantKey("netflix.com"), "netflix");
  assert.equal(R.merchantKey("PayPal", "billing.canva.com"), "canva");
});
t("cadence from gaps", () => {
  assert.equal(R.cadenceOf([30, 31, 29]), "monthly");
  assert.equal(R.cadenceOf([365]), "yearly");
  assert.equal(R.cadenceOf([7, 7]), "weekly");
  assert.equal(R.cadenceOf([3, 50]), "unknown");
  assert.equal(R.cadenceOf([]), "unknown");
});
const pay = (merchant, daysAgo, amount, extra = {}) => ({ id: `${merchant}${daysAgo}`, at: NOW - daysAgo * DAY, merchant, domain: `${merchant.toLowerCase()}.com`, amount, subject: `Your ${merchant} receipt`, ...extra });
t("subscriptions found from rhythm, or from one renewing receipt; a price rise is seen", () => {
  const ps = [pay("Netflix", 60, "$15.49"), pay("Netflix", 30, "$15.49"), pay("Netflix", 0, "$17.99"), pay("Netflix", 0.2, "$17.99"), pay("Shop", 40, "$80"), pay("Shop", 2, "$12"), pay("Adobe", 10, "$239.88", { recurring: true, subject: "Your annual plan" })];
  const subs = R.findSubscriptions(ps);
  const n = subs.find((s) => s.key === "netflix");
  assert.equal(n.cadence, "monthly");
  assert.equal(n.count, 3, "a receipt and its invoice on one day are one charge");
  assert.deepEqual(n.priceUp, { from: 15.49, to: 17.99 });
  const a = subs.find((s) => s.key === "adobe");
  assert.equal(a.cadence, "yearly");
  assert.equal(a.monthly, 19.99);
  assert.ok(!subs.some((s) => s.key === "shop"), "irregular one-off shopping isn't a subscription");
});
t("months add up per currency, duplicates once", () => {
  const ps = [pay("A", 0, "$10"), pay("A", 0, "$10"), pay("B", 0, "£5"), pay("C", 15, "$3")];
  const m = R.monthlyTotals(ps, 3, NOW);
  assert.equal(m[0].month, "2026-12");
  assert.deepEqual(m[0].totals, { USD: 10, GBP: 5 });
  assert.equal(m[0].count, 2);
  assert.deepEqual(m[1].totals, { USD: 3 });
  assert.equal(m.length, 3);
});
t("rule 375: money that came back and the payment of a card's own bill are no spending", () => {
  const not = (merchant, subject, extra = {}) => R.notSpent({ merchant, subject, ...extra });
  for (const s of ["Your $0.50 statement credit is on the way!", "Refund issued for order #81", "You've been refunded", "Your cash back reward has posted", "$12 was credited to your account"]) assert.equal(not("Oak Card", s), "back", s);
  assert.equal(not("Garden shop", "Order 81", { back: true }), "back");
  for (const [m, s] of [["Citi", "We've received your payment"], ["Oakline (Silver card)", "Thank you for your payment"], ["Seed Credit Union", "Payment posted"], ["American Express", "Your payment was processed"]]) assert.equal(not(m, s), "card", m);
  assert.equal(not("Oakline", "Thanks", { card: true }), "card");
  for (const [m, s] of [["Chase Home Lending", "Your mortgage payment has posted"], ["Wells Fargo Auto", "We received your auto loan payment"], ["Citi", "Your subscription payment was received"], ["Hotel", "Receipt: non-refunded deposit"], ["Hotel", "Receipt, with our refund policy"]]) assert.equal(not(m, s), null, s);
  for (const [m, s] of [["Garden shop", "We've received your payment for 5871"], ["Citi", "Your annual fee receipt"], ["Fern gift cards", "We received your payment"], ["Seed Ltd.", "Your payment has been processed for the invoice 7"], ["Oakline", "Your receipt: refundable deposit"], ["Chasewood Farm", "Payment received"]]) assert.equal(not(m, s), null, `${m}: ${s}`);
  const ps = [pay("Garden", 1, "$10"), pay("Oak", 1, "$3", { subject: "Your statement credit" }), pay("Oak", 8, "$3", { subject: "Your statement credit" }), pay("Oak", 15, "$3", { subject: "Your statement credit" }), pay("Citi", 2, "$500", { subject: "We've received your payment" })];
  assert.deepEqual(R.monthlyTotals(ps, 2, NOW).map((m) => [m.totals, m.count, m.unsaid]), [[{ USD: 10 }, 1, 0], [{}, 0, 0]]);
  assert.deepEqual(R.findSubscriptions(ps), [], "three credits, a week apart each");
});
t("rule 375: a payment without an amount is counted as one, unless its invoice says it", () => {
  const ps = [pay("A", 1, undefined), pay("A", 1.1, "$10"), pay("B", 1), pay("C", 33), pay("Oak", 1, undefined, { subject: "Refund issued" })];
  assert.deepEqual(R.monthlyTotals(ps, 3, NOW).map((m) => [m.count, m.unsaid]), [[1, 1], [0, 1], [0, 0]]);
  assert.equal(R.knownMonths(R.monthlyTotals(ps, 3, NOW)).length, 2, "a month of which only that is known has its line");
  assert.equal(R.unsaidWords(1), "1 more payment doesn't say how much in the email.");
  assert.equal(R.unsaidWords(3), "3 more payments don't say how much in the email.");
});
t("rule 377: a month says who got it, the most first", () => {
  const ps = [pay("Garden", 1, "$10"), pay("Seed, PBC", 2, "$40", { domain: "seed.example" }), pay("Seed", 5, "$41.50", { domain: "seed.example" }), pay("Barn", 3, "€12.50"), pay("Ferry", 4), pay("Oak", 1, "$3", { subject: "Refund issued" }), pay("Seed", 33, "$7", { domain: "seed.example" })];
  const m = R.monthlyTotals(ps, 3, NOW);
  assert.deepEqual(m[0].who.map((c) => [c.name, c.totals, c.count, c.unsaid]), [["Seed, PBC", { USD: 81.5 }, 2, 0], ["Garden", { USD: 10 }, 1, 0], ["Barn", { EUR: 12.5 }, 1, 0], ["Ferry", {}, 0, 1]], "one company, whatever it calls itself; the newest spelling stands");
  for (const x of m) {
    assert.equal(x.who.reduce((a, c) => a + c.count, 0), x.count, "the companies add up to the month");
    assert.equal(x.who.reduce((a, c) => a + c.unsaid, 0), x.unsaid);
  }
  const all = R.together(m);
  assert.deepEqual([all.totals, all.count, all.unsaid], [{ USD: 98.5, EUR: 12.5 }, 5, 1]);
  assert.deepEqual(all.who[0], { key: "seed", name: "Seed, PBC", totals: { USD: 88.5 }, count: 3, unsaid: 0 });
  assert.equal(m[0].who[0].count, 2, "adding them up changes no month");
});
t("rule 377: two receipts of one day are two charges, a receipt and its invoice one", () => {
  const on = (subject, amount = "$40", o = {}) => pay("Seed", 1, amount, { subject, ...o });
  const count = (...ps) => R.monthlyTotals(ps, 1, NOW)[0].count;
  assert.equal(count(on("Your receipt from Seed #2840-0050"), on("Your receipt from Seed #2840-0051")), 2);
  assert.equal(count(on("Your receipt from Seed #2840-0050"), on("Your Seed tax invoice S2027000587")), 1);
  assert.equal(count(on("Your receipt #1"), on("Your invoice #7"), on("Your receipt #2"), on("Your invoice #8")), 2, "two receipts and their two invoices");
  assert.equal(count(on("Your invoice #7"), on("Your invoice #8"), on("Your receipt #1"), on("Your receipt #2")), 2);
  assert.equal(count(on("Your receipt #1"), on("Your receipt #1")), 1, "the same email in two mailboxes");
  assert.equal(count(on("Your receipt #1"), on("Your receipt #2", "$41")), 2);
});
t("rule 379: a company's payments say what they were for, the most frequent first", () => {
  const on = (daysAgo, what, o = {}) => pay("Seed", daysAgo, "$40", { what, subject: `Your receipt #${daysAgo}`, ...o });
  const ps = [on(1, "Extra seats"), on(2, "Grower plan"), on(3, "grower plan."), on(4), on(33, "Grower plan"), pay("Barn", 1, "$5")];
  const m = R.monthlyTotals(ps, 3, NOW);
  assert.deepEqual(m[0].who.map((c) => c.what), [[{ what: "Grower plan", n: 2 }, { what: "Extra seats", n: 1 }], undefined], "a receipt that names nothing adds nothing");
  assert.deepEqual(R.together(m).who[0].what, [{ what: "Grower plan", n: 3 }, { what: "Extra seats", n: 1 }]);
  assert.deepEqual(m[0].who[0].what[0], { what: "Grower plan", n: 2 }, "adding them up changes no month");
  // the receipt names it, its invoice of the same day is the one that counts, or the other way round
  for (const two of [[on(1, "Grower plan"), on(1, undefined, { subject: "Your invoice #7" })], [on(1, undefined), on(1, "Grower plan", { subject: "Your invoice #7" })]]) {
    const [c] = R.monthlyTotals(two, 1, NOW)[0].who;
    assert.deepEqual([c.count, c.what], [1, [{ what: "Grower plan", n: 1 }]]);
  }
  const names = (...ps) => R.monthlyTotals(ps, 1, NOW)[0].who.map((c) => [c.count, R.whatWords(c.what)])[0];
  const mail = (subject, what) => on(1, what, { subject });
  assert.deepEqual(names(mail("Your receipt #1", "Grower plan"), mail("Your receipt #2")), [2, "Grower plan"], "the second names nothing: nothing is guessed from the first");
  assert.deepEqual(names(mail("Your receipt #1", "Grower plan"), mail("Your invoice #7", "Grower plan"), mail("Your receipt #2", "Extra seats"), mail("Your invoice #8", "Extra seats")), [2, "Grower plan · Extra seats"]);
  assert.deepEqual(names(mail("Your receipt #1"), mail("Your receipt #1", "Grower plan")), [1, "Grower plan"], "the same email in two mailboxes");
  // a name that only says the company again says nothing (seen live, 2 Jan)
  for (const [merchant, what, says] of [["Garden Cloud", "Garden Cloud", false], ["Seed Ltd. (Garden Cloud)", "Garden Cloud", false], ["Seed, Inc.", "Seed LLC", false], ["Garden Cloud", "Garden Cloud Pro", true], ["Seed", "Grower plan", true]]) assert.equal(R.whatFor({ merchant, what }), says ? what : undefined, `${merchant}: ${what}`);
  assert.equal(R.whatFor({ merchant: "Seed" }), undefined);
  assert.equal(R.monthlyTotals([pay("Garden Cloud", 1, "$4", { what: "Garden Cloud" })], 1, NOW)[0].who[0].what, undefined);
  const some = (...w) => w.map((what, i) => ({ what, n: w.length - i }));
  assert.equal(R.whatWords(undefined), "");
  assert.equal(R.whatWords(some("Grower plan", "Extra seats")), "Grower plan ×2 · Extra seats");
  assert.equal(R.whatWords(some("A", "B", "C", "D")), "A ×4 · B ×3 · C ×2 · D", "one more is named too");
  assert.equal(R.whatWords(some("A", "B", "C", "D", "E")), "A ×5 · B ×4 · C ×3 · 2 other things");
  const many = Array.from({ length: 5 }, (_, i) => on(1 + i, i ? "Grower plan" : "Extra seats"));
  assert.equal(R.addsUp(R.monthlyTotals(many, 12, NOW), [])[0].text, "Seed: 5 payments in December, $200.00 together. For: Grower plan ×4 · Extra seats.");
});
t("rule 377: many small payments to one company are said, and only on the page", () => {
  const some = (n, from, amount = "$40", who = "Seed") => Array.from({ length: n }, (_, i) => pay(who, from + i * 1.3, amount, { subject: `Your receipt #${from}-${i}` }));
  const flags = (ps, subs = []) => R.addsUp(R.monthlyTotals(ps, 12, NOW), subs);
  const both = flags([...some(5, 0.5), ...some(4, 12), pay("Oakline", 2, "$200")]);
  assert.deepEqual(both.map((f) => [f.kind, f.here, f.text]), [["adds-up", true, "Seed: 5 payments in December, $200.00 together (November: 4, $160.00)."]]);
  assert.deepEqual(flags(some(3, 0.5)), [], "three are no crowd");
  assert.deepEqual(flags([...some(5, 0.5, "$1"), pay("Oakline", 2, "$200")]), [], "five dollars of two hundred: nothing to say");
  assert.deepEqual(flags(some(5, 0.5), [{ key: "seed", cadence: "weekly" }]), [], "a weekly subscription has its own row");
  assert.equal(flags(some(4, 12))[0].text, "Seed: 4 payments in November, $160.00 together.", "last month still, without one before it");
  assert.deepEqual(flags(some(6, 45)), [], "two months ago is over");
});
t("rule 378: a login that is charged by use is said once a day", () => {
  const at = new Date(2026, 11, 10, 9).getTime();
  const key = (ms) => R.chargedFlags([{ account: "claude:abc", label: "Nina's login", at: ms }])[0].key;
  const f = R.chargedFlags([{ account: "claude:abc", label: "Nina's login", at }])[0];
  assert.match(f.text, /^Nina's login is past its plan and charged by use now\./);
  assert.equal(f.here, undefined, "this one rings");
  assert.match(f.text, /: Settings, Usage\.$/);
  const team = R.chargedFlags([{ account: "claude:abc", label: "Nina's login", plan: "Team", at }])[0].text;
  assert.match(team, /: Organization settings, Usage \(an owner of the team\)\.$/, "a member has no such page");
  assert.ok(team.length <= 160, "a card shows 160 signs of it");
  assert.equal(key(at), key(at + 3 * 3_600_000));
  assert.equal(key(at), key(at + 22 * 3_600_000), "still going on at seven the next morning: not told again in the night");
  assert.notEqual(key(at), key(at + DAY));
  assert.deepEqual(R.chargedFlags([]), []);
});
t("rule 377: amounts in different money are never compared as numbers", () => {
  const who = (...ps) => R.monthlyTotals(ps, 1, NOW)[0].who.map((c) => c.name);
  assert.deepEqual(who(pay("Won", 1, "KRW 15000"), pay("Yen", 1, "JPY 1200"), pay("Big", 1, "$900"), pay("Small", 1, "$5")), ["Big", "Small", "Yen", "Won"], "the money most was paid in goes first");
  assert.equal(who(pay("Won", 1, "KRW 15000"), pay("Big", 1, "$900"))[0], "Big");
});
t("rule 377: what a company and a month say in words", () => {
  const c = (count, unsaid, totals) => R.companyWords({ count, unsaid, totals });
  assert.equal(c(7, 0, { USD: 84.5 }), "$84.50 · 7 payments");
  assert.equal(c(1, 0, { USD: 40 }), "$40.00");
  assert.equal(c(1, 1, { USD: 40 }), "$40.00 · 2 payments, 1 without an amount");
  assert.equal(c(0, 2, {}), "2 payments, no amount");
  assert.equal(c(0, 1, {}), "1 payment, no amount");
  const month = (...ps) => R.mostWords(R.monthlyTotals(ps, 1, NOW)[0]);
  assert.equal(month(), "");
  assert.equal(month(pay("Ferry", 1)), "");
  assert.equal(month(pay("Seed Ltd.", 1, "$40")), "All of it went to Seed Ltd.");
  assert.equal(month(pay("Seed Ltd.", 1, "$40"), pay("Seed Ltd.", 3, "$41"), pay("Oakline", 1, "$12")), "It went to Seed Ltd. ($81.00 in 2 payments) and Oakline ($12.00).");
  assert.equal(month(pay("A", 1, "$40"), pay("B", 1, "$30"), pay("C", 1, "$20"), pay("D", 1, "$10")), "The largest: A ($40.00), B ($30.00) and C ($20.00).");
});
t("rule 375: two plans with one company are no price that goes up every time", () => {
  const two = (amounts) => R.findSubscriptions(amounts.map((a, i) => pay("Oakline", (amounts.length - i) * 30, a)))[0].priceUp;
  assert.equal(two(["$10", "$20", "$10", "$20"]), undefined);
  assert.deepEqual(two(["$10", "$20", "$10", "$25"]), { from: 10, to: 25 });
  assert.deepEqual(two(["$10", undefined, "$12"]), { from: 10, to: 12 });
});
t("rule 340: no lines for the months before the first payment seen", () => {
  const ps = [pay("A", 0, "$10"), pay("C", 62, "$3")];
  const m = R.knownMonths(R.monthlyTotals(ps, 12, NOW));
  assert.deepEqual(m.map((x) => [x.month, x.count]), [["2026-12", 1], ["2026-11", 0], ["2026-10", 1]], "an empty month in between says something");
  assert.deepEqual(R.knownMonths(R.monthlyTotals([], 12, NOW)), []);
});
t("flags: renewal soon, price up, only receipts, due; keep silences quiet", () => {
  const subs = R.findSubscriptions([pay("Netflix", 57, "$15.49"), pay("Netflix", 28, "$17.99")]);
  const f = R.flagsFor(subs, [{ id: "d1", at: NOW, text: "Water bill", amount: "$40", by: new Date(NOW + 3 * DAY).toISOString(), from: "x", status: "open" }], {}, {}, NOW);
  assert.deepEqual(f.map((x) => x.kind).sort(), ["due", "only-receipts", "price-up", "renews-soon"]);
  const kept = R.flagsFor(subs, [], { "netflix.com": { other: NOW - DAY } }, { netflix: "keep" }, NOW);
  assert.ok(!kept.some((x) => x.kind === "only-receipts"));
});
t("a bill is due on its own day, wherever the reader lives (rule 333)", () => {
  const was = process.env.TZ;
  try {
    for (const tz of ["America/New_York", "America/Los_Angeles", "UTC", "Asia/Tokyo"]) {
      process.env.TZ = tz;
      const now = new Date(2026, 11, 31, 23, 30).getTime(); // late on the 31st, there
      const day = (by) => R.flagsFor([], [{ id: "d", at: now - 3 * DAY, text: "Water bill", amount: "$40", by, from: "x", status: "open" }], {}, {}, now)[0];
      assert.equal(day("2027-01-04").text, "Water bill ($40) is due Monday, January 4.", tz);
      assert.equal(new Date(day("2027-01-04").at).getDate(), 4, tz);
      assert.equal(day("2026-12-31").text, "Water bill ($40) is due today.", tz);
      assert.equal(day("2027-01-01").text, "Water bill ($40) is due tomorrow (Friday, January 1).", tz);
      assert.equal(day("2026-12-30").text, "Water bill ($40) was due Wednesday, December 30.", tz);
      assert.equal(day("2026-12-20"), undefined, "long past");
      assert.equal(day("2027-02-20"), undefined, "far off");
      assert.equal(day("soon"), undefined);
      assert.ok(day("2027-01-04").since <= now, "how long it has waited is never in the future");
    }
  } finally {
    if (was === undefined) delete process.env.TZ;
    else process.env.TZ = was;
  }
});
t("a payment that goes out by itself is no bill to pay (rule 334)", () => {
  const now = new Date(2026, 11, 31, 20).getTime();
  const due = (o) => R.flagsFor([], [{ id: "d", at: now - DAY, text: "Card payment", amount: "$40.00", by: "2027-01-04", from: "x", status: "open", ...o }], {}, {}, now)[0];
  for (const o of [{ autopay: true }, { subject: "Your payment of $1,240.00 is scheduled for Jan. 4, 2027" }, { text: "The payment to Oak Power has been scheduled" }, { text: "No action needed: your payment of $40 is scheduled" }]) {
    assert.equal(due(o).auto, true, JSON.stringify(o));
    assert.match(due(o).text, / \(\$40\.00\) goes out by itself Monday, January 4\.$/);
  }
  assert.match(due({ autopay: true, by: "2026-12-31" }).text, /goes out by itself today\.$/);
  assert.equal(due({ autopay: true, by: "2026-12-30" }), undefined, "it went out: nothing to say");
  for (const subject of ["Your payment of $40 is due Jan. 4", "No payment is scheduled for your card", "Your payment is not scheduled yet", "Schedule your payment today", "Your bill is ready", "Once your payment is scheduled we will write"]) {
    assert.equal(due({ subject }).auto, undefined, subject);
    assert.match(due({ subject }).text, /is due Monday, January 4\.$/, subject);
  }
});
t("rule 363: amounts and months the way people write them", () => {
  assert.equal(R.moneyWords({ value: 0.44, currency: "USD" }), "$0.44");
  assert.equal(R.moneyWords({ value: 1234.5, currency: "EUR" }), "€1,234.50");
  assert.equal(R.moneyWords({ value: 5, currency: "GBP" }), "£5.00");
  assert.equal(R.moneyWords({ value: 5, currency: "not one" }), "not one 5.00");
  assert.equal(R.totalsWords({ USD: 30, EUR: 12.5 }), "$30.00 + €12.50");
  assert.equal(R.totalsWords({}), "nothing");
  assert.equal(R.monthWords("2026-12"), "December 2026");
  assert.equal(R.monthWords("2027-01"), "January 2027");
  assert.equal(R.monthWords("?"), "?");
  assert.equal(R.inMoneyOf(12, { value: 1, currency: "USD" }), "$12.00");
  assert.equal(R.inMoneyOf(12), "12.00");
});
t("a payment's day in a list (rule 335)", () => {
  assert.equal(R.payDay({ by: "2027-01-04" }), "by Mon, Jan 4");
  assert.equal(R.payDay({ by: "2027-01-04", autopay: true }), "goes out by itself Mon, Jan 4");
  assert.equal(R.payDay({ by: "2027-01-04", subject: "Your payment of $40.00 is scheduled" }), "goes out by itself Mon, Jan 4");
  assert.equal(R.payDay({ autopay: true }), "goes out by itself");
  assert.equal(R.payDay({ by: "Jan 4" }), "by Jan 4", "no year: the weekday would be a guess");
  assert.equal(R.payDay({}), "");
});
t("monthly total leaves out what's marked to cancel", () => {
  const subs = R.findSubscriptions([pay("Netflix", 30, "$10"), pay("Netflix", 0, "$10"), pay("Spotify", 30, "$5"), pay("Spotify", 0, "$5")]);
  assert.deepEqual(R.subscriptionTotals(subs), { USD: 15 });
  assert.deepEqual(R.subscriptionTotals(subs, { spotify: "cancel" }), { USD: 10 });
});
