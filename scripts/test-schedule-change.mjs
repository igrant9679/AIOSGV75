import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Rule 359: a schedule is changed where it stands. First the rules (lib/scheduleChangeRules.ts), then the real list
// (lib/schedules.ts) in a folder of its own. Run: node scripts/test-schedule-change.mjs
const ME = fileURLToPath(import.meta.url);
const LIB = path.join(path.dirname(ME), "..", "lib");
if (!process.env.CHANGE_TEST_DIR) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-change-"));
  fs.mkdirSync(path.join(dir, "data"));
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", ME], { cwd: dir, stdio: "inherit", env: { ...process.env, TZ: "America/New_York", CHANGE_TEST_DIR: dir, VAULT_DIR: path.join(dir, "vault") } });
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(r.status ?? 1);
}
const stubs = {
  "./missions": "export const startMissionAwaited = async () => ({ status: 'done', results: [] });",
  "./telegram": "export const lastTelegramError = () => ''; export const sendTelegram = async () => true;",
  "./vault": "export const recentNotesDigest = async () => ''; export const todayStamp = () => '';",
};
registerHooks({
  resolve: (s, c, next) => (s in stubs ? { url: `stub:${s}`, shortCircuit: true } : next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)),
  load: (u, c, next) => (u.startsWith("stub:") ? { format: "module", source: stubs[u.slice(5)], shortCircuit: true } : next(u, c)),
});
const lib = (f) => import(new URL(`file:///${path.join(LIB, `${f}.ts`).replace(/\\/g, "/")}`).href);
const R = await lib("scheduleChangeRules");
const S = await lib("scheduleRules");
const at = (d, h, m = 0) => new Date(2027, 0, d, h, m).getTime(); // 1 January 2027 is a Friday

// ─── what may be changed, and that nothing is made to fit ───
const bad = (c) => R.cleanChange(c).error;
assert.deepEqual(R.cleanChange({ freq: "weekly", time: "07:30", weekday: 0, deliver: "telegram", prompt: "  Write it.  ", enabled: false }), { change: { freq: "weekly", time: "07:30", weekday: 0, deliver: "telegram", prompt: "Write it." } });
for (const c of [{}, null, "x", [], { title: "x" }]) assert.equal(bad(c), "Nothing to change was given.");
assert.match(bad({ freq: "monthly" }), /^How often/);
for (const time of ["7:30", "24:00", "07:60", "", 730]) assert.match(bad({ time }), /HH:MM/, String(time));
for (const weekday of [7, -1, 1.5, "1"]) assert.match(bad({ weekday }), /^The day/, String(weekday));
assert.match(bad({ deliver: "email" }), /telegram or to the vault/);
assert.match(bad({ prompt: "  " }), /what it should do/);
assert.match(bad({ prompt: "x".repeat(40_001) }), /^That is 40,001 characters; 40,000 is the most\.$/);

// ─── only what is different is sent ───
const was = { freq: "daily", time: "08:00", deliver: "telegram", prompt: "Write it." };
const ch = (o) => R.changed(was, { ...was, ...o });
assert.deepEqual(ch({}), {});
assert.deepEqual(ch({ prompt: " Write it. " }), {});
assert.deepEqual(ch({ prompt: " " }), {}, "an empty text changes nothing");
assert.deepEqual(ch({ time: "09:00" }), { time: "09:00" });
assert.deepEqual(ch({ freq: "hourly", time: "09:00" }), { freq: "hourly" }, "every hour has no time");
assert.deepEqual(ch({ weekday: 3 }), {}, "a day nobody asks for");
assert.deepEqual(ch({ freq: "weekly", weekday: 1 }), { freq: "weekly", weekday: 1 });
assert.deepEqual(R.changed({ ...was, freq: "weekly", weekday: 1 }, { ...was, freq: "weekly", weekday: 1, deliver: "vault" }), { deliver: "vault" });

// ─── in words ───
assert.deepEqual(
  [{ freq: "hourly", time: "00:00" }, was, { ...was, freq: "weekdays" }, { ...was, freq: "weekly", weekday: 0, time: "18:05" }, { ...was, freq: "weekly" }].map(R.whenWords),
  ["Every hour", "Every day at 8:00 AM", "Monday to Friday at 8:00 AM", "Every Sunday at 6:05 PM", "Every Monday at 8:00 AM"],
);
assert.deepEqual([at(1, 23, 59), at(2, 0, 5), at(4, 8, 30), at(8, 9), at(2, 9)].map((t) => R.nextWords(t, at(1, 10))), ["today at 11:59 PM", "tomorrow at 12:05 AM", "on Monday at 8:30 AM", "on Friday, Jan 8 at 9:00 AM", "tomorrow at 9:00 AM"]);
assert.equal(S.atWorkText({ running: { at: at(1, 10) } }, at(1, 10, 4)), "at work now, for 4 min");
assert.equal(S.atWorkText({ running: { at: at(1, 10) } }, at(1, 10)), "at work now, for 1 min");
assert.equal(S.atWorkText({}, at(1, 10)), null);

// ─── another machine is shown the whole text, and told when it isn't the whole ───
const shown = (prompt) => S.cleanRemoteSchedules({ schedules: [{ id: "a", prompt }] })[0];
assert.deepEqual([shown("x".repeat(9_000)).prompt.length, shown("x".repeat(9_000)).cut], [9_000, undefined]);
assert.deepEqual([shown("x".repeat(50_000)).prompt.length, shown("x".repeat(50_000)).cut], [40_000, true]);

// ─── the real list: what it was stays, and its next run is worked out again ───
const L = await lib("schedules");
const FILE = path.join(process.cwd(), "data", "schedules.json");
const one = { id: "sch-1", title: "Brief", prompt: "Write it.", strategy: "single", agentIds: ["claude"], freq: "daily", time: "08:00", deliver: "vault", enabled: true, createdAt: 1, lastRun: 5, lastStatus: "done", nextRun: 7 };
const put = (o = {}) => fs.writeFileSync(FILE, JSON.stringify([{ ...one, ...o }, { ...one, id: "sch-2", title: "Other" }]));
const get = () => JSON.parse(fs.readFileSync(FILE, "utf8"));
put();
const r = await L.changeSchedule("sch-1", { freq: "weekly", time: "18:30" });
let [s, other] = get();
assert.deepEqual([s.freq, s.time, s.weekday, s.lastRun, s.lastStatus, s.agentIds, s.title, s.enabled], ["weekly", "18:30", 1, 5, "done", ["claude"], "Brief", true]);
assert.equal(s.nextRun, r.nextRun);
assert.deepEqual([new Date(s.nextRun).getDay(), new Date(s.nextRun).getHours(), new Date(s.nextRun).getMinutes(), s.nextRun > Date.now()], [1, 18, 30, true]);
assert.deepEqual(other, { ...one, id: "sch-2", title: "Other" }, "no other one is touched");
// its text or its place alone: it comes when it was coming
put();
await L.changeSchedule("sch-1", { prompt: "Write it shorter.", deliver: "telegram" });
[s] = get();
assert.deepEqual([s.prompt, s.deliver, s.nextRun], ["Write it shorter.", "telegram", 7]);
// a run that still waits doesn't wait past the next one
put({ owed: { slot: 6, until: Date.now() + 40 * 86_400_000 } });
await L.changeSchedule("sch-1", { time: "09:00" });
[s] = get();
assert.deepEqual([s.owed.slot, s.owed.until === s.nextRun], [6, true]);
assert.equal(await L.changeSchedule("sch-9", { time: "09:00" }), null);
console.log("schedule change: ok");
