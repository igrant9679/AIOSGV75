// node --experimental-strip-types scripts/test-answer-fit.mjs — rule 233: a long answer is made shorter by its shape,
// never cut at a character (lib/answerFitRules.ts). Every name in here is made up.
import assert from "node:assert/strict";
import { test } from "node:test";

const { fitAnswer, fitAll, splitAsk, sizeOf, findTerms, termsIn, briefItem, firstThings, pickMessages, aroundWords } = await import("../lib/answerFitRules.ts");

const words = (n, seed = 1) => Array.from({ length: n }, (_, i) => ["oak", "river", "stone", "lamp", "cloud", "field"][(i * 7 + seed) % 6]).join(" ");
const repos = Array.from({ length: 31 }, (_, i) => ({ id: `acme/repo-${i}`, name: `repo-${i}`, pushedAt: "2026-12-20T10:00:00Z", summary: words(120, i), docs: Array.from({ length: 6 }, (_, d) => ({ title: `doc ${i}.${d}`, text: words(80, d) })) }));
const conversation = (n) => ["# A long talk", "Claude session on **Desk**", ...Array.from({ length: n }, (_, i) => `### ${i % 2 ? "Claude" : "You"} · Dec ${1 + Math.floor(i / 10)}, ${String(1 + (i % 12)).padStart(2, "0")}:15 PM\n\nmessage number ${i}. ${words(60, i)}\n\n### A heading of its own\n\nmore ${i}.`)].join("\n\n");

test("an answer that fits is handed over as it is", () => {
  const a = { items: [1, 2, 3], note: "short", nothing: null };
  assert.equal(fitAnswer(a, 5000), a);
});

test("every item of a long list stays: the first with details, the rest by name, and the reader is told", () => {
  const a = { report: { repos } };
  assert.ok(sizeOf(a) > 100_000);
  const r = fitAnswer(a, 20_000);
  assert.ok(sizeOf(r) <= 20_000, String(sizeOf(r)));
  assert.equal(Object.keys(r)[0], "_shortened");
  assert.match(r._shortened, /report\.repos: 31 in all; \d+ with details, the next \d+ by name only/);
  const names = r.report.repos.map((x) => x.name);
  assert.deepEqual(names, repos.map((x) => x.name));
  assert.ok(r.report.repos[0].summary && !r.report.repos[30].summary);
});

test("what can't be shown is counted, never dropped in silence", () => {
  const r = fitAnswer({ rows: Array.from({ length: 5000 }, (_, i) => ({ title: `row ${i} ${words(10, i)}`, id: `r${i}` })) }, 10_000);
  const last = r.rows.at(-1);
  assert.match(last, /^… and [\d,]+ more$/);
  assert.equal(Number(last.replace(/\D/g, "")) + r.rows.length - 1, 5000);
});

test("when not all fit, first what is wrong, or unfinished, or newest", () => {
  assert.deepEqual(firstThings([{ level: "ok", id: 1 }, { level: "warn", id: 2 }, { level: "error", id: 3 }]).items.map((x) => x.id), [3, 2, 1]);
  assert.deepEqual(firstThings([{ status: "done", id: 1 }, { status: "todo", id: 2 }, { status: "dismissed", id: 3 }, { status: "review", id: 4 }]).items.map((x) => x.id), [2, 4, 1, 3]);
  assert.deepEqual(firstThings([{ at: 1, id: 1 }, { at: 2, id: 2 }, { at: 3, id: 3 }]), { items: [{ at: 3, id: 3 }, { at: 2, id: 2 }, { at: 1, id: 1 }], how: "newest first" });
  const newest = [{ at: 3 }, { at: 2 }, { at: 1 }];
  assert.equal(firstThings(newest).items, newest);
  const tasks = Array.from({ length: 300 }, (_, i) => ({ title: `task ${i}`, status: i % 6 ? "done" : "todo", notes: words(150, i) }));
  const r = fitAnswer({ tasks }, 40_000);
  assert.equal(r.tasks.filter((t) => t.status === "todo").length, 50, "all 50 open tasks are there");
});

