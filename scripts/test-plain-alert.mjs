import assert from "node:assert/strict";
import fs from "node:fs";

// lib/plainAlertRules.ts (rule 363): what stands on a locked phone. Run: node scripts/test-plain-alert.mjs
const r = await import("../lib/plainAlertRules.ts");
const ok = (name) => console.log(`ok - ${name}`);
const body = (b, title = "Title") => r.plainAlert({ title, body: b }).body;

// a meeting's brief, as it was written until now
assert.deepEqual(r.plainAlert({ title: "Brief: Garden plan at 2:00 PM", body: "## Brief: Garden plan\n\n**Who**\n- **Nina Otten** (Fern): asked for the [plan](https://fern.example/plan)\n- Lee\n\n---\n**Why this meeting**: `beds` first" }), {
  title: "Brief: Garden plan at 2:00 PM",
  body: "Who\nNina Otten (Fern): asked for the plan\nLee\nWhy this meeting: beds first",
});
ok("a brief begins with what it says: no signs, no second title, no dashes");

// what looks like a sign and isn't
for (const s of ["2 * 3 * 4", "src/**/*.ts and lib/**", "a/**/b and c/**/d", "__init__.py", "my_file_name.txt", "**", "****", "5 ** 2 ** 3", "#1055 is down", "C# and F#", "snake_case_words", "a ` alone", "[1] and [2]", "[beds](see page 3)", "- - -x", "x = y", "1.5 hours", "-5 degrees"])
  assert.equal(body(s), s === "- - -x" ? "- -x" : s, s);
assert.equal(body("**Who**: Nina and **two\nlines**"), "Who: Nina and **two\nlines**", "a pair stands in one line");
assert.equal(body("**a** and **b**"), "a and b");
assert.equal(body("**a**b"), "**a**b");
assert.equal(body("1. one\n2) two\n* three\n+ four"), "one\ntwo\nthree\nfour");
assert.equal(body("```bash\nnpm run build\n```"), "npm run build");
assert.equal(body("# One\n## Two ##\n#hash"), "One\nTwo\n#hash");
assert.equal(body("see ![a picture](/x.png) and [mail](mailto:a@b.example)"), "see a picture and mail");
assert.equal(body("one\r\n\r\n\r\ntwo"), "one\ntwo");
ok("only signs go: globs, names, numbers, lists of numbers and half pairs stay");

// the title said twice
assert.equal(body("Garden plan\nNina asks for a date", "Garden plan · Home"), "Nina asks for a date");
assert.equal(body("Garden plan", "Garden plan · Home"), "Garden plan", "nothing else to say: it stays");
assert.equal(body("Garden plan moved\nto 3 PM", "Garden plan"), "Garden plan moved\nto 3 PM", "it says more than the title");
assert.equal(body("---\nHello", "x"), "Hello");
for (const t of ["---", "****", "***"]) assert.ok(r.plainAlert({ title: t, body: "Hello" }).title.trim(), t);
assert.deepEqual(r.plainAlert({ title: undefined, body: undefined }), { title: "", body: "" });
assert.equal(body("**", "**"), "**", "never empty because of signs");
ok("a first line that repeats the title goes, unless it is all there is");

