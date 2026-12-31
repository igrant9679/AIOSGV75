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

t("due: stopped recently, with something on its list that wasn't tried", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  const run = (o) => ({ id: "r1", folder: "C:/p", goal: "g", state: "done", endedAt: now - 60_000, tests: [{ id: "t1", text: "a", status: "open" }], ...o });
  assert.equal(T.dueRuns([run()], [], now).length, 1);
  assert.equal(T.dueRuns([run({ state: "running" })], [], now).length, 0);
  assert.equal(T.dueRuns([run({ tests: [{ id: "t1", text: "a", status: "passed" }] })], [], now).length, 0);
  assert.equal(T.dueRuns([run({ endedAt: now - 4 * 86_400_000 })], [], now).length, 0);
  const had = (o) => ({ runId: "r1", at: now - 30_000, state: "done", tests: [{ id: "t1", text: "a" }], ...o });
  assert.equal(T.dueRuns([run()], [had()], now).length, 0, "tried, and the tester said nothing of it");
  assert.equal(T.dueRuns([run()], [had({ tests: [{ id: "t0", text: "z" }] })], now).length, 1, "the first twelve were tried, this one wasn't");
  assert.equal(T.dueRuns([run()], [had({ state: "error" })], now).length, 1, "a batch that broke off gets one more go");
  assert.equal(T.dueRuns([run()], [had({ state: "error" }), had({ state: "error" })], now).length, 0);
  assert.equal(T.dueRuns([run({ tests: [{ id: "t1", text: "a", status: "open", since: now - 10_000 }] })], [had()], now).length, 1, "put back on the list");
});

const NOW = Date.parse("2026-12-31T01:00:00Z");
const MIN = 60_000;
const on = (o) => ({ id: "r1", folder: "C:/p/shop", goal: "", state: "running", until: { live: true }, last: { at: NOW - 5 * MIN }, tests: [{ id: "t1", text: "a", status: "open", turn: 1, at: NOW - 60 * MIN }], ...o });
const APP = { url: "https://shop.example.net" };

t("rule 308: a run without an end is tried while it goes on, where its work can be seen", () => {
  assert.equal(T.canTry(on(), APP), true);
  assert.equal(T.canTry(on(), null), false, "the owner hasn't said where");
  assert.equal(T.canTry(on({ until: { live: false } }), APP), false, "its work stays on its PC, so it isn't at that address");
  assert.equal(T.canTry(on({ until: { live: false } }), { url: "http://localhost:4000/" }), true);
  assert.equal(T.canTry(on({ until: undefined }), APP), false, "a run with a goal is tested when it is done");
  const due = (r, b = [], open = ["r1"]) => T.dueRuns([r], b, NOW, new Set(open)).length;
  assert.equal(due(on()), 1);
  assert.equal(due(on(), [], []), 0);
  assert.equal(due(on({ state: "held", rest: { kind: "you" } })), 1, "it waits for the owner: the plan is free");
  assert.equal(due(on({ state: "held", rest: { kind: "plan" } })), 0, "it spares the owner's plan, and so does the tester");
  assert.equal(due(on(), [{ runId: "r1", at: NOW - 10 * MIN, state: "done", tests: [{ id: "t0" }] }]), 0, "a batch every 20 minutes at most");
  assert.equal(due(on(), [{ runId: "r1", at: NOW - 21 * MIN, state: "done", tests: [{ id: "t0" }] }]), 1);
  assert.equal(due(on(), [{ runId: "r2", at: NOW - 1 * MIN, state: "done", tests: [{ id: "t1" }] }]), 1, "another run's batch");
});