test("a conversation keeps its opening and its newest messages, whole; the parts go back in time and miss nothing", () => {
  const markdown = conversation(120);
  const seen = new Map();
  let r = fitAnswer({ markdown, source: "local" }, 9_000);
  assert.ok(r.markdown.includes("message number 119."), "the end is there");
  assert.ok(r.markdown.includes("message number 0."), "and the opening");
  assert.match(r._shortened, /messages \d+ to 120 of 120, the newest, after the opening/);
  for (let part = 1; part < 40; part++) {
    if (part > 1) r = fitAnswer({ markdown, source: "local" }, 9_000, { part });
    assert.ok(sizeOf(r) <= 9_000);
    for (const m of r.markdown.matchAll(/message number (\d+)\..*?more \1\./gs)) seen.set(Number(m[1]), (seen.get(Number(m[1])) ?? 0) + 1);
    if (!/carries on/.test(r._shortened)) break;
  }
  assert.equal(seen.size, 120);
  // the opening is told once, shortened perhaps; every other message exactly once
  for (const [k, c] of seen) assert.ok(c === 1 || k === 0, `message ${k} came ${c} times`);
});

test("one message longer than all the room is given with its beginning and its end", () => {
  const markdown = `# T\n\n### You · Dec 1, 01:00 PM\n\nhello\n\n### Claude · Dec 1, 01:01 PM\n\nok\n\n### You · Dec 1, 01:02 PM\n\nSTART ${words(4000)} FINISH`;
  const r = fitAnswer({ markdown }, 5_000);
  assert.ok(r.markdown.includes("START") && r.markdown.includes("FINISH") && /characters of this message left out/.test(r.markdown));
  assert.ok(sizeOf(r) <= 5_000);
});

test("a note is read from its start, and its parts are the whole note", () => {
  const text = Array.from({ length: 200 }, (_, i) => `Paragraph ${i}: ${words(30, i)}.`).join("\n\n");
  let all = "";
  for (let part = 1; part < 30; part++) {
    const r = fitAnswer({ path: "Notes/x.md", content: text }, 6_000, { part });
    assert.ok(sizeOf(r) <= 6_000);
    all += ` ${r.content}`;
    if (!/carries on/.test(r._shortened)) break;
  }
  const flat = (s) => s.replace(/\s+/g, " ").trim();
  assert.equal(flat(all), flat(text));
});

test("the parts of a list give every item its details once", () => {
  const seen = [];
  let r;
  for (let part = 1; part < 60; part++) {
    r = fitAnswer({ report: { repos } }, 20_000, { part });
    assert.ok(sizeOf(r) <= 20_000);
    seen.push(...(r.report?.repos ?? []).filter((x) => x.summary).map((x) => x.name));
    if (!/carries on/.test(r._shortened)) break;
  }
  assert.deepEqual(seen, repos.map((x) => x.name));
  assert.match(fitAnswer({ report: { repos } }, 20_000, { part: 50 })._shortened, /There is no part 50/);
});

test("find searches the whole answer before anything is left out", () => {
  const a = { report: { repos, activity: Array.from({ length: 200 }, (_, i) => ({ repo: `repo-${i % 31}`, text: `push ${i}` })) } };
  const r = fitAnswer(a, 20_000, { find: "repo-29" });
  assert.equal(r.report.repos.length, 1);
  assert.equal(r.report.repos[0].docs.length, 6, "what matches comes in full");
  assert.ok(r.report.activity.every((x) => x.repo === "repo-29") && r.report.activity.length);
  // not there: said plainly, with how much was searched
  const none = fitAnswer(a, 20_000, { find: "northwind-api" });
  assert.equal(none.found, 0);
  assert.match(none._shortened, /^Nothing here has "northwind-api"\. The whole answer was searched \([\d,]+ characters; report\.repos: 31, report\.activity: 200\)/);
});

