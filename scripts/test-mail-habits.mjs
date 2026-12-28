// Rule 245: rules suggested from what the owner does with their mail. Run: node --experimental-strip-types scripts/test-mail-habits.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const H = await import("../lib/mailHabitRules.ts");
const F = await import("../lib/mailFilterRules.ts");

let n = 0;
const test = (name, fn) => (fn(), console.log(`ok ${++n} - ${name}`));
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 27, 18);
const ME = "me@mine.com";
const world = (o = {}) => ({ accounts: [{ id: "a", address: ME }], rules: [], protectedSenders: [], vips: [], wroteTo: {}, now: NOW, ...o });
const WORDS = "milk harbour lantern pepper canyon violin saddle copper meadow timber walnut anchor ribbon glacier parcel thimble orchard beacon".split(" ");
let k = 0;
/** subjects with nothing in common */
const words = () => `${WORDS[k % 18]} ${WORDS[(k++ * 5 + 3) % 18]}`;
/** `count` emails of one sender in one place, the newest `from` days ago, a day apart */
const mail = (from, place, count, o = {}) => Array.from({ length: count }, (_, i) => ({ account: "a", from: `X <${from}>`, to: ME, subject: words(), date: NOW - ((o.from ?? 5) + i) * DAY, read: true, place, ...o.x }));
const folders = (mails, w = world()) => H.fromFolders(H.openMail(mails, w), w);
const short = (s) => [s.kind, [...(s.rule.from ?? []), ...(s.rule.to ?? []).map((x) => `to:${x}`), ...(s.rule.subject ?? []).map((x) => `"${x}"`)].join(" "), s.rule.folder ?? s.rule.action].join(" | ");

