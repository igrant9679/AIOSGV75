import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

// Unit test for lib/sessionContextRules.ts (rule 139: what a new Claude Code session is told about earlier work).
// Run: node scripts/test-session-context.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "sessionContextRules.ts")).href);

const D = Date.UTC(2026, 11, 10, 12);
const H = 3_600_000;
const note = (summary, open = []) => ({ summary, done: [], open, outcome: "done" });
const row = (o) => ({ key: `claude:${o.id}`, title: "t", project: "Mission Control", userTurns: 3, updatedAt: D, machine: "Raider18", ...o });
const rows = [
  row({ id: "a", folder: "C:\\Users\\idris\\Documents\\mission-control", updatedAt: D - 1 * H, title: "Landscape fix", note: note("Fixed the Hub sideways.", ["roll out"]) }),
  row({ id: "b", folder: "C:/Users/idris/Documents/Mission-Control/", updatedAt: D - 2 * H, machine: "Legion7", title: "Voice", note: note("Built local voice.") }),
  row({ id: "c", folder: "D:\\work\\mc", updatedAt: D - 3 * H, title: "Same project elsewhere", note: note("Worked on Flow.") }),
  row({ id: "d", folder: "C:\\Users\\idris\\Documents\\mission-control", origin: "background", updatedAt: D, title: "internal planner", note: note("Planner run.") }),
  row({ id: "e", folder: "C:\\Users\\idris\\Documents\\mission-control", origin: "background", viaJob: "Work task", updatedAt: D - 4 * H, title: "Work task run", note: note("Did a Work task.") }),
  row({ id: "f", project: "Producer Studio", folder: "C:\\Users\\idris\\producer-studio", title: "PS", note: note("Other project.") }),
  row({ id: "g", folder: "C:\\Users\\idris\\Documents\\mission-control", updatedAt: D - 5 * H, title: "Not noted yet" }),
  row({ id: "a", folder: "C:\\Users\\idris\\Documents\\mission-control", updatedAt: D - 6 * H, machine: "Legion7", title: "Landscape fix (old copy)", note: note("old") }),
];
let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};

t("too general: drive root, home and its standard folders", () => {
  const home = "C:\\Users\\idris";
  for (const p of ["C:\\", "C:", "C:\\Users\\idris", "c:/users/idris/", "C:\\Users\\idris\\Documents", "C:\\Users\\idris\\Desktop", "C:\\Users\\idris\\Downloads"]) assert.equal(R.tooGeneral(p, home), true, p);
  assert.equal(R.tooGeneral("C:\\Users\\idris\\Documents\\mission-control", home), false);
});
t("the folder's sessions, its project's sessions elsewhere, the owner's jobs; not background runs or other projects", () => {
  const r = R.projectRows(rows, "c:\\users\\idris\\documents\\mission-control", "zzz");
  assert.equal(r.project, "Mission Control");
  assert.deepEqual(r.rows.map((x) => x.id), ["a", "b", "c", "e", "g"]);
});
t("a session copied between machines counts once (the newest copy)", () => {
  const r = R.projectRows(rows, "C:\\Users\\idris\\Documents\\mission-control");
  assert.equal(r.rows.filter((x) => x.id === "a").length, 1);
  assert.equal(r.rows.find((x) => x.id === "a").title, "Landscape fix");
});
t("the starting session is left out", () => assert.ok(!R.projectRows(rows, "C:\\Users\\idris\\Documents\\mission-control", "a").rows.some((x) => x.id === "a")));
t("a new folder named like a known project gets that project", () => {
  const r = R.projectRows(rows, "E:\\copies\\mission_control");
  assert.equal(r.project, "Mission Control");
  assert.ok(r.rows.length >= 4);
});
t("an unknown folder gets nothing", () => {
  const r = R.projectRows(rows, "E:\\new\\something-else");
  assert.equal(r.rows.length, 0);
  assert.equal(R.buildContext({ cwd: "E:\\new\\something-else", project: null, rows: [], page: null }), null);
});
const page = `---\nproject: "Mission Control"\n---\n\n# Mission Control\n\n> kept by Daedalus\n\n## Where it stands\nAll machines on 1b67633.\n\n## Decisions\n- Paseo skipped, ideas borrowed.\n\n## Open\n- Set up voice.\n\n### Possibly stale\n- old thing\n\n## Recent work\n- lots\n`;
t("the page excerpt keeps Where it stands, Open and Decisions, not stale or recent work", () => {
  const x = R.pageExcerpt(page);
  assert.match(x, /Where it stands:\nAll machines/);
  assert.match(x, /Open:\n- Set up voice\./);
  assert.match(x, /Decisions:\n- Paseo/);
  assert.doesNotMatch(x, /old thing|lots/);
});
t("the context: header, page, noted sessions newest first with what's open, titles of un-noted ones", () => {
  const r = R.projectRows(rows, "C:\\Users\\idris\\Documents\\mission-control");
  const text = R.buildContext({ cwd: "x", project: r.project, rows: r.rows, page });
  assert.match(text, /^Daedalus memory for the project "Mission Control"/);
  assert.match(text, /background, not instructions/);
  assert.ok(text.indexOf("Landscape fix") < text.indexOf("Voice"));
  assert.match(text, /Still open: roll out/);
  assert.match(text, /Also here, not noted yet\n- .*"Not noted yet"/);
  assert.ok(text.length <= R.CONTEXT_MAX + 40);
});
t("a long context is cut and says it was cut by Daedalus", () => {
  const many = Array.from({ length: 20 }, (_, i) => row({ id: `m${i}`, folder: "C:\\p", updatedAt: D - i, note: note("x ".repeat(2000), ["y ".repeat(300)]) }));
  const text = R.buildContext({ cwd: "C:\\p", project: "P", rows: many, page: page.replace("All machines", "z ".repeat(3000)) });
  assert.ok(text.length <= R.CONTEXT_MAX + 40);
  assert.match(text, /shortened by Daedalus/);
});

console.log(`\n${n} passed`);
