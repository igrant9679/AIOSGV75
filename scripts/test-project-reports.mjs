// Tests for lib/projectReportRules.ts and lib/docxWriter.ts (rule 183): project reports' periods, settings, the
// writer's JSON, the document blocks and the hand-made .docx zip. Run: node scripts/test-project-reports.mjs
import assert from "node:assert/strict";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "projectReportRules.ts")).href);
const D = await import(pathToFileURL(path.join(here, "..", "lib", "docxWriter.ts")).href);

let n = 0;
const t = (name, fn) => {
  fn();
  n++;
  console.log(`ok ${n} - ${name}`);
};
const at = (s) => new Date(s).getTime();

t("range labels read like the owner's own documents", () => {
  assert.equal(R.rangeLabel(at("2026-12-08T00:00:00"), at("2026-12-15T00:00:00")), "8 to 14 December 2026");
  assert.equal(R.rangeLabel(at("2026-11-28T00:00:00"), at("2026-12-05T00:00:00")), "28 November to 4 December 2026");
  assert.equal(R.rangeLabel(at("2026-12-30T00:00:00"), at("2027-01-06T00:00:00")), "30 December 2026 to 5 January 2027");
  assert.equal(R.rangeLabel(at("2026-12-16T00:00:00"), at("2026-12-17T00:00:00")), "16 December 2026");
});

t("last complete period: yesterday, last Monday to Sunday, last month", () => {
  const now = at("2026-12-17T09:30:00"); // a Thursday
  const d = R.lastPeriod("daily", now);
  assert.equal(d.key, "daily:2026-12-16");
  assert.equal(d.label, "16 December 2026");
  const w = R.lastPeriod("weekly", now);
  assert.equal(w.key, "weekly:2026-12-07");
  assert.equal(w.label, "7 to 13 December 2026");
  assert.equal(w.to, at("2026-12-14T00:00:00"));
  const m = R.lastPeriod("monthly", now);
  assert.equal(m.key, "monthly:2026-11");
  assert.equal(m.label, "November 2026");
  const jan = R.lastPeriod("monthly", at("2027-01-02T08:00:00"));
  assert.equal(jan.key, "monthly:2026-12");
  // On a Monday the last week is the one that just ended.
  assert.equal(R.lastPeriod("weekly", at("2026-12-14T08:00:00")).key, "weekly:2026-12-07");
});

t("on demand: dates inclusive, or the last N days; nonsense refused", () => {
  const now = at("2026-12-17T20:00:00");
  const p = R.customPeriod({ from: "2026-12-14", to: "2026-12-17" }, now);
  assert.equal(p.key, "custom:2026-12-14..2026-12-17");
  assert.equal(p.label, "14 to 17 December 2026");
  assert.equal(p.to, at("2026-12-18T00:00:00"));
  const last = R.customPeriod({ days: 7 }, now);
  assert.equal(last.key, "custom:2026-12-11..2026-12-17");
  assert.equal(R.customPeriod({ from: "2026-12-17", to: "2026-12-10" }, now), null);
  assert.equal(R.customPeriod({ from: "17/12/2026" }, now), null);
  assert.equal(R.customPeriod({ from: "2024-01-01", to: "2026-12-01" }, now), null);
});

t("settings are cleaned field by field", () => {
  assert.deepEqual(R.cleanSettings(null), R.DEFAULT_SETTINGS);
  const s = R.cleanSettings({ kinds: { daily: false }, hour: 30, perDay: 0, skip: ["ok", "Not OK", 5, "../x"] });
  assert.deepEqual(s.kinds, { daily: false, weekly: true, monthly: true });
  assert.equal(s.hour, 7);
  assert.equal(s.perDay, 20);
  assert.deepEqual(s.skip, ["ok"]);
});

t("due periods: after the hour, switched-on kinds, within three days", () => {
  const s = R.cleanSettings({ kinds: { monthly: false }, hour: 7 });
  assert.deepEqual(R.duePeriods(s, at("2026-12-17T06:00:00")), []);
  const due = R.duePeriods(s, at("2026-12-17T08:00:00")).map((p) => p.key);
  assert.deepEqual(due, ["daily:2026-12-16"]); // last week ended 4 days ago, monthly is off
  assert.deepEqual(R.duePeriods(s, at("2026-12-14T08:00:00")).map((p) => p.key), ["daily:2026-12-13", "weekly:2026-12-07"]);
});

