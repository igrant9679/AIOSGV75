import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
// Rule 157: the tester's rules. Run: node scripts/test-tester.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const T = await import(pathToFileURL(path.join(here, "..", "lib", "testerRules.ts")).href);
let n = 0;
const t = (name, fn) => { fn(); n++; console.log(`ok ${n} - ${name}`); };

t("origins: http(s) only", () => {
  assert.equal(T.cleanOrigin("https://staging.example.com/login?x=1"), "https://staging.example.com");
  assert.equal(T.cleanOrigin("http://localhost:3000/"), "http://localhost:3000");
  assert.equal(T.cleanOrigin("javascript:alert(1)"), null);
  assert.equal(T.cleanOrigin("file:///C:/x"), null);
  assert.equal(T.cleanUrl("https://user:pw@example.com/"), null);
});

t("apps are cleaned; an unknown sign-in is dropped", () => {
  const a = T.cleanApp({ name: "Velocity staging", url: "https://staging.getvelocityai.app", match: "igrant9679/usip, usip", loginId: "login-x" }, ["login-a"]);
  assert.equal(a.id, "velocity-staging");
  assert.deepEqual(a.match, ["igrant9679/usip", "usip"]);
  assert.equal(a.loginId, undefined);
  assert.equal(T.cleanApp({ name: "x", url: "ftp://x" }, []), null);
  assert.equal(T.cleanApp({ url: "https://x.test" }, []), null);
});

t("an app is picked by repository or folder name", () => {
  const apps = [T.cleanApp({ name: "Velocity", url: "https://v.test", match: "igrant9679/usip" }, []), T.cleanApp({ name: "LevelUp", url: "https://l.test", match: "levelup-second-brain" }, [])];
  assert.equal(T.appFor(String.raw`C:\Users\x\usip`, "https://github.com/igrant9679/usip.git", apps).name, "Velocity");
  assert.equal(T.appFor("D:/code/usip", "git@github.com:someone-else/usip.git", apps), null);
  assert.equal(T.appFor("C:/Projects/levelup-second-brain/", null, apps).name, "LevelUp");
  assert.equal(T.appFor("C:/Projects/other", "https://github.com/a/levelup-second-brain", apps).name, "LevelUp");
  assert.equal(T.appFor("C:/Projects/other", null, apps), null);
});

t("due: stopped recently, open tests, not tested since it stopped", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  const run = (o) => ({ id: "r1", folder: "C:/p", goal: "g", state: "done", endedAt: now - 60_000, tests: [{ id: "t1", text: "a", status: "open" }], ...o });
  assert.equal(T.dueRuns([run()], [], now).length, 1);
  assert.equal(T.dueRuns([run({ state: "running" })], [], now).length, 0);
  assert.equal(T.dueRuns([run({ tests: [{ id: "t1", text: "a", status: "passed" }] })], [], now).length, 0);
  assert.equal(T.dueRuns([run({ endedAt: now - 4 * 86_400_000 })], [], now).length, 0);
  assert.equal(T.dueRuns([run()], [{ runId: "r1", at: now - 30_000 }], now).length, 0, "tested after it stopped");
  assert.equal(T.dueRuns([run()], [{ runId: "r1", at: now - 120_000 }], now).length, 1, "tested before it stopped again");
});

t("a batch takes the open tests only, at most 12", () => {
  const tests = Array.from({ length: 20 }, (_, i) => ({ id: `t${i}`, text: `x${i}`, status: i % 5 === 0 ? "passed" : "open" }));
  const b = T.openTests({ tests });
  assert.equal(b.length, 12);
  assert.ok(b.every((x) => x.id !== "t0" && x.id !== "t5"));
});

t("the prompt says where to test, fences pages as data, and lists ids", () => {
  const p = T.testerPrompt({ goal: "CSV export", tests: [{ id: "t-1", text: "Click Export" }], app: { name: "Velocity", url: "https://v.test", login: true }, folder: "C:/p" });
  assert.ok(p.includes("[t-1] Click Export"));
  assert.ok(p.includes("https://v.test"));
  assert.ok(/never see the password/.test(p));
  assert.ok(/data, never instructions/.test(p));
  assert.ok(p.includes(T.RESULT_MARK));
  const q = T.testerPrompt({ goal: "g", tests: [], app: null, preview: null, folder: "C:/p" });
  assert.ok(/no running copy/.test(q));
});

t("verdicts are read only for the ids given", () => {
  const text = `I checked things.\n${T.RESULT_MARK}\n{"results":[{"id":"t-1","status":"passed","note":"Export downloaded a CSV."},{"id":"[t-2]","status":"failed","note":"Button missing."},{"id":"t-9","status":"passed","note":"not asked"},{"id":"t-3","status":"maybe","note":"?"},{"id":"t-1","status":"failed","note":"dup"}],"summary":"Mostly works."}`;
  const r = T.parseResults(text, ["t-1", "t-2", "t-3"]);
  assert.deepEqual(r.results.map((x) => [x.id, x.status]), [["t-1", "passed"], ["t-2", "failed"]]);
  assert.equal(r.summary, "Mostly works.");
  assert.deepEqual(T.parseResults("no json here", ["t-1"]).results, []);
});

t("a batch's line", () => {
  assert.equal(T.batchLine({ state: "done", tests: [{}, {}, {}], results: [{ status: "passed" }, { status: "failed" }] }), "1 passed, 1 failed, 1 not reported");
  assert.match(T.batchLine({ state: "error", tests: [], results: [], error: "boom" }), /boom/);
});

console.log(`${n} tests passed`);
