import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// The daily self-test's rules (rule 167): lib/selfTestRules.ts. Run: node scripts/test-self-test.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "selfTestRules.ts")).href);
const { PARTS, ORCH_MS, MEMORY_MS, CONTEXT_MS, REPORT_FRESH_MS, cleanSettings, cleanFile, dueDaily, askedNow, judgeOrchestration, judgeMemory, judgeContext, judgeReporting, runDone, failedParts, closeStale, failureNote, historyAdd, summaryLine, isSelfTestJob, SELFTEST_PREFIX, probeFolderOk, pickProbeFolder, titleKey, healSteps, applyHeal, healingOver, closeHealing, onlySignedOut, tellOrWait, SIGNIN_WAIT_MS } = R;

let n = 0;
const test = (name, fn) => {
  fn();
  n++;
  console.log(`ok ${n} - ${name}`);
};

const T = new Date(2026, 11, 15, 6, 30).getTime();
const expected = [
  { host: "A", label: "Alpha" },
  { host: "B", label: "Beta" },
  { host: "C", label: "Gamma" },
];
const run = (o = {}) => ({ id: "st-test1", startedAt: T, by: "A", byLabel: "Alpha", asked: "daily", nonce: "ST-1A2B3C4D", expected, parts: [], ...o });

test("when the day's run is due", () => {
  const s = { on: true, hour: 6 };
  const at = (h, m = 0, d = 15) => new Date(2026, 11, d, h, m);
  assert.equal(dueDaily(at(5, 59), s, undefined), false, "before the hour");
  assert.equal(dueDaily(at(6, 0), s, undefined), true);
  assert.equal(dueDaily(at(11, 59), s, undefined), true, "a master that came on late still runs it");
  assert.equal(dueDaily(at(12, 0), s, undefined), false, "but not six hours later");
  assert.equal(dueDaily(at(7), s, at(6, 1).getTime()), false, "one run a day");
  assert.equal(dueDaily(at(7), s, at(6, 1, 14).getTime()), true, "yesterday's doesn't count");
  assert.equal(dueDaily(at(7), s, at(2, 0).getTime()), false, "a run asked for earlier today counts as today's");
  assert.equal(dueDaily(at(7), { on: false, hour: 6 }, undefined), false, "switched off");
  assert.equal(dueDaily(at(23, 30), { on: true, hour: 23 }, undefined), true);
});

test("Run it now is taken once, and not hours later", () => {
  assert.equal(askedNow({ at: T, by: "x" }, T + 60_000, undefined), true);
  assert.equal(askedNow({ at: T, by: "x" }, T + 31 * 60_000, undefined), false, "too old");
  assert.equal(askedNow({ at: T, by: "x" }, T + 60_000, T + 30_000), false, "a run started since");
  assert.equal(askedNow({ at: T, by: "x" }, T + 60_000, T - 3600e3), true, "an earlier run doesn't answer it");
  assert.equal(askedNow(undefined, T, undefined), false);
});

test("settings and the vault file are cleaned", () => {
  assert.deepEqual(cleanSettings({}), { on: true, hour: 6 });
  assert.deepEqual(cleanSettings({ on: false, hour: 22 }), { on: false, hour: 22 });
  assert.deepEqual(cleanSettings({ hour: 24 }), { on: true, hour: 6 });
  assert.deepEqual(cleanSettings({ hour: "3; rm" }), { on: true, hour: 6 });
  const f = cleanFile({ settings: { hour: 7 }, last: { ...run(), by: "A; evil", parts: [{ id: "memory", state: "ok", detail: "x", machines: [{ host: "B", label: "Beta", ok: true, detail: "d" }, { host: "bad host!", ok: true }] }, { id: "nonsense", state: "ok" }] }, history: [{ id: "st-1", at: 5, ok: true, failed: ["memory", "zzz"] }, "junk"], current: { id: "nope" } });
  assert.equal(f.settings.hour, 7);
  assert.equal(f.current, undefined, "a run without a proper id is dropped");
  assert.equal(f.last.by, "unknown");
  assert.equal(f.last.parts.length, 1);
  assert.equal(f.last.parts[0].machines.length, 1);
  assert.deepEqual(f.history, [{ id: "st-1", at: 5, ok: true, failed: ["memory"] }]);
  assert.deepEqual(cleanFile("garbage").history, []);
});

