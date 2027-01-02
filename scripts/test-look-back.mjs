// node --experimental-transform-types scripts/test-look-back.mjs — "Look back 12 months" on Subscriptions & spend (rule 145): which emails
// look like money, one step a minute, what is said at the end. The real mailbox side: scripts/test-look-back-mail.mjs.
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "look-back-"));
fs.mkdirSync(path.join(dir, "data"));
const stub = (code) => `data:text/javascript,${encodeURIComponent(code)}`;
const W = (globalThis.__w = { asked: [], steps: [], forgot: 0, told: [], dues: [] });
const STUBS = {
  "./mailAgent": stub(`export const spendData = async () => ({ payments: [], dues: globalThis.__w.dues, domains: {}, accounts: [] });`),
  "./lookBack": stub(`
    export const lookBackStep = async (at) => { const w = globalThis.__w; w.asked.push(at); const a = w.steps.shift(); if (a instanceof Error) throw a; return a; };
    export const forgetLookBack = () => void globalThis.__w.forgot++;
    export const amountsStep = async () => { const w = globalThis.__w; w.amounts = (w.amounts ?? 0) + 1; if (w.stuck) throw new Error("the mailbox doesn't answer"); };`),
  "./agentHome": stub(`export const agentHome = async () => ({ isThis: true });`),
  "./modules": stub(`export const moduleOn = () => true;`),
  "./push": stub(`export const sendPush = async (m) => void globalThis.__w.told.push(m.title);`),
  "./telegram": stub(`export const sendTelegram = async () => {};`),
};
registerHooks({ resolve: (s, c, next) => (STUBS[s] ? { url: STUBS[s], shortCircuit: true } : next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)) });

const file = path.join(dir, "data", "spend.json");
const save = (lookBack) => fs.writeFileSync(file, JSON.stringify({ marks: { "oak card": "keep" }, told: {}, lastMonthly: "2999-01", lookBack }));
const kept = () => JSON.parse(fs.readFileSync(file, "utf8"));
const step = (o) => ({ found: 0, read: 0, left: 0, trouble: [], done: false, ...o });

const lib = (f) => new URL(`../lib/${f}.ts`, import.meta.url).href;
const [spendUrl, rulesUrl] = [lib("spend"), lib("lookBackRules")];
process.chdir(dir);
const { spendTick } = await import(spendUrl);
const { looksLikeMoney, lookBackSays, lookingWords, moneyText, amountsWords } = await import(rulesUrl);

let n = 0;
const test = async (name, fn) => {
  await fn();
  n++;
  console.log(`ok ${name}`);
};
const at = Date.now() - 60_000;

await test("what looks like money: receipts, bills, renewals; an advert only when it speaks of something paid", () => {
  const yes = ["Your receipt from Seed Ltd. #1054", "Invoice 77 is ready", "Your subscription renews on 3 March", "Payment of $22.00 was unsuccessful", "Your order has shipped", "Order confirmation: garden hose", "Your May statement is ready", "You've been charged $9", "Your free trial ends tomorrow", "Your invoice, and 20% off your next order", "Thank you for your purchase", "Refund issued for order #81", "Your plan will renew automatically", "AutoPay is set for the 5th"];
  const no = ["20% off everything", "Last chance: order now and save $20", "Start your free trial today", "Lunch on Friday?", "Your weekly garden letter", "Flash sale: order by midnight", "A gift for your next purchase", "Reorder the chapters please"];
  for (const s of yes) assert.ok(looksLikeMoney(s, "Seed Ltd. <hello@seed.example>"), s);
  for (const s of no) assert.ok(!looksLikeMoney(s, "Seed Ltd. <hello@seed.example>"), s);
  assert.ok(looksLikeMoney("Seed Ltd. #8812", "Seed Ltd. <receipts@seed.example>"), "the sender's address says it");
});

