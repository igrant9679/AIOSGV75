// Rule 236: the AI tools at one version. Run: node --experimental-strip-types scripts/test-tool-level.mjs
import assert from "node:assert/strict";
const L = await import("../lib/toolLevelRules.ts");
const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 26, 22, 0);

// versions sort by number, not by text
assert.ok(L.verNum("2.1.332") > L.verNum("2.1.99") && L.verNum("0.177.4") > L.verNum("0.144.1") && L.verNum("1.0.3") > L.verNum("0.23.6"));
assert.ok(L.verNum("2.2.0") > L.verNum("2.1.99999") && L.verNum(undefined) === 0 && L.verNum("not found") === 0 && L.verNum("0.163.0-alpha.24") === L.verNum("0.163.0"));

// what a request may name
assert.deepEqual(L.cliTarget("claude"), { tool: "claude", level: false });
assert.deepEqual(L.cliTarget("hermes/level"), { tool: "hermes", level: true });
for (const bad of ["ollama", "claude/2.1.3", "claude/level/x", "claude; rm", "", null, 7]) assert.equal(L.cliTarget(bad), null, String(bad));

// an answer is read the way it was written, from new machines and from older ones
const up = (proof, why) => L.updatedText("Mars", "Claude Code", "2.1.299", "2.1.360", { proof, why });
assert.deepEqual(L.readAnswer(up("yes")), { to: "2.1.360", proof: "yes" });
assert.deepEqual(L.readAnswer(up("unknown", "Claude Code is signed out there")), { to: "2.1.360", proof: "unknown" });
assert.deepEqual(L.readAnswer(L.provedBadText("Mars", "Claude Code", "2.1.299", "2.1.360", "Not logged in")), { to: "2.1.360", proof: "no" });
assert.deepEqual(L.readAnswer(L.updatedText("Mars", "Codex", "0.177.4", "0.177.4")), { to: "0.177.4", proof: "unknown" });
assert.deepEqual(L.readAnswer("Updated Hermes 0.23.6 → 1.0.6. Its profiles (Bots), memory and sign-ins are kept."), { to: "1.0.6", proof: "unknown" });
assert.deepEqual(L.readAnswer("Hermes is up to date (1.0.6)."), { to: "1.0.6", proof: "unknown" });
assert.deepEqual(L.readAnswer(undefined), { proof: "unknown" });
for (const n of [1, 3]) assert.ok(L.isBusy(L.busyText("Mars", n, "Codex")));
assert.ok(!L.isBusy(up("yes")) && !L.isBusy(undefined) && !L.isBusy("Hermes is running fine"));
assert.deepEqual(L.blockedBy(["C:\\Users\\a\\AppData\\Local\\hermes\\bin\\hermes.exe", "C:\\Users\\a\\x\\windows-mcp\\.venv\\Scripts\\python.exe"]), ["hermes"]);
assert.deepEqual(L.blockedBy(["C:\\Users\\a\\.local\\bin\\claude.exe", "C:\\x\\claude-mem\\claude-mem.exe"]), ["claude"]);

const m = (label, claude, codex, hermes, more = {}) => ({ host: label.toUpperCase(), label, online: true, can: true, proves: true, versions: { claude, codex, hermes }, ...more });
/** a stand-in network: sends what the step says, answers each request after a minute with `answer(tool, host, machine)` */
function play(machines, answer, { until = 14 * 60, each, last, auto } = {}) {
  let run = L.planLevel(machines, { host: "MARS", label: "Mars", auto }, T0, last);
  if (!run) return { run, log: [], min: 0 };
  const jobs = new Map();
  const log = [];
  for (let min = 0; run && min <= until; min++) {
    const now = T0 + min * MIN;
    each?.(min, machines, run);
    for (const j of jobs.values()) if (j.status === "running" && j.done <= now) Object.assign(j, answer(j.tool, j.host, machines.find((x) => x.host === j.host), min));
    const r = L.levelStep(run, machines, (id) => jobs.get(id) ?? null, now);
    run = r.run;
    for (const s of r.send) {
      const id = `${s.tool}-${s.host}-${min}`;
      jobs.set(id, { tool: s.tool, host: s.host, status: "running", done: now + MIN });
      run.tools.find((t) => t.tool === s.tool).items.find((i) => i.host === s.host).jobId = id;
      log.push(`${min} ${s.tool} ${s.host}`);
      const flying = run.tools.flatMap((t) => t.items.filter((i) => i.state === "sent").map((i) => i.host));
      assert.equal(new Set(flying).size, flying.length, "two tools at once on one machine");
    }
    if (run.state !== "running") return { run, log, min };
  }
  return { run, log, min: until };
}
const NEW = { claude: "2.1.360", codex: "0.180.0", hermes: "1.0.7" };
const works = (tool, _h, x) => {
  const before = x.versions[tool];
  x.versions[tool] = NEW[tool];
  return { status: "done", reply: tool === "hermes" ? `Updated Hermes ${before} → ${NEW.hermes}.` : L.updatedText(x.label, L.TOOL_NAME[tool], before, NEW[tool], tool === "claude" ? { proof: "yes" } : undefined) };
};
const order = (log, tool) => log.filter((l) => l.split(" ")[1] === tool).map((l) => l.split(" ")[2]);
const tool = (run, t) => run.tools.find((x) => x.tool === t);

