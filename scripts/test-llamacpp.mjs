import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/llamaCppRules.ts (rule 179). Run: node --experimental-strip-types scripts/test-llamacpp.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const r = await import(pathToFileURL(path.join(here, "..", "lib", "llamaCppRules.ts")).href);
const ok = (name) => console.log(`ok - ${name}`);

// only Unsloth's Qwen 4 quantizations, by exact name
assert.equal(r.modelRef("UD-Q4_K_XL"), "unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_XL");
assert.equal(r.modelRef("ud-q4_k_xl"), null, "exact names only");
assert.equal(r.modelRef("Q4_K_M"), null, "not on Unsloth's list");
assert.equal(r.modelRef("UD-Q4_K_XL --models-dir C:\\"), null);
assert.equal(r.modelRef(undefined), null);
assert.equal(r.quantOf("unsloth/Qwen4-35B-A3B-GGUF:UD-IQ3_XXS"), "UD-IQ3_XXS");
assert.equal(r.quantOf("someone/Qwen4-35B-A3B-GGUF:UD-IQ3_XXS"), null, "another account's copy is not ours");
assert.equal(r.quantOf("unsloth/Qwen4-35B-A3B-GGUF:EVIL"), null);
assert.equal(r.QWEN4_QUANTS.length, 21);
ok("a request can only name one of Unsloth's quantizations");

// sizes per machine: the owner's 64 GB machines, WINAI5 (46 GB), WIN-AI3 (29 GB)
assert.equal(r.suggestQuant(64), "UD-Q4_K_XL");
assert.equal(r.suggestQuant(63), "UD-Q4_K_XL");
assert.equal(r.suggestQuant(46), "UD-IQ3_XXS");
assert.equal(r.suggestQuant(29), null, "too little RAM");
assert.equal(r.suggestQuant(undefined), null);
assert.ok(r.fitsRam("UD-Q4_K_XL", 64));
assert.ok(!r.fitsRam("UD-Q8_K_XL", 64), "62 GB on a 64 GB machine is not offered");
assert.ok(r.fitsRam("UD-IQ3_XXS", 46));
assert.ok(!r.fitsRam("UD-Q4_K_XL", 46));
assert.ok(!r.fitsRam("UD-IQ1_S", 29));
assert.equal(r.contextFor(64), 65536, "64k: Hermes refuses a model under 64,000");
assert.equal(r.contextFor(46), 65536);
assert.ok(r.contextFor(29) >= 64000, "never below Hermes's floor");
for (const q of r.QWEN4_QUANTS) if (r.suggestQuant(64) === q.quant || r.suggestQuant(46) === q.quant) assert.ok(r.fitsRam(q.quant, q.quant === "UD-Q4_K_XL" ? 64 : 46), "a suggestion always fits");
ok("each machine is offered a size that fits it");

// the preset: one section named after the model, the server's own flags
const ini = r.presetIni("unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_XL", 65536);
assert.match(ini, /^no-mmproj = true$/m);
assert.match(ini, /^flash-attn = on$/m);
assert.doesNotMatch(ini, /n-cpu-moe/, "no measured value: llama.cpp fits it");
assert.match(r.presetIni("unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_XL", 32768, 16), /^n-cpu-moe = 16$/m);
assert.throws(() => r.presetIni("unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_XL", 32768, 1.5));
assert.equal(r.cpuMoeFor(24), 16);
assert.equal(r.cpuMoeFor(23.9), 16);
assert.equal(r.cpuMoeFor(12), undefined);
assert.equal(r.cpuMoeFor(undefined), undefined);
assert.match(ini, /^\[unsloth\/Qwen4-35B-A3B-GGUF:UD-Q4_K_XL\]$/m);
assert.match(ini, /^c = 65536$/m);
assert.match(ini, /^jinja = true$/m);
assert.match(ini, /^np = 1$/m);
assert.match(ini, /^sleep-idle-seconds = 900$/m);
assert.match(ini, /^temp = 1\.0$/m);
assert.doesNotMatch(ini, /host|port|api-key/, "the router decides those");
assert.throws(() => r.presetIni("unsloth/Other-GGUF:Q4_K_M", 65536));
assert.throws(() => r.presetIni("unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_XL", 1024));
assert.throws(() => r.presetIni("unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_XL]\n[x", 65536));
ok("the preset gives the model its context, tool calls and idle unload");

