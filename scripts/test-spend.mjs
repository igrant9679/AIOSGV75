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
t("flags: renewal soon, price up, only receipts, due; keep silences quiet", () => {
  const subs = R.findSubscriptions([pay("Netflix", 57, "$15.49"), pay("Netflix", 28, "$17.99")]);
  const f = R.flagsFor(subs, [{ id: "d1", at: NOW, text: "Water bill", amount: "$40", by: new Date(NOW + 3 * DAY).toISOString(), from: "x", status: "open" }], {}, {}, NOW);
  assert.deepEqual(f.map((x) => x.kind).sort(), ["due", "only-receipts", "price-up", "renews-soon"]);
  const kept = R.flagsFor(subs, [], { "netflix.com": { other: NOW - DAY } }, { netflix: "keep" }, NOW);
  assert.ok(!kept.some((x) => x.kind === "only-receipts"));
});
t("monthly total leaves out what's marked to cancel", () => {
  const subs = R.findSubscriptions([pay("Netflix", 30, "$10"), pay("Netflix", 0, "$10"), pay("Spotify", 30, "$5"), pay("Spotify", 0, "$5")]);
  assert.deepEqual(R.subscriptionTotals(subs), { USD: 15 });
  assert.deepEqual(R.subscriptionTotals(subs, { spotify: "cancel" }), { USD: 10 });
});
