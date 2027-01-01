/** Rule 349: what each folded part of the Fleet page says about itself. node --experimental-transform-types scripts/test-fleet-says.mjs */
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const r = await import("../lib/fleetSaysRules.ts");
const H = 3_600_000, NOW = Date.UTC(2027, 0, 5, 12, 0);
const says = (x, text, bad = false) => assert.deepEqual([x.text, Boolean(x.bad)], [text, bad]);

{
  assert.deepEqual([0, 5 * 60_000, 3 * H, 24 * H, 75 * H].map((d) => r.agoWords(NOW - d, NOW)), ["just now", "5 min ago", "3 h ago", "1 day ago", "3 days ago"]);
  assert.equal(r.agoWords(NOW + 9_000, NOW), "just now", "another machine's clock is a little ahead");
  console.log("ok - how long ago, in words");
}
{
  const v = (label, more = {}) => ({ label, online: true, compare: { behind: 0 }, ...more });
  says(r.versionsSay([], "abc1234"), "");
  says(r.versionsSay([v("A")], "abc1234"), "Up to date (abc1234)");
  says(r.versionsSay([v("A"), v("B")], "abc1234"), "All 2 up to date (abc1234)");
  says(r.versionsSay([v("A"), v("B", { compare: { behind: 2 } })], "x"), "B is behind", true);
  says(r.versionsSay([v("A"), v("B", { online: false, compare: { behind: 2 } })], "x"), "B is behind, and off");
  says(r.versionsSay([v("A"), v("B", { compare: { behind: 2, docsOnly: true } })], "x"), "All 2 up to date (x)");
  says(r.versionsSay([v("A", { compare: { behind: 2 }, job: { status: "running" } })], "x"), "Updating A");
  says(r.versionsSay([v("A", { buildDamaged: { since: 1 } })], "x"), "The version on A is incomplete", true);
  says(r.versionsSay(["A", "B", "C", "D"].map((l) => v(l, { compare: { behind: 1 } })), "x"), "A, B and 2 more are behind", true);
  says(r.versionsSay([v("A"), v("B", { compare: null, build: { short: "y" } })], "x"), "B runs something that isn't on GitHub");
  says(r.versionsSay([v("A"), v("B", { compare: { behind: 0, ahead: 1 } })], "x"), "B runs something that isn't on GitHub");
  says(r.versionsSay([v("A"), v("B", { compare: null })], "x"), "The version of B isn't known: run update.cmd there once", true);
  says(r.versionsSay([v("A"), v("B", { compare: null, online: false })], "x"), "The version of B isn't known: run update.cmd there once");
  says(r.versionsSay([v("A", { compare: null, build: { short: "y" } })], undefined), "GitHub hasn't answered yet");
  console.log("ok - Versions: amber only for a machine that is on and behind, or broken");
}
{
  const a = (label, status, usedPercent) => ({ tool: "claude", label, status, usedPercent, windowLabel: "weekly" });
  says(r.accountsSay([a("One", "ok", 12.4), a("Two", "ok", 41.6)]), "Most used: Two, 42% weekly");
  says(r.accountsSay([a("One", "near", 91), a("Two", "ok", 3)]), "Near its limit: One 91%", true);
  says(r.accountsSay([a("One", "limited", 100), a("Two", "near", 91)]), "At its limit: One", true);
  says(r.accountsSay([]), "No plans in use yet");
  console.log("ok - Accounts");
}
{
  const m = (label, version, more = {}) => ({ label, clis: version ? [{ name: "Claude Code", version }] : [], ...more });
  assert.ok(r.newerVersion("2.1.10", "2.1.9") && !r.newerVersion("2.1.9", "2.1.10") && !r.newerVersion("2.1.9", "2.1.9"));
  says(r.setupSay([m("A", "2.1.10"), m("B", "2.1.10"), m("C")], []), "The same Claude Code on all 2");
  says(r.setupSay([m("A", "2.1.10"), m("B", "2.1.9"), m("C", "2.1.10")], []), "An older Claude Code on B");
  says(r.setupSay([m("A", "2.1.10"), m("B", "2.1.9"), m("C", "2.1.8")], []), "Only A has the newest Claude Code");
  says(r.setupSay([m("A", "2.1.10")], [{ status: "running", hostLabel: "B" }]), "A change is under way on B");
  says(r.setupSay([m("A", "1", { modelPull: { model: "qwen", state: "running" } })], []), "A is downloading qwen");
  console.log("ok - Setup");
}
{
  const steps = [{ step: "codex", label: "Codex", ok: true }, { step: "glm", label: "GLM", ok: false }, { step: "local", label: "Local", ok: true }];
  says(r.fallbackSay(true, ["codex", "glm", "local"], steps), "At a limit: Codex, then Local");
  says(r.fallbackSay(true, ["glm"], steps), "At a limit, no other tool is ready", true);
  says(r.fallbackSay(false, ["codex"], steps), "At a limit, work waits: switched off");
  const w = (label, online, canWake) => ({ label, online, canWake, level: "ok" });
  says(r.wakeSay([w("A", true, true), w("B", true, false)]), "All on. 1 of 2 can be woken");
  says(r.wakeSay([w("A", true, true), w("B", false, true)]), "B is off, can be woken", true);
  says(r.wakeSay([w("A", true, true), w("B", false, false)]), "B is off");
  console.log("ok - the next tool at a limit, and who can be woken");
}
{
  says(r.outputsSay({ config: null }), "Not set up");
  says(r.outputsSay({ config: { enabled: true }, here: "D:\\Work\\Fleet Results" }), "Copied to Fleet Results");
  says(r.outputsSay({ config: { enabled: true }, check: { ok: false } }), "The folder can't be used", true);
  says(r.vaultBackupSay({ enabled: true, lastAt: NOW - 3 * H, lastBy: "B" }, NOW), "Last copy 3 h ago by B");
  says(r.vaultBackupSay({ enabled: true, lastAt: NOW - 50 * H }, NOW), "Last copy 2 days ago", true);
  says(r.vaultBackupSay({ enabled: false, lastAt: 1 }, NOW), "Switched off");
  const c = { enabled: true, hour: 2 };
  says(r.machineBackupSay(c, [{ host: "a", finishedAt: NOW - 9 * H }], ["a"], NOW), "Every machine, each night after 2 AM");
  says(r.machineBackupSay(c, [{ host: "a", label: "A", finishedAt: NOW - 72 * H }], ["a"], NOW), "No copy of A for 3 days", true);
  says(r.machineBackupSay(c, [{ host: "gone", finishedAt: NOW - 700 * H }], ["a"], NOW), "Every machine, each night after 2 AM");
  says(r.machineBackupSay(c, [{ host: "a", label: "A", finishedAt: NOW - 72 * H, off: true }, { host: "b", label: "B", finishedAt: NOW - H }], ["a", "b"], NOW), "Each night after 2 AM, not A");
  says(r.machineBackupSay(c, [{ host: "a", label: "A", error: "no room" }], ["a"], NOW), "Didn't work on A", true);
  says(r.notesSay({ enabled: true }, 5364, 943), "943 notes of 5,364 sessions");
  says(r.notesSay({ enabled: true }, 5364, 943, undefined, ["Office PC", "Attic PC"]), "Codex waits for your approval on Office PC and Attic PC", true);
  console.log("ok - copies: late only for a machine that is on");
}
{
  says(r.frontSay({ url: null, mode: "full", state: { connected: false } }), "Not set up");
  says(r.frontSay({ url: "x", mode: "off", state: { connected: false } }), "This machine stays off it");
  says(r.frontSay({ url: "x", mode: "view", state: { connected: true } }), "Connected, for looking only");
  says(r.frontSay({ url: "x", mode: "full", state: { connected: false } }), "Not connected", true);
  says(r.actionsSay(0, 12), "Every request is accounted for");
  says(r.actionsSay(1, 12), "1 request nobody says they sent", true);
  const n = (label, more = {}) => ({ label, online: true, mode: "lan", probe: { ok: true }, ...more });
  says(r.networkSay(true, [n("A"), n("B", { mode: "offlan" })]), "1 other machine on this network");
  says(r.networkSay(true, [n("A", { probe: { ok: false } })]), "A doesn't answer directly", true);
  says(r.networkSay(false, [n("A")]), "Other machines can't reach this one directly", true);
  says(r.limitsSay({ maxRunning: 2, timeoutMin: 90, commands: false }), "2 at once, 90 min each, no commands");
  says(r.peopleSay([]), "Only you");
  says(r.alertsSay(true, "missing"), "On, but not in place on this machine yet", true);
  says(r.bridgeSay({ settings: { enabled: true }, tasks: [{ status: "awaiting-approval" }] }, NOW), "1 task waiting for your yes", true);
  says(r.talosSay({ notify: true, digest: true, digestAt: "08:00" }, false), "Tells you what happens, a summary at 8:00 AM");
  console.log("ok - the ways in, the people, Talos");
}
{
  // every part of the page says how it stands, and every link into the page finds its part
  const braces = (src, at) => {
    for (let deep = 0, i = at; i < src.length; i++) if (src[i] === "{") deep++; else if (src[i] === "}" && !--deep) return src.slice(at, i + 1);
    return "";
  };
  const { panelId } = await import("../lib/settingsIndex.ts");
  const read = (f) => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
  // the whole opening tag: up to the ">" that isn't inside { }
  const tag = (src, at) => {
    let deep = 0, i = at;
    for (; i < src.length; i++) {
      if (src[i] === "{") deep++;
      else if (src[i] === "}") deep--;
      else if (src[i] === ">" && !deep) break;
    }
    return src.slice(at, i + 1);
  };
  const page = read("components/hub/FleetSection.tsx");
  const parts = page.slice(page.indexOf('<PartGroup title="How they are doing"')).split("\n}\n")[0];
  const used = [...new Set([...parts.matchAll(/<([A-Z]\w+(?:Panel|Limits))\b/g)].map((m) => m[1]))];
  assert.ok(used.length >= 20, `${used.length} parts`);
  const ids = new Set();
  for (const name of used) {
    const from = new RegExp(`import (?:${name}|\\{[^}]*\\b${name}\\b[^}]*\\}) from "\\./(\\w+)"`).exec(page);
    const src = read(from ? `components/hub/${from[1]}.tsx` : "components/hub/FleetSection.tsx");
    const own = src.slice(src.search(new RegExp(`function ${name}\\b`))).split("\n}\n")[0];
    const panels = [...own.matchAll(/<Panel\b/g)].map((m) => tag(own, m.index));
    const here = name === "SelfTestPanel" ? 2 : panels.length; // the rest stand on its own page (/selftest), which never folds
    assert.ok(panels.length, name);
    for (const p of panels.slice(0, here)) assert.match(p, /\bsays=/, `${name}: a part without a line of its own`);
    for (const p of panels) {
      const title = /title=("[^"]+")/.exec(p)?.[1] ?? braces(p, p.indexOf("title={") + 6);
      for (const t of title.matchAll(/"([^"]+)"|`([^`]+)`/g)) ids.add(panelId(t[1] ?? t[2]));
    }
  }
  const links = ["lib", "components", "components/hub"].flatMap((d) => fs.readdirSync(d).filter((f) => /\.tsx?$/.test(f)).flatMap((f) => [...read(`${d}/${f}`).matchAll(/\/fleet#([a-z0-9-]+)/g)].map((m) => [m[1], f])));
  assert.ok(links.length > 20);
  for (const [id, f] of links) assert.ok(ids.has(id), `${f} links to /fleet#${id}, which is no part of the page (${[...ids].join(", ")})`);
  console.log(`ok - ${used.length} parts each say how they stand, and ${links.length} links find theirs`);
}
