import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/claudeLoadRules.ts (rule 98). Run: node --experimental-strip-types scripts/test-claude-load.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { claudeLimit, claudeLoad, idleOf, cleanIdle, isIdleSession, overloadItem, slowSpell, isClaudeDesktop } = await import(pathToFileURL(path.join(here, "..", "lib", "claudeLoadRules.ts")).href);

assert.equal(claudeLimit(16), 8);
assert.equal(claudeLimit(64), 32);
assert.equal(claudeLimit(6), 6);
assert.equal(claudeLimit(undefined), 8);
console.log("ok - half a process per GB, at least 6");

const now = Date.UTC(2026, 11, 6, 20, 0);
const h = 3_600_000;
const live = [
  { name: "Velocity audit", status: "idle", updatedAt: now - 30 * h },
  { name: "LevelUp seed", status: "idle", updatedAt: now - 5 * h },
  { name: "Working now", status: "busy", updatedAt: now - 5 * h },
  { name: "Asking you", status: "waiting for permission", updatedAt: now - 9 * h },
  { name: "Just used", status: "idle", updatedAt: now - 10 * 60_000 },
];
const ok = claudeLoad({ processes: 6, gb: 1.5, memTotalGb: 16, cpu: 100, pressure: 90, memWarn: 85, live, now });
assert.equal(ok.level, "ok", "within the limit, whatever the strain");
assert.match(ok.detail, /^6 Claude processes holding 1\.5 GB on 16 GB \(comfortable: up to 8\)\.$/);