test("find: all the words, else some of them (and it says which); a list inside an item is narrowed too", () => {
  const a = { groups: [{ name: "North", people: [{ name: "Ada", job: "baker" }, { name: "Bo", job: "smith" }] }, { name: "South", people: [{ name: "Cy", job: "baker" }] }] };
  const r = fitAnswer(a, 9000, { find: "ada baker" });
  assert.deepEqual(r.groups, [{ name: "North", people: [{ name: "Ada", job: "baker" }] }]);
  const some = fitAnswer(a, 9000, { find: "ada plumber" });
  assert.match(some._shortened, /Nothing in the whole answer has all of "ada", "plumber"/);
  assert.equal(some.groups.length, 1);
  // the closest first: two of three words before one of three
  const near = fitAnswer({ rows: [{ t: "red lamp" }, { t: "red oak lamp" }, { t: "oak" }] }, 9000, { find: "oak lamp zebra" });
  assert.deepEqual(near.rows, [{ t: "red oak lamp" }]);
  assert.match(near._shortened, /have 2 of the 3/);
  assert.deepEqual(fitAnswer({ places: { "acme/one": [{ a: 1 }], "acme/two": [{ a: 2 }] } }, 9000, { find: "acme/two" }).places, { "acme/two": [{ a: 2 }] });
});