t("rule 308: what was broken is tried anew after the turn that was told, four times at most", () => {
  const broken = { id: "t1", text: "a", status: "failed", by: "tester", sentAt: NOW - 30 * MIN };
  const b = (n) => Array.from({ length: n }, (_, i) => ({ runId: "r1", at: NOW - (100 - i) * MIN, state: "done", tests: [{ id: "t1" }] }));
  assert.deepEqual(T.toRetry(on({ tests: [broken] }), b(1)), ["t1"]);
  assert.deepEqual(T.toRetry(on({ tests: [broken], last: { at: NOW - 40 * MIN } }), b(1)), [], "that turn still runs");
  assert.deepEqual(T.toRetry(on({ tests: [{ ...broken, sentAt: undefined }] }), b(1)), [], "it hasn't been told yet");
  assert.deepEqual(T.toRetry(on({ tests: [{ ...broken, by: "owner" }] }), b(1)), [], "the owner's own finding is theirs to close");
  assert.deepEqual(T.toRetry(on({ tests: [broken] }), b(4)), []);
  assert.deepEqual(T.toRetry(on({ tests: [broken], state: "done" }), b(1)), []);
});

t("rule 308: the newest turn's things first, and what wasn't tried before what was", () => {
  const r = on({ tests: [{ id: "a1", text: "1", status: "open", turn: 1 }, { id: "a2", text: "2", status: "open", turn: 1 }, { id: "c1", text: "3", status: "open", turn: 3 }, { id: "c2", text: "4", status: "open", turn: 3 }] });
  assert.deepEqual(T.openTests(r).map((x) => x.id), ["c1", "c2", "a1", "a2"]);
  assert.deepEqual(T.openTests(r, [{ runId: "r1", at: NOW - 60 * MIN, state: "done", tests: [{ id: "c1" }] }]).map((x) => x.id), ["c2", "a1", "a2", "c1"]);
});

t("rule 308: the address a session names is offered, never a service's or a mail address", () => {
  assert.deepEqual(T.sitesIn(["All of it is live on myshop.app.", "On myshop.app open Orders, then https://myshop.app/orders?x=1", "See github.com/a/b and docs.google.com", "Mail pat@corner.net", "lib/shop.ts, index.app.js and next.config.js"]), ["https://myshop.app"]);
  assert.deepEqual(T.sitesIn(["Both are on staging.corner.net and corner.net.", "corner.net again"]), ["https://corner.net", "https://staging.corner.net"]);
  assert.deepEqual(T.sitesIn(["Checked on the real site.", ""]), []);
});

t("rule 308: a second project of the same name is an app of its own", () => {
  assert.deepEqual([T.freeId("web", []), T.freeId("web", ["shop"]), T.freeId("web", ["web"]), T.freeId("web", ["web", "web-2"])], ["web", "web", "web-2", "web-3"]);
  const id = T.freeId("a".repeat(40), ["a".repeat(40)]);
  assert.equal(T.cleanApp({ id, name: "A", url: "https://a.example.net" }, []).id, id, "it is still an id");
});

t("rule 308: at an address people use it only looks", () => {
  const p = (live) => T.testerPrompt({ goal: "g", tests: [{ id: "t-1", text: "x" }], app: { name: "Shop", url: "https://shop.example.net", login: false, live }, folder: "C:/p" });
  assert.match(p(true), /People use this address for real, so you only look/);
  assert.ok(!/People use this address/.test(p(false)));
  assert.equal(T.cleanApp({ name: "Shop", url: "https://shop.example.net", live: true }, []).live, true);
  assert.equal(T.cleanApp({ name: "Shop", url: "https://shop.example.net", live: "yes" }, []).live, undefined);
  assert.ok(T.isLocal("http://localhost:3000/") && T.isLocal("http://shop.test") && !T.isLocal("https://localhost.example.net") && !T.isLocal("no"));
});

t("rule 308: what a batch found, in the run's story", () => {
  const r = (...s) => ({ results: s.map((status) => ({ status })) });
  assert.equal(T.triedLine(r("passed", "passed", "failed", "needs-you")), "The tester tried 4 things: 2 worked, 1 didn't, 1 needs a person.");
  assert.equal(T.triedLine(r("passed")), "The tester tried 1 thing: 1 worked.");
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