test("orchestration: every machine answers with the day's word", () => {
  const job = (host, o = {}) => ({ host, status: "done", reply: "SELFTEST OK ST-1A2B3C4D", createdAt: T, finishedAt: T + 31_000, ...o });
  const all = judgeOrchestration(run(), [job("A"), job("B"), job("C")], T + 60_000);
  assert.equal(all.state, "ok");
  assert.match(all.machines[0].detail, /31 s/);
  // a machine whose clock is behind the master's never "answers in -2 s"
  const skew = judgeOrchestration(run(), [job("A", { createdAt: T + 10_000, startedAt: T + 4_000, finishedAt: T + 8_000 }), job("B"), job("C")], T + 60_000);
  assert.match(skew.machines[0].detail, /in 4 s/);
  assert.match(judgeOrchestration(run(), [job("A", { createdAt: T + 10_000, finishedAt: T + 8_000 }), job("B"), job("C")], T + 60_000).machines[0].detail, /in 1 s/);
  // still waiting inside the limit
  const wait = judgeOrchestration(run(), [job("A"), job("B", { status: "running", reply: undefined, finishedAt: undefined })], T + 60_000);
  assert.equal(wait.state, "running", "the part settles when nobody is still waiting");
  assert.equal(wait.machines[2].ok, false, "C was never sent: that is known at once");
  const wait2 = judgeOrchestration(run(), [job("A"), job("B", { status: "running", reply: undefined, finishedAt: undefined }), job("C")], T + 60_000);
  assert.equal(wait2.state, "running");
  // past the limit a silent machine fails
  const late = judgeOrchestration(run(), [job("A"), job("B", { status: "sent", reply: undefined, finishedAt: undefined }), job("C")], T + ORCH_MS + 1);
  assert.equal(late.state, "failed");
  assert.match(late.detail, /Beta/);
  // the wrong answer, and an error
  assert.equal(judgeOrchestration(run(), [job("A"), job("B", { reply: "ok" }), job("C")], T + 1).machines[1].ok, false);
  const err = judgeOrchestration(run(), [job("A"), job("B", { status: "error", error: "Not logged in" }), job("C")], T + 1);
  assert.match(err.machines[1].detail, /Not logged in/);
  // not sent because it is busy: not judged, and not a failure; not sent because signed out: a failure
  const busy = judgeOrchestration(run({ notSent: [{ host: "C", why: "memory is nearly full" }] }), [job("A"), job("B")], T + 1);
  assert.equal(busy.state, "ok");
  assert.equal(busy.machines[2].ok, null);
  assert.match(busy.detail, /1 not judged/);
  const out = judgeOrchestration(run({ notSent: [{ host: "C", why: "Claude isn't signed in there" }] }), [job("A"), job("B")], T + 1);
  assert.equal(out.state, "failed");
});

test("shared memory: the note is read back on the other machines", () => {
  const ok = judgeMemory(run(), { B: { found: true, at: T + 120_000 }, C: { found: true, at: T + 60_000 } }, { ok: true }, T + 130_000);
  assert.equal(ok.state, "ok");
  assert.match(ok.machines[0].detail, /Wrote/);
  assert.match(ok.machines[1].detail, /2 min/);
  assert.equal(judgeMemory(run(), { B: { found: true, at: T + 1 } }, { ok: true }, T + 60_000).state, "running", "C not yet, inside the limit");
  const late = judgeMemory(run(), { B: { found: true, at: T + 1 }, C: { found: false } }, { ok: true }, T + MEMORY_MS + 1);
  assert.equal(late.state, "failed");
  assert.match(late.machines[2].detail, /OneDrive/);
  assert.match(judgeMemory(run(), { B: { found: true }, C: { found: false, error: "no answer" } }, { ok: true }, T + MEMORY_MS + 1).machines[2].detail, /no answer/);
  assert.equal(judgeMemory(run(), {}, { ok: false, error: "EPERM" }, T).state, "failed");
  assert.equal(judgeMemory(run({ expected: [expected[0]] }), {}, { ok: true }, T).state, "skipped", "one machine: nowhere to read it back");
});

