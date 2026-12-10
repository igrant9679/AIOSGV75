import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/voiceRules.ts (rule 135). Run: node --experimental-strip-types scripts/test-voice.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { voiceExt, cleanMime, audioFrom, appendSpoken, VOICE_MAX_BYTES } = await import(pathToFileURL(path.join(here, "..", "lib", "voiceRules.ts")).href);

assert.equal(voiceExt("audio/webm;codecs=opus"), ".webm");
assert.equal(voiceExt("audio/mp4"), ".m4a", "iPhone Safari records mp4");
assert.equal(voiceExt("audio/ogg"), ".ogg");
assert.equal(voiceExt("audio/wav"), ".wav");
assert.equal(voiceExt(""), ".webm");
assert.equal(cleanMime("audio/webm;codecs=opus"), "audio/webm;codecs=opus");
assert.equal(cleanMime("AUDIO/MP4"), "audio/mp4");
assert.equal(cleanMime("text/html"), "audio/webm", "only audio types");
assert.equal(cleanMime("audio/webm\r\nX: y"), "audio/webm");
assert.equal(cleanMime(undefined), "audio/webm");
console.log("ok - recording types");

assert.equal(audioFrom(""), null);
assert.equal(audioFrom("<script>".repeat(30)), null);
assert.equal(audioFrom(Buffer.alloc(32).toString("base64")), null, "too small to be a recording");
assert.ok(audioFrom(Buffer.alloc(4096, 7).toString("base64"))?.length === 4096);
assert.equal(audioFrom("A".repeat(Math.ceil((VOICE_MAX_BYTES * 4) / 3) + 100)), null, "too big");
console.log("ok - recordings in a JSON body");

assert.equal(appendSpoken("", "  hello   world "), "hello world");
assert.equal(appendSpoken("Fix the", "login page"), "Fix the login page");
assert.equal(appendSpoken("Line one\n", "line two"), "Line one\nline two");
assert.equal(appendSpoken("keep", "   "), "keep");
console.log("ok - what goes into the text box");
console.log("all passed");
