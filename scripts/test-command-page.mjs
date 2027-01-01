/** Rule 353: what the Command page says, and that each thing stands there once. node --experimental-transform-types scripts/test-command-page.mjs */
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const r = await import("../lib/commandSaysRules.ts");
const { summaryLine } = await import("../lib/selfTestRules.ts");
const MIN = 60_000, H = 60 * MIN, NOW = new Date(2027, 0, 5, 12, 0).getTime();
const says = (x, text, bad = false) => assert.deepEqual([x.text, Boolean(x.bad)], [text, bad]);

{
  const c = (id, level, detail = id) => ({ id, label: `The ${id}`, level, detail });
  const m = (label, checks, more = {}) => ({ host: label.toUpperCase(), label, online: true, report: checks && { checkedAt: NOW - MIN, checks }, ...more });
  const test = c("self-test", "warn", "1 of 4 failed");
  const signIn = c("login", "warn", "ends by Monday");
  const all = [
    m("Office PC", [signIn, test], { self: true }),
    m("Kitchen PC", [c("disk", "ok"), test, signIn]),
    m("Attic PC", [c("memory", "warn"), c("vault", "fail"), test], { isMaster: true }),
    m("Shed PC", [test, c("disk", "ok")]),
  ];
  const o = r.otherMachines(all, all[0].report.checks, NOW);
  assert.deepEqual(o.trouble.map((t) => [t.label, t.master, t.checks.map((x) => x.id)]), [["Attic PC", true, ["vault", "memory"]], ["Kitchen PC", false, ["login"]]], "broken first; the self-test is told above, a sign-in two of them share is each one's own");
  assert.equal(r.restSays(o), "Shed PC is fine.");
  assert.equal(r.everywhere(test, all), true);
  assert.equal(r.everywhere(signIn, all), false);
  assert.equal(r.everywhere(test, all.slice(0, 2)), false, "one other machine is not every machine");
  const off = r.otherMachines([all[0], m("Kitchen PC", [c("vault", "fail")], { online: false }), m("Attic PC", null), m("Shed PC", [c("vault", "fail")], { report: { checkedAt: NOW - 2 * H, checks: [c("vault", "fail")] } })], [], NOW);
  assert.equal(r.restSays(off), "Kitchen PC is off. No report from Attic PC yet.");
  assert.deepEqual(off.trouble.map((t) => [t.label, t.asOf]), [["Shed PC", NOW - 2 * H]], "an old report says since when");
  assert.equal(r.restSays({ fine: ["A", "B", "C", "D", "E"], off: [], silent: [] }), "A, B, C and 2 more are fine.");
  console.log("ok - the other machines: what is wrong on each, and what is the same everywhere only once");
}
{
  const line = (label, ok, detail = "") => ({ host: label.toUpperCase(), label, ok, detail });
  const run = (...parts) => ({ id: "x", startedAt: NOW - H, finishedAt: NOW - H + MIN, parts: ["orchestration", "memory", "context", "reporting"].map((id) => parts.find((p) => p.id === id) ?? { id, state: "ok", detail: "", machines: [] }), expected: [] });
  const file = (last) => ({ settings: { on: true, hour: 6 }, history: [], last });
  const out = "Failed: Failed to authenticate: OAuth session expired and could not be refreshed";
  const one = summaryLine(file(run({ id: "orchestration", state: "failed", detail: "", machines: [line("Office PC", true), line("Attic PC", false, out)] })), NOW);
  assert.match(one.text, /^1 of 4 failed on .*: Orchestration \(Attic PC\)\. Claude isn't signed in there\.$/);
  assert.match(one.fix, /Sign in again, for Attic PC\.$/);
  const two = summaryLine(file(run({ id: "orchestration", state: "failed", detail: "", machines: [line("Attic PC", false, out)] }, { id: "memory", state: "failed", detail: "", machines: [line("Shed PC", false, "Not read back after 20 min.")] })), NOW);
  assert.match(two.text, /^2 of 4 failed on .*: Orchestration \(Attic PC\), Shared memory \(Shed PC\)\.$/);
  assert.equal(two.fix, undefined, "another reason as well: look at the test itself");
  console.log("ok - the self-test says which machine failed, and what to do when Claude isn't signed in there");
}
{
  const l = (id, status, more = {}) => ({ id, status, lastActivity: NOW - 5 * MIN, ...more });
  assert.deepEqual(r.liveOrder([l("idle", "idle", { lastActivity: NOW }), l("old", "idle"), l("works", "running"), l("stuck", "running", { stuck: "nothing changed" }), l("waits", "waiting")]).map((x) => x.id), ["waits", "stuck", "works", "idle", "old"]);
  assert.equal(r.wayHere([{ label: "A", via: "self" }, { label: "B", via: "lan" }]), "");
  assert.equal(r.wayHere([{ label: "A", via: "self" }, { label: "Attic PC", via: "vault" }]), "Attic PC through OneDrive: a little later");
  const j = (id, status, h) => ({ id, status, createdAt: NOW - h * H - MIN, finishedAt: status === "done" ? NOW - h * H : undefined });
  const s = r.runsSent([j("new", "done", 2), j("old", "done", 30), j("long", "running", 40), j("lost", "expired", 50)], NOW);
  assert.deepEqual([s.fresh.map((x) => x.id), s.before.map((x) => x.id)], [["new", "long"], ["old", "lost"]], "one still at work stays, however old");
  assert.equal(r.firstWords("Water the garden\nand the rest"), "Water the garden");
  assert.equal(r.firstWords("one two three four", 9), "one two…");
  // "Running now" counts a Hermes session too: what has no row of its own stands below, and nothing stands twice
  const it = (id, source, status, host = "OFFICE") => ({ id, source, status, host });
  const items = [it("m1", "mission", "running"), it("m2", "mission", "done"), it("claude:1", "claude", "running"), it("claude:2", "claude", "running"), it("hermes:1", "hermes", "running"), it("hermes:2", "hermes", "idle"), it("claude:3", "claude", "waiting", "ATTIC"), it("claude:1", "claude", "done", "KITCHEN")];
  const live = { live: [{ key: "claude:1", host: "OFFICE" }], machines: [{ host: "OFFICE" }, { host: "KITCHEN" }] };
  const isSession = (i) => i.source !== "mission";
  assert.deepEqual(r.alsoUnderWay(items, isSession, live).map((i) => i.id), ["m1", "hermes:1", "claude:3"], "claude:2 has just ended; the attic sent no list");
  assert.deepEqual(r.alsoUnderWay(items, isSession, null).map((i) => i.id), ["m1"], "nothing is said of a session before the list is here");
  console.log("ok - sessions: who waits first; a task sent more than a day ago is a line");
}
{
  const when = () => "Tue 3:00 PM";
  says(r.newSessionsSay([{ label: "This machine", n: 9 }, { label: "Kitchen PC", n: 70 }], 14), "79 in the last 14 days, most on Kitchen PC");
  says(r.newSessionsSay([{ label: "This machine", n: 9 }, { label: "Other machines", n: 0 }], 14), "9 in the last 14 days");
  says(r.newSessionsSay([], 14), "None in the last 14 days");
  // a chart names the machines that had something, never two quiet ones while the busy ones stand under "other"
  const five = ["office", "attic", "kitchen", "shed", "studio"];
  assert.deepEqual(r.machineSeries(five, { office: 9, shed: 47, studio: 14 }), { named: [{ host: "office", slot: 1 }, { host: "shed", slot: 4 }, { host: "studio", slot: 5 }], rest: [] });
  const ten = Array.from({ length: 10 }, (_, i) => `pc${i}`);
  const all = r.machineSeries(ten, Object.fromEntries(ten.map((h, i) => [h, i + 1])));
  assert.deepEqual([all.named.map((n) => n.host), all.rest], [ten.slice(2), ten.slice(0, 2)], "the two with the least stand together");
  assert.deepEqual(all.named.map((n) => n.slot), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(r.machineSeries(ten, {}), { named: [], rest: [] });
  says(r.teamSays([], []), "No teammates yet");
  says(r.teamSays([{ id: "1", name: "Ada" }, { id: "2", name: "Linus" }], []), "2 teammates: Ada and Linus");
  says(r.teamSays([{ id: "1", name: "Ada" }, { id: "2", name: "Linus" }], [{ to: "2", status: "working" }, { to: "1", status: "done" }]), "Linus is at work");
  says(r.teamSays([{ id: "1", name: "Ada" }, { id: "2", name: "Linus" }], [{ to: "1", status: "waiting" }]), "Ada has a message waiting");
  says(r.teamSays([{ id: "1", name: "Ada" }, { id: "2", name: "Linus" }], [{ to: "2", status: "working" }, { to: "2", status: "waiting" }, { to: "1", status: "waiting" }]), "Linus is at work, Ada has a message waiting");
  says(r.pauseSays({ paused: false }, when), "Nothing is held");
  says(r.pauseSays({ paused: true, until: NOW }, when), "Paused until Tue 3:00 PM", true);
  says(r.pauseSays({ paused: true }, when), "Paused until you resume", true);
  says(r.latestSays([{ title: "Water the garden" }]), "Last: Water the garden");
  assert.deepEqual(r.fullestPlan([{ label: "One", status: "ok", usedPercent: 11 }, { label: "Two", status: "near", usedPercent: 83.6 }]), { value: "84%", accent: "amber", label: "Two" });
  assert.deepEqual(r.fullestPlan([{ label: "One", status: "limited" }, { label: "Two", status: "ok", usedPercent: 50 }]), { value: "full", accent: "rose", label: "One" });
  assert.equal(r.fullestPlan([{ label: "One", status: "unknown" }]), null);
  console.log("ok - the folded parts each say how they stand");
}
{
  const page = fs.readFileSync("components/hub/CommandSection.tsx", "utf8");
  const live = fs.readFileSync("components/hub/LivePanels.tsx", "utf8");
  const health = fs.readFileSync("components/hub/HealthPanel.tsx", "utf8");
  assert.doesNotMatch(page, /title="Live now"|MeterRow/, "the open sessions and the plans stand here once");
  assert.match(page, /useGotDone\(\)/, "what got done is the Hub's figure (rule 345)");
  assert.match(live, /runsSent\(/);
  assert.match(health, /m\.online && m\.report\)\.length\} of/, "a machine that is off doesn't report, however old its last report is");
  assert.doesNotMatch(health, /title=\{tip\}/, "what is wrong on another machine is not only in a mouse tip");
  for (const [file, part] of [["FleetPause", "Fleet pause"], ["PlanRings", "How full your plans are"], ["TeamPanel", "Team"], ["Charts", "New sessions by machine"]]) {
    const src = fs.readFileSync(`components/hub/${file}.tsx`, "utf8");
    assert.match(src, /says=\{/, `${part} says how it stands`);
  }
  assert.match(fs.readFileSync("components/ui/GlowTile.tsx", "utf8"), /startsWith\("#"\)/, "a tile that leads to a part of the page uses the browser's own link, so the part opens");
  assert.match(fs.readFileSync("components/hub/Charts.tsx", "utf8"), /useWidth</);
  assert.match(fs.readFileSync("components/ui/useWidth.ts", "utf8"), /RefCallback<T>/, "a chart in a folded part is measured when it is drawn, not when the page is");
  console.log("ok - each thing stands once, and every folded part has a line");
}