test("context: each machine offers the earlier session", () => {
  const probe = { folder: "C:\\Users\\x\\proj", titles: ["Fix the checkout flow for coupons", "Short"], from: "Alpha" };
  const text = '- 2026-12-10, Alpha: "Fix the checkout flow for coupons and gift cards" (done). Summary.';
  const all = judgeContext(run({ probe }), { A: { text, sessions: 3 }, B: { text, sessions: 3 }, C: { text, sessions: 1 } }, T + 1);
  assert.equal(all.state, "ok");
  assert.match(all.detail, /proj/);
  assert.match(all.machines[2].detail, /1 earlier session offered/);
  assert.equal(judgeContext(run({ probe }), { A: { text } }, T + 1).state, "running");
  const late = judgeContext(run({ probe }), { A: { text }, B: { text: "other work entirely" }, C: { text: null, why: "the folder is too general" } }, T + CONTEXT_MS + 1);
  assert.equal(late.state, "failed");
  assert.match(late.machines[1].detail, /not the session looked for/);
  assert.match(late.machines[2].detail, /too general/);
  assert.equal(judgeContext(run(), {}, T).state, "skipped", "nothing noted yet");
  assert.equal(judgeContext(run({ probe }), {}, T, "switched off").state, "skipped");
  // a title too short to recognise is never the match
  assert.equal(judgeContext(run({ probe: { ...probe, titles: ["Short"] } }), { A: { text: "Short" }, B: { text: "Short" }, C: { text: "Short" } }, T + CONTEXT_MS + 1).state, "failed");
  assert.equal(titleKey("  a   b  "), "a b");
});

test("reporting: fresh figures and a record from every machine", () => {
  const fresh = { publishedAt: T - 60_000, record: true };
  assert.equal(judgeReporting(run(), { A: { direct: true, record: true }, B: fresh, C: fresh }, T).state, "ok");
  const stale = judgeReporting(run(), { A: { direct: true, record: true }, B: { publishedAt: T - REPORT_FRESH_MS - 60_000, record: true }, C: fresh }, T);
  assert.equal(stale.state, "failed");
  assert.match(stale.machines[1].detail, /minutes old/);
  assert.equal(judgeReporting(run(), { A: { direct: true, record: true }, B: { publishedAt: T - 9e9, direct: true, record: true }, C: fresh }, T).state, "ok", "answered directly just now");
  assert.match(judgeReporting(run(), { A: { direct: true, record: true }, B: fresh }, T).machines[2].detail, /nothing from it/);
  assert.match(judgeReporting(run(), { A: { direct: true, record: false }, B: fresh, C: fresh }, T).machines[0].detail, /no session record/);
});

test("a run ends, fails, and what the owner is told", () => {
  const part = (id, state, machines = []) => ({ id, state, detail: `${id} ${state}`, machines });
  const good = run({ parts: PARTS.map((p) => part(p.id, "ok")) });
  assert.equal(runDone(good), true);
  assert.equal(failureNote(good), null, "a pass says nothing");
  assert.equal(runDone(run({ parts: [part("memory", "ok")] })), false);
  assert.equal(runDone(run({ parts: PARTS.map((p) => part(p.id, p.id === "memory" ? "running" : "ok")) })), false);
  const bad = run({ parts: [part("orchestration", "failed", [{ host: "B", label: "Beta", ok: false, detail: "Failed: Not logged in" }, { host: "C", label: "Gamma", ok: false, detail: "x" }]), part("memory", "ok"), part("context", "skipped"), part("reporting", "failed")] });
  assert.deepEqual(failedParts(bad), ["orchestration", "reporting"]);
  const note = failureNote(bad);
  assert.match(note.title, /2 of 4 failed/);
  assert.match(note.body, /Orchestration: Beta: Failed: Not logged in \(\+1 more\)/);
  assert.match(note.body, /Reporting: reporting failed/);
  // a run nobody finished
  const closed = closeStale(run({ parts: [part("orchestration", "ok"), part("memory", "running")] }), T + 9, "It was not finished.");
  assert.equal(closed.parts.length, 4);
  assert.equal(closed.parts[0].state, "ok");
  assert.deepEqual(closed.parts.slice(1).map((p) => p.state), ["failed", "failed", "failed"]);
  assert.equal(runDone(closed), true);
  // history: one entry per run, the newest 30
  let h = [];
  for (let i = 0; i < 35; i++) h = historyAdd(h, run({ id: `st-run${i}`, startedAt: T + i, parts: good.parts }));
  assert.equal(h.length, 30);
  assert.equal(h[29].id, "st-run34");
  assert.equal(historyAdd(h, { ...bad, id: "st-run34" }).length, 30, "the same run again replaces its entry");
  assert.equal(historyAdd(h, { ...bad, id: "st-run34" })[29].ok, false);
});