// the router: local only, one model at a time, idle unload
const args = r.routerArgs("C:\\Users\\x\\mission-control\\data\\llamacpp-models.ini");
assert.deepEqual(args.slice(0, 2), ["--models-preset", "C:\\Users\\x\\mission-control\\data\\llamacpp-models.ini"]);
assert.equal(args[args.indexOf("--host") + 1], "127.0.0.1");
assert.equal(args[args.indexOf("--port") + 1], "9931");
assert.equal(args[args.indexOf("--models-max") + 1], "1");
assert.ok(!args.includes("-m") && !args.includes("-hf"), "a model on the command line would end router mode");
assert.ok(!r.routerArgs(null).includes("--models-preset"));
assert.equal(r.LLAMA_BASE_URL, "http://127.0.0.1:9931/v1");
ok("the router listens on this machine only and holds one model");

assert.equal(r.parseVersion("version: 13335 (fa8d2925)\nbuilt with MSVC"), "b13335");
assert.equal(r.parseVersion("version: 1.1.1-dev (build 13335, commit c873d177e)\nbuilt with Clang 22.1.8 for Windows x86_64"), "b13335");
assert.equal(r.parseVersion("version: 1.1.1-dev"), null);
assert.equal(r.parseVersion("nothing"), null);
ok("llama.cpp's build is read from its own --version");

// the name the router serves: b13335 lists a preset for ":UD-Q4_K_XL" as ":Q4_K_XL" (Raider18, 16 Dec)
{
  const R = "unsloth/Qwen4-35B-A3B-GGUF";
  assert.equal(r.servedId(`${R}:UD-Q4_K_XL`, [`${R}:Q4_K_XL`]), `${R}:Q4_K_XL`, "UD- dropped by the router");
  assert.equal(r.servedId(`${R}:UD-Q4_K_XL`, [`${R}:UD-Q4_K_XL`, `${R}:Q4_K_XL`]), `${R}:UD-Q4_K_XL`, "the exact name first");
  assert.equal(r.servedId(`${R}:UD-IQ3_XXS`, [`${R}:iq3_xxs`]), `${R}:iq3_xxs`, "case-insensitive");
  assert.equal(r.servedId(`${R}:UD-Q4_K_XL`, [`${R}:Q8_K_XL`, "other/x:Q4_K_XL"]), null, "never another size or repo");
  assert.equal(r.servedId(`${R}:UD-Q4_K_XL`, []), null);
  assert.equal(r.quantOf(`${R}:Q4_K_XL`), "UD-Q4_K_XL", "the served name still knows its size");
  assert.equal(r.quantOf(`${R}:Q9_K_XL`), null);
  ok("the router's own name for the model is found");
}

// the download stream
const ref = "unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_XL";
const files = new Map();
assert.equal(r.readSseLine(`data: {"model":"${ref}","event":"download_progress","data":{"https://a/1.gguf":{"done":10,"total":100},"https://a/2.gguf":{"done":5,"total":50}}}`, ref, files), "progress");
assert.equal(r.readSseLine(`data: {"model":"${ref}","event":"download_progress","data":{"https://a/1.gguf":{"done":40,"total":100}}}`, ref, files), "progress");
assert.deepEqual(r.sumFiles(files), { completed: 45, total: 150 }, "the newest figure per file, summed");
// the real shape from b13335 (Raider18, 16 Dec): the files sit under data.progress
const real = new Map();
assert.equal(r.readSseLine(`data: {"model":"${ref}","event":"download_progress","data":{"progress":{"https://hf/1-of-2.gguf":{"done":49442643,"total":24719106144},"https://hf/2-of-2.gguf":{"done":230690032,"total":11520258240}}}}`, ref, real), "progress");
assert.deepEqual(r.sumFiles(real), { completed: 280132675, total: 36239364384 }, "nested progress is read");
assert.equal(r.readSseLine(`data: {"model":"other","event":"download_finished"}`, ref, files), null, "another model's events are ignored");
assert.equal(r.readSseLine(`event: ping`, ref, files), null);
assert.equal(r.readSseLine(`data: not json`, ref, files), null);
assert.equal(r.readSseLine(`data: {"model":"${ref}","event":"download_finished"}`, ref, files), "finished");
assert.equal(r.readSseLine(`data: {"model":"${ref}","event":"download_failed","data":{"stopped":true}}`, ref, files), "failed");
ok("download progress is read from the router's own stream");

assert.match(r.testSummary({ seconds: 74.4, tokensPerSecond: 31.27, promptPerSecond: 412, toolCall: true, text: "" }), /74 s \(31\.3 tokens a second, read the prompt at 412 tokens a second\)\. It made the tool call/);
assert.match(r.testSummary({ seconds: 3, toolCall: false, text: "It is sunny." }), /did NOT make the tool call.*"It is sunny\."/);
ok("the test says speed and whether agents can use it");