const idris2 = claudeLoad({ processes: 18, gb: 4.5, memTotalGb: 16, cpu: 100, pressure: 78, memWarn: 85, live, now });
assert.equal(idris2.level, "warn");
assert.match(idris2.detail, /strained \(CPU 100%\)/);
assert.match(idris2.detail, /2 open sessions have been idle for over 2 hours: Velocity audit \(1 d\), LevelUp seed \(5 h\)\./, "oldest first; busy, waiting and recent ones aren't idle");
assert.match(idris2.fix, /Close the sessions you're done with/);

const calm = claudeLoad({ processes: 12, memTotalGb: 16, cpu: 20, pressure: 40, memWarn: 85, live: [], now });
assert.equal(calm.level, "info", "over the limit but not strained");
assert.doesNotMatch(calm.detail, /idle/);
assert.match(claudeLoad({ processes: 12, memTotalGb: 16, cpu: 20, pressure: 90, memWarn: 85, live: [], now }).detail, /memory 90%/);
const many = claudeLoad({ processes: 30, memTotalGb: 16, cpu: 95, memWarn: 85, live: Array.from({ length: 9 }, (_, i) => ({ status: "idle", updatedAt: now - (3 + i) * h })), now });
assert.match(many.detail, /9 open sessions .*an unnamed session .*, …\.$/);

// rule 118: idle sessions named by id, cleaned on arrival, and the Board item only when it helps
const withIds = live.map((s, i) => ({ ...s, id: `0000000${i}-aaaa-bbbb` }));
const idle = idleOf(withIds, now);
assert.deepEqual(idle.map((s) => s.name), ["Velocity audit", "LevelUp seed"], "oldest first, busy / waiting / recent left out");
assert.equal(idle[0].id, "00000000-aaaa-bbbb");
assert.equal(idleOf([{ name: "no id", status: "idle", updatedAt: 0 }], now).length, 0, "nothing to name it by");
assert.equal(isIdleSession({ status: "blocked", updatedAt: 0 }, now), false);
assert.equal(cleanIdle("x"), undefined);
assert.deepEqual(cleanIdle([{ id: "../../etc", since: 1 }, { id: "abcdefgh-1", since: 5, name: "  A" + String.fromCharCode(10) + " b " }, { id: "abcdefgh-2" }, null]), [{ id: "abcdefgh-1", name: "A b", since: 5 }]);
assert.equal(cleanIdle(Array.from({ length: 40 }, (_, i) => ({ id: `abcdefgh-${i}`, since: i }))).length, 12);
const o = overloadItem({ label: "Idris-2", processes: 16, gb: 4, memTotalGb: 16, cpu: 100, pressure: 70, memWarn: 85, idle, now });
assert.equal(o.title, "Idris-2 is slowed down by 16 Claude sessions");
assert.equal(o.button, "Close the 2 idle sessions");
assert.deepEqual(o.ids, idle.map((s) => s.id));
assert.match(o.detail, /conversations are kept/);
assert.equal(overloadItem({ label: "A", processes: 16, memTotalGb: 16, cpu: 30, pressure: 40, memWarn: 85, idle, now }), null, "over the limit but not strained: Health says so, the Board doesn't");
assert.equal(overloadItem({ label: "A", processes: 16, memTotalGb: 16, cpu: 100, memWarn: 85, idle: [], now }), null, "nothing idle to close");
assert.equal(overloadItem({ label: "A", processes: 5, memTotalGb: 16, cpu: 100, memWarn: 85, idle, now }), null, "within the limit");
assert.equal(overloadItem({ label: "A", processes: 16, memTotalGb: 16, cpu: 100, memWarn: 85, idle: [idle[0]], now }).button, "Close the idle session");

// one ring for each spell: a flicker goes on, hours of quiet end it
{
  const H = 3_600_000;
  let s = slowSpell(undefined, true, now);
  assert.deepEqual(s, { since: now, last: now });
  s = slowSpell(s, false, now + H);
  assert.deepEqual(s, { since: now, last: now }, "under the line for an hour: not over yet");
  s = slowSpell(s, true, now + 5 * H);
  assert.deepEqual(s, { since: now, last: now + 5 * H }, "the same spell");
  assert.equal(slowSpell(s, false, now + 11 * H), undefined, "six hours without");
  assert.deepEqual(slowSpell(s, true, now + 12 * H), { since: now + 12 * H, last: now + 12 * H }, "a new one: the phone rings again");
  assert.equal(slowSpell(undefined, false, now), undefined);
}

// the desktop app's own processes are not Claude Code sessions (the command lines Raider18 showed, 2026-12-08)
const BS = String.fromCharCode(92);
const store = ["C:", "Program Files", "WindowsApps", "Claude_18.35363.2.0_x64__pzs8sxrjxfjjc", "app", "Claude.exe"].join(BS);
assert.equal(isClaudeDesktop("Claude.exe", `"${store}" `), true, "the app itself");
assert.equal(isClaudeDesktop("Claude.exe", `"${store}" --type=renderer --user-data-dir=x`), true, "a renderer");
assert.equal(isClaudeDesktop("Claude.exe", ["C:", "Users", "me", "AppData", "Local", "AnthropicClaude", "app-1.2.3", "Claude.exe"].join(BS)), true, "the AnthropicClaude install");
const cli = ["C:", "Users", "me", "AppData", "Local", "Claude-Data", "claude_x", "claude-code", "2.1.335", "b4d8", "claude.exe"].join(BS);
assert.equal(isClaudeDesktop("claude.exe", `${cli} --output-format stream-json --verbose`), false, "the app starts Claude Code: that one is a session");
assert.equal(isClaudeDesktop("claude.exe", ["C:", "Users", "me", ".local", "bin", "claude.exe"].join(BS)), false, "a terminal session");
assert.equal(isClaudeDesktop("claude", "/Applications/Claude.app/Contents/MacOS/Claude"), true, "Mac");
assert.equal(isClaudeDesktop("claude", "/usr/local/bin/claude --resume x"), false);
assert.equal(isClaudeDesktop("Claude.exe", ""), true, "no command line: the file name's case");
assert.equal(isClaudeDesktop("claude.exe", ""), false);
assert.equal(isClaudeDesktop("node.exe", "x --type=y"), false, "not Claude at all");
console.log("all passed");
