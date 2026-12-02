import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/projectPagesRules.ts: the living project pages (rule 67). Run: node scripts/test-project-pages.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "projectPagesRules.ts")).href);
const now = Date.parse("2026-12-02T12:00:00Z");
const note = (at, o = {}) => ({ at, forUpdatedAt: at, turns: 4, summary: "Did a thing.", done: ["x"], open: ["y"], outcome: "partial", topics: [], files: ["a.ts"], commits: ["main abc1234 Fix"], links: [], model: "m", source: "machine", ...o });
const row = (project, at, o = {}) => ({ machine: "Legion7", r: { key: `k${at}${project}`, id: "i", tool: "claude", title: `S ${at}`, project, startedAt: at - 3600e3, updatedAt: at, userTurns: 5, note: note(at), ...o } });
let n = 0;
const ok = (m) => (n++, console.log(`ok - ${m}`));

// 1. which projects get a page
const rows = [row("Publisher", now - 1e6), row("Publisher", now - 2e6), row("Velocity", now - 3e6), row("Unsorted", now), row("Unsorted", now - 1), row("LevelUp", now - 5e6), row("LevelUp", now - 6e6, { userTurns: 1 }), row("Tools", now), row("Tools", now - 2)];
const ps = R.pageProjects(rows);
assert.deepEqual(ps.map((p) => p.project), ["Publisher"], "two real noted sessions; not Unsorted / Tools; one-prompt runs don't count");
assert.equal(ps[0].newestNote, now - 1e6);
ok("a page only for projects with two noted, real sessions; never Unsorted or scratch");

// 2. what a page has taken in
const md = R.pageMarkdown("Publisher", "## Where it stands\nok", { project: "Publisher", through: now - 2e6, sessions: 1, updated: now - 1e5 });
const meta = R.readPageMeta(md);
assert.deepEqual(meta, { project: "Publisher", through: now - 2e6, sessions: 1, updated: now - 1e5 });
assert.equal(R.newNotes(ps[0].rows, meta).length, 1, "only the note newer than the page");
assert.equal(R.newNotes(ps[0].rows, null).length, 2, "a first page takes them all");
assert.equal(R.readPageMeta("# no frontmatter"), null);
ok("a page records the newest note it took in; only newer notes go into a revision");

// 3. the prompt: revise vs first; data fenced; no invention
const first = R.pagePrompt("Publisher", null, ps[0].rows);
assert.match(first, /Write the first version/);
assert.match(first, /Never invent/);
assert.match(first, /<<<NEW NOTES[\s\S]*main abc1234 Fix[\s\S]*NOTES>>>/);
const rev = R.pagePrompt("Publisher", md, ps[0].rows.slice(0, 1));
assert.match(rev, /Revise the page below/);
assert.match(rev, /<<<PAGE\n## Where it stands/, "the previous page goes in without its frontmatter");
ok("the prompt revises an existing page or writes a first one, with the data fenced");

// 4. the reply is checked
const good = "Sure! Here it is.\n## Where it stands\n" + "Publisher is live. ".repeat(10) + "\n## Decisions\n- a\n## Open\n- b\n## Recent work\n- c\n## Systems and files\n- d";
const c = R.cleanPage(good, (s) => s.replace(/sk-\w+/g, "[redacted]"));
assert.ok(c.startsWith("## Where it stands"), "chatter before the first section is dropped");
assert.equal(R.cleanPage("## Where it stands\nshort", (s) => s), null, "too thin");
assert.equal(R.cleanPage("no sections at all " + "x".repeat(300), (s) => s), null);
assert.match(R.cleanPage(good + "\nkey sk-abc123", (s) => s.replace(/sk-\w+/g, "[redacted]")), /\[redacted\]/);
assert.equal(R.pageFile('Web: "App"/v2'), "Web App v2.md");
ok("a reply becomes a page only with its sections and some substance; secrets redacted; a safe file name");

console.log(`${n} tests passed`);
