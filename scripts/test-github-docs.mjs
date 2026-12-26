import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Unit tests for lib/githubDocs.ts (the GitHub dashboard's reading of status documents).
// Run: node scripts/test-github-docs.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { docScore, docxText, extractWaiting, unzip } = await import(pathToFileURL(path.join(here, "..", "lib", "githubDocs.ts")).href);

let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};

t("status documents are recognised, ordinary files aren't", () => {
  assert.equal(docScore("docs/This-Week-2026-11-23.md"), 10);
  assert.equal(docScore("THIS_WEEK.docx"), 10);
  assert.equal(docScore("weekly-update.txt"), 10);
  assert.ok(docScore("NEXT-SESSION.md") > 0 && docScore("docs/Mission-Control-Changes.docx") > 0 && docScore("CHANGELOG.md") > 0);
  assert.equal(docScore("README.md"), 0);
  assert.equal(docScore("src/weekly.ts"), 0, "code is not a document");
  assert.equal(docScore("LICENSE"), 0);
});

t("markdown: items under waiting-style headings only", () => {
  const md = [
    "# Status",
    "- shipped the thing",
    "## Waiting on you",
    "- Run update.cmd on Legion7",
    "- [ ] Sign in to Gemini",
    "- [x] Approve the plan",
    "Some prose that is not an item.",
    "1. Decide on WanGP",
    "### Details", // a sub-heading stays inside the section
    "- Node on the other machines",
    "## Done this week",
    "- not waiting",
  ].join("\n");
  const w = extractWaiting(md);
  assert.deepEqual(w.map((x) => x.text), ["Run update.cmd on Legion7", "Sign in to Gemini", "Decide on WanGP", "Node on the other machines"]);
  assert.equal(w[0].section, "Waiting on you");
  assert.equal(w[0].direct, true, "a section addressed to the owner");
  const todo = extractWaiting("# TODO\n- refactor the parser\n## Next steps\n- add tests");
  assert.deepEqual(todo.map((x) => x.direct), [false, false], "a generic to-do / next-steps list is not addressed to the owner");
});

t("a hard-wrapped bullet keeps its continuation lines", () => {
  const md = ["## 5. Decisions needed before building", "", "1. **Checkpoints.** Approve the plan only (proposed default), or also approve the", "   delivery before anything is merged or sent?", "2. **Commands.** May a run execute checks, or should", "   phase 2 stop at file edits?", "", "Prose after a blank line is not joined."].join("\n");
  assert.deepEqual(extractWaiting(md).map((x) => x.text), ["Checkpoints. Approve the plan only (proposed default), or also approve the delivery before anything is merged or sent?", "Commands. May a run execute checks, or should phase 2 stop at file edits?"]);
  assert.ok(extractWaiting(md).every((x) => x.direct), "'Decisions needed' is addressed to the owner");
});

t("a long row keeps its id's 300 characters and carries the whole of it", () => {
  const how = `Open the page and press the button. ${"Then look again. ".repeat(20)}Last, tell Sam.`;
  const [w] = extractWaiting(["## Waiting on you", "| What | Status | Why | How |", "|---|---|---|---|", `| Pair the phone | to do | ${"It rings there. ".repeat(12)} | ${how} |`].join("\n"));
  assert.equal(w.text.length, 298);
  assert.ok(w.text.endsWith("…"));
  assert.ok(w.full.endsWith("Last, tell Sam."), "what to do stands at the end");
  const [wrapped] = extractWaiting(["## Next steps", `- ${"One line of it. ".repeat(18)}`, `  ${"And the next. ".repeat(10)}`, "  Then stop."].join("\n"));
  assert.ok(wrapped.full.endsWith("Then stop."));
  assert.equal(wrapped.text.length, 298);
  assert.equal(extractWaiting("## Next steps\n- short")[0].full, undefined);
});

t("bold pseudo-headings and tables (header and done rows skipped)", () => {
  const md = ["**For you to do:**", "- Reply to Sabine", "", "## Next steps", "| Item | Status | How |", "|---|---|---|", "| Update machines | to do | update.cmd |", "| Old thing | done | - |"].join("\n");
  assert.deepEqual(extractWaiting(md).map((x) => x.text), ["Reply to Sabine", "Update machines — to do — update.cmd"]);
});

t("a real .docx: Mission Control's own changes document", () => {
  const file = path.join(here, "..", "docs", "Mission-Control-Changes.docx");
  if (!fs.existsSync(file)) return;
  const buf = fs.readFileSync(file);
  assert.ok(unzip(buf).has("word/document.xml"));
  const text = docxText(buf);
  assert.match(text, /^# Mission Control: what changed this week/m, "title becomes a heading");
  assert.match(text, /^# Waiting on you$/m);
  // 60 is what the app reads (lib/githubReport.ts); the default 25 cut the last open rows off once the table had 26
  const w = extractWaiting(text, 60);
  assert.ok(w.length >= 8, `found ${w.length} waiting items`);
  // a row that is still open (done rows are skipped on purpose; "Update the other five machines" became done in 1.5)
  assert.ok(w.some((x) => /Next build to choose|Gemini CLI|First real Mac install/.test(x.text)), "a known open row of the table is among the items");
  assert.ok(!w.some((x) => /Update the other five machines/.test(x.text)), "a done row is left out");
  assert.ok(w.every((x) => x.section === "Waiting on you"));
});

console.log(`\n${n} tests passed`);
