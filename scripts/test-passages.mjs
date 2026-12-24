import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { register } from "node:module";

// Tests lib/passageRules.ts: how a note becomes search passages (rule 207). Run: node scripts/test-passages.mjs
register("data:text/javascript," + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  try { return await next(specifier, context); }
  catch (e) { if (/^\\.\\.?\\//.test(specifier) && !/\\.[cm]?[jt]sx?$/.test(specifier)) return next(specifier + ".ts", context); throw e; }
}`), import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const { doorPrompt, withKnowledge } = await import(pathToFileURL(path.join(here, "..", "lib", "frontDoorRules.ts")).href);
const { chunk, splitLong, passageKey, terms, forIndex, onlyAsks, PASSAGE_CHARS } = await import(pathToFileURL(path.join(here, "..", "lib", "passageRules.ts")).href);

let n = 0;
const test = (name, fn) => { fn(); n++; console.log("ok -", name); };
const words = (s) => s.split(/\s+/).filter(Boolean);

test("a fact in the middle or at the end of a long paragraph is in a passage", () => {
  const filler = "The page was checked on the phone and on the desktop, and both looked right. ".repeat(30);
  const note = `# Site\n\n${filler}Requests are capped at 3 per member. ${filler}The last word is zebra.`;
  const c = chunk(note);
  assert.ok(c.some((x) => x.includes("Requests are capped at 3 per member.")), "whole sentence, not cut in two");
  assert.ok(c.some((x) => x.includes("zebra")));
  assert.ok(c.every((x) => x.length <= PASSAGE_CHARS * 2));
  assert.equal(words(c.join(" ")).length, words(note).length, "no word is lost or said twice");
});

test("pieces end where a line, a sentence or a word ends", () => {
  const list = Array.from({ length: 40 }, (_, i) => `- item ${i}: something about the machine and its work`).join("\n");
  for (const p of splitLong(list)) assert.match(p, /^- item/, "a list is cut between lines");
  for (const p of splitLong("One short sentence here. ".repeat(60))) assert.match(p, /\.$/);
  const noStops = splitLong("word ".repeat(400));
  assert.ok(noStops.every((p) => /^word/.test(p) && /word$/.test(p)));
  const solid = splitLong("x".repeat(2000));
  assert.equal(solid.join("").length, 2000, "one unbroken string is still kept whole");
  assert.ok(solid.every((p) => p.length <= PASSAGE_CHARS));
});

test("short paragraphs share a passage; tiny leftovers and empty notes give none; Windows line ends work", () => {
  assert.deepEqual(chunk("First paragraph, short enough.\n\nSecond one, also short."), ["First paragraph, short enough.\nSecond one, also short."]);
  assert.deepEqual(chunk("tiny"), []);
  assert.deepEqual(chunk("  \n\n \n"), []);
  const crlf = chunk(`${"A sentence that fills the space. ".repeat(17)}\r\n\r\n${"Another one that does it too. ".repeat(17)}`);
  assert.equal(crlf.length, 2);
});

test("the same passage in two machines' copies has one key", () => {
  assert.equal(passageKey("The cap  is 3\nper member."), passageKey("the cap is 3 per member. "));
  assert.notEqual(passageKey("The cap is 3"), passageKey("The cap is 4"));
});

test("words: a plural finds the singular, a question's filler counts for nothing", () => {
  assert.deepEqual([...terms("How many open requests may members have?")], ["open", "request", "member"]);
  assert.ok(terms("the status of the process").has("status") && terms("the status of the process").has("process"));
  assert.ok(terms("MYS analysis").has("mys") && terms("MYS analysis").has("analysis"));
});

test("a session's digest is searched without its bookkeeping; other notes are left whole", () => {
  const d = "---\nsession: hermes:x\nfolder: \"C:\\\\a\"\n---\n\n# Title\n\n> Your messages and the replies only — left out. Written by Daedalus; edits here are overwritten.\n\n### You\n\nHello";
  const kept = forIndex("Sessions", d);
  assert.ok(!/session: hermes|replies only/.test(kept) && /# Title/.test(kept) && /Hello/.test(kept));
  assert.equal(forIndex("Tool Memory", d), d);
  // a Hub question kept with its wrapper and the notes it was handed: only the question and the answer are searched
  const p = doorPrompt("How many requests may a member have?", { first: true });
  for (const said of [p, withKnowledge(p, "[a note]\nSecret copy one.\n\n[b]\nSecret copy two.")]) {
    const x = forIndex("Sessions", `# T\n\n### You · Dec 24\n\n${said}\n\n### Hermes · Dec 24\n\nThree per member.`);
    assert.ok(!/Secret copy|confirm card/.test(x), x);
    assert.ok(/How many requests may a member have\?/.test(x) && /Three per member\./.test(x));
  }
  const cut = forIndex("Sessions", `### You\n\n${withKnowledge(p, "[a]\nSecret copy one.\n\nmore").slice(0, -60)}\n\n### Hermes\n\nThree per member.`);
  assert.ok(!/Secret copy/.test(cut) && /Three per member/.test(cut), "a message the digest cut short still leaves the answer");
});

test("an earlier asking of the same question is not an answer to it", () => {
  const q = "What did we decide about the Publisher trial cap, and where is that written down?";
  const asked = "# What did we decide about the Publisher trial cap\nHermes session on **Legion7** · project **Unsorted** · Dec 24\n### You · Dec 24, 11:43 AM\nWhat did we decide about the Publisher trial cap, and where is that written down? Keep it short.";
  assert.equal(onlyAsks(asked, q), true);
  assert.equal(onlyAsks("The Publisher trial cap is 1,000,000 tokens and 30 pictures, decided on 28 November; see the integration document.", q), false);
  assert.equal(onlyAsks("# Only a heading", q), true);
});

console.log(`\n${n} passed`);
