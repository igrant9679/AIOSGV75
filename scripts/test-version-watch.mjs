import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/versionWatchRules.ts: what an open page says while its machine updates, and when it reloads (rule 90).
// Run: node --experimental-strip-types scripts/test-version-watch.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { versionSay, mayReload, inWords, midUpdateError, crashSay, staleFileError, SIGNED_OUT, UPDATE_FRESH_MS } = await import(pathToFileURL(path.join(here, "..", "lib", "versionWatchRules.ts")).href);

const T = 1_800_000_000_000;
const oldBuild = { commit: "aaaaaaa", builtAt: T - 9_000_000, startedAt: T - 8_000_000 };
const newBuild = { commit: "bbbbbbb", builtAt: T - 60_000, startedAt: T - 20_000 };
const first = { running: oldBuild, disk: { commit: "aaaaaaa", builtAt: oldBuild.builtAt }, update: { state: "done", step: "Back up on aaaaaaa", at: T - 8_000_000 } };

// an ordinary moment: nothing to say
assert.deepEqual(versionSay(first, first, 0, T), { kind: "none" });
assert.deepEqual(versionSay(null, first, 0, T), { kind: "none" }, "the first answer is only remembered");
console.log("ok - nothing is said when nothing is happening");

// the update script is at work
const building = { ...first, update: { state: "running", step: "Building bbbbbbb", at: T - 30_000 } };
const u = versionSay(first, building, 0, T);
assert.equal(u.kind, "updating");
assert.match(u.text, /^This machine is updating Daedalus \(Building bbbbbbb\)\./);
assert.match(u.text, /reloads by itself/);
// a report that says "running" from long ago is a script that died
assert.equal(versionSay(first, { ...first, update: { state: "running", step: "Building", at: T - UPDATE_FRESH_MS - 1 } }, 0, T).kind, "none");
console.log("ok - an update at work is said, a dead one is not");

// built, not restarted yet (also: a build by hand)
const built = { ...first, disk: { commit: "bbbbbbb", builtAt: newBuild.builtAt } };
assert.equal(versionSay(first, built, 0, T).kind, "pending");
// the same commit built again is still a different build on disk
assert.equal(versionSay(first, { ...first, disk: { commit: "aaaaaaa", builtAt: T - 5 } }, 0, T).kind, "pending");
// a build at work has removed the stamp on disk (measured during a real update: disk null)
const p2 = versionSay(first, { ...first, disk: null }, 0, T);
assert.equal(p2.kind, "pending");
assert.match(p2.text, /being built/);
assert.equal(versionSay(first, { running: oldBuild }, 0, T).kind, "none", "an answer without the field says nothing about the disk");
console.log("ok - a build waiting for its restart is said");

// the new version is up
const up = { running: newBuild, disk: { commit: "bbbbbbb", builtAt: newBuild.builtAt }, update: { state: "done", step: "Back up on bbbbbbb", at: T - 10_000 } };
const r = versionSay(first, up, 0, T);
assert.equal(r.kind, "reload");
assert.equal(r.key, `bbbbbbb:${newBuild.builtAt}`);
// a restart on the SAME build needs no reload: the pages are the same
assert.equal(versionSay(first, { ...first, running: { ...oldBuild, startedAt: T - 5_000 } }, 0, T).kind, "none");
// no start time = the stamp on disk standing in for the running build: it changes before the restart, so it proves nothing
assert.notEqual(versionSay({ running: { commit: "aaaaaaa", builtAt: 1 } }, { running: { commit: "bbbbbbb", builtAt: 2 } }, 0, T).kind, "reload");
assert.notEqual(versionSay(first, { running: { commit: "bbbbbbb", builtAt: 2 } }, 0, T).kind, "reload");
console.log("ok - reload only for a new process serving a different build");

// no answer
assert.equal(versionSay(first, null, 1, T).kind, "none", "one missed answer is a blip");
assert.equal(versionSay(first, null, 2, T).kind, "down");
assert.equal(versionSay(null, null, 5, T).kind, "down");
// in the middle of an update the first missed answer is the restart: keep saying so (and keep asking quickly)
assert.equal(versionSay(first, null, 1, T, "updating").kind, "restarting");
assert.equal(versionSay(first, null, 1, T, "pending").kind, "restarting");
assert.equal(versionSay(first, null, 9, T, "restarting").kind, "restarting");
assert.equal(versionSay(first, up, 0, T, "restarting").kind, "reload");
console.log("ok - a machine that stops answering is said after two misses, at once during an update");