test("a sender whose mail goes to one folder", () => {
  const [s, ...more] = folders([...mail("ann@acme.com", "Clients/Acme", 6), ...mail("ann@acme.com", "inbox", 1, { from: 20 })]);
  assert.equal(more.length, 0);
  assert.equal(short(s), "file | ann@acme.com | Clients/Acme");
  assert.deepEqual(s.rule.accounts, ["a"]);
  assert.equal(s.why, "6 of 7 emails went to Clients/Acme.");
  assert.equal(s.count, 6);
});
test("too few, too mixed, or not lately: nothing", () => {
  assert.deepEqual(folders(mail("ann@acme.com", "Clients", 3)), []);
  assert.deepEqual(folders([...mail("ann@acme.com", "Clients", 6), ...mail("ann@acme.com", "archive", 3, { from: 40 })]), []);
  assert.deepEqual(folders(mail("ann@acme.com", "Clients", 8, { from: 130 })), []);
  // the habit ended: the newest ones stayed in the inbox
  assert.deepEqual(folders([...mail("ann@acme.com", "Clients", 10, { from: 12 }), ...mail("ann@acme.com", "inbox", 2, { from: 6 })]), []);
});
test("mail of the last three days in the inbox isn't counted: it may not be sorted yet", () => {
  assert.equal(folders([...mail("ann@acme.com", "Clients", 5), ...mail("ann@acme.com", "inbox", 3, { from: 0 })])[0].why, "All 5 emails went to Clients.");
});
test("the inbox, Trash, the archive and unknown places are never a rule's folder", () => {
  for (const p of ["inbox", "archive", "elsewhere"]) assert.deepEqual(folders(mail("ann@acme.com", p, 9)), []);
});
test("several people of one company in one folder: one rule for the company", () => {
  const got = folders([...mail("ann@acme.com", "Clients/Acme", 3), ...mail("bob@acme.com", "Clients/Acme", 3), ...mail("cy@mail.acme.com", "Clients/Acme", 2)]);
  assert.deepEqual(got.map(short), ["file | @acme.com | Clients/Acme"]);
  assert.equal(got[0].count, 8);
});
test("not when it would be wrong for one of them", () => {
  const got = folders([...mail("ann@acme.com", "Clients/Acme", 9), ...mail("bob@acme.com", "Clients/Acme", 5), ...mail("boss@acme.com", "inbox", 3)]);
  assert.deepEqual(got.map(short).sort(), ["file | ann@acme.com | Clients/Acme", "file | bob@acme.com | Clients/Acme"]);
});
test("webmail is no company", () => {
  assert.deepEqual(folders([...mail("a@gmx.com", "Family", 3), ...mail("b@gmx.com", "Family", 3)]), []);
});
test("by subject, when only part of a sender's mail goes there", () => {
  const inv = mail("billing@host.com", "Receipts", 5).map((m, i) => ({ ...m, subject: `Invoice ready ${100 + i}` }));
  const got = folders([...inv, ...mail("billing@host.com", "inbox", 6, { x: { subject: "Service status today" } })]);
  assert.deepEqual(got.map(short), ['file | billing@host.com "Invoice ready" | Receipts']);
});
test("by recipient: an alias different people write to", () => {
  const x = { to: "Info <info@mine.com>" };
  const got = folders([...mail("p@one.com", "Enquiries", 2, { x }), ...mail("q@two.com", "Enquiries", 2, { x }), ...mail("r@three.com", "Enquiries", 1, { x })]);
  assert.deepEqual(got.map(short), ["file | to:info@mine.com | Enquiries"]);
  // a colleague in Cc who writes too is not an alias
  const cc = { to: `${ME}, joe@mine.com` };
  assert.deepEqual(folders([...mail("p@one.com", "Project", 2, { x: cc }), ...mail("q@two.com", "Project", 3, { x: cc }), ...mail("joe@mine.com", "inbox", 1)]), []);
});
test("mail to oneself only by subject, and an answer kept beside its email says nothing", () => {
  assert.deepEqual(folders(mail(ME, "Notes to do", 6)), []);
  assert.deepEqual(folders(mail(ME, "Reports", 5).map((m, i) => ({ ...m, subject: `Weekly report ${i}` }))).map(short), [`file | ${ME} "Weekly report" | Reports`]);
  assert.deepEqual(folders(mail(ME, "Clients", 5, { x: { to: "ann@acme.com", subject: "Re: Proposal" } })), []);
});
test("a rule of yours, on or off, a protected or always important sender: nothing is suggested", () => {
  const m = mail("ann@acme.com", "Clients", 6);
  const rule = { id: "r-1", on: true, from: ["ann@acme.com"], action: "file", folder: "Other", at: 1 };
  assert.deepEqual(folders(m, world({ rules: [rule] })), []);
  assert.deepEqual(folders(m, world({ rules: [{ ...rule, on: false }] })), []);
  assert.deepEqual(folders(m, world({ protectedSenders: ["@acme.com"] })), []);
  assert.deepEqual(folders(m, world({ vips: ["ann@acme.com"] })), []);
});
test("someone you write with: suggested, and it says what that means", () => {
  const m = mail("ann@acme.com", "Clients", 6);
  assert.ok(!folders(m)[0].note);
  assert.match(folders(m, world({ wroteTo: { a: ["ann@acme.com"] } }))[0].note, /before you have read it/);
});
test("deleted unopened", () => {
  const x = { read: false };
  const [s] = folders(mail("deals@shop.com", "trash", 7, { x }));
  assert.equal(short(s), "trash | deals@shop.com | trash");
  assert.equal(s.why, "You deleted all 7, none of them opened.");
  assert.deepEqual(folders(mail("deals@shop.com", "trash", 4, { x })), []);
  assert.deepEqual(folders(mail("deals@shop.com", "trash", 7)), [], "opened first, then deleted: it is read");
  assert.deepEqual(folders([...mail("deals@shop.com", "trash", 7, { x }), ...mail("deals@shop.com", "inbox", 2, { from: 5 })]), []);
  assert.deepEqual(folders(mail("deals@shop.com", "trash", 7, { x }), world({ wroteTo: { a: ["deals@shop.com"] } })), []);
  for (const subject of ["Your receipt", "New sign-in to your account", "Invoice 12"]) assert.deepEqual(folders([...mail("deals@shop.com", "trash", 7, { x }), ...mail("deals@shop.com", "trash", 1, { x: { read: false, subject } })]), [], subject);
});
test("a notice from the owner's own website: suggested with a warning", () => {
  const x = { read: false };
  assert.match(folders(mail("wordpress@site.org", "trash", 9, { x }))[0].note, /your own websites/);
  assert.match(folders(mail("shop@mine.com", "trash", 9, { x }))[0].note, /your own websites/);
  assert.equal(folders(mail("deals@shop.com", "trash", 9, { x }))[0].note, undefined);
  assert.equal(folders(mail("deals@gmx.com", "trash", 9, { x }), world({ accounts: [{ id: "a", address: "me@gmx.com" }] }))[0].note, undefined, "a webmail domain is nobody's own");
});
test("Trash is emptied by age: older mail elsewhere doesn't count against it", () => {
  assert.equal(folders([...mail("deals@shop.com", "trash", 7, { x: { read: false } }), ...mail("deals@shop.com", "inbox", 9, { from: 60 })]).length, 1);
});
test("two mailboxes, one suggestion", () => {
  const w = world({ accounts: [{ id: "a", address: ME }, { id: "b", address: "me@two.com" }] });
  const got = H.joinBoxes(folders([...mail("ann@acme.com", "Clients", 5), ...mail("ann@acme.com", "Clients", 4, { x: { account: "b" } })], w));
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].rule.accounts, ["a", "b"]);
  assert.equal(got[0].count, 9);
});

