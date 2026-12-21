import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/modelMemoryRules.ts (rule 96). Run: node --experimental-strip-types scripts/test-model-memory.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { GUARD_AT, WARM_BELOW, parsePs, idleModels, pickUnload, warmPlan, isWarm, unloadText, slotsBusy, llamaUnloadDue, pickUnloadBeside, llamaActive, releasePlan } = await import(pathToFileURL(path.join(here, "..", "lib", "modelMemoryRules.ts")).href);

const ps = parsePs({
  models: [
    { name: "qwen4:latest", size: 37e9, expires_at: "2026-12-06T20:05:00Z" },
    { name: "nomic-embed-text:latest", size: 0.6e9, expires_at: "2026-12-06T20:01:00Z" },
    { name: "gpt-oss:20b", size: 14e9, expires_at: "2026-12-06T20:04:00Z" },
    { nope: 1 },
    null,
  ],
});
assert.equal(ps.length, 3);
assert.equal(ps[0].expiresAt, Date.parse("2026-12-06T20:05:00Z"));
assert.deepEqual(parsePs(null), []);
assert.deepEqual(parsePs({ models: "x" }), []);
console.log("ok - what Ollama says is loaded");

const last = { "qwen4:latest": Date.parse("2026-12-06T20:05:00Z"), "nomic-embed-text:latest": Date.parse("2026-12-06T20:01:00Z"), "gpt-oss:20b": Date.parse("2026-12-06T19:59:00Z") };
const idle = idleModels(ps, last);
assert.deepEqual(idle.map((m) => m.name), ["qwen4:latest", "nomic-embed-text:latest"], "gpt-oss was used since (its expiry moved)");
assert.deepEqual(idleModels(ps, {}).length, 0, "first sight: not idle yet");
console.log("ok - idle means nobody asked it anything since the last look");

assert.equal(pickUnload(GUARD_AT - 1, idle), null);
assert.equal(pickUnload(undefined, idle), null);
assert.equal(pickUnload(GUARD_AT, idle).name, "qwen4:latest");
assert.equal(pickUnload(99, idle.filter((m) => m.name.startsWith("nomic"))), null, "the small search model isn't worth it");
assert.equal(pickUnload(99, []), null, "a model in use is never unloaded");
console.log("ok - only the biggest idle model, only when memory is nearly full");

const now = Date.parse("2026-12-06T20:00:00Z");
const base = { warm: "qwen4", loaded: [], pressure: 60, backoffUntil: 0, now, busy: false };
assert.equal(warmPlan(base), "load");
assert.equal(warmPlan({ ...base, warm: null }), "none");
assert.equal(warmPlan({ ...base, pressure: WARM_BELOW }), "none", "memory too full to load it");
assert.equal(warmPlan({ ...base, pressure: undefined }), "none");
assert.equal(warmPlan({ ...base, backoffUntil: now + 1 }), "none", "backing off after the guard unloaded it");
assert.equal(warmPlan({ ...base, busy: true }), "none", "already loading");
assert.equal(warmPlan({ ...base, loaded: [{ name: "qwen4:latest", size: 37e9, expiresAt: now + 10 * 365 * 86400e3 }] }), "none", "kept: nothing to do");
assert.equal(warmPlan({ ...base, pressure: 95, loaded: [{ name: "qwen4:latest", size: 37e9, expiresAt: now + 4 * 60_000 }] }), "refresh", "someone's request set 5 minutes: put it back");
assert.equal(isWarm("qwen4:latest", "qwen4"), true);
assert.equal(isWarm("qwen4:35b", "qwen4"), false);
assert.equal(isWarm("x", null), false);
console.log("ok - the kept model loads only with room, and stays");

assert.equal(unloadText({ model: "qwen4:latest", gb: 37, pressure: 97, at: now - 5 * 60_000 }, now), "Unloaded qwen4:latest (37 GB, idle) 5 min ago when memory reached 97%.");
assert.match(unloadText({ model: "m", gb: 1, pressure: 93, at: now - 3 * 3600_000 }, now), /3 h ago/);

// rule 179: llama.cpp's router
assert.equal(slotsBusy([{ id: 0, n_ctx: 32768, is_processing: false }]), false);
assert.equal(slotsBusy([{ id: 0, is_processing: false }, { id: 1, is_processing: true }]), true);
assert.equal(slotsBusy({ error: { code: 400, message: "model is not loaded" } }), undefined);
assert.equal(slotsBusy([]), undefined);
assert.equal(slotsBusy([{ id: 0 }]), undefined);
const due = (o) => llamaUnloadDue({ pressure: GUARD_AT, status: "loaded", busy: false, idleBefore: true, ...o });
assert.equal(due({}), true);
assert.equal(due({ pressure: GUARD_AT - 1 }), false, "memory has room");
assert.equal(due({ pressure: undefined }), false, "unknown memory is not full");
assert.equal(due({ idleBefore: false }), false, "idle at one look only");
assert.equal(due({ busy: true }), false, "answering");
assert.equal(due({ busy: undefined }), false, "slots unreadable: left alone");
assert.equal(due({ status: "loading" }), false, "someone asked for it");
assert.equal(due({ status: "unloaded" }), false);
console.log("ok - llama.cpp's model is unloaded only when idle twice and memory is nearly full");

// rules 96 + 179: nothing big stays loaded beside llama.cpp's Qwen 4
const big = { name: "qwen4:latest", size: 37e9, expiresAt: 1 };
const small = { name: "nomic-embed-text:latest", size: 0.6e9, expiresAt: 1 };
assert.equal(pickUnloadBeside(true, [small, big])?.name, "qwen4:latest", "whatever memory says");
assert.equal(pickUnloadBeside(true, [small]), null, "the search model stays");
assert.equal(pickUnloadBeside(false, [small, big]), null);
assert.equal(llamaActive("loading") && llamaActive("loaded"), true);
assert.equal(llamaActive("unloaded") || llamaActive("sleeping") || llamaActive(undefined), false);
assert.equal(warmPlan({ warm: "qwen4", loaded: [], pressure: 20, backoffUntil: 0, now: 5, busy: false, llamaActive: true }), "none", "not loaded beside it");
assert.equal(warmPlan({ warm: "qwen4", loaded: [], pressure: 20, backoffUntil: 0, now: 5, busy: false, llamaActive: false }), "load");
console.log("ok - a big idle Ollama model goes while llama.cpp's Qwen 4 is loaded, and none is kept loaded beside it");

// rule 195: a model pinned here and no longer kept loaded is released until Ollama takes it
const q = { name: "qwen4:latest", size: 37e9, expiresAt: Date.parse("2318-01-01T00:00:00Z") };
assert.equal(releasePlan({ pinned: "qwen4", warm: null, loaded: [q], busy: false }), "release", "switched off, still pinned: release");
assert.equal(releasePlan({ pinned: "qwen4", warm: null, loaded: [q], busy: true }), "none", "one release (or the load) at a time");
assert.equal(releasePlan({ pinned: "qwen4", warm: "qwen4:latest", loaded: [q], busy: false }), "none", "switched on again: keep it");
assert.equal(releasePlan({ pinned: "qwen4", warm: "gpt-oss:20b", loaded: [q], busy: false }), "release", "another model kept instead");
assert.equal(releasePlan({ pinned: "qwen4", warm: null, loaded: [], busy: false }), "forget", "already gone");
assert.equal(releasePlan({ pinned: null, warm: null, loaded: [q], busy: false }), "none", "never pinned here: someone else's");
console.log("ok - a model this machine pinned is released once it isn't the one kept loaded");
console.log("all passed");
