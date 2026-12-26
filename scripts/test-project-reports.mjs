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

console.log(`\n${n} tests passed`);