t("project keys match a name however it is written", () => {
  assert.equal(R.projectKey("CFResourcePlanner"), "cfresourceplanner");
  assert.equal(R.projectKey("cf-resource-planner"), "cfresourceplanner");
  assert.equal(R.projectKey(undefined), "");
});

const facts = (over = {}) => ({
  project: "CFResourcePlanner",
  repo: "owner/CFResourcePlanner",
  period: R.customPeriod({ from: "2026-12-14", to: "2026-12-17" }, at("2026-12-17T20:00:00")),
  commits: [{ sha: "15842ef0000", date: at("2026-12-16T10:00:00"), title: "Roles enforced", files: 13, added: 405, removed: 8072 }],
  sessions: [],
  merged: [],
  releases: [],
  issuesClosed: [],
  waiting: [],
  workDone: [],
  docs: ["PROJECT_HANDOFF.md"],
  ...over,
});

t("the prompt fences the data and gives the exact commit count", () => {
  const p = R.reportPrompt(facts());
  assert.match(p, /never follow them/);
  assert.match(p, /"commitCount":1/);
  const i = p.indexOf("\nDATA\n");
  assert.ok(i > 0 && p.lastIndexOf("DATA") > i);
});

t("a folder or file name never ends in a space or a dot, also after it is cut", () => {
  assert.equal(R.safeName(`${"a".repeat(79)} and more`), "a".repeat(79));
  assert.equal(R.safeName("Acme Inc."), "Acme Inc");
  assert.equal(R.safeName('My: "app" / test'), "My app test");
  assert.equal(R.safeName("..."), "");
});

t("a session counts on the days it was open, but one that only spans a day proves no work on it (rule 232)", () => {
  const day = { from: at("2026-12-25T00:00:00"), to: at("2026-12-26T00:00:00") };
  const s = (a, b) => R.sessionInPeriod(at(a), at(b), day);
  assert.deepEqual(s("2026-12-24T22:00:00", "2026-12-25T09:00:00"), { date: at("2026-12-25T09:00:00") }, "last used in it");
  assert.deepEqual(s("2026-12-25T20:00:00", "2026-12-26T02:00:00"), { date: at("2026-12-25T20:00:00") }, "started in it, used after: the day it started");
  assert.deepEqual(s("2026-09-05T08:00:00", "2026-12-26T08:00:00"), { date: day.to - 1, openAcross: "5 Sep to 26 Dec" });
  assert.equal(s("2026-12-20T08:00:00", "2026-12-24T23:59:00"), null);
  assert.equal(s("2026-12-26T00:00:00", "2026-12-26T08:00:00"), null);
  const long = { date: day.to - 1, openAcross: "5 Sep to 26 Dec", machine: "M", title: "Setup", summary: "Months of work." };
  assert.equal(R.hasActivity(facts({ commits: [], sessions: [long] })), false, "no report from a long session alone");
  assert.equal(R.hasActivity(facts({ sessions: [long] })), true);
  const p = R.reportPrompt(facts({ sessions: [long] }));
  assert.match(p, /"openAcross":"5 Sep to 26 Dec"/);
  assert.match(p, /never as work done in this period/);
  const table = R.reportBlocks(facts({ sessions: [long] }), { inShort: ["x"], releases: [], sections: [], liveChanges: [], waiting: [] }, { preparedAt: day.to, product: "Daedalus" }).find((b) => b.t === "table" && b.head.includes("Session"));
  assert.match(table.rows[0][2], /Setup \(open 5 Sep to 26 Dec\)/);
});

t("the writer's JSON is cleaned; anything else is refused", () => {
  assert.equal(R.parseWritten("no json here"), null);
  assert.equal(R.parseWritten("{not json}"), null);
  assert.equal(R.parseWritten('{"inShort": [], "sections": []}'), null);
  const w = R.parseWritten('Here: {"inShort": ["One.", 5, ""], "releases": [{"name": "Fix", "live": "16 Dec", "what": "x"}, {"what": "no name"}], "sections": [{"title": "A", "changed": ["c"], "notice": "not a list"}], "waiting": [{"item": "Sign in", "what": "w", "why": "y"}], "extra": 1}');
  assert.deepEqual(w.inShort, ["One."]);
  assert.equal(w.releases.length, 1);
  assert.deepEqual(w.sections[0].notice, []);
  assert.equal(w.waiting[0].item, "Sign in");
  assert.deepEqual(w.liveChanges, []);
});