test("the one line Health and Fleet show", () => {
  const part = (id, state) => ({ id, state, detail: "", machines: [] });
  const base = { settings: { on: true, hour: 6 }, history: [] };
  assert.equal(summaryLine(base, T).level, "info");
  assert.match(summaryLine(base, T).text, /after 6 AM/);
  assert.equal(summaryLine({ ...base, settings: { on: false, hour: 6 } }, T).text, "Switched off.");
  const pass = { ...base, last: run({ parts: PARTS.map((p) => part(p.id, "ok")) }) };
  assert.equal(summaryLine(pass, T + 3600e3).level, "ok");
  assert.match(summaryLine(pass, T + 3600e3).text, /All 4 passed/);
  assert.equal(summaryLine(pass, T + 40 * 3600e3).level, "warn", "it should run every day");
  const fail = { ...base, last: run({ parts: PARTS.map((p) => part(p.id, p.id === "memory" ? "failed" : "ok")) }) };
  assert.equal(summaryLine(fail, T + 1).level, "warn");
  assert.match(summaryLine(fail, T + 1).text, /1 of 4 failed.*Shared memory/);
  const skip = { ...base, last: run({ parts: PARTS.map((p) => part(p.id, p.id === "context" ? "skipped" : "ok")) }) };
  assert.match(summaryLine(skip, T + 1).text, /All 3 passed.*1 not judged/);
});

test("the test's own jobs are told apart, here and on the machine that runs them", () => {
  assert.equal(isSelfTestJob({ origin: "selftest" }), true);
  assert.equal(isSelfTestJob({ prompt: `${SELFTEST_PREFIX} Nothing needs doing` }), true, "origin doesn't travel; the prompt does");
  assert.equal(isSelfTestJob({ origin: "you", prompt: "Please run the Daedalus daily self-test." }), false);
  assert.equal(isSelfTestJob(null), false);
});

test("the folder the context part asks about", () => {
  for (const ok of ["C:\\Users\\idris\\Documents\\mission-control", "C:\\Users\\sabin\\producer-studio", "D:\\Work\\site", "/home/me/app", "/Users/me/code/app"]) assert.equal(probeFolderOk(ok), true, ok);
  for (const bad of ["C:\\Users\\idris", "C:\\Users\\idris\\Documents", "C:\\Users\\idris\\Desktop", "C:\\", "D:", "/home/me", "C:\\Users\\x\\a&b", "C:\\Users\\x\\..\\y\\z", "C:\\Users\\x\\it's", "", undefined, "relative\\path"]) assert.equal(probeFolderOk(bad), false, String(bad));
  const row = (o) => ({ id: "s", title: "t", project: "p", folder: "C:\\Users\\x\\proj", updatedAt: T - 3600e3, noteAt: T - 3 * 3600e3, summary: "did things", machine: "Alpha", ...o });
  assert.deepEqual(pickProbeFolder([row({})], T), { folder: "C:\\Users\\x\\proj", from: "Alpha" });
  assert.equal(pickProbeFolder([row({ noteAt: T - 3600e3 })], T), null, "noted too recently to have reached every machine");
  assert.equal(pickProbeFolder([row({ summary: undefined })], T), null);
  assert.equal(pickProbeFolder([row({ origin: "background" })], T), null, "Daedalus's own runs are never offered to a session");
  assert.equal(pickProbeFolder([row({ origin: "background", viaJob: "A Work task" })], T)?.from, "Alpha");
  assert.equal(pickProbeFolder([row({ updatedAt: T - 100 * 24 * 3600e3, noteAt: T - 99 * 24 * 3600e3 })], T), null, "too old");
  assert.equal(pickProbeFolder([row({ folder: "C:\\Users\\x" })], T), null);
  assert.equal(pickProbeFolder([row({}), row({ folder: "D:\\Work\\newer", updatedAt: T - 60_000, machine: "Beta" })], T).from, "Beta", "the most recent");
});

const failedRun = () =>
  run({
    parts: [
      { id: "orchestration", state: "ok", detail: "", machines: [] },
      {
        id: "memory",
        state: "failed",
        detail: "2 of 3 failed",
        machines: [
          { host: "A", label: "Alpha", ok: false, detail: "The note had not arrived after 10 minutes." },
          { host: "B", label: "Beta", ok: false, detail: "The note had not arrived after 10 minutes (OneDrive)." },
          { host: "C", label: "Gamma", ok: false, detail: "It could not be asked: off." },
        ],
      },
      { id: "reporting", state: "failed", detail: "1 of 3", machines: [{ host: "B", label: "Beta", ok: false, detail: "Its report is 3 hours old." }, { host: "C", label: "Gamma", ok: true, detail: "fresh" }] },
      { id: "context", state: "failed", detail: "x", machines: [{ host: "B", label: "Beta", ok: false, detail: "wrong answer" }] },
    ],
  });