// the web front: its own build of the pages, redeployed on every push; no update script, no build waiting on disk
const frontOld = { running: { ...oldBuild, startedAt: T - 3_600_000 }, disk: { ...oldBuild }, update: null };
const frontNew = { running: { ...newBuild, startedAt: T - 5_000 }, disk: { ...newBuild }, update: null };
assert.equal(versionSay(frontOld, frontOld, 0, T, "none", "front").kind, "none");
const fr = versionSay(frontOld, frontNew, 0, T, "none", "front");
assert.equal(fr.kind, "reload");
assert.match(fr.text, /web front/);
assert.doesNotMatch(fr.text, /this machine/, "the page is not at a machine");
assert.equal(mayReload(fr, { lastInputAt: 0, inField: false, reloadedFor: null, nowMs: T }), true);
// the host restarted the same deploy: the pages are the same
assert.equal(versionSay(frontOld, { ...frontOld, running: { ...oldBuild, startedAt: T - 5_000 } }, 0, T, "none", "front").kind, "none");
// a front built without git has no commit: the build time alone tells two deploys apart
const noGitA = { running: { commit: "", builtAt: 1000, startedAt: T - 9_000 } };
const noGitB = { running: { commit: "", builtAt: 2000, startedAt: T - 1_000 } };
assert.equal(versionSay(noGitA, noGitB, 0, T, "none", "front").kind, "reload");
// no answer: a phone loses its connection all the time, so it is said in those words and never as "restarting"
assert.equal(versionSay(frontOld, null, 1, T, "none", "front").kind, "none");
const fd = versionSay(frontOld, null, 2, T, "none", "front");
assert.equal(fd.kind, "down");
assert.match(fd.text, /connection/);
assert.equal(versionSay(frontOld, null, 1, T, "updating", "front").kind, "none", "the front never updates in place");
// a machine's report must not leak in: even if one came, the front says nothing about updates
assert.equal(versionSay(frontOld, { ...frontOld, update: { state: "running", step: "Building", at: T } }, 0, T, "none", "front").kind, "none");
console.log("ok - on the web front: reload after a redeploy, no talk of updates");

// a request that fails because the build replaced the code under the running server is said in plain words
assert.match(midUpdateError("Failed to load chunk server/chunks/[root-of-the-server]__0206wns._.js from module 379992"), /updating Daedalus/);
assert.match(midUpdateError("Invariant: The client reference manifest for route \"/fleet\" does not exist. This is a bug in Next.js."), /updating Daedalus/);
assert.match(midUpdateError("Cannot find module 'C:\\Users\\x\\mission-control\\.next\\server\\app\\api\\x\\route.js'"), /updating Daedalus/);
// a webpack build (rule 239) words it by the part's own name, from the runtime or from a page's file
assert.match(midUpdateError("Cannot find module './chunks/7691.0c1f9a2b.js'\nRequire stack:\n- C:\\Users\\x\\mission-control\\.next\\server\\webpack-runtime.js"), /updating Daedalus/);
assert.match(midUpdateError("Cannot find module '../../../chunks/48009.js'"), /updating Daedalus/);
assert.equal(midUpdateError("Cannot find module './chunkstore'"), null, "only the build's own parts");
assert.equal(midUpdateError("Off-LAN or no LAN address known"), null);
assert.equal(midUpdateError("Cannot find module 'sharp'"), null, "a missing package is a real fault, not an update");
assert.equal(midUpdateError(undefined), null);
assert.deepEqual(inWords({ error: "Cannot find module './chunks/7691.0c1f9a2b.js'\nRequire stack:\n- C:\\x\\.next\\server\\webpack-runtime.js", id: 1 }), { error: midUpdateError("Failed to load chunk x"), id: 1 });
assert.deepEqual([inWords(null), inWords({ error: "No room." }), inWords({ said: "Sent." })], [null, { error: "No room." }, { said: "Sent." }]);
console.log("ok - a request that fails mid-update says so");

