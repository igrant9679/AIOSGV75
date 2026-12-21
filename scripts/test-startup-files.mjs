import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/startupFilesRules.ts (rule 194). Run: node --experimental-strip-types scripts/test-startup-files.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { STARTUP_FILES, GIVE_UP_AFTER, missingFrom, restorePlan, trimRestores, startupVerdict, newsAfter } = await import(pathToFileURL(path.join(here, "..", "lib", "startupFilesRules.ts")).href);

// what git says is deleted: only startup files count, in the list's order, separators and quoting tolerated
assert.deepEqual(missingFrom("watchdog.ps1\nserver.cmd\nREADME.md\n"), ["server.cmd", "watchdog.ps1"]);
assert.deepEqual(missingFrom("scripts\\self-update.ps1\r\n"), ["scripts/self-update.ps1"]);
assert.deepEqual(missingFrom('"Server.CMD"\n'), ["server.cmd"], "Windows doesn't care about case");
assert.deepEqual(missingFrom(""), []);
assert.deepEqual(missingFrom("lib/x.ts\napp/page.tsx"), [], "other deleted files are not this check's business");
assert.ok(STARTUP_FILES.includes("server.cmd") && STARTUP_FILES.includes("watchdog.ps1"));
console.log("ok - the startup files git reports as deleted");

// putting back, and giving up on a file that keeps disappearing
const now = Date.parse("2026-12-21T17:00:00Z");
const h = 3600_000;
assert.deepEqual(restorePlan(["server.cmd"], [], now), { restore: ["server.cmd"], gaveUp: [] });
const twice = [{ file: "server.cmd", at: now - 2 * h, ok: true }, { file: "server.cmd", at: now - h, ok: true }];
assert.deepEqual(restorePlan(["server.cmd"], twice, now).restore, ["server.cmd"], "a third time is still tried");
const thrice = [...twice, { file: "server.cmd", at: now - 10 * 60_000, ok: true }];
assert.equal(thrice.length, GIVE_UP_AFTER);
assert.deepEqual(restorePlan(["server.cmd", "watchdog.ps1"], thrice, now), { restore: ["watchdog.ps1"], gaveUp: ["server.cmd"] });
const old = thrice.map((r) => ({ ...r, at: r.at - 30 * h }));
assert.deepEqual(restorePlan(["server.cmd"], old, now).restore, ["server.cmd"], "a day later it is tried again");
const failedTries = [1, 2, 3].map((i) => ({ file: "server.cmd", at: now - i * 60_000, ok: false, error: "x" }));
assert.deepEqual(restorePlan(["server.cmd"], failedTries, now).restore, ["server.cmd"], "only restores that worked count");
assert.equal(trimRestores(Array.from({ length: 80 }, (_, i) => ({ file: "f", at: now - i, ok: true })), now).length, 50);
assert.equal(trimRestores([{ file: "f", at: now - 8 * 24 * h, ok: true }], now).length, 0, "a week is kept");
console.log("ok - put back, but not forever");

// Health
const folder = "C:\\Daedalus";
assert.equal(startupVerdict(null, now, folder).level, "skip");
assert.equal(startupVerdict({ checkedAt: now, error: "not-git", restores: [] }, now, folder).level, "skip");
assert.equal(startupVerdict({ checkedAt: now, error: "fatal: bad index", restores: [] }, now, folder).level, "warn");
const fine = startupVerdict({ checkedAt: now, missing: [], restores: [] }, now, folder);
assert.equal(fine.level, "ok");
assert.match(fine.detail, new RegExp(`All ${STARTUP_FILES.length} files`));
const back = startupVerdict({ checkedAt: now, missing: [], restores: [{ file: "server.cmd", at: now - h, ok: true }, { file: "watchdog.ps1", at: now - h, ok: true }] }, now, folder);
assert.equal(back.level, "warn", "put back: said for a day");
assert.match(back.detail, /server\.cmd and watchdog\.ps1 went missing/);
assert.match(back.fix, /Protection history/);
assert.equal(startupVerdict({ checkedAt: now, missing: [], restores: [{ file: "server.cmd", at: now - 25 * h, ok: true }] }, now, folder).level, "ok", "and then not");
const gone = startupVerdict({ checkedAt: now, missing: ["server.cmd"], gaveUp: ["server.cmd"], restores: thrice }, now, folder);
assert.equal(gone.level, "fail", "missing = a failing check (Telegram alerts)");
assert.match(gone.detail, /keeps disappearing/);
assert.match(gone.fix, /git checkout -- server\.cmd/);
const cant = startupVerdict({ checkedAt: now, missing: ["server.cmd"], gaveUp: [], restores: [{ file: "server.cmd", at: now, ok: false, error: "Permission denied" }] }, now, folder);
assert.equal(cant.level, "fail");
assert.match(cant.detail, /couldn't put it back: Permission denied/);
console.log("ok - what Health says");

// what the owner is told, and only once for a lasting problem
const n1 = newsAfter("Legion7", ["server.cmd"], [], [], undefined);
assert.match(n1.text, /server\.cmd had gone missing from Daedalus on Legion7; it put it back from git/);
assert.equal(newsAfter("Legion7", [], [], [], undefined), null, "nothing happened");
const g1 = newsAfter("Legion7", [], [], ["server.cmd"], undefined);
assert.match(g1.text, /keeps disappearing/);
assert.equal(newsAfter("Legion7", [], [], ["server.cmd"], g1.key), null, "said once");
assert.ok(newsAfter("Legion7", ["server.cmd"], [], [], n1.key), "putting back again is news again");
console.log("ok - told once, not every 5 minutes");
console.log("all passed");