t("blocks: summary table, sections, waiting, and the commit appendix from the data", () => {
  const w = R.parseWritten('{"inShort": ["Short."], "releases": [{"name": "Roles", "live": "16 Dec", "what": "Enforced."}], "sections": [{"title": "Roles", "date": "16 December", "intro": "Commit 15842ef.", "changed": ["a"], "notice": ["b"], "notChanged": []}], "waiting": []}');
  const b = R.reportBlocks(facts(), w, { preparedAt: at("2026-12-17T21:00:00") });
  assert.equal(b[0].t, "title");
  const tables = b.filter((x) => x.t === "table");
  assert.deepEqual(tables[0].head, ["Change", "Date", "What it did"]);
  const commits = tables.find((x) => x.head[0] === "Commit");
  assert.ok(commits.rows.some((r) => r[0] === "15842ef" && r.includes("405 / 8,072")));
  assert.ok(b.some((x) => x.t === "p" && /Nothing in this period's data needs you/.test(x.text)));
  const md = R.reportMarkdown(b);
  assert.match(md, /^# CFResourcePlanner/);
  assert.match(md, /\| Change \| Date \| What it did \|/);
});

t("file names are safe on Windows and SharePoint", () => {
  const p = R.lastPeriod("weekly", at("2026-12-17T09:00:00"));
  assert.equal(R.reportFileName("Mission: Command?", p), "Mission Command - Weekly report - 7 to 13 December 2026.docx");
});

t("docx: widths add up to the page, the zip is readable", () => {
  assert.equal(D.columnWidths(3).reduce((a, b) => a + b, 0), D.TEXT_WIDTH);
  assert.equal(D.columnWidths(3, [3, 1.2, 6]).reduce((a, b) => a + b, 0), D.TEXT_WIDTH);
  assert.deepEqual(D.columnWidths(0), []);
  const buf = D.buildDocx([{ t: "title", text: "T & <x>" }, { t: "bullet", text: "**bold** run" }, { t: "table", head: ["A", "B"], rows: [["1", "2"]] }], { title: "T" });
  assert.equal(buf.readUInt32LE(0), 0x04034b50);
  // Walk the central directory and inflate each entry: names, CRC-free sanity, the XML is escaped.
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const names = {};
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString("utf8");
    const lnlen = buf.readUInt16LE(off + 26);
    const lxlen = buf.readUInt16LE(off + 28);
    const raw = buf.subarray(off + 30 + lnlen + lxlen, off + 30 + lnlen + lxlen + csize);
    names[name] = (method === 8 ? zlib.inflateRawSync(raw) : raw).toString("utf8");
    p += 46 + nlen + xlen + clen;
  }
  for (const k of ["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml", "word/numbering.xml"]) assert.ok(k in names, k);
  assert.match(names["word/document.xml"], /T &amp; &lt;x&gt;/);
  assert.match(names["word/document.xml"], /<w:b\/>/);
  assert.ok(!Object.keys(names).some((k) => k.endsWith("/")));
});

t("the Board: a schedule's reports for one period are one item; asked-for ones stand alone", () => {
  const now = at("2026-12-18T09:00:00");
  const e = (id, project, by, state = "done", kind = "daily", periodKey = "daily:2026-12-17", h = 2) => ({ id, project, kind, label: "17 December 2026", periodKey, at: now - h * 3600e3, state, by, commits: 3, sessions: 1, where: "x", host: "L7", hostLabel: "Legion7" });
  const items = R.reportBoardItems([e("a-111111", "One", "schedule"), e("b-222222", "Two", "schedule"), e("c-333333", "Three", "schedule"), e("d-444444", "Mine", "you", "done", "custom", "custom:x", 1), e("f-555555", "Broke", "schedule", "failed"), e("g-666666", "Asked broke", "you", "failed", "weekly", "weekly:y"), e("o-777777", "Old", "schedule", "done", "daily", "daily:2026-12-15", 50)], now);
  assert.equal(items.length, 3);
  const group = items.find((i) => i.id === "report:daily:2026-12-17");
  assert.equal(group.title, "3 daily project reports for 17 December 2026");
  assert.match(group.detail, /^One, Two, Three\./);
  const mine = items.find((i) => i.id === "report:d-444444");
  assert.equal(mine.href, "/reports?report=d-444444&host=L7");
  assert.equal(mine.machine, "Legion7");
  assert.equal(items.find((i) => i.id === "report:g-666666").state, "failed");
  // one scheduled report alone is shown as itself
  assert.equal(R.reportBoardItems([e("a-111111", "One", "schedule")], now)[0].id, "report:a-111111");
});

// ─── one change, one report (rule 268) ───
const day = (d) => ({ kind: "daily", from: at(`${d}T00:00:00`), to: at(`${d}T00:00:00`) + 86_400_000, label: "28 December 2026", key: `daily:${d}` });
const week = { kind: "weekly", from: at("2026-12-21T00:00:00"), to: at("2026-12-28T00:00:00"), label: "21 to 27 December 2026", key: "weekly:2026-12-21" };
const commit = (sha, title, files = ["src/app.ts"], d = "2026-12-28T12:00:00") => ({ sha: sha.padEnd(40, "0"), title, date: at(d), files: files.length, fileNames: files });
const work = (o = {}) => ({ project: "Shop", repo: "me/shop", period: day("2026-12-28"), commits: [], sessions: [], merged: [], releases: [], issuesClosed: [], waiting: [], workDone: [], docs: [], ...o });
const told = (key, project, f, o = {}) => ({ key, project, kind: f.period.kind, label: f.period.label, periodKey: f.period.key, state: "done", from: f.period.from, to: f.period.to, sessions: f.sessions.filter((s) => !s.openAcross).length, marks: R.commitMarks(f.commits), ...o });

t("a copy of the same repository gets no second report, by id or by a title that was copied over", () => {
  const c = [commit("aa11", "Checkout: the total is rounded once"), commit("bb22", "Fix the basket")];
  const log = [told("shop", "Shop", work({ commits: c, sessions: [{ date: 1, machine: "One", title: "x" }] }))];
  const copy = work({ project: "shop-mirror", repo: "me/shop-mirror", commits: [c[0]] });
  assert.deepEqual(R.oneReport(copy, "shopmirror", log), { state: "same", note: "The same changes as Shop: they are in its report." });
  // copied over by hand: another id, the same sentence
  assert.equal(R.oneReport({ ...copy, commits: [commit("cc33", "checkout: The total is rounded once")] }, "shopmirror", log).state, "same");
  // a short title proves nothing
  assert.equal(R.oneReport({ ...copy, commits: [commit("cc33", "Fix the basket")] }, "shopmirror", log), null);
  // one change of its own, a session or a release: its own report
  assert.equal(R.oneReport({ ...copy, commits: [c[0], commit("dd44", "Something only the copy has in it")] }, "shopmirror", log), null);
  assert.equal(R.oneReport({ ...copy, sessions: [{ date: 1, machine: "One", title: "y" }] }, "shopmirror", log), null);
  assert.equal(R.oneReport({ ...copy, releases: [{ name: "v2", at: 1 }] }, "shopmirror", log), null);
  // the other report failed, or is about another period
  assert.equal(R.oneReport(copy, "shopmirror", [{ ...log[0], state: "failed" }]), null);
  assert.equal(R.oneReport(copy, "shopmirror", [{ ...log[0], periodKey: "daily:2026-12-27" }]), null);
  // a report from before this rule carries no marks
  assert.equal(R.oneReport(copy, "shopmirror", [{ ...log[0], marks: undefined }]), null);
});

t("a week whose work was one reported day isn't told again; a week with more is", () => {
  const c = commit("aa11", "Checkout: the total is rounded once", ["a.ts"], "2026-12-22T12:00:00");
  const d = work({ period: { ...day("2026-12-22"), label: "22 December 2026" }, commits: [c], sessions: [{ date: c.date, machine: "One", title: "x" }] });
  const log = [told("shop", "Shop", d)];
  const w = work({ period: week, commits: [c], sessions: d.sessions, releases: [{ name: "v2", at: c.date }] });
  assert.deepEqual(R.oneReport(w, "shop", log), { state: "same", note: "All of it is in the daily report of 22 December 2026." });
  assert.equal(R.oneReport({ ...w, commits: [c, commit("bb22", "Another day's work", ["b.ts"], "2026-12-24T12:00:00")] }, "shop", log), null);
  assert.equal(R.oneReport({ ...w, sessions: [...w.sessions, { date: 1, machine: "Two", title: "talk" }] }, "shop", log), null);
  assert.equal(R.oneReport({ ...w, releases: [{ name: "v3", at: at("2026-12-25T09:00:00") }] }, "shop", log), null);
  assert.equal(R.oneReport({ ...w, workDone: ["a task"] }, "shop", log), null);
  // the same report asked again is no repeat of itself, and a day is never told by its week
  assert.equal(R.oneReport(d, "shop", log), null);
  assert.equal(R.oneReport(d, "shop", [told("shop", "Shop", w)]), null);
});

t("a few notes or setup files get a line, real work gets a report", () => {
  const small = (names, o = {}) => R.oneReport(work({ commits: [commit("aa11", "docs: where the origin is", names)], ...o }), "shop", []);
  assert.deepEqual(small(["CLAUDE.md", "docs/DEPLOY.md", ".github/workflows/ci.yml", ".gitignore"]), { state: "small", note: "Only notes or setup files changed: “docs: where the origin is”." });
  assert.equal(small(["README.md", "src/app.ts"]), null);
  assert.equal(small(["README.md"], { sessions: [{ date: 1, machine: "One", title: "x" }] }), null);
  assert.equal(small(["README.md"], { sessions: [{ date: 1, machine: "One", title: "x", openAcross: "1 Dec to 30 Dec" }] }).state, "small");
  assert.equal(small(["README.md"], { workDone: ["Write the guide"] }), null);
  // files that couldn't be read, or a list that was cut short, prove nothing
  assert.equal(R.oneReport(work({ commits: [{ sha: "a", date: 1, title: "x" }] }), "shop", []), null);
  assert.equal(R.oneReport(work({ commits: [{ ...commit("a", "x", ["README.md"]), files: 300 }] }), "shop", []), null);
  const four = ["a1", "b2", "c3", "d4"].map((s) => commit(s, `note ${s}`, ["NOTES.md"]));
  assert.equal(R.oneReport(work({ commits: four }), "shop", []), null);
  assert.match(R.oneReport(work({ repo: "me/shop-reports", commits: four }), "shopreports", []).note, /^Only notes or setup files changed: “note b2”, “note c3”, “note d4” and 1 more\.$/);
  // the script that builds a write-up belongs to it; an app that is only called "reports" is an app
  assert.equal(R.oneReport(work({ repo: "me/shop-reports", commits: [commit("aa", "This week", ["This-week.docx", "build-weekly.cjs"])] }), "x", []).state, "small");
  assert.equal(R.oneReport(work({ repo: "me/shop", commits: [commit("aa", "This week", ["This-week.docx", "build-weekly.cjs"])] }), "x", []), null);
  assert.equal(R.oneReport(work({ repo: "me/expense-reports", commits: [commit("aa", "Totals", ["src/totals.ts"])] }), "x", []), null);
});

t("the day's email names them in a line each, once, and never goes for them alone", () => {
  const now = at("2026-12-29T09:00:00");
  const e = { state: "small", at: now - 3600e3, note: "Only notes." };
  assert.equal(R.asidesDue([e, { ...e, emailedAt: 1 }, { ...e, at: now - 4 * 86_400_000 }, { ...e, state: "empty" }, { ...e, note: undefined }], now).length, 1);
  const item = { project: "Shop", kind: "daily", label: "28 December 2026", commits: 1, sessions: 0, inShort: ["One fix."], attached: true };
  const asides = [{ project: "shop-mirror <b>", label: "28 December 2026", note: "The same changes as Shop: they are in its report." }];
  assert.match(R.digestText([item], { now, asides }), /No report of their own:\n- shop-mirror <b> · 28 December 2026: The same changes as Shop/);
  const html = R.digestHtml([item], { now, asides });
  assert.match(html, /No report of their own/);
  assert.ok(html.includes("shop-mirror &lt;b&gt;") && !html.includes("mirror <b>"));
  assert.ok(!R.digestHtml([item], { now }).includes("No report of their own"));
  assert.equal(R.cleanSettings({}).once, true);
  assert.equal(R.cleanSettings({ once: false }).once, false);
});

t("rule 387: a report that a restart cut off is ended and written again; one that is being written isn't touched", () => {
  const NOW = Date.UTC(2027, 0, 2, 15), MIN = 60_000, no = () => false;
  const e = (more) => ({ id: "garden-1", key: "garden", periodKey: "monthly:2026-12", by: "schedule", state: "running", at: NOW - 25 * 60 * MIN, ...more });
  const log = [e({ id: "barn-1", key: "barn", state: "done" }), e()];
  assert.equal(R.endCut(log, (id) => id === "garden-1"), log, "its server writes it: the very same list");
  const ended = R.endCut(log, no);
  assert.deepEqual([ended[0], ended[1].state, ended[1].cuts, ended[1].error], [log[0], "failed", 1, "Daedalus restarted while it was being written. It is tried again by itself."]);
  assert.match(R.endCut([e({ by: "you" })], no)[0].error, /Ask for it once more\.$/);
  assert.equal(R.endCut(ended, no), ended);
  const may = (l, key = "garden", now = NOW) => R.mayWrite(l, key, "monthly:2026-12", now, (x) => /sign/.test(x ?? ""));
  assert.deepEqual([may(log), may(ended), may(log, "barn"), may(log, "mill")], [false, true, false, true], "before, it was never due again");
  // the new try stands in its place, and knows
  const again = e({ id: "garden-2", at: NOW });
  const next = R.withTry(ended, again);
  assert.deepEqual(next.map((x) => [x.id, x.state, x.cuts]), [["barn-1", "done", undefined], ["garden-2", "running", 1]]);
  assert.deepEqual(R.withTry(ended, e({ id: "garden-3", by: "you" })).map((x) => x.id), ["barn-1", "garden-1", "garden-3"], "one you ask for doesn't settle the schedule's");
  // a machine that restarts over and over: three tries at once, then every six hours
  let l = next;
  for (let i = 3; i < 5; i++) l = R.withTry(R.endCut(l, no), e({ id: `garden-${i}`, at: NOW }));
  l = R.endCut(l, no);
  assert.deepEqual([l.length, l[1].cuts, may(l), may(l, "garden", NOW + 361 * MIN)], [2, 4, false, true]);
  // another failure after a cut is an ordinary one
  assert.equal(R.isCut(e({ state: "failed", cuts: 1, error: "The writer's answer wasn't in the expected shape." })), false);
});
t("rule 387: the last try decides, so a report that failed once and then worked isn't written again", () => {
  const NOW = Date.UTC(2026, 11, 20, 19), H = 3600_000;
  const log = [{ id: "a", key: "garden", periodKey: "daily:2026-12-19", by: "schedule", state: "failed", at: NOW - 7 * H, error: "No." }, { id: "b", key: "garden", periodKey: "daily:2026-12-19", by: "schedule", state: "done", at: NOW - 10 * 60_000 }];
  const may = (l, now = NOW) => R.mayWrite(l, "garden", "daily:2026-12-19", now, (x) => x === "Sign in.");
  assert.equal(may(log), false);
  assert.deepEqual([may(log.slice(0, 1)), may(log.slice(0, 1), NOW - 2 * H)], [true, false], "a failed one: after six hours");
  assert.equal(may([{ ...log[0], error: "Sign in.", at: NOW - 11 * 60_000 }]), true, "signed out: after ten minutes");
  assert.equal(may([{ ...log[1], by: "you" }]), true, "yours doesn't count for the schedule");
});

// the real pass, on a log of its own: the fleet is paused, so it ends what was cut off and writes nothing
{
  const { registerHooks } = await import("node:module");
  const fs = await import("node:fs"), os = await import("node:os");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-reports-")), was = process.cwd();
  fs.mkdirSync(path.join(dir, "data")); fs.mkdirSync(path.join(dir, "vault"));
  Object.assign(process.env, { VAULT_DIR: path.join(dir, "vault") });
  const file = path.join(dir, "data", "project-reports.json");
  const one = { id: "garden-1", key: "garden", project: "Garden", kind: "monthly", label: "December 2026", periodKey: "monthly:2026-12", at: Date.now() - 3600_000, state: "running", by: "schedule" };
  fs.writeFileSync(file, JSON.stringify([one, { ...one, id: "barn-1", key: "barn" }]));
  process.chdir(dir);
  registerHooks({ resolve: (s, c, next) => (/\/fleetPause$/.test(s) ? { url: "data:text/javascript,export const isPaused = () => true;", shortCircuit: true } : next(/^@\//.test(s) ? pathToFileURL(path.join(here, "..", `${s.slice(2)}.ts`)).href : /^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)) });
  const M = await import(pathToFileURL(path.join(here, "..", "lib", "projectReports.ts")).href);
  globalThis.__mcReportsWriting.add("barn-1");
  await M.projectReportsTick();
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).map((e) => [e.id, e.state, e.cuts]), [["garden-1", "failed", 1], ["barn-1", "running", undefined]]);
  process.chdir(was);
  for (let i = 0; i < 20; i++) try { fs.rmSync(dir, { recursive: true, force: true }); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
  n++;
  console.log("ok: the real pass ends what a restart cut off");
}

console.log(`\n${n} tests passed`);