// ─── from the answers ───
const act = (from, o = {}) => ({ at: NOW - DAY, account: "a", from: `X <${from}>`, subject: "Hello", kind: "filed", folder: "Daedalus/Newsletters", how: "owner", ...o });
const answers = (activity, noes = [], w = world()) => H.fromAnswers({ activity, noes: noes.map((from) => ({ at: NOW - DAY, from })) }, w);
test("Yes three times to the same: always", () => {
  assert.deepEqual(answers([act("n@x.com"), act("n@x.com"), act("n@x.com")]).map(short), ["always | n@x.com | Daedalus/Newsletters"]);
  assert.deepEqual(answers([act("n@x.com"), act("n@x.com")]), []);
  assert.deepEqual(answers([act("n@x.com"), act("n@x.com"), act("n@x.com", { folder: "Other" })]), [], "not always the same answer");
  assert.deepEqual(answers([1, 2, 3].map(() => act("n@x.com", { trial: true }))), [], "a mailbox on trial asks about everything");
  assert.deepEqual(answers([1, 2, 3].map(() => act("n@x.com")), ["n@x.com"]), [], "and once No");
});
test("put back twice, or No three times: keep it in the inbox", () => {
  assert.equal(answers([act("n@x.com", { how: "auto", undone: 1 }), act("n@x.com", { how: "auto", undone: 1 })])[0].why, "You put 2 emails from them back in the inbox.");
  assert.deepEqual(answers([], ["n@x.com", "n@x.com", "n@x.com"]).map(short), ["keep | n@x.com | leave"]);
  assert.equal(answers([act("n@x.com", { undone: 1 }), act("n@x.com", { undone: 1 })], ["n@x.com"])[0].why, "You put 2 emails from them back in the inbox and said No once.");
  assert.deepEqual(answers([], ["n@x.com", "n@x.com"]), []);
  assert.deepEqual(answers([act("n@x.com", { how: "auto", undone: 1 }), act("n@x.com", { how: "auto", undone: 1 }), ...[1, 2, 3].map(() => act("n@x.com", { how: "auto" }))]), [], "most of it was right");
});
const mine = { id: "s-own", on: true, from: [ME], action: "file", folder: "Notices", at: 1 };
const report = (i, o = {}) => act(ME, { folder: "Notices", how: "rule", detail: `your rule: from ${ME}`, subject: `Project reports, ${20 + i} December 2026: ${i} reports`, ...o });
test("a rule that takes everything from your own address is narrowed to what it was made for", () => {
  const w = world({ rules: [mine] });
  const [s, ...more] = answers([0, 1, 2, 3].map((i) => report(i)), [], w);
  assert.equal(more.length, 0);
  assert.equal(s.kind, "narrow");
  assert.equal(s.change, "s-own");
  assert.deepEqual(s.rule.subject, ["Project reports"]);
  assert.match(s.why, /All 4 emails that went there had "Project reports" in the subject/);
  assert.deepEqual(answers([0, 1].map((i) => report(i)), [], w), [], "two is no pattern");
  assert.deepEqual(answers([report(0), report(1), report(2), report(3, { subject: "Buy milk" })], [], w), [], "it takes other things too");
  const [now] = H.withSuggestion([mine], s, "r-x", NOW);
  assert.deepEqual([now.id, now.subject, now.folder, now.at], ["s-own", ["Project reports"], "Notices", NOW]);
  assert.ok(F.ruleMatches(now, { account: "a", from: ME, to: ME, subject: "Project reports, 28 December 2026: 3 reports", text: "" }));
  assert.ok(!F.ruleMatches(now, { account: "a", from: ME, to: ME, subject: "Next Steps", text: "" }));
  assert.deepEqual(H.stillOpen([s], { ...w, rules: [now] }, []), [], "done: it is not offered again");
  assert.equal(H.stillOpen([s], w, []).length, 1);
});
test("a rule whose mail you keep putting back", () => {
  const r = { id: "r-9", on: true, from: ["n@x.com"], action: "file", folder: "News", at: 1 };
  const did = (o) => act("n@x.com", { how: "rule", folder: "News", detail: `your rule: ${F.ruleLabel(r)}`, ...o });
  const [s] = answers([did({ undone: 1 }), did({ undone: 1 }), did({})], [], world({ rules: [r] }));
  assert.equal(short(s), "off | n@x.com | News");
  assert.equal(H.withSuggestion([r], s, "x", NOW)[0].on, false);
  assert.deepEqual(answers([did({ undone: 1 }), did({ undone: 1 }), ...Array.from({ length: 6 }, () => did({}))], [], world({ rules: [r] })), []);
});

