// node --experimental-strip-types scripts/test-mail-filters.mjs : the owner's rules for their mail (rule 243)
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const R = await import("../lib/mailFilterRules.ts");
let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};
const rule = (x) => {
  const c = R.cleanRule({ action: "leave", ...x });
  assert.ok(c.rule, c.error);
  return c.rule;
};
const mail = (x) => ({ account: "m-1", from: "Sam Field <sam@client.com>", to: "Info <info@studio.com>, Lee <lee@studio.com>", subject: "Invoice 42 for October", text: "Hello,\nplease find the bill attached. The retainer\nagreement ends in May.", ...x });
const fits = (x, m) => R.ruleMatches(rule(x), mail(m));

t("words: from the start of a word, in quotes the whole word, any case, across line breaks", () => {
  assert.equal(R.hasTerm("Your Billing statement", "bill"), true);
  assert.equal(R.hasTerm("the handbill", "bill"), false);
  assert.equal(R.hasTerm("Your Billing statement", '"bill"'), false);
  assert.equal(R.hasTerm("the bill.", '"bill"'), true);
  assert.equal(R.hasTerm("handbill, then the bill", '"bill"'), true, "a later one still counts");
  assert.equal(R.hasTerm("retainer\n  agreement", "retainer agreement"), true);
  assert.equal(R.hasTerm("It\u2019s due", "it's due"), true);
  assert.equal(R.hasTerm("Ticket #123", "#123"), true);
  assert.equal(R.hasTerm("Caf\u00e9 menu", "caf\u00e9"), true);
  assert.equal(R.hasTerm("\u00e9bill", "bill"), false, "an accented letter is a letter");
  assert.equal(R.hasTerm("anything", ""), false);
});
t("sender and recipient: an address, a whole domain with its sub-domains, or a word of the name", () => {
  assert.equal(fits({ from: "sam@client.com" }), true);
  assert.equal(fits({ from: "am@client.com" }), false, "never part of an address");
  assert.equal(fits({ from: "@client.com" }, { from: "x@mail.client.com" }), true);
  assert.equal(fits({ from: "@client.com" }, { from: "x@notclient.com" }), false);
  assert.equal(fits({ from: "client.com" }), true, "a bare domain means everyone there");
  assert.equal(fits({ from: "Sam" }), true);
  assert.equal(fits({ from: "field, nobody@x.com" }), true, "any one will do");
  assert.equal(fits({ to: "lee@studio.com" }), true, "anyone it was sent to");
  assert.equal(fits({ to: "boss@studio.com" }), false);
  assert.equal(fits({ to: "Sales@Studio.com" }, { to: "me@studio.com, sales@studio.com" }), true, "an alias from the headers");
  assert.equal(fits({ from: "Sam <SAM@client.com>" }), true, "pasted with its name");
});
t("every condition has to fit, any word inside one will do, and a \"not\" rules it out", () => {
  assert.equal(fits({ subject: "receipt, invoice" }), true);
  assert.equal(fits({ subject: "invoice", from: "other@x.com" }), false);
  assert.equal(fits({ subject: "retainer" }), false, "subject only looks at the subject");
  assert.equal(fits({ words: "retainer" }), true);
  assert.equal(fits({ words: "october" }), true, "words look at the subject too");
  assert.equal(fits({ subject: "invoice", not: "attached" }), false);
  assert.equal(fits({ subject: "invoice", not: "@client.com" }), false, "a not can name a sender");
  assert.equal(fits({ subject: "invoice", not: "overdue" }), true);
  assert.equal(fits({ subject: "invoice", accounts: ["m-2", "m-3"] }), false);
  assert.equal(fits({ subject: "invoice", accounts: ["m-2", "m-1"] }), true);
  assert.equal(fits({ subject: "invoice", account: "m-2" }), false, "one mailbox, said the short way");
  assert.equal(R.ruleMatches({ ...rule({ subject: "invoice" }), on: false }, mail()), false);
});
t("typed text: commas part choices, quotes keep a phrase whole, too short or repeated ones are dropped", () => {
  assert.deepEqual(R.cleanTerms('invoice, "Reports, weekly" ,  a, Invoice\nreceipt', "word"), ["invoice", '"Reports, weekly"', "receipt"]);
  assert.deepEqual(R.cleanTerms("\u201cexact\u201d, \"open", "word"), ['"exact"', "open"]);
  assert.deepEqual(R.cleanTerms(["A@B.com", "acme.co.uk", "@X.org", "Jo Smith"], "address"), ["a@b.com", "@acme.co.uk", "@x.org", "Jo Smith"]);
  assert.deepEqual(R.cleanTerms(5, "word"), []);
  assert.equal(R.cleanTerms(Array.from({ length: 90 }, (_, i) => `word${i}`), "word").length, 40);
});
t("a rule needs something to look for, something to do, and a folder it can use", () => {
  assert.match(R.cleanRule({ action: "trash" }).error, /look for/);
  assert.match(R.cleanRule({ action: "trash", account: "m-1" }).error, /look for/, "a whole mailbox is not a rule");
  assert.match(R.cleanRule({ action: "trash", not: "x1" }).error, /look for/);
  assert.match(R.cleanRule({ from: "a@b.com" }).error, /what to do/);
  assert.match(R.cleanRule({ from: "a@b.com", action: "delete" }).error, /what to do/);
  assert.match(R.cleanRule({ from: "a@b.com", action: "file" }).error, /Name the folder/);
  assert.match(R.cleanRule({ from: "a@b.com", action: "file", folder: "../x" }).error, /can't be used/);
  const r = R.cleanRule({ id: "r-ab12", from: "a@b.com", action: "file", folder: "Clients/Acme", read: true, tell: "yes", extra: 1 }).rule;
  assert.deepEqual(r, { id: "r-ab12", on: true, from: ["a@b.com"], action: "file", folder: "Clients/Acme", read: true, at: 0 });
  assert.equal(R.cleanRule({ id: "../../x", from: "a@b.com", action: "trash" }).rule.id, "");
});
t("the first rule that fits counts", () => {
  const a = { ...rule({ subject: "invoice", action: "file", folder: "Bills" }), id: "r-1" };
  const b = { ...rule({ from: "@client.com", action: "trash" }), id: "r-2" };
  assert.equal(R.firstRule([a, b], mail()).id, "r-1");
  assert.equal(R.firstRule([b, a], mail()).id, "r-2");
  assert.equal(R.firstRule([{ ...a, on: false }, b], mail()).id, "r-2");
  assert.equal(R.firstRule([a, b], mail({ from: "x@y.com", subject: "hi" })), null);
  assert.equal(R.needsText([a, b]), false);
  assert.equal(R.needsText([rule({ words: "bill" })]), true);
});
t("what the owner protects, codes and important mail stay in the inbox, and it is said why", () => {
  const file = rule({ from: "a@b.com", action: "file", folder: "X" }), trash = rule({ from: "a@b.com", action: "trash" });
  assert.deepEqual(R.ruleOutcome(file, {}), { action: "file" });
  assert.match(R.ruleOutcome(file, { protectedSender: true }).kept, /Never touch/);
  assert.match(R.ruleOutcome(trash, { vip: true }).kept, /Always important/);
  assert.match(R.ruleOutcome(file, { security: true }).kept, /sign-in code/);
  assert.equal(R.ruleOutcome({ ...file, security: true }, { security: true }).action, "file", "unless the rule says so");
  assert.equal(R.ruleOutcome(file, { important: true }).action, "file", "the owner's folder is used; they are told all the same");
  assert.equal(R.ruleOutcome(trash, { important: true }).action, "leave");
  assert.equal(R.ruleOutcome({ ...trash, security: true }, { important: true }).action, "leave");
  assert.equal(R.ruleOutcome(rule({ from: "a@b.com" }), { protectedSender: true }).kept, undefined);
  for (const s of ["Your verification code is 1234", "New sign-in from Chrome", "Reset your password", "Security alert", "Your one-time passcode"]) assert.equal(R.looksSecurity(s), true, s);
  for (const s of ["Project reports", "Security camera sale", "Access to the building", "Invoice 42"]) assert.equal(R.looksSecurity(s), false, s);
});
t("rules from before (one sender each) come along: same id at every read, an address before its domain", () => {
  const old = [
    { sender: "@shop.com", action: "file", folder: "Promotions", at: 3 },
    { sender: " Deals@Shop.com ", action: "trash", at: 1 },
    { sender: "deals@shop.com", action: "file", at: 2 },
    { sender: "@mail.shop.com", action: "leave", at: 4 },
    { sender: "not an address", action: "file" },
    { sender: "@x.com", action: "delete" },
  ];
  const l = R.cleanRuleList(old);
  assert.deepEqual(l.map((r) => [r.from[0], r.action, r.folder]), [["deals@shop.com", "trash", undefined], ["@mail.shop.com", "leave", undefined], ["@shop.com", "file", "Promotions"]]);
  assert.deepEqual(R.cleanRuleList(old).map((r) => r.id), l.map((r) => r.id));
  assert.deepEqual(R.cleanRuleList(JSON.parse(JSON.stringify(l))), l, "saved in the new form they read the same");
  const bare = R.cleanRuleList([{ sender: "a@b.com", action: "file", at: 1 }]);
  assert.deepEqual(R.cleanRuleList(JSON.parse(JSON.stringify(bare))), bare, "an old one without a folder is kept");
  assert.deepEqual(R.cleanRuleList("x"), []);
});
t("Always and Never: in place of the same sender's rule, ahead of its domain's, else at the end", () => {
  const top = { ...rule({ subject: "invoice" }), id: "r-1" }, dom = { ...rule({ from: "@shop.com", action: "file", folder: "P" }), id: "r-2" }, last = { ...rule({ from: "z@z.com" }), id: "r-3" };
  assert.deepEqual(R.withSenderRule([top, dom, last], { sender: "a@shop.com", action: "leave", at: 1 }, "r-9").map((r) => r.id), ["r-1", "r-9", "r-2", "r-3"]);
  assert.deepEqual(R.withSenderRule([top, dom, last], { sender: "a@else.com", action: "trash", at: 1 }, "r-9").map((r) => r.id), ["r-1", "r-2", "r-3", "r-9"]);
  const again = R.withSenderRule([top, dom, last], { sender: "z@z.com", action: "trash", at: 1 }, "r-9");
  assert.deepEqual(again.map((r) => r.id), ["r-1", "r-2", "r-3"]);
  assert.equal(again[2].action, "trash");
  assert.equal(R.withSenderRule([], { sender: "nobody", action: "trash", at: 1 }, "r-9"), null);
});
t("order: up, down, to the top, and never off the ends", () => {
  const l = ["a", "b", "c"].map((id) => ({ id }));
  const ids = (x) => x.map((r) => r.id).join("");
  assert.equal(ids(R.movedRule(l, "b", "up")), "bac");
  assert.equal(ids(R.movedRule(l, "b", "down")), "acb");
  assert.equal(ids(R.movedRule(l, "c", "top")), "cab");
  assert.equal(ids(R.movedRule(l, "a", "up")), "abc");
  assert.equal(ids(R.movedRule(l, "c", "down")), "abc");
  assert.equal(ids(R.movedRule(l, "x", "up")), "abc");
});
t("in words", () => {
  const r = rule({ from: "@client.com", to: "info@studio.com", subject: "invoice, receipt", not: "draft", action: "file", folder: "Bills", read: true, tell: true });
  assert.equal(R.whenText(r), "From @client.com, sent to info@studio.com, subject has invoice or receipt but not draft");
  assert.equal(R.whenText(rule({ words: "a1, b2, c3" }), ["Gmail"]), "Mentions a1, b2 or c3, in Gmail");
  assert.equal(R.doText(r), "Move to Bills, mark as read, tell me");
  assert.equal(R.ruleLabel({ ...r, name: "Bills" }), "Bills");
});
t("a folder inside the inbox, spelled one way; the inbox itself is not a folder to move to", () => {
  assert.equal(rule({ words: "bill", action: "file", folder: "INBOX/Clients/Acme" }).folder, "Inbox/Clients/Acme");
  assert.match(R.cleanRule({ words: "bill", action: "file", folder: "inbox" }).error, /Keep it in the inbox/);
  assert.equal(R.doText(rule({ words: "bill", action: "file", folder: "inbox/Clients" })), "Move to Inbox/Clients");
  assert.equal(R.whenText(rule({ words: "bill", accounts: ["m-1", "m-2"] }), ["Studio", "Office"]), "Mentions bill, in Studio or Office");
});
t("a rule made from an email offers the words that come back, not that email's own number or date", () => {
  for (const [s, want] of [
    ["Invoice 2041", "Invoice"],
    ["Re: Fwd: Project reports, Sunday 27 December", "Project reports"],
    ["Your order #A-1182 has shipped", "has shipped"],
    ["[Studio] Weekly digest: 14 new posts", "Weekly digest"],
    ["Contract for the studio", "Contract for the studio"],
    ["New Bid Notifications for Oct 12, 2026", "New Bid Notifications"],
    ["Your bill of 3 May is ready", "Your bill"],
    ["Your statement for March", "Your statement"],
    ["The march to the sea", "The march to the sea"],
    ["4471-22", ""],
    ["", ""],
  ]) assert.equal(R.subjectCore(s), want, s);
  assert.ok(R.subjectCore("word ".repeat(60)).length <= 80);
  const r = rule({ from: "billing@print.example", subject: R.subjectCore("Invoice 2041") });
  assert.ok(R.ruleMatches(r, { from: "billing@print.example", rcpt: "", subject: "Invoice 2042", text: "" }));
});
t("a line that is too long is refused when it is typed, never cut without a word", () => {
  const list = (n) => Array.from({ length: n }, (_, i) => `p${i}@s.com`);
  assert.equal(R.cleanRule({ from: list(40).join(", "), action: "trash" }).rule.from.length, 40);
  assert.match(R.cleanRule({ from: list(41).join(", "), action: "trash" }).error, /up to 40.*second rule/);
  assert.match(R.cleanRule({ from: "a@b.com", words: "x".repeat(6001), action: "trash" }).error, /up to 40/);
  assert.equal(R.cleanRuleList([{ id: "r-1", from: list(41), action: "trash" }])[0].from.length, 40, "one that is saved already isn't dropped for it");
});
t("a long line in the list of rules says how many more", () => {
  assert.equal(R.shortWhen({ from: ["a@s.com", "b@s.com", "c@s.com", "d@s.com", "e@s.com", "f@s.com"] }, ["Office"]), "From a@s.com, b@s.com, c@s.com, d@s.com or 2 more, in Office");
  assert.equal(R.shortWhen({ from: ["a@s.com", "b@s.com"] }), R.whenText({ from: ["a@s.com", "b@s.com"] }));
});
t("two writers of one file: a tap made during a long read is not undone by it", () => {
  const base = { pending: [{ id: "p1" }, { id: "p2" }], activity: [{ id: "a1", kind: "filed" }], seen: ["1"], lastReport: 5, wroteTo: { x: { at: 1 } }, reports: [{ at: 1, text: "r1" }] };
  // the pass: a new question, a new move, one more message seen
  const mine = { ...base, pending: [{ id: "p3" }, { id: "p1" }, { id: "p2" }], activity: [{ id: "a2" }, { id: "a1", kind: "filed" }], seen: ["1", "2"], wroteTo: { x: { at: 9 } } };
  // meanwhile: Yes to p1 (its move listed, the message kept), a1 put back, a report written, another mailbox read
  const theirs = { ...base, pending: [{ id: "p2" }], activity: [{ id: "a3" }, { id: "a1", kind: "filed", undone: 7 }], seen: ["1", "back"], keep: ["m1"], lastReport: 6, wroteTo: { x: { at: 1 }, y: { at: 2 } }, reports: [{ at: 2, text: "r2" }, { at: 1, text: "r1" }] };
  const m = R.mergeSaved(base, mine, theirs);
  assert.deepEqual(m.pending.map((x) => x.id), ["p3", "p2"], "the answered question stays answered");
  assert.deepEqual(m.activity, [{ id: "a3" }, { id: "a2" }, { id: "a1", kind: "filed", undone: 7 }]);
  assert.deepEqual(m.seen, ["1", "2", "back"]);
  assert.deepEqual(m.keep, ["m1"]);
  assert.equal(m.lastReport, 6);
  assert.deepEqual(m.wroteTo, { x: { at: 9 }, y: { at: 2 } });
  assert.deepEqual(m.reports.map((x) => x.at), [2, 1]);
  assert.deepEqual(R.mergeSaved(base, mine, base), mine, "nobody else wrote: exactly what was meant");
  const both = R.mergeSaved({ l: [{ id: "a", s: "open", n: 1 }] }, { l: [{ id: "a", s: "open", n: 2 }] }, { l: [{ id: "a", s: "done", n: 1 }] });
  assert.deepEqual(both.l, [{ id: "a", s: "done", n: 2 }]);
  assert.equal("signIn" in R.mergeSaved({ signIn: { c: 1 } }, { signIn: { c: 1 } }, {}), false, "gone there: gone");
});
t("rule 363: a rule stops telling about one sender, and does everything else as before", () => {
  const two = rule({ name: "Notices", from: ["alerts@lookout.example", "@oakline.example"], action: "trash", read: true, tell: true });
  const list = [{ ...rule({ from: ["first@x.com"] }), id: "r-0" }, { ...two, id: "r-1" }, { ...rule({ subject: ["invoice"], action: "file", folder: "Bills", tell: true }), id: "r-2" }];
  const who = (from, over = {}) => R.firstRule(R.cleanRuleList(list2), mail({ from, ...over }));
  let list2 = list;
  // one of several senders, by a whole domain: a copy above it for this address alone, the rule stays as it was
  const a = R.quietRule(list, "r-1", "News@Oakline.example", "r-new", 7);
  assert.equal(a.made, true);
  assert.deepEqual(a.rules.map((r) => r.id), ["r-0", "r-new", "r-1", "r-2"]);
  assert.deepEqual(a.rules[1], { on: true, name: "Notices, without telling me", from: ["news@oakline.example"], action: "trash", read: true, id: "r-new", at: 7 });
  assert.deepEqual(a.rules[2], list[1]);
  list2 = a.rules;
  assert.deepEqual([who("News <news@oakline.example>"), who("Other <other@oakline.example>"), who("Lookout <alerts@lookout.example>")].map((r) => [r.id, r.tell === true, r.action]), [["r-new", false, "trash"], ["r-1", true, "trash"], ["r-1", true, "trash"]]);
  // named by its address: it leaves the rule's own list as well
  const b = R.quietRule(list, "r-1", "alerts@lookout.example", "r-new", 7);
  assert.deepEqual(b.rules[2].from, ["@oakline.example"]);
  // the last sender of a rule: the rule itself
  const c = R.quietRule(b.rules, "r-new", "alerts@lookout.example", "r-x", 8);
  assert.deepEqual([c.made, c.rules.length, c.rules[1].tell], [false, 4, undefined]);
  // a rule that looks at no sender: everybody else's invoices are told as before
  const d = R.quietRule(list, "r-2", "sam@client.com", "r-new", 7);
  list2 = d.rules;
  assert.deepEqual([who("Sam Field <sam@client.com>"), who("Lee <lee@client.com>")].map((r) => [r.id, r.folder, r.tell === true]), [["r-new", "Bills", false], ["r-2", "Bills", true]]);
  // what is saved is what was made, and a long name still fits
  assert.deepEqual(R.cleanRuleList(a.rules), a.rules.map((r) => ({ ...r })));
  const long = R.quietRule([{ ...two, id: "r-1", name: "n".repeat(80) }], "r-1", "news@oakline.example", "r-new", 7).rules[0];
  assert.ok(R.cleanRuleList([long])[0].name.endsWith(", without telling me"));
  for (const bad of ["", "@oakline.example", "Oakline", "a b@c.example"]) assert.equal(R.quietRule(list, "r-1", bad, "r-new", 7), null);
  assert.equal(R.quietRule(list, "gone", "a@b.example", "r-new", 7), null);
  // which rule it was: by its id, of an older email by its name; one that is off, or tells no more, is none
  assert.equal(R.tellingRule(list, { why: "your rule: Notices", rule: "r-1" }).id, "r-1");
  assert.equal(R.tellingRule(list, { why: "your rule: Notices" }).id, "r-1");
  assert.equal(R.tellingRule(list, { why: "your rule: Renamed since", rule: "r-1" }).id, "r-1");
  assert.equal(R.tellingRule(list, { why: "Sign by Friday", rule: "r-1" }), null, "important by itself: no rule to change");
  assert.equal(R.tellingRule(a.rules, { why: "your rule: Notices, without telling me" }), null);
  assert.equal(R.tellingRule(list.map((r) => ({ ...r, on: false })), { why: "your rule: Notices" }), null);
});
console.log(`\n${n} tests passed`);