test("self-healing steps: memory/reporting failures that read like OneDrive, never the master's own", () => {
  const steps = healSteps(failedRun());
  assert.deepEqual(steps.map((s) => `${s.part}:${s.host}`), ["memory:B", "reporting:B"]);
  assert.ok(steps.every((s) => s.state === "waiting"));
  assert.deepEqual(healSteps({ ...failedRun(), asked: "now" }), [], "only the daily run");
  assert.deepEqual(healSteps({ ...failedRun(), toldAt: T }), [], "already told");
  assert.deepEqual(healSteps({ ...failedRun(), healing: { until: T, steps: [] } }), [], "once");
});

// 21 Dec 2026: Legion7's own OneDrive had stopped, its note reached nobody, and the other five were restarted for it
test("self-healing: a note that reached nobody is the master's OneDrive, not everyone else's", () => {
  const late = (h) => ({ host: h, label: h, ok: false, detail: "The note had not arrived after 20 minutes (OneDrive)." });
  const r = (machines, by = "M") => run({ by, byLabel: "Main", parts: [{ id: "memory", state: "failed", detail: "x", machines }, { id: "reporting", state: "failed", detail: "y", machines: [{ host: "A", label: "A", ok: false, detail: "Its report is 3 hours old." }] }] });
  const own = { host: "M", label: "Main", ok: true, detail: "Wrote the note." };
  let steps = healSteps(r([own, late("A"), late("B"), late("C")]));
  assert.deepEqual(steps.map((s) => [s.host, s.part, s.fix, s.fixLabel]), [["A", "memory", "M", "Main"], ["B", "memory", "M", "Main"], ["C", "memory", "M", "Main"], ["A", "reporting", "M", "Main"]]);
  steps = healSteps(r([own, late("A"), { host: "B", label: "B", ok: true, detail: "Read it back." }]));
  assert.ok(steps.every((s) => s.fix === undefined), "one of them got it: the master uploads");
  assert.ok(healSteps(r([own, late("A")])).every((s) => s.fix === undefined), "one other machine alone: can't tell");
  assert.ok(healSteps(r([own, late("A")]), true).every((s) => s.fix === "M"), "known to be behind");
  assert.deepEqual(healSteps(r([own, late("A"), { host: "B", label: "B", ok: false, detail: "It could not be asked: off." }])).map((s) => s.fix), [undefined, undefined], "a machine that is off says nothing");
  // kept by cleanFile, and the owner hears the right machine
  const base = r([own, late("A"), late("B")]);
  let h = { ...base, healing: { until: T, steps: healSteps(base) } };
  assert.equal(cleanFile({ settings: {}, last: h }).last.healing.steps[0].fixLabel, "Main");
  h = closeHealing(h);
  assert.match(failureNote(h).body, /Self-healing restarted OneDrive on Main; it didn't help\./);
});

test("self-healing: a step that passes on the second look settles its part", () => {
  let r = { ...failedRun(), healing: { until: T + 40 * 60_000, steps: healSteps(failedRun()) } };
  r = applyHeal(r, "B", "reporting", true, "Its report is fresh now.", T + 10 * 60_000);
  assert.equal(r.parts.find((p) => p.id === "reporting").state, "ok");
  assert.equal(r.healing.steps.find((s) => s.part === "reporting").state, "healed");
  assert.equal(healingOver(r, T + 10 * 60_000), false, "memory still open");
  r = applyHeal(r, "B", "memory", true, "The note arrived.", T + 12 * 60_000);
  const mem = r.parts.find((p) => p.id === "memory");
  assert.equal(mem.state, "failed", "Alpha (the master) and Gamma (off) still failed");
  assert.match(mem.detail, /2 of 3 failed: Alpha, Gamma\./);
  assert.equal(healingOver(r, T + 12 * 60_000), true);
});

test("self-healing: closing counts open steps as not healed; the note says so", () => {
  let r = { ...failedRun(), healing: { until: T + 40 * 60_000, steps: healSteps(failedRun()) } };
  r = applyHeal(r, "B", "memory", false, "Still missing.", T);
  assert.equal(healingOver(r, T + 41 * 60_000), true, "time ran out");
  r = closeHealing(r);
  assert.ok(r.healing.done);
  assert.ok(r.healing.steps.every((s) => s.state === "not-healed"));
  assert.ok(!r.healed);
  assert.match(failureNote(r).body, /Self-healing restarted OneDrive on Beta; it didn't help\./);
});

test("self-healing: a run fixed by healing is marked healed and kept by cleanFile", () => {
  const base = run({ parts: [{ id: "memory", state: "failed", detail: "", machines: [{ host: "B", label: "Beta", ok: false, detail: "The note had not arrived." }] }] });
  let r = { ...base, healing: { until: T + 40 * 60_000, steps: healSteps(base) } };
  r = closeHealing(applyHeal(r, "B", "memory", true, "Arrived.", T));
  assert.equal(r.healed, true);
  assert.equal(failureNote(r), null);
  const f = cleanFile({ settings: {}, last: r, history: historyAdd([], r) });
  assert.equal(f.last.healed, true);
  assert.equal(f.last.healing.done, true);
  assert.equal(f.last.healing.steps[0].state, "healed");
  assert.equal(f.history[0].healed, true);
  assert.match(summaryLine(f, T + 60_000).text, /after self-healing fixed 1 problem/);
  const trying = cleanFile({ settings: {}, last: { ...base, healing: { until: T + 40 * 60_000, steps: healSteps(base) } } });
  assert.match(summaryLine(trying, T + 60_000).text, /self-healing is trying/);
});

// ─── rule 356: one reason, one message ───
const signedOut = (...hosts) => [{ id: "orchestration", state: "failed", detail: "x", machines: [{ host: "A", label: "Alpha", ok: true, detail: "Did it." }, ...hosts.map((h) => ({ host: h, label: h, ok: false, detail: "Not logged in · Please run /login" }))] }];

test("rule 356: a run that failed only where Claude is signed out names those machines; anything else beside it doesn't count", () => {
  assert.deepEqual(onlySignedOut(run({ parts: signedOut("B", "C") })).map((m) => m.host), ["B", "C"]);
  assert.equal(onlySignedOut(run({ parts: [...signedOut("B"), { id: "reporting", state: "failed", detail: "", machines: [{ host: "C", label: "C", ok: false, detail: "Its report is 3 hours old." }] }] })), null);
  assert.equal(onlySignedOut(run({ parts: [...signedOut("B"), { id: "context", state: "failed", detail: "No answer.", machines: [] }] })), null, "a part that failed without naming a machine");
  assert.equal(onlySignedOut(run({ parts: [{ id: "memory", state: "ok", detail: "", machines: [] }] })), null, "nothing failed");
});

test("rule 356: it waits for the Sign in again card, stays quiet once every such machine has one, and speaks up when none comes", () => {
  const r = run({ parts: signedOut("B", "C"), waits: T + SIGNIN_WAIT_MS });
  assert.equal(tellOrWait(r, [], T), "wait");
  assert.equal(tellOrWait(r, ["b"], T), "wait", "one of the two");
  assert.equal(tellOrWait(r, ["b", "C", "D"], T), "quiet");
  assert.equal(tellOrWait(r, ["b"], T + SIGNIN_WAIT_MS), "tell");
  assert.equal(tellOrWait({ ...r, asked: "owner" }, ["B", "C"], T), "tell", "asked for by hand: it answers");
  assert.equal(tellOrWait(failedRun(), ["A", "B", "C"], T), "tell", "another reason");
});

test("rule 356: what was quiet or waits stays so in the file, and its line says why", () => {
  const kept = (o) => cleanFile({ settings: {}, last: run({ finishedAt: T, parts: signedOut("B"), ...o }) });
  const quiet = kept({ quiet: "signin" }), waits = kept({ waits: T + SIGNIN_WAIT_MS });
  assert.equal(quiet.last.quiet, "signin");
  assert.equal(waits.last.waits, T + SIGNIN_WAIT_MS);
  assert.equal(kept({ quiet: "other" }).last.quiet, undefined);
  for (const f of [quiet, waits]) assert.equal(summaryLine(f, T + 60_000).level, "info");
  assert.match(summaryLine(quiet, T + 60_000).text, /^3 of 4 passed on .+Orchestration \(B\)\. Claude isn't signed in there\. The “Sign in again” card/);
  assert.match(summaryLine(waits, T + 60_000).text, /You are told when no “Sign in again” card/);
  assert.equal(summaryLine(kept({}), T + 60_000).level, "warn");
});

console.log(`${n} tests passed`);
