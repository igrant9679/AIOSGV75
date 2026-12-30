import assert from "node:assert/strict";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests the pure parts of Talos control (rule 47): what counts as yes, quiet hours, which events are sent,
// the morning digest, and the Telegram failover decision. Run: node scripts/test-talos.mjs
// lib/fleetSnapshot.ts imports its pure helpers without an extension (as the app's compiler wants), which plain Node
// can't resolve: try the same name with ".ts" (this test only; the app is untouched).
register("data:text/javascript," + encodeURIComponent('export async function resolve(s, c, next) { try { return await next(s, c); } catch (e) { if (s.startsWith(".") && !/\\.[a-z]+$/.test(s)) return next(s + ".ts", c); throw e; } }'));
const here = path.dirname(fileURLToPath(import.meta.url));
const imp = (f) => import(pathToFileURL(path.join(here, "..", "lib", f)).href);
const T = await imp("talos.ts");
const N = await imp("talosNotify.ts");
const F = await imp("telegramFailover.ts");

let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};

t("only a plain yes runs a card; anything else cancels", () => {
  for (const y of ["yes", "Yes", "YES!", "y", "ok", "go ahead", "do it", "confirm", "approved", "👍", "yes please"]) assert.ok(T.isYes(y), y);
  for (const no of ["no", "yes but not on Legion7", "wait", "", "maybe", "yes, and also delete everything", "not yes"]) assert.ok(!T.isYes(no), no);
});

t("quiet hours, including ones that wrap past midnight", () => {
  const at = (h, m = 0) => new Date(2026, 10, 28, h, m);
  assert.ok(N.inQuiet(at(23), "22:00", "07:00"));
  assert.ok(N.inQuiet(at(3), "22:00", "07:00"));
  assert.ok(!N.inQuiet(at(7), "22:00", "07:00"));
  assert.ok(!N.inQuiet(at(12), "22:00", "07:00"));
  assert.ok(N.inQuiet(at(13, 30), "13:00", "14:00"));
  assert.ok(!N.inQuiet(at(9), "08:00", "08:00")); // same start and end = no quiet hours
});

const snap = {
  machines: [
    { host: "L", label: "Legion7", online: true, lastSeenMinutesAgo: 0, subscriptions: [{ tool: "claude", status: "limited", resetsAt: "2026-11-28T18:00:00Z" }] },
    { host: "W", label: "WINAI5", online: false, lastSeenMinutesAgo: 25, subscriptions: [] },
    { host: "S", label: "Sabine-1", online: false, lastSeenMinutesAgo: 4, subscriptions: [] },
  ],
  work: [{ heldBy: "Raider18", open: 153, byWho: { you: 42, nobody: 79, "WINAI5 · Claude Code": 13 }, byStatus: { review: 1, doing: 2 }, review: [{ id: "r1", title: "Fix tests", who: "Raider18 · Claude Code", repo: "x/y" }], levelupWaitingApproval: [{ id: "lu-4", title: "Draft posts", who: "Raider18 · Claude Code" }] }],
  jobs: { failedLast24h: [{ id: "j1", mode: "new", machine: "Raider18", error: "timed out" }] },
  permissionPrompts: [{ id: "p1", host: "R", machine: "Raider18", tool: "claude", what: "Bash: npm test", project: "usip" }],
  approvals: [{ id: "a1" }],
  runs: [{ title: "Site audit", status: "running", done: 2, tasks: 5 }],
  schedules: [{ title: "LSI Monday Status", enabled: true, lastStatus: "failed: timed out" }],
  github: { waiting: 9 },
};