// cut at a word
const long = "The sorter couldn't reach the mailbox. ".repeat(20);
const c = r.cutWords(long, 100);
assert.ok(c.length <= 100 && c.endsWith("…") && long.startsWith(c.slice(0, -1)) && /\w…$/.test(c), c);
assert.ok(/\s/.test(long[c.length - 1]) || /[.,]/.test(long[c.length - 1]), "a whole word before the dots");
assert.equal(r.cutWords("short", 100), "short");
assert.equal(r.cutWords("x".repeat(500), 120).length, 120, "one long word is cut inside");
assert.equal(r.cutWords(`see ${"y".repeat(500)}`, 120).length, 120, "not cut down to its first short word");
assert.equal(r.cutWords("one two three", 8), "one two…", "the cut falls exactly behind a word");
assert.equal(r.cutWords("Costs, fees; (and more", 15), "Costs, fees…");
for (let n = 1; n < 40; n++) {
  const t = r.cutWords("🪴🪴 garden 🪴 plans 🪴🪴🪴 for the spring 🪴", n);
  assert.ok(t.length <= n, `${n}: ${t}`);
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(t), "no half picture");
}
assert.ok(r.plainAlert({ title: "t ".repeat(200), body: "word ".repeat(200) }).title.length <= r.TITLE_MAX);
assert.ok(body("word ".repeat(200)).length <= r.BODY_MAX);
// what the senders put behind their own cut (", and 3 more") still fits
assert.ok(body(`${r.cutWords("word ".repeat(200), 280)} (and 12 more)`).endsWith("(and 12 more)"));
ok("cut where a word ends, and it says so");

// said twice is said the same
for (const s of ["## A\n**b** `c`\n- d", long, "see [x](https://y.example)"]) {
  const one = r.plainAlert({ title: "T", body: s });
  assert.deepEqual(r.plainAlert(one), one);
}
// Telegram keeps its lines, its lists and its addresses
assert.equal(r.plainText("# Report\n\n\n\n- **Two** things\n- see [the plan](https://fern.example/p)\n- [https://a.example](https://a.example)\n***\nEnd"), "Report\n\n- Two things\n- see the plan (https://fern.example/p)\n- https://a.example\nEnd");
ok("through the door twice is the same as once; Telegram keeps its lists and addresses");

// a job that failed
assert.equal(r.didntFinish({ mode: "new", machine: "Office PC", title: "Plan **the beds**\nfor spring", error: "No answer came back." }), "A new session on Office PC didn't finish: “Plan the beds for spring”. No answer came back.");
assert.equal(r.didntFinish({ mode: "reply", machine: "Office PC", signedOut: "Claude Code", error: "Failed to authenticate: OAuth session expired" }), "A reply to a session on Office PC didn't finish. Claude Code is signed out there.");
assert.equal(r.didntFinish({ mode: "check", machine: "Office PC", title: "check: test" }), "A project's check on Office PC didn't finish: “test”.");
assert.equal(r.didntFinish({ mode: "update", machine: "Office PC", title: "Update Daedalus", error: "no space left" }), "The update on Office PC didn't finish. no space left");
assert.equal(r.didntFinish({ mode: "sent-by-a-newer-version" }), "A job didn't finish.");
ok("a job that failed is a sentence: what, where, why");

// every alert goes through the door, and what is to be allowed stays letter for letter
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
assert.match(read("lib/push.ts"), /opts\.exact \? plain : \{ \.\.\.plain, \.\.\.plainAlert\(plain\) \}/);
assert.match(read("lib/telegram.ts"), /opts\.exact \? said : plainText\(said\)/);
for (const f of ["lib/permissions.ts", "lib/approvals.ts"]) for (const m of read(f).matchAll(/sendTelegram\([\s\S]*?\{ pushed: true[^}]*\}/g)) assert.match(m[0], /exact: true/, f);
assert.match(read("lib/talosNotify.ts"), /exact: inbox\.some\(\(f\) => f\.key\.startsWith\("perm:"\)\)/);
assert.match(read("lib/push.ts"), /exact: fresh\.some\(letterForLetter\)/);
// nobody cuts a text for the phone in the middle of a word any more
for (const f of fs.readdirSync(new URL("../lib/", import.meta.url)).filter((x) => x.endsWith(".ts")))
  for (const l of read(`lib/${f}`).split("\n").filter((x) => /sendPush\(\{/.test(x))) assert.ok(!/body: [^,]*\.slice\(0, \d+\)/.test(l), `${f}: ${l.trim().slice(0, 160)}`);
ok("one door for all of them");
