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
const answers = (activity, noes = [], w = world()) => H.fromAnswers({ activity, noes: noes.map((from, i) => ({ at: NOW - DAY - i * 60_000, from })) }, w);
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

// ─── a rule for many senders (rule 246) ───
const many = (o = {}) => ({ id: "r-t", on: true, name: H.TRASH_NAME, accounts: ["a"], from: ["a@s.com", "b@s.com", "c@s.com"], action: "trash", at: 1, ...o });
test("one sender put back out of a rule for many: only that one is taken out", () => {
  const r = many();
  const did = (from, o) => act(from, { kind: "trashed", folder: undefined, how: "rule", detail: `your rule: ${H.TRASH_NAME}`, ...o });
  const w = world({ rules: [r] });
  const l = [did("b@s.com", { undone: 1 }), did("b@s.com", { undone: 1 }), did("a@s.com"), did("c@s.com")];
  const [s, ...more] = answers(l, [], w);
  assert.deepEqual([more.length, s.kind, s.out, s.rule.from, s.change], [0, "drop", ["b@s.com"], ["a@s.com", "c@s.com"], "r-t"]);
  assert.match(s.why, /^You put back 2 emails from this sender\. The rule stays as it is for the other 2\.$/);
  assert.equal(H.stillOpen([s], w, []).length, 1);
  const next = H.withSuggestion([r], s, "x", NOW);
  assert.deepEqual([next.length, next[0].id, next[0].from, next[0].name, next[0].on], [1, "r-t", ["a@s.com", "c@s.com"], H.TRASH_NAME, true]);
  assert.deepEqual(H.stillOpen([s], { ...w, rules: next }, []), [], "done: not offered again");
  // turned down: still turned down when the rule has more senders
  const grown = answers(l, [], world({ rules: [many({ from: [...r.from, "d@s.com"] })] }))[0];
  assert.equal(grown.id, s.id);
  assert.deepEqual(answers(l.map((x) => ({ ...x })), [], { ...w, protectedSenders: ["b@s.com"] }), [], "Put back, never move: the rule can't touch them any more");
  assert.deepEqual(answers([did("b@s.com", { undone: 1 }), did("b@s.com", { undone: 1 }), ...[1, 2, 3].map(() => did("b@s.com"))], [], w), [], "most of it was right");
  const all = r.from.flatMap((f) => [did(f, { undone: 1 }), did(f, { undone: 1 })]);
  assert.equal(answers(all, [], w)[0].kind, "off", "all of them: the rule is wrong");
});
test("a sender put back twice is not offered to be moved, however it was before", () => {
  const l = [...mail("a@s.com", "Clients", 6), ...mail("b@s.com", "Clients", 6), ...mail("c@s.com", "trash", 7, { x: { read: false } })];
  const all = folders(l);
  assert.ok(all.some((s) => s.rule.from[0] === "c@s.com"));
  const back = (from, k, o = {}) => Array.from({ length: k }, () => act(from, { undone: 1, how: "rule", ...o }));
  const left = (activity) => H.notPutBack(all, activity, NOW).flatMap((s) => s.rule.from).filter((f) => f === "c@s.com");
  assert.deepEqual([left(back("c@s.com", 2)), left(back("c@s.com", 1)), left(back("c@s.com", 2, { at: NOW - 200 * DAY })), left(back("z@s.com", 5))], [[], ["c@s.com"], ["c@s.com"], ["c@s.com"]]);
});
const trash = (from, accounts = ["a"], o = {}) => ({ id: `h-${from}`, kind: "trash", rule: { on: true, accounts, from: [from], action: "trash" }, why: "", count: 9, examples: [{ account: accounts[0], from: `X <${from}>`, to: ME, subject: "s" }], ...o });
let made = 0;
const taking = (rules, list) => H.withMany(rules, list, () => `r-n${++made}`, NOW);
test("many senders, one rule; the next ones join it", () => {
  const first = { id: "r-0", on: true, from: ["x@y.com"], action: "leave", at: 1 };
  const t = taking([first], [trash("a@s.com"), trash("b@s.com"), { ...trash("f@s.com"), kind: "always" }]);
  assert.deepEqual(t.rules.map((r) => [r.name, r.from, r.action]), [[undefined, ["x@y.com"], "leave"], [H.TRASH_NAME, ["a@s.com", "b@s.com"], "trash"]], "last, and only what was counted from where the mail is");
  assert.deepEqual(F.cleanRuleList(JSON.parse(JSON.stringify(t.rules))), t.rules, "the app reads it back as it was");
  assert.ok(F.ruleMatches(t.rules[1], { account: "a", from: "B <b@s.com>", to: ME, subject: "x", text: "" }));
  assert.ok(!F.ruleMatches(t.rules[1], { account: "other", from: "B <b@s.com>", to: ME, subject: "x", text: "" }));
  const u = taking(t.rules, [trash("c@s.com"), trash("a@s.com")]);
  assert.deepEqual([u.rules.length, u.rules[1].from, u.made.length, u.joined.map((j) => j.added)], [2, ["a@s.com", "b@s.com", "c@s.com"], 0, [1]], "nobody twice");
  assert.equal(u.rules[1].id, t.rules[1].id);
});
test("a rule the owner renamed, changed or switched off is theirs: nothing is added to it", () => {
  for (const o of [{ name: "Shops" }, { on: false }, { subject: ["sale"] }, { security: true }, { tell: true }, { read: true }, { action: "file", folder: "Shops" }, { accounts: ["b"] }, { accounts: undefined }]) {
    const t = taking([many(o)], [trash("z@s.com")]);
    assert.deepEqual([t.rules.length, t.rules[0].from.length, t.rules[1].from], [2, 3, ["z@s.com"]], JSON.stringify(o));
  }
  assert.equal(taking([many({ on: false })], [trash("z@s.com")]).made[0].name, `${H.TRASH_NAME} 2`, "two rules never have one name: the list of what was done goes by it");
});
test("more than one rule holds, and mailboxes kept apart", () => {
  const list = Array.from({ length: 95 }, (_, i) => trash(`p${i}@s.com`));
  const t = taking([many()], [...list, trash("q@s.com", ["b"])]);
  assert.deepEqual(t.rules.map((r) => [r.name, r.accounts.join(), r.from.length]), [[H.TRASH_NAME, "a", 40], [`${H.TRASH_NAME} 2`, "a", 40], [`${H.TRASH_NAME} 3`, "a", 18], [`${H.TRASH_NAME} 4`, "b", 1]]);
  assert.equal(new Set(t.rules.flatMap((r) => r.from)).size, 99, "nobody lost, nobody twice");
  const full = Array.from({ length: F.MAX_RULES }, (_, i) => ({ id: `r-${i}`, on: true, from: [`x${i}@y.com`], action: "leave", at: 1 }));
  assert.deepEqual([taking(full, [trash("a@s.com")]).left, taking(full, [trash("a@s.com")]).rules.length], [["a@s.com"], F.MAX_RULES]);
});
const filed = (from, folder, o = {}) => ({ ...trash(from), kind: "file", rule: { on: true, accounts: ["a"], from: [from], action: "file", folder, ...o } });
test("the same for senders whose mail goes to one folder: a rule per folder", () => {
  const t = taking([], [filed("a@s.com", "Inbox/Bills"), filed("b@s.com", "Inbox/Bills"), filed("@c.com", "Clients"), trash("d@s.com")]);
  assert.deepEqual(t.rules.map((r) => [r.name, r.from, r.folder]), [["Filed in Inbox/Bills", ["a@s.com", "b@s.com"], "Inbox/Bills"], ["Filed in Clients", ["@c.com"], "Clients"], [H.TRASH_NAME, ["d@s.com"], undefined]]);
  assert.deepEqual(F.cleanRuleList(JSON.parse(JSON.stringify(t.rules))), t.rules);
  const u = taking(t.rules, [filed("e@s.com", "Clients")]);
  assert.deepEqual([u.rules.length, u.rules[1].from], [3, ["@c.com", "e@s.com"]]);
  assert.deepEqual([H.joinsRule(t.rules, filed("e@s.com", "Clients")), H.joinsRule(t.rules, filed("e@s.com", "Clients/Acme")), H.joinsRule(t.rules, filed("e@s.com", "Clients", { subject: ["x"] }))], [true, false, false]);
  const long = "Clients/A folder name that goes on and on/and one more in it for good measure";
  const l = taking([], [filed("a@s.com", long)]).rules;
  assert.deepEqual(F.cleanRuleList(JSON.parse(JSON.stringify(l))), l, "its name is not too long to keep");
  assert.equal(taking(l, [filed("b@s.com", long)]).rules.length, 1);
});
test("they are shown and counted as one, from two of them; a rule with a subject stays by itself", () => {
  const f = filed("a@s.com", "Clients"), g = filed("b@s.com", "Clients"), sub = filed("c@s.com", "Clients", { subject: ["Invoice"] }), a = trash("a@t.com"), b = trash("b@t.com");
  assert.deepEqual([[], [f], [a, f], [a, b, f], [f, g, sub, a, b]].map(H.howMany), [0, 1, 2, 2, 3]);
  assert.deepEqual(H.together([f, g, sub, filed("d@s.com", "Clients"), a, b]).map((l) => l.map((s) => s.rule.from[0])), [["a@t.com", "b@t.com"], ["a@s.com", "b@s.com", "d@s.com"]], "Trash first");
  assert.deepEqual(H.together([f, sub, a]), []);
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