t("events: one per thing, with stable keys; recent offline blips and switched-off kinds left out", () => {
  const s = { events: { results: true, failures: true, permissions: true, levelup: true, offline: true, limits: true } };
  const ev = N.eventsFrom(snap, s, Date.parse("2026-11-28T12:00:00Z"));
  const keys = ev.map((e) => e.key.split(":")[0]);
  assert.deepEqual(keys.sort(), ["fail", "limit", "lu", "off", "perm", "review"]);
  const lagged = { machines: [
    { host: "I", label: "Idris-2", online: true, oneDriveNotSyncing: true, lastSeenMinutesAgo: 0, syncLagMinutes: 7 },
    { host: "A", label: "Area51", online: true, oneDriveNotSyncing: true, lastSeenMinutesAgo: 0, syncLagMinutes: 45 },
  ] };
  const sync = N.eventsFrom(lagged, s).filter((e) => e.key.startsWith("sync:")); // rule 189: a 7-minute lag is not news; 45 minutes is, with the real time
  assert.equal(sync.length, 1);
  assert.ok(sync[0].text.includes("Area51") && sync[0].text.includes("45 minutes"));
  // rule 237: while self-healing looks after OneDrive, only what it couldn't touch, and never what it told already
  const late = (min, healing) => N.eventsFrom({ machines: [{ host: "A", label: "Area51", online: true, oneDriveNotSyncing: true, lastSeenMinutesAgo: 0, syncLagMinutes: min }] }, s, undefined, healing).length;
  assert.deepEqual([late(45, { on: true, told: [] }), late(130, { on: true, told: [] }), late(130, { on: true, told: ["A"] }), late(45, { on: false, told: ["A"] })], [0, 1, 0, 1]);
  assert.ok(ev.find((e) => e.key.startsWith("off:")).text.includes("WINAI5")); // Sabine-1 (4 min) is not yet "offline"
  assert.deepEqual(N.eventsFrom(snap, s).map((e) => e.key), N.eventsFrom(snap, s).map((e) => e.key)); // stable
  const few = N.eventsFrom(snap, { events: { ...s.events, results: false, limits: false } }).map((e) => e.key.split(":")[0]);
  assert.ok(!few.includes("review") && !few.includes("limit"));
});

