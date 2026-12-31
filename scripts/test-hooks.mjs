#!/usr/bin/env node
// The session-alert hook in Claude Code's settings file (lib/hooks.ts): a file saved by Windows PowerShell starts with
// a byte-order mark, which made the hook read as "missing" for good on Legion7 (2026-12-22). Runs against a throwaway
// home folder: the real ~/.claude is never touched.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { registerHooks } from "node:module";
import path from "node:path";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) }); // as Next finds "./safeWrite"

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mc-hooks-"));
process.env.USERPROFILE = home;
process.env.HOME = home;
assert.equal(os.homedir(), home, "the test must run against the throwaway folder");
const claudeDir = path.join(home, ".claude");
const file = path.join(claudeDir, "settings.json");
const H = await import("../lib/hooks.ts");

let n = 0;
const test = async (name, fn) => {
  await fn();
  n++;
  console.log(`ok - ${name}`);
};
const read = () => fs.readFileSync(file, "utf8");
const ourCommands = (s, ev) => (s.hooks?.[ev] ?? []).flatMap((g) => g.hooks ?? []).filter((h) => String(h.command).includes("mc-hook.mjs"));
const EVENTS = ["Notification", "Stop", "SessionEnd", "PermissionRequest", "SessionStart"];

try {
  await test("no .claude folder: Claude Code isn't here", async () => {
    assert.equal((await H.hookStatus()).claude, "no-claude");
  });

  fs.mkdirSync(claudeDir);
  await test("no settings file: missing, and installing makes one with all five events", async () => {
    assert.equal((await H.hookStatus()).claude, "missing");
    assert.equal((await H.installHooks()).claude, "installed");
    const s = JSON.parse(read());
    for (const ev of EVENTS) assert.equal(ourCommands(s, ev).length, 1, ev);
  });

  await test("a file with a byte-order mark and four of the five events is outdated, not missing", async () => {
    const s = JSON.parse(read());
    delete s.hooks.SessionStart;
    s.theme = "dark";
    s.hooks.Stop.push({ hooks: [{ type: "command", command: "echo mine" }] });
    fs.writeFileSync(file, "\uFEFF" + JSON.stringify(s, null, 2) + "\r\n", "utf8");
    assert.equal((await H.hookStatus()).claude, "outdated");
  });

  await test("installing then adds SessionStart, keeps the owner's own keys and hooks, and drops the mark", async () => {
    assert.equal((await H.installHooks()).claude, "installed");
    const text = read();
    assert.notEqual(text.charCodeAt(0), 0xfeff);
    const s = JSON.parse(text);
    assert.equal(s.theme, "dark");
    for (const ev of EVENTS) assert.equal(ourCommands(s, ev).length, 1, ev);
    assert.ok(s.hooks.Stop.flatMap((g) => g.hooks).some((h) => h.command === "echo mine"));
  });

  await test("a file that isn't JSON is unreadable and is never changed", async () => {
    const broken = "\uFEFF{ // a comment\n  \"theme\": \"dark\",\n}\n";
    fs.writeFileSync(file, broken, "utf8");
    assert.equal((await H.hookStatus()).claude, "unreadable");
    assert.equal((await H.installHooks()).claude, "unreadable");
    assert.equal((await H.removeHooks()).claude, "unreadable");
    assert.equal(read(), broken);
  });

  await test("JSON that isn't an object (null, an array) is unreadable too", async () => {
    for (const body of ["null", "[]"]) {
      fs.writeFileSync(file, body, "utf8");
      assert.equal((await H.hookStatus()).claude, "unreadable", body);
      await H.installHooks();
      assert.equal(read(), body, body);
    }
  });

  await test("removing takes out only ours, from a file with a mark", async () => {
    fs.writeFileSync(file, "{}", "utf8");
    await H.installHooks();
    const s = JSON.parse(read());
    s.hooks.Stop.push({ hooks: [{ type: "command", command: "echo mine" }] });
    fs.writeFileSync(file, "\uFEFF" + JSON.stringify(s), "utf8");
    assert.equal((await H.removeHooks()).claude, "missing");
    const after = JSON.parse(read());
    assert.deepEqual(Object.keys(after.hooks), ["Stop"]);
    assert.equal(after.hooks.Stop[0].hooks[0].command, "echo mine");
  });
  await test("the tester asks nobody for permission; any other session's question still arrives (rule 308)", async () => {
    // the real hook with a stand-in for the way to Daedalus
    const ask = (env) =>
      spawnSync(process.execPath, ["--import", "data:text/javascript,globalThis.fetch=async(u)=>{console.log('asked '+u);return Response.json({})}", "scripts/mc-hook.mjs", "permission"], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "git status" } }), encoding: "utf8", env: { ...process.env, ...env } });
    assert.match(ask({ MC_NO_ASK: "" }).stdout, /asked .*\/api\/hub\/permissions/);
    const own = ask({ MC_NO_ASK: "1" });
    assert.deepEqual([own.status, own.stdout, own.stderr], [0, "", ""]);
    assert.match(fs.readFileSync("lib/tester.ts", "utf8"), /MC_NO_ASK: "1"/);
  });
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}

console.log(`\n${n} passed`);
