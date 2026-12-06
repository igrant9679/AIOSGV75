import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/sessionInbox.ts `drivenUnattended`: an unattended run asking about its own session is not an open
// window (rule 59). Run: node --experimental-strip-types scripts/test-session-inbox.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { drivenUnattended, LISTEN_MS } = await import(pathToFileURL(path.join(here, "..", "lib", "sessionInbox.ts")).href);
const now = 50_000_000;
const id = "383daba8-fbe7-44ec-a31b-ff81cc86bd4b";
const key = `claude:${id}`;
const job = (x) => ({ host: "RAIDER", mode: "new", status: "done", liveKey: key, resultKey: key, finishedAt: now - 7_000, ...x });
const is = (jobs, want, why) => assert.equal(drivenUnattended(id, jobs, "RAIDER", now), want, why);

is([job({ status: "running", finishedAt: undefined })], true, "running unattended right now");
is([job({})], true, "finished 7 seconds ago: its last asking still looks fresh (the bug of 2026-12-05)");
is([job({ finishedAt: now - LISTEN_MS - 11_000 })], false, "long enough ago that any fresh asking is a real window");
is([job({ mode: "reply", resultKey: undefined })], true, "a reply that continued the session unattended");
is([job({ live: true })], false, "a reply that was handed to a window is not an unattended run");
is([job({ host: "LEGION" })], false, "another machine's copy of the job says nothing about this machine");
is([job({ liveKey: "claude:other-session-0000", resultKey: "claude:other-session-0000" })], false, "another session");
is([job({ mode: "reply", liveKey: "claude:the-new-branch-0001", resultKey: "claude:the-new-branch-0001" })], false, "a branch of it runs under its own id: the original's window still listens");
is([job({ mode: "check" })], false, "only sessions");
is([job({ status: "queued", finishedAt: undefined })], false, "waiting in line is not running");
is([], false, "no jobs");
console.log("ok - an unattended run (or one that just ended) is not an open window");
console.log("all passed");