// ─── what is shown, and taking one ───
test("Not this one is remembered, and a rule made since closes it", () => {
  const w = world();
  const [s] = folders(mail("ann@acme.com", "Clients", 6));
  assert.equal(H.stillOpen([s], w, []).length, 1);
  assert.equal(H.stillOpen([s, s], w, []).length, 1);
  assert.deepEqual(H.stillOpen([s], w, [s.id]), []);
  assert.deepEqual(H.stillOpen([s], { ...w, rules: [{ id: "r-1", on: true, from: ["@acme.com"], action: "leave", at: 1 }] }, []), []);
  assert.deepEqual(H.stillOpen([s], { ...w, protectedSenders: ["ann@acme.com"] }, []), []);
  const keep = answers([], ["ann@acme.com", "ann@acme.com", "ann@acme.com"])[0];
  assert.deepEqual(H.stillOpen([keep, s], w, []).map((x) => x.kind), ["keep"], "not both to keep and to move");
});
test("a new rule goes last, is a rule the app accepts, and takes the mail it was made from", () => {
  const mails = [...mail("ann@acme.com", "Clients/Acme", 3), ...mail("bob@acme.com", "Clients/Acme", 3)];
  const [s] = folders(mails);
  const rules = H.withSuggestion([mine], s, "r-new", NOW);
  assert.deepEqual(rules.map((r) => r.id), ["s-own", "r-new"]);
  assert.deepEqual(F.cleanRuleList(JSON.parse(JSON.stringify(rules))), rules);
  for (const m of mails) assert.equal(F.firstRule(rules, { account: "a", from: m.from, to: m.to, subject: m.subject, text: "" }).id, "r-new");
  assert.deepEqual(H.stillOpen([s], world({ rules }), []), []);
});
test("fast enough with a lot of mail", () => {
  const lots = [];
  for (let i = 0; i < 8000; i++) lots.push(...mail(`p${i % 700}@d${(i % 700) % 97}.com`, ["inbox", "archive", "Clients", "News", "trash"][(i % 700) % 5], 1, { from: 4 + (i % 100) }));
  const rules = Array.from({ length: 100 }, (_, i) => ({ id: `r-${i}`, on: true, from: [`x${i}@y.com`], action: "leave", at: 1 }));
  const t = Date.now();
  const got = folders(lots, world({ rules }));
  assert.ok(got.length > 50);
  console.log(`   8000 emails, 100 rules: ${Date.now() - t} ms, ${got.length} suggestions`);
});
console.log(`\n${n} checks passed`);