// a page that crashed into its error screen
const crash = (o) => crashSay({ message: "x is not a function", first, now: first, misses: 0, nowMs: T, last: null, where: "machine", ...o });
assert.equal(staleFileError("ChunkLoadError: Loading chunk 4821 failed."), true);
assert.equal(staleFileError("Failed to load chunk /_next/static/chunks/0abc.js from module 12"), true);
assert.equal(staleFileError("Failed to fetch dynamically imported module: http://127.0.0.1:3000/_next/x.js"), true);
assert.equal(staleFileError("Cannot read properties of undefined (reading 'map')"), false);
// nothing changed under it: a fault of the page's own, shown as one
assert.equal(crash({}).kind, "stay");
// a new version is running: that is why, so load it
const cr = crash({ now: up });
assert.equal(cr.kind, "reload");
assert.equal(cr.key, `bbbbbbb:${newBuild.builtAt}`);
// the same build started again counts too: the page's connection to the old process is gone
assert.equal(crash({ now: { ...first, running: { ...oldBuild, startedAt: T - 5_000 } } }).kind, "reload");
// a file that is gone says so by itself, even before the watcher had learned the build (a crash in the first seconds)
assert.equal(crash({ message: "ChunkLoadError: Loading chunk 77 failed.", first: null }).kind, "reload");
assert.equal(crash({ first: null }).kind, "stay", "nothing known and an ordinary error: no reload on a guess");
// mid-update a reload would fail the same way: wait, and say why
const cw = crash({ now: { ...first, update: { state: "running", step: "Building bbbbbbb", at: T - 60_000 } } });
assert.equal(cw.kind, "wait");
assert.match(cw.text, /being updated/);
assert.equal(crash({ now: { ...first, disk: { commit: "bbbbbbb", builtAt: T - 1000 } } }).kind, "wait", "built, not restarted yet");
assert.equal(crash({ now: { ...first, disk: null } }).kind, "wait", "a build by hand");
assert.equal(crash({ now: { ...first, update: { state: "running", step: "x", at: T - UPDATE_FRESH_MS - 1 } } }).kind, "stay", "a dead update script is not an update");
// no answer: the first miss is said at once here, the page is already broken
assert.equal(crash({ now: null, misses: 0 }).kind, "stay");
assert.equal(crash({ now: null, misses: 1 }).kind, "wait");
// it was waiting and the wait is over: load the page, even when nothing else is known about why it broke
assert.equal(crash({ first: null, waited: true }).kind, "reload");
assert.equal(crash({ first: null, waited: true, now: null, misses: 3 }).kind, "wait");
// never a loop: one automatic reload per build per minute
assert.equal(crash({ first: null, waited: true, last: { key: `aaaaaaa:${oldBuild.builtAt}`, at: T - 5_000 } }).kind, "stay");
assert.equal(crash({ now: up, last: { key: cr.key, at: T - 5_000 } }).kind, "stay");
assert.equal(crash({ now: up, last: { key: cr.key, at: T - 61_000 } }).kind, "reload", "a later crash on the same build may reload again");
assert.equal(crash({ now: up, last: { key: "aaaaaaa:1", at: T - 5_000 } }).kind, "reload", "a different build is a different reason");
// the web front: no update talk, the same reload
assert.equal(crash({ where: "front", first: frontOld, now: frontNew }).kind, "reload");
assert.equal(crash({ where: "front", first: frontOld, now: { ...frontOld, update: { state: "running", step: "x", at: T } } }).kind, "stay");
assert.match(crash({ where: "front", now: null, misses: 2 }).text, /web front/);
console.log("ok - a crashed page reloads when Daedalus changed under it, waits mid-update, and never loops");

// reloading by itself
const quiet = { lastInputAt: 0, inField: false, reloadedFor: null, nowMs: T };
assert.equal(mayReload(r, quiet), true);
assert.equal(mayReload(r, { ...quiet, inField: true, lastInputAt: T - 60_000 }), false, "never under someone who is typing");
assert.equal(mayReload(r, { ...quiet, inField: true, lastInputAt: T - 11 * 60_000 }), true, "a field left with text in it long ago does not hold the page for ever");
assert.equal(mayReload(r, { ...quiet, reloadedFor: r.key }), false, "once for a build: never a loop");
assert.equal(mayReload(r, { ...quiet, unsaved: 1 }), false, "rule 319: never while words are still on their way");
assert.equal(mayReload(r, { ...quiet, unsaved: 0 }), true);
assert.equal(SIGNED_OUT.kind, "signedOut");
assert.equal(mayReload(SIGNED_OUT, quiet), false, "rule 258: a sign-in that ran out is said; the person presses Sign in");
assert.equal(mayReload(r, { ...quiet, reloadedFor: "aaaaaaa:1" }), true);
assert.equal(mayReload(u, quiet), false);
console.log("ok - a page reloads once, and not while someone types");
console.log("all passed");