// the network of 26 Dec 2026, under other names: the master is Venus
const fleet = () => [
  m("Mars", "2.1.332", "0.144.1", "0.23.6"),
  m("Pluto", "2.1.347", "0.177.4", "1.0.6"),
  m("Ceres", "2.1.312"),
  m("Io", "2.1.299", "0.162.1"),
  m("Venus", "2.1.332", "0.144.1", "1.0.3", { last: true }),
  m("Juno", "2.1.353", undefined, "1.0.3"),
];
{
  const f = fleet();
  assert.deepEqual(L.behindBy(f).map((b) => `${b.tool} ${b.newest} ${b.behind.length}`), ["claude 2.1.353 5", "codex 0.177.4 3", "hermes 1.0.6 3"]);
  const { run, log, min } = play(f, works);
  assert.equal(run.state, "done");
  // one alone first; the ones that were newest a moment ago follow too; the master last
  const c = order(log, "claude");
  assert.equal(c.length, 6);
  assert.equal(c[5], "VENUS");
  const at = (t, h) => Number(log.find((l) => l.endsWith(` ${t} ${h}`)).split(" ")[0]);
  for (const t of L.LEVEL_TOOLS) {
    const first = order(log, t)[0];
    assert.ok(first !== "VENUS" && order(log, t).slice(1).every((h) => at(t, h) > at(t, first)), `${t}: nobody before the first one is done`);
  }
  for (const x of f) for (const t of L.LEVEL_TOOLS) if (x.versions[t]) assert.equal(x.versions[t], NEW[t], `${x.label} ${t}`);
  assert.ok(min < 15);
  assert.deepEqual(L.levelNote(run).title, "AI tools updated");
  assert.match(L.toolLine(tool(run, "codex")), /^Codex: .+ have 0\.180\.0\.$/);
  assert.equal(L.planLevel(f, { host: "MARS", label: "Mars" }, T0), null, "level now: nothing to do");
}
// a new Claude Code that breaks Daedalus's own calls stays on one machine
{
  const f = fleet();
  const { run, log } = play(f, (t, h, x) => (t !== "claude" ? works(t, h, x) : ((x.versions.claude = "2.1.360"), { status: "error", error: L.provedBadText(x.label, "Claude Code", "2.1.299", "2.1.360", "Not logged in · Please run /login") })));
  assert.equal(order(log, "claude").length, 1);
  assert.equal(tool(run, "claude").state, "held");
  assert.equal(run.state, "done");
  assert.equal(order(log, "codex").length, 4, "the other tools carry on");
  assert.match(L.toolLine(tool(run, "claude")), /stopped after .+ 2\.1\.360 is installed there, but Daedalus's own calls fail with it, so the other machines keep theirs/);
  assert.equal(L.levelNote(run).title, "AI tools: not every update worked");
}
// pressed again (or by night) after that: the machine that has the bad version goes first, and no other one gets it
{
  const f = fleet();
  const breaks = (t, h, x) => {
    if (t !== "claude") return works(t, h, x);
    const was = x.versions.claude;
    x.versions.claude = "2.1.360";
    return { status: "error", error: L.provedBadText(x.label, "Claude Code", was, "2.1.360", "Not logged in") };
  };
  const one = play(f, breaks);
  const bad = order(one.log, "claude")[0];
  const again = play(f, breaks, { last: one.run });
  assert.deepEqual(order(again.log, "claude"), [bad]);
  assert.equal(tool(again.run, "claude").state, "held");
  const third = play(f, breaks, { last: again.run, auto: true });
  assert.deepEqual(order(third.log, "claude"), [bad]);
  assert.equal(L.levelNote({ ...third.run, tools: [tool(third.run, "claude")] }), null, "the same stop isn't told every morning");
  assert.equal(f.filter((x) => x.versions.claude === "2.1.360").length, 1);
  // the owner went back to the old version there: still the first
  f.find((x) => x.host === bad).versions.claude = "2.1.299";
  assert.equal(order(play(f, breaks, { last: third.run }).log, "claude")[0], bad);
  // signed out there meanwhile, or the update fails: nobody else either
  for (const a of [{ status: "done", reply: up("unknown", "Claude Code is signed out there") }, { status: "error", error: "EBUSY" }]) {
    const r = play(fleet(), (t, h, x) => (t === "claude" ? a : works(t, h, x)), { last: third.run });
    assert.deepEqual(order(r.log, "claude"), [bad]);
    assert.equal(tool(r.run, "claude").state, "held");
    assert.equal(L.planLevel(f, { host: "MARS", label: "Mars" }, T0, r.run).tools.find((t) => t.tool === "claude").onHost, bad);
  }
  // that machine is off: a night leaves the tool alone, a press starts over
  const g = fleet();
  g.find((x) => x.host === bad).online = false;
  assert.ok(!L.planLevel(g, { host: "MARS", label: "Mars", auto: true }, T0, third.run).tools.some((t) => t.tool === "claude"));
  assert.ok(L.planLevel(g, { host: "MARS", label: "Mars" }, T0, third.run).tools.some((t) => t.tool === "claude"));
  // a newer version works there: now everybody gets it
  const good = play(f, works, { last: third.run });
  assert.equal(order(good.log, "claude")[0], bad);
  assert.equal(order(good.log, "claude").length, 6);
}
// the first one is signed out: that proves nothing, so the next one is tried alone too
{
  const f = fleet();
  let n = 0;
  const { log } = play(f, (t, h, x) => {
    if (t !== "claude" || n++ > 0) return works(t, h, x);
    x.versions.claude = "2.1.360";
    return { status: "done", reply: up("unknown", "Claude Code is signed out there") };
  });
  const c = log.filter((l) => l.includes(" claude ")).map((l) => Number(l.split(" ")[0]));
  assert.ok(c[1] > c[0] && c[2] > c[1] && c.length === 6);
}
// a first machine that fails for its own reasons doesn't stand in the way; three of them do
{
  const f = fleet();
  let first = null;
  const one = play(f, (t, h, x) => (t === "claude" && (first ??= h) === h ? { status: "error", error: "npm: EBUSY" } : works(t, h, x)));
  assert.equal(order(one.log, "claude").length, 6);
  assert.match(L.toolLine(tool(one.run, "claude")), /not on .+: npm: EBUSY/);
  const all = play(fleet(), (t, h, x) => (t === "claude" ? { status: "error", error: "no space left" } : works(t, h, x)));
  assert.equal(order(all.log, "claude").length, 3);
  assert.equal(tool(all.run, "claude").state, "held");
}
// in use: asked again every 10 minutes, nothing sent meanwhile; the master doesn't wait for it; half a day at most
{
  const f = fleet();
  f[2].busy = { claude: 2 };
  const r = play(f, works, { each: (min, l) => min === 45 && (l[2].busy = { claude: 0 }) });
  const at = r.log.filter((l) => l === "50 claude CERES" || l.endsWith("claude CERES"));
  assert.equal(at.length, 1);
  assert.ok(Number(at[0].split(" ")[0]) >= 45 && Number(at[0].split(" ")[0]) <= 60, at[0]);
  assert.ok(Number(r.log.find((l) => l.endsWith("claude VENUS")).split(" ")[0]) < 45);
  const g = fleet();
  g[2].busy = { claude: 1 };
  const never = play(g, works);
  assert.equal(never.run.state, "done");
  assert.ok(never.min >= 12 * 60 && never.min < 13 * 60);
  assert.match(L.toolLine(tool(never.run, "claude")), /not on Ceres: was using Claude Code all the time/);
  // it began to use it after we looked: it answers so, and that is no failure
  const h = fleet();
  let said = 0;
  const race = play(h, (t, host, x) => (t === "claude" && host === "IO" && said++ === 0 ? { status: "done", reply: L.busyText("Io", 1, "Claude Code") } : works(t, host, x)));
  assert.equal(race.run.state, "done");
  assert.equal(h[3].versions.claude, "2.1.360");
}
// off: not waited for, but taken along when it comes back in time; not allowed, or blocked by Windows: said, not sent
{
  const f = fleet();
  f[0].online = false;
  f[3].can = false;
  f[3].why = "It doesn't let other machines change its setup.";
  f[4].blocked = ["hermes"];
  const r = play(f, works);
  assert.ok(!r.log.some((l) => l.endsWith("MARS") || l.endsWith("IO") || l.endsWith("hermes VENUS")));
  assert.match(L.toolLine(tool(r.run, "claude")), /Mars is off; not on Io: it doesn't let/);
  assert.match(L.toolLine(tool(r.run, "hermes")), /not on Venus: Smart App Control blocks/);
  const g = fleet();
  g[0].online = false;
  assert.ok(play(g, works, { each: (min, l) => min === 1 && (l[0].online = true) }).log.some((l) => l.endsWith("claude MARS")));
  // only machines that can't be reached are behind: nothing starts
  assert.equal(L.planLevel([m("Mars", "2.1.1", undefined, undefined, { online: false }), m("Pluto", "2.1.2")], { host: "PLUTO", label: "Pluto" }, T0), null);
}
// a machine from before this rule: no proof, so it is never the one the others follow when another can be
{
  const f = fleet();
  f[2].proves = undefined;
  assert.notEqual(order(play(f, works).log, "claude")[0], "CERES");
}
// a request that vanished is said, once; and the run ends
{
  const f = [m("Mars", "2.1.1"), m("Pluto", "2.1.2")];
  let run = L.planLevel(f, { host: "PLUTO", label: "Pluto" }, T0);
  run = L.levelStep(run, f, () => null, T0).run;
  assert.equal(run.tools[0].items[0].state, "sent");
  assert.equal(L.levelStep(run, f, () => null, T0 + 5 * MIN).run.tools[0].items[0].state, "sent");
  run = L.levelStep(run, f, () => null, T0 + 11 * MIN).run;
  assert.equal(run.tools[0].items[0].note, "the request was lost");
  assert.equal(run.state, "done");
}
// the owner pressed Stop: the lines promise nothing more
{
  const t = (state, items) => ({ tool: "hermes", state, items });
  assert.equal(L.toolLine(t("first", [{ label: "Venus", state: "wait" }]), true), "Hermes: nothing was sent.");
  assert.equal(L.toolLine(t("first", [{ label: "Venus", state: "sent" }, { label: "Pluto", state: "wait" }]), true), "Hermes: Venus was sent the newest version and finishes that; no other machine is.");
  assert.equal(L.toolLine({ ...t("rest", [{ label: "Venus", state: "done", to: "1.0.7" }, { label: "Pluto", state: "wait", nextAt: 5 }]), target: "1.0.7" }, true), "Hermes: Venus has 1.0.7; Pluto keeps the old version.");
}
// by itself: only when switched on, at night, once; at night only a real change is news
{
  const at = (h) => new Date(2026, 11, 27, h, 10);
  assert.ok(!L.cleanLevelSettings(null).auto && !L.cleanLevelSettings({ auto: "yes" }).auto);
  assert.ok(L.autoLevelDue({ auto: true }, null, at(3)));
  assert.ok(!L.autoLevelDue({ auto: false }, null, at(3)) && !L.autoLevelDue({ auto: true }, null, at(6)) && !L.autoLevelDue({ auto: true }, null, at(14)));
  assert.ok(!L.autoLevelDue({ auto: true }, { state: "done", startedAt: at(3).getTime() }, at(4)));
  assert.ok(!L.autoLevelDue({ auto: true }, { state: "running", startedAt: 0 }, at(4)));
  const run = { state: "done", auto: true, tools: [{ tool: "codex", state: "done", items: [{ label: "Mars", state: "failed", note: "x", from: "1.0" }] }] };
  assert.equal(L.levelNote(run), null);
  assert.ok(L.levelNote({ ...run, auto: undefined }));
}
// a run whose machine went away doesn't block the next press
{
  const r = { state: "running", startedAt: T0 };
  assert.ok(L.levelBlocks(r, true, T0 + MIN) && !L.levelBlocks(r, false, T0 + MIN) && !L.levelBlocks(r, true, T0 + 14 * 60 * MIN) && !L.levelBlocks({ ...r, state: "done" }, true, T0) && !L.levelBlocks(null, true, T0));
}
console.log("tool level: ok");
