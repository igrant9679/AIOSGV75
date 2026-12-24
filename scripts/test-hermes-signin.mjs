import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/hermesSignInRules.ts: a Hermes Bot's Google AI Ultra sign-in (7 days) read from Hermes's own report.
// Run: node --experimental-strip-types scripts/test-hermes-signin.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const r = await import(pathToFileURL(path.join(here, "..", "lib", "hermesSignInRules.ts")).href);
const H = 3_600_000;
const T0 = 1_800_000_000_000;

// 1. Hermes's report, as the Google plugin prints it (the account line is never kept)
const signed = (timing, marker = " [active]") => `google-ai-ultra: signed in (Google AI Ultra plan)\n  - someone@example.com (sub: 123, storage: keychain${timing})${marker}\n`;
assert.deepEqual(r.parseUltraStatus(signed(", re-sign in ~6d")), { state: "ok", hoursLeft: 144 });
assert.deepEqual(r.parseUltraStatus(signed(", re-sign in ~2d")), { state: "ok", hoursLeft: 48 });
assert.deepEqual(r.parseUltraStatus(signed(", re-sign in ~1d")), { state: "soon", hoursLeft: 24 });
assert.deepEqual(r.parseUltraStatus(signed(", re-sign in ~5h")), { state: "soon", hoursLeft: 5 });
assert.deepEqual(r.parseUltraStatus(signed(", expired", " [expired]")), { state: "expired", hoursLeft: 0 });
assert.deepEqual(r.parseUltraStatus(signed("")), { state: "ok" });
assert.deepEqual(r.parseUltraStatus("google-ai-ultra: session expired (Google sign-in grants expire after 7 days). Run `hermes auth add google-ai-ultra` to sign in again."), { state: "expired", hoursLeft: 0 });
assert.deepEqual(r.parseUltraStatus("google-ai-ultra: session expired for someone@example.com (Google sign-in grants expire after 7 days)."), { state: "expired", hoursLeft: 0 });
assert.deepEqual(r.parseUltraStatus("google-ai-ultra: logged out\n"), { state: "out" });
assert.deepEqual(r.parseUltraStatus("google-ai-ultra: legacy pilot session detected (missing device DPoP key)."), { state: "out" });
// signed in, inherited from the default profile
assert.equal(r.parseUltraStatus("google-ai-ultra: signed in (Google AI Ultra plan, inherited from default profile)\n  - a@b.c (sub: 1, storage: file, re-sign in ~3d) [active]").state, "ok");
// two accounts: the active one counts, not the one with more time
assert.deepEqual(r.parseUltraStatus("google-ai-ultra: signed in (Google AI Ultra plan)\n  - a (sub: 1, storage: file, re-sign in ~6d)\n  - b (sub: 2, storage: file, re-sign in ~9h) [active]"), { state: "soon", hoursLeft: 9 });
// no [active] marker: the longest
assert.deepEqual(r.parseUltraStatus("google-ai-ultra: signed in (Google AI Ultra plan)\n  - a (sub: 1, storage: file, re-sign in ~1d)\n  - b (sub: 2, storage: file, re-sign in ~4d)"), { state: "ok", hoursLeft: 96 });
// anything else (Hermes busy, an error, an older Hermes without the provider) is unknown, never ok
for (const t of ["", "Error: unknown provider google-ai-ultra", "Traceback (most recent call last):"]) assert.equal(r.parseUltraStatus(t).state, "unknown");

// 2. the state counts down between checks
const rec = { state: "ok", hoursLeft: 72, at: T0 };
assert.equal(r.currentState(rec, T0), "ok");
assert.equal(r.currentState(rec, T0 + 23 * H), "ok");
assert.equal(r.currentState(rec, T0 + 25 * H), "soon");
assert.equal(r.currentState(rec, T0 + 200 * H), "soon"); // only Hermes says "expired"
assert.equal(r.currentState({ state: "expired", at: T0 }, T0), "expired");
assert.equal(r.currentState(undefined, T0), "unknown");
assert.equal(r.leftText(rec, T0), "at least 3 days");
assert.equal(r.leftText(rec, T0 + 50 * H), "about 22 hours");
assert.equal(r.leftText({ state: "soon", hoursLeft: 1, at: T0 }, T0 + 0.5 * H), "less than an hour");
assert.equal(r.leftText({ state: "ok", at: T0 }, T0), "");

// 3. what the owner is told
assert.equal(r.signInText("neon", "Legion7", rec, T0), null);
const soon = r.signInText("neon", "Legion7", { state: "soon", hoursLeft: 30, at: T0 }, T0);
assert.equal(soon.level, "warn");
assert.match(soon.title, /neon on Legion7 ends soon/);
assert.match(soon.body, /at least 1 day/);
// the renewal must force a fresh grant: `hermes -p neon model` skips the sign-in while the old one still works
assert.match(soon.body, /\\hermes\\bin\\hermes\.exe" -p neon auth add google-ai-ultra --force-consent/);
assert.doesNotMatch(soon.body, /neon model/);
const gone = r.signInText("neon", "WINAI5", { state: "expired", at: T0 }, T0);
assert.equal(gone.level, "fail");
assert.match(gone.title, /has run out/);
assert.match(gone.body, /Work sends its coding jobs elsewhere/);
assert.equal(r.signInText("neon", "WINAI5", { state: "out", at: T0 }, T0).level, "fail");
assert.equal(r.signInText("neon", "WINAI5", undefined, T0), null); // not checked yet: nothing to say

// 4. Work: only a sign-in Hermes said is gone stops a Bot
assert.equal(r.signInUsable(undefined), true);
assert.equal(r.signInUsable({ state: "unknown", at: T0 }), true);
assert.equal(r.signInUsable({ state: "soon", at: T0, hoursLeft: 3 }), true);
assert.equal(r.signInUsable({ state: "expired", at: T0 }), false);
assert.equal(r.signInUsable({ state: "out", at: T0 }), false);

// 5. what another machine sends is cleaned
assert.deepEqual(r.cleanSignIn({ state: "soon", at: T0, hoursLeft: 30.7, since: T0, email: "x@y.z" }), { state: "soon", at: T0, hoursLeft: 30, since: T0 });
assert.equal(r.cleanSignIn({ state: "great", at: T0 }), undefined);
assert.equal(r.cleanSignIn({ state: "ok" }), undefined);
assert.deepEqual(r.cleanSignIn({ state: "ok", at: T0, hoursLeft: -4 }), { state: "ok", at: T0 });
assert.equal(r.cleanSignIn("ok"), undefined);

// 6. which Bots are on the plan
assert.equal(r.usesUltra({ provider: "google-ai-ultra", model: "gemini-4-neon" }), true);
assert.equal(r.usesUltra({ provider: "gemini", model: "gemini-4-neon" }), false); // an API key: no 7-day sign-in
assert.equal(r.usesUltra({ model: "gemini-4-neon" }), true);
assert.equal(r.usesUltra({ model: "qwen4" }), false);
assert.equal(r.usesUltra({ provider: "ollama", model: "qwen4" }), false);

console.log("hermes sign-in: all passed");