// rule 196: a router switched on but stopped is started again, carefully
{
  const now = 10_000_000_000;
  const base = { enabled: true, hasModel: true, installed: true, up: false, pulling: false, now };
  const st = (o = {}) => r.cleanKeep({ restarts: [], ...o });
  assert.equal(r.keepPlan({ ...base, up: true, state: st() }), "none", "answering: nothing to do");
  assert.equal(r.keepPlan({ ...base, enabled: false, state: st({ downSince: now - 600_000 }) }), "none", "switched off: never started");
  assert.equal(r.keepPlan({ ...base, hasModel: false, state: st({ downSince: now - 600_000 }) }), "none");
  assert.equal(r.keepPlan({ ...base, installed: false, state: st({ downSince: now - 600_000 }) }), "none", "no llama-server.exe: nothing to start");
  assert.equal(r.keepPlan({ ...base, state: st() }), "wait", "first look closed: look again");
  assert.equal(r.keepPlan({ ...base, state: st({ downSince: now - 30_000 }) }), "wait", "not long enough");
  assert.equal(r.keepPlan({ ...base, state: st({ downSince: now - 120_000 }) }), "start", "closed on two looks: start it");
  assert.equal(r.keepPlan({ ...base, pulling: true, state: st({ downSince: now - 600_000 }) }), "wait", "a download starts it itself");
  assert.equal(r.keepPlan({ ...base, state: st({ downSince: now - 600_000, hold: now + 60_000 }) }), "wait", "stopped on purpose");
  assert.equal(r.keepPlan({ ...base, state: st({ downSince: now - 600_000, hold: now - 1 }) }), "start", "a hold that ran out (a flow that never started it again)");
  const three = [now - 50 * 60_000, now - 30 * 60_000, now - 5 * 60_000].map((at) => ({ at, ok: true }));
  assert.equal(r.keepPlan({ ...base, state: st({ downSince: now - 600_000, restarts: three }) }), "gave-up", "three starts within the hour");
  const older = [now - 70 * 60_000, now - 30 * 60_000, now - 5 * 60_000].map((at) => ({ at, ok: true }));
  assert.equal(r.keepPlan({ ...base, state: st({ downSince: now - 600_000, restarts: older }) }), "start", "only the last hour counts");
  ok("llama.cpp's router is started again only when it really stopped, and not forever");

  const dirty = r.cleanKeep({ downSince: "x", hold: -5, gaveUp: now, restarts: [{ at: now, ok: true, error: "e".repeat(900) }, { at: "bad" }, null, { at: now - 1, ok: "yes" }] });
  assert.equal(dirty.downSince, undefined);
  assert.equal(dirty.hold, undefined);
  assert.equal(dirty.gaveUp, now);
  assert.equal(dirty.restarts.length, 2);
  assert.equal(dirty.restarts[0].error.length, 300);
  assert.equal(dirty.restarts[1].ok, false, "only a real true is ok");
  assert.deepEqual(r.cleanKeep(null), { restarts: [] });
  const many = Array.from({ length: 80 }, (_, i) => ({ at: now - i * 60_000, ok: true }));
  assert.equal(r.trimKeep(many, now).length, 50);
  assert.equal(r.trimKeep([{ at: now - 8 * 24 * 3600_000, ok: true }], now).length, 0, "a week is kept");
  ok("its record is cleaned and kept small");

  assert.equal(r.keepNote(st(), now, true), null, "nothing happened: nothing said");
  assert.match(r.keepNote(st({ restarts: [{ at: now - 3600_000, ok: true }] }), now, true), /stopped by itself once in the last day and Daedalus started it again/);
  assert.match(r.keepNote(st({ restarts: [{ at: now - 7200_000, ok: true }, { at: now - 3600_000, ok: false, error: "no answer on port 9931" }] }), now, false), /2 times in the last day.*1 of those starts failed: no answer on port 9931/);
  assert.match(r.keepNote(st({ gaveUp: now - 60_000, restarts: three }), now, false), /stopped 3 times within an hour.*stopped starting it/);
  assert.match(r.keepNote(st({ gaveUp: now - 60_000, restarts: three }), now, true), /started it again/, "running again: the give-up is history");
  assert.equal(r.keepNote(st({ restarts: [{ at: now - 2 * 24 * 3600_000, ok: true }] }), now, true), null, "older than a day: not said");
  ok("Health says what the safeguard did");
}