test("find: a word that is only the name of a field gives the items that have it", () => {
  const a = { asOf: "2026-01-02", logins: [{ name: "Ada", plan: "Big", usedPercent: 40, resetsAt: "2026-01-05" }, { name: "Ben", plan: "Big", limited: [] }, { name: "Cleo", plan: "Small", windows: [{ label: "week", usedPercent: 0 }] }], total: { usedPercent: 12 } };
  const r = fitAnswer(a, 9000, { find: "usedPercent" });
  assert.deepEqual(r.logins.map((x) => x.name), ["Ada", "Cleo"]);
  assert.deepEqual(r.total, { usedPercent: 12 });
  assert.match(r._shortened, /"usedpercent" \("usedpercent": a field's name\): 3 found/);
  assert.deepEqual(fitAnswer(a, 9000, { find: "resets" }).logins.map((x) => x.name), ["Ada"], "part of a name");
  assert.deepEqual(fitAnswer(a, 9000, { find: "big resetsAt" }).logins.map((x) => x.name), ["Ada"], "with a word beside it");
  assert.equal(fitAnswer(a, 9000, { find: "limited" }).found, 0, "an empty one says nothing");
  assert.equal(fitAnswer(a, 9000, { find: "zebra" }).found, 0);
  // a word that a text does say is looked for in the texts, as before
  const b = { rows: [{ name: "red lamp", note: "x" }, { colour: "blue", lamp: true }] };
  assert.deepEqual(fitAnswer(b, 9000, { find: "lamp" }).rows, [b.rows[0]]);
  assert.ok(!/field/.test(fitAnswer(b, 9000, { find: "lamp" })._shortened));
});

test("find in a conversation gives the message and the answer to it; a day is a day", () => {
  const r = fitAnswer({ markdown: conversation(120) }, 60_000, { find: '"message number 40."' });
  assert.ok(r.markdown.includes("message number 40.") && r.markdown.includes("message number 41.") && !r.markdown.includes("message number 42."));
  assert.deepEqual(findTerms("What on Dec 14?"), ["dec 14", "what", "on"]);
  assert.equal(termsIn("Claude · Dec 14, 04:41 PM", ["dec 1"]), 0);
  assert.equal(termsIn("Claude · Dec 14, 04:41 PM", ["dec 14"]), 1);
  assert.deepEqual(findTerms('“trial cap” limit'), ["trial cap", "limit"]);
});

test("nothing found in a copy that leaves messages out is not the last word", () => {
  const copy = conversation(12).replace("### Claude · Dec 1, 06:15 PM", "*… 186 earlier messages omitted …*\n\n### Claude · Dec 1, 06:15 PM");
  assert.match(fitAnswer({ markdown: copy }, 60_000, { find: "zebra" })._shortened, /leaves out 186 earlier messages, so this doesn't settle it/);
  assert.ok(!/settle/.test(fitAnswer({ markdown: conversation(12) }, 60_000, { find: "zebra" })._shortened));
});

test("messages are picked from the whole conversation, with the reply after each", () => {
  const m = ["You · Dec 1 set the cap", "Claude done", "You thanks", "Claude the cap is 14 days", "You ok"];
  assert.deepEqual(pickMessages(m, "cap"), { keep: [0, 1, 3, 4], hits: 2 });
  assert.deepEqual(pickMessages(m, "cap days"), { keep: [3, 4], hits: 1 });
  assert.deepEqual(pickMessages(m, "cap zebra"), { keep: [0, 1, 3, 4], hits: 2, some: true });
  assert.deepEqual(pickMessages(m, "zebra"), { keep: [], hits: 0 });
  const long = `${words(3000)} NEEDLE ${words(3000)}`;
  const cut = aroundWords(long, "needle", 4000);
  assert.ok(cut.includes("NEEDLE") && cut.length < 4300);
  assert.equal(aroundWords("short", "x", 100), "short");
});

test("an item by name: what it is, its id, how it stands, when, where, who; a table's row keeps its cells", () => {
  assert.deepEqual(briefItem({ id: "t1", title: "Fix the lamp", status: "todo", notes: words(50), assignee: { type: "machine", label: "Desk" }, updatedAt: 5, host: "PC-1", repo: "acme/one" }), { title: "Fix the lamp", id: "t1", status: "todo", updatedAt: 5, host: "PC-1", repo: "acme/one", assignee: "Desk" });
  assert.deepEqual(briefItem(["session", "Desk", 3, null]), ["session", "Desk", 3, null]);
});

test("a change's result can't be asked for again, so the reader isn't told how", () => {
  const r = fitAnswer({ report: { repos } }, 8_000, { again: false });
  assert.ok(!/find=|part=/.test(r._shortened));
});

test("several reads share the room, and the short ones are whole", () => {
  const out = fitAll([{ key: "/api/big", data: { repos } }, { key: "/api/small", data: { ok: true, list: [1, 2] } }, { key: "/api/talk", data: { markdown: conversation(200) } }], 30_000);
  assert.deepEqual(Object.keys(out), ["/api/big", "/api/small", "/api/talk"]);
  assert.deepEqual(out["/api/small"], { ok: true, list: [1, 2] });
  assert.ok(sizeOf(out) <= 30_000, String(sizeOf(out)));
  assert.ok(sizeOf(out) > 20_000, "and the room is used");
});

test("find and part come out of an address; the endpoint never sees them", () => {
  assert.deepEqual(splitAsk("/api/work?archived=1&find=trial%20cap&part=2"), { path: "/api/work?archived=1", ask: { find: "trial cap", part: 2 } });
  assert.deepEqual(splitAsk("/api/work?find=a+b"), { path: "/api/work", ask: { find: "a b" } });
  assert.deepEqual(splitAsk("/api/vault/search?q=find"), { path: "/api/vault/search?q=find", ask: {} });
  assert.deepEqual(splitAsk("/api/health"), { path: "/api/health", ask: {} });
});

test("whatever the shape, the answer stays inside its limit and is still JSON", () => {
  let s = 42;
  const rnd = (n) => ((s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x80000000 * n) | 0;
  let nodes = 0; // how much one made-up answer may hold, or a few of them would be gigabytes
  const make = (d) => {
    nodes += 1;
    const k = rnd(d > 3 || nodes > 700 ? 3 : 7);
    if (k === 0) return rnd(1e9);
    if (k === 1) return words(rnd(40), rnd(9));
    if (k === 2) return rnd(4) ? "é\"\n😀".repeat(rnd(60)) : words(rnd(500));
    if (k === 3) return null;
    if (k === 4 || k === 5) return Array.from({ length: rnd(40) }, () => make(d + 1));
    return Object.fromEntries(Array.from({ length: rnd(14) }, (_, i) => [["title", "id", "at", "status", "text", "items"][i % 6] + (i > 5 ? i : ""), make(d + 1)]));
  };
  let cut = 0;
  for (let i = 0; i < 120; i++) {
    nodes = 0;
    const data = { a: make(0), b: make(0), c: make(0) };
    for (const max of [2_000, 8_000, 40_000]) {
      for (const ask of [{}, { part: 2 }, { find: "oak lamp" }]) {
        const r = fitAnswer(data, max, ask);
        assert.ok(sizeOf(r) <= max, `${sizeOf(r)} > ${max} (${i}, ${JSON.stringify(ask)})`);
        JSON.parse(JSON.stringify(r));
        if (r?._shortened) cut += 1;
      }
    }
  }
  assert.ok(cut > 200, String(cut));
});