t("rule 280: the time a machine was off is not time without sync", () => {
  const s = { events: { offline: true } };
  const t0 = Date.parse("2026-12-30T15:30:00Z"), M = 60_000;
  const heal = { on: true, told: [] };
  let late = {};
  // looks at one machine that is on with an old file: what is said, at that moment
  const look = (min, lag, over = {}) => {
    const r = N.lateSeen([{ host: "S", label: "Laptop", online: true, oneDriveNotSyncing: true, syncLagMinutes: lag, ...over }], late, t0 + min * M);
    late = r.late;
    return N.eventsFrom({ machines: r.machines }, s, t0 + min * M, heal).map((e) => e.text);
  };
  assert.deepEqual(look(0, 5616), [], "switched on a moment ago, after four days");
  for (let m = 2; m < 120; m += 2) assert.deepEqual(look(m, 5616 + m), [], `${m} minutes on`);
  assert.match(look(120, 5736)[0], /hasn't synced for 120 minutes/, "two hours on and still late: that is news, with the time it was on");
  assert.deepEqual(look(122, undefined, { oneDriveNotSyncing: undefined }), []);
  assert.deepEqual(late, {}, "it caught up");
  assert.deepEqual(look(124, 5740), [], "late again: counted anew");
  assert.deepEqual(look(300, 5916), [], "nobody looked for hours (this machine was off itself): counted anew");
  // one that was here all along: the file's own time stands
  late = { S: { since: t0 - 600 * M, at: t0 - 2 * M } };
  assert.match(look(0, 130)[0], /for 130 minutes/);
  const plain = [{ host: "A", online: true }, { host: "B", online: false, syncLagMinutes: 3 }];
  assert.deepEqual(N.lateSeen(plain, {}, t0), { late: {}, machines: plain });
});

t("failover: takes over only after the primary is quiet long enough, hands back as soon as it returns", () => {
  const base = { enabled: true, active: false, primaryAgeMin: 3, minutes: 10, isPrimary: false };
  assert.equal(F.failoverDecision(base), "none");
  assert.equal(F.failoverDecision({ ...base, primaryAgeMin: 12 }), "start");
  assert.equal(F.failoverDecision({ ...base, active: true, primaryAgeMin: 12 }), "none");
  assert.equal(F.failoverDecision({ ...base, active: true, primaryAgeMin: 1 }), "stop");
  assert.equal(F.failoverDecision({ ...base, primaryAgeMin: null }), "none");
  assert.equal(F.failoverDecision({ ...base, enabled: false, primaryAgeMin: 60 }), "none");
  assert.equal(F.failoverDecision({ ...base, enabled: false, active: true }), "stop");
  assert.equal(F.failoverDecision({ ...base, isPrimary: true, primaryAgeMin: 60 }), "none"); // never on the primary itself
  const now = 1_000_000_000;
  assert.equal(F.primaryAgeMinutes({ ts: now - 20 * 60000, now }), 20);
  assert.equal(F.primaryAgeMinutes({ online: true, ts: now - 20 * 60000, now }), 0); // answering on the LAN: alive
  assert.equal(F.primaryAgeMinutes({ ts: now - 20 * 60000, selfSyncStalled: true, now }), null); // my OneDrive stopped: unknown
  assert.equal(F.primaryAgeMinutes({ online: true, selfSyncStalled: true, now }), 0);
  assert.equal(F.primaryAgeMinutes({ now }), null);
});

const S = await imp("fleetSnapshot.ts");
t("Work kept on several machines is one picture, not three", () => {
  const a = { heldBy: "Raider18", open: 153, byWho: { you: 42 }, byStatus: { review: 1 }, review: [{ id: "t1", title: "x" }], yours: [{ id: "y1" }, { id: "y2" }] };
  const b = { heldBy: "Idris-2-16gb", open: 154, byWho: { you: 43 }, byStatus: { review: 0 }, review: [], yours: [{ id: "y1" }, { id: "y3" }] };
  const m = S.mergeWork([a, b]);
  assert.equal(m.length, 1);
  assert.equal(m[0].open, 154);
  assert.equal(m[0].countsFrom, "Idris-2-16gb");
  assert.deepEqual(m[0].yours.map((x) => x.id), ["y1", "y2", "y3"]);
  assert.equal(m[0].review.length, 1);
  assert.match(m[0].note, /2 machines/);
  assert.equal(S.mergeWork([a]).length, 1);
});

t("rule 176: the morning digest is due on the LOCAL day, once, after its time", () => {
  const at = (h, m = 0, day = 16) => new Date(2026, 11, day, h, m);
  const base = { digestAt: "08:00", quiet: false, machines: 5 };
  assert.equal(N.localDay(at(19, 30, 15)), "2026-12-15"); // 19:30 local is the 15th, whatever UTC says
  assert.equal(N.digestDue({ ...base, now: at(7, 59) }), false);
  assert.equal(N.digestDue({ ...base, now: at(8, 0) }), true);
  assert.equal(N.digestDue({ ...base, now: at(8, 0), lastDigest: "2026-12-16" }), false);
  assert.equal(N.digestDue({ ...base, now: at(19, 1, 15), lastDigest: "2026-12-15" }), false); // no second one in the evening
  assert.equal(N.digestDue({ ...base, now: at(9, 0), quiet: true }), false);
});

t("rule 176: a digest from a snapshot that read no machines is never sent", () => {
  assert.equal(N.digestDue({ now: new Date(2026, 11, 16, 9), digestAt: "08:00", quiet: false, machines: 0 }), false);
});

t("rule 176: a refused digest waits 30 minutes, and stops after 4 tries that day", () => {
  const now = new Date(2026, 11, 16, 12, 0);
  const o = { now, digestAt: "08:00", quiet: false, machines: 5 };
  const day = "2026-12-16";
  assert.equal(N.digestDue({ ...o, tries: { day, n: 1, at: now.getTime() - 10 * 60_000 } }), false);
  assert.equal(N.digestDue({ ...o, tries: { day, n: 1, at: now.getTime() - 31 * 60_000 } }), true);
  assert.equal(N.digestDue({ ...o, tries: { day, n: N.DIGEST_TRIES, at: now.getTime() - 5 * 3600e3 } }), false);
  assert.equal(N.digestDue({ ...o, tries: { day: "2026-12-15", n: 9, at: 0 } }), true); // yesterday's refusals don't count
});

t("rule 176: an old UTC-dated state stands for the local day of that UTC midnight", () => {
  const want = N.localDay(new Date(Date.parse("2026-12-16T00:00:00Z")));
  assert.equal(N.migratedDay("2026-12-16"), want);
  assert.equal(N.migratedDay(undefined), undefined);
  assert.equal(N.migratedDay("nonsense"), undefined);
  // the fleet is on Eastern time: the 7 pm send of the 15th is the 15th's digest, so the 16th's morning one still goes
  if (new Date(2026, 11, 16).getTimezoneOffset() > 0) assert.equal(N.migratedDay("2026-12-16"), "2026-12-15");
});

console.log(`\n${n} tests passed`);