await test("rule 375: what the sorter reads of a receipt: how it begins, and where it says the total", () => {
  for (const s of ["$12.99", "12,50 €", "USD 1,200.00", "£5", "40 EUR"]) assert.ok(moneyText(`${"word ".repeat(300)}Total ${s}`).includes(s), s);
  assert.equal(moneyText("Receipt from Seed Ltd.\r\n\u200c\u00ad\u034f \u200c Amount paid  $40.00 <https://seed.example/r?id=12345>"), "Receipt from Seed Ltd. Amount paid $40.00 seed.example");
  // a preview filled with characters nobody sees, twelve items, then the total
  const items = Array.from({ length: 30 }, (_, i) => `Garden hose number ${i + 1}, green, twelve metres $${i + 1}.00`).join("\n");
  const long = `Thank you for your order.${" \u200c\u034f".repeat(400)}\n${items}\nShipping $4.00\nTotal: $469.00\n${"Our terms. ".repeat(200)}`;
  const got = moneyText(long);
  assert.match(got, /^Thank you for your order\. Garden hose number 1,/);
  assert.match(got, /Total: \$469\.00/);
  assert.ok(got.length <= 900, String(got.length));
  // nothing says a total: its beginning, as long as it may be
  assert.equal(moneyText("word ".repeat(400)).length, 900);
  // a great many totals stay within the measure
  assert.ok(moneyText(`${"x ".repeat(300)}${"Total $1.00 and so on and on. ".repeat(300)}`).length <= 900);
  // rule 379: and where it names what was bought, far below its beginning and far above the total
  const receipt = `Receipt from Seed Ltd.\n${"How to read this receipt, and whom to ask. ".repeat(20)}\nReceipt number 2101-4768\nGrower plan\nDec 30 - Jan 30\nQty 1\n$37.80\n${"A line about tax. ".repeat(20)}\nTotal $40.07\nAmount paid $40.07\n${"Our terms. ".repeat(200)}`;
  assert.match(moneyText(receipt), /Grower plan Dec 30 - Jan 30 Qty 1.*Total \$40\.07/);
  assert.match(moneyText(receipt.replace(/Grower plan[\s\S]*Qty 1/, "Item: Two rakes")), /Item: Two rakes/);
  assert.ok(moneyText(receipt.repeat(5)).length <= 900);
  // a person's email keeps more of its beginning: what they want to know stands there
  const asks = `${"We talked about the barn. ".repeat(24)}I need your decision by Thursday.${" And so on.".repeat(80)} Total: $9,000.00`;
  assert.match(moneyText(asks, 1600, 1150), /I need your decision by Thursday\..*Total: \$9,000\.00/);
});

await test("rule 375: missing amounts are looked for before anything is told, and a mailbox that fails holds nothing up", async () => {
  W.dues = [{ id: "d0", status: "open", by: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10), subject: "Card", text: "Seed Ltd. invoice", at }];
  W.stuck = true;
  const say = console.error;
  const said = [];
  console.error = (...a) => said.push(a.join(" "));
  save(undefined);
  await spendTick();
  console.error = say;
  W.stuck = false;
  assert.equal(W.amounts, 1);
  assert.match(said.join(), /the missing amounts wait: the mailbox doesn't answer/);
  assert.equal(W.told.length, 1);
  W.told = [];
});

await test("one step a minute: looked through, then read part by part; how far it is stands on the page; nothing is told meanwhile", async () => {
  W.dues = [{ id: "d1", status: "open", by: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10), subject: "Card", text: "Oak Card payment", at }];
  save({ requestedAt: at });
  W.steps = [step({ looked: true, found: 130, left: 0 }), step({ read: 80 }), step({ read: 50, done: true })];
  await spendTick();
  assert.deepEqual([kept().lookBack.found, kept().lookBack.read, kept().lookBack.looks, kept().lookBack.finishedAt], [130, undefined, 1, undefined]);
  assert.ok(kept().lookBack.startedAt);
  await spendTick();
  assert.deepEqual([kept().lookBack.found, kept().lookBack.read, kept().lookBack.finishedAt], [130, 80, undefined]);
  assert.deepEqual(W.told, [], "half a year read is no ground for a warning");
  await spendTick();
  assert.equal(kept().lookBack.read, 130);
  assert.ok(kept().lookBack.finishedAt);
  assert.equal(kept().lookBack.result, "Read 130 emails that look like money from the last 12 months.");
  assert.deepEqual(kept().marks, { "oak card": "keep" });
  assert.equal(W.forgot, 1);
  assert.deepEqual(W.asked, [at, at, at]);
  await spendTick();
  assert.equal(W.asked.length, 3, "ended, it isn't done again");
  assert.equal(W.told.length, 1, "what there is to say comes now");
});

