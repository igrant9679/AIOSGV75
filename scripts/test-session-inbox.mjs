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

// rule 242: a one-tap answer left for a window is handed over only while its question is still the last thing said
import fs from "node:fs";
import os from "node:os";
import { registerHooks } from "node:module";
// only the pure rules: the job store (sessionActions) isn't loaded here, and claim() goes on without it
registerHooks({ resolve: (s, c, next) => next(s === "./liveReplyRules" ? `${s}.ts` : s, c) });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mc-inbox-"));
const was = { cwd: process.cwd(), up: process.env.USERPROFILE, home: process.env.HOME };
try {
  process.env.USERPROFILE = process.env.HOME = tmp;
  process.chdir(tmp);
  const inbox = await import(`${pathToFileURL(path.join(here, "..", "lib", "sessionInbox.ts")).href}?late`);
  const file = path.join(tmp, ".claude", "projects", "C--work", `${id}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const asked = Date.now() - 60_000;
  const say = (type, at, text = "x") => fs.appendFileSync(file, `${JSON.stringify({ type, timestamp: new Date(at).toISOString(), message: { content: [{ type: "text", text }] } })}\n`);
  say("user", asked - 30_000);
  say("assistant", asked - 500, "Shall I commit it?");
  assert.equal(await inbox.sessionMovedOn(id, asked), false);
  await inbox.enqueue(id, "Yes", "sj-1", asked);
  assert.deepEqual((await inbox.claim(id)).map((m) => m.text), ["Yes"], "still its last word: handed over");
  await inbox.enqueue(id, "Yes", "sj-2", asked);
  await inbox.enqueue(id, "And rename the file", "sj-3");
  say("user", asked + 20_000, "yes, commit it");
  say("assistant", asked + 40_000, `Committed. ${"a picture ".repeat(60_000)}`); // longer than the first read
  assert.equal(await inbox.sessionMovedOn(id, asked), true, "answered in its window, behind a very long line");
  assert.deepEqual((await inbox.claim(id)).map((m) => m.text), ["And rename the file"], "the late answer is dropped, an ordinary message is not");
  assert.equal(await inbox.sessionMovedOn(id, asked + 50_000), false, "a question asked after that");
  assert.equal(await inbox.sessionMovedOn("no-such-session-1234", asked), false, "not found: delivered as before");
} finally {
  process.chdir(was.cwd);
  if (was.up !== undefined) process.env.USERPROFILE = was.up;
  if (was.home !== undefined) process.env.HOME = was.home;
  else delete process.env.HOME;
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log("ok - an answer that came too late is not handed to the window");
console.log("all passed");