await test("new mail is being read: the same step again in a minute", async () => {
  save({ requestedAt: at, startedAt: at, found: 9, looks: 1 });
  W.steps = [null];
  await spendTick();
  assert.deepEqual(kept().lookBack, { requestedAt: at, startedAt: at, found: 9, looks: 1 });
});

await test("a restart cut it off: it looks again for what is left and goes on; the sum stays true", async () => {
  save({ requestedAt: at, startedAt: at + 1000, found: 130, read: 80, looks: 1 });
  W.steps = [step({ looked: true, found: 50 }), step({ read: 50, left: 1, done: true })];
  await spendTick();
  assert.deepEqual([kept().lookBack.found, kept().lookBack.read, kept().lookBack.looks], [130, 80, 2]);
  await spendTick();
  assert.equal(kept().lookBack.result, "Read 130 emails that look like money from the last 12 months. 1 older one is left: press it again to go on.");
});

await test("cut off again and again, it stops and says so", async () => {
  const before = W.asked.length;
  save({ requestedAt: at, startedAt: at, found: 130, read: 80, looks: 7 });
  await spendTick();
  assert.equal(W.asked.length, before);
  assert.match(kept().lookBack.result, /^Read 80 of 130 emails that look like money\. It was cut off again and again, so it stopped\./);
});

await test("what went wrong is said, and it has ended", async () => {
  save({ requestedAt: at, startedAt: at, found: 130, read: 80, looks: 1 });
  W.steps = [new Error("Claude couldn't sort the new mail: You've hit your limit.")];
  await spendTick();
  assert.equal(kept().lookBack.result, "Read 80 of 130 emails that look like money. It stopped: Claude couldn't sort the new mail: You've hit your limit. What was read stays: press it again to go on.");
  assert.ok(kept().lookBack.finishedAt);
});

await test("its words", () => {
  const says = (o) => lookBackSays({ read: 0, found: 0, left: 0, trouble: [], ...o });
  assert.equal(says({}), "Nothing new: what your mail of the last 12 months says about money was read before.");
  assert.equal(says({ read: 1, found: 1 }), "Read 1 email that looks like money from the last 12 months.");
  assert.equal(says({ read: 1500, found: 1500, left: 212 }), "Read 1500 emails that look like money from the last 12 months. 212 older ones are left: press it again to go on.");
  assert.deepEqual([{ requestedAt: 1 }, { startedAt: 1 }, { startedAt: 1, found: 820 }, { startedAt: 1, found: 820, read: 160 }].map(lookingWords), ["Starting within a minute…", "Looking through 12 months of mail…", "Reading what looks like money: 0 of 820 emails so far…", "Reading what looks like money: 160 of 820 emails so far…"]);
  assert.equal(amountsWords({ count: 17 }), "17 receipts wait to be read once more, for the amount and what they were for: that goes by itself, within a few minutes.");
  assert.equal(amountsWords({ count: 1, why: "Microsoft Graph 503: not now" }), "1 receipt waits to be read once more, for the amount and what it was for. The last try failed and is made again within half an hour: Microsoft Graph 503: not now");
  assert.equal(says({ trouble: ["Home couldn't be looked through to the end: no answer"] }), "No emails about money were found. Home couldn't be looked through to the end: no answer.");
});

process.chdir(os.tmpdir());
fs.rmSync(dir, { recursive: true, force: true });
console.log(`${n} tests passed`);
