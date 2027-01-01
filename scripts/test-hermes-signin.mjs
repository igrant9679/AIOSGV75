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

// 7. signing in from Daedalus (rule 222): only Google's own page, answering to a port on the machine itself
const STATE = "abcDEF_123-abcDEF_123-abcDEF_123";
const google = (o = {}) => `${o.base ?? "https://accounts.google.com/o/oauth2/v2/auth"}?client_id=1&redirect_uri=${encodeURIComponent(o.back ?? "http://127.0.0.1:53124/oauth2callback")}&state=${o.state ?? STATE}&prompt=consent`;
assert.deepEqual(r.googlePage(google()), { url: google(), port: 53124, path: "/oauth2callback", state: STATE });
for (const bad of [
  google({ base: "https://accounts.google.com.evil.example/o" }), google({ base: "http://accounts.google.com/o" }), google({ base: "https://me@accounts.google.com/o" }), google({ base: "https://evil.example/accounts.google.com" }),
  google({ back: "http://192.168.1.5:53124/oauth2callback" }), google({ back: "https://127.0.0.1:53124/x" }), google({ back: "http://127.0.0.1/oauth2callback" }), google({ back: "http://127.0.0.1:80/oauth2callback" }), google({ back: "http://127.0.0.1:53124/a?b=c" }),
  google({ state: "short" }), "javascript:alert(1)", "", null, 7,
]) assert.equal(r.googlePage(bad), null, String(bad));
const printed = `\nOpen this URL to authorize Hermes with Google AI Ultra plan:\n  ${google()}\n\nWaiting for callback on http://127.0.0.1:53124/oauth2callback (timeout 600s, Ctrl+C to cancel)...\n`;
assert.equal(r.pageFrom(printed).port, 53124);
assert.equal(r.pageFrom(printed.slice(0, 60)), null); // the address has only half arrived
assert.equal(r.pageFrom(""), null);

// Google's answer: only this sign-in's, only what Hermes reads
assert.deepEqual(r.googleAnswer(new URLSearchParams(`code=4/abc&state=${STATE}&scope=x&extra=1`), STATE), { code: "4/abc", state: STATE });
assert.deepEqual(r.googleAnswer({ error: "access_denied", state: STATE }, STATE), { error: "access_denied", state: STATE });
assert.equal(r.googleAnswer({ code: "4/abc", state: "other" }, STATE), null);
assert.equal(r.googleAnswer({ code: "4/abc" }, STATE), null);
assert.equal(r.googleAnswer({ state: STATE }, STATE), null);
assert.equal(r.googleAnswer({ code: ["4/abc"], state: STATE }, STATE), null);
assert.equal(r.googleAnswer({ code: "x", state: "" }, ""), null);

// which Bot, and where its page opens
assert.deepEqual(r.signInTarget("neon"), { bot: "neon", here: false });
assert.deepEqual(r.signInTarget("neon/here"), { bot: "neon", here: true });
for (const bad of ["default", "Neon", "neon/there", "../x", "neon here", "", null]) assert.equal(r.signInTarget(bad), null, String(bad));

// 8. how it ended: Hermes's own report afterwards decides
const said = "Signed in to Google AI Ultra plan (someone@example.com); credential a1b2c3 added to the pool.";
const end = (o) => r.signInOutcome({ bot: "neon", machine: "Legion7", code: 0, out: said, now: T0, ...o });
const good = end({ after: { state: "ok", hoursLeft: 144, at: T0 } });
assert.equal(good.ok, true);
assert.match(good.say, /^Signed in: Hermes · neon on Legion7 is good until about \w{3}, \w{3} \d+\.$/);
assert.equal(r.lastsUntil({ state: "ok", hoursLeft: 144, at: T0 }, T0), new Date(T0 + 168 * H).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }));
// the renewal that renewed nothing (2026-12-23)
const old = end({ after: { state: "soon", hoursLeft: 30, at: T0 } });
assert.equal(old.ok, false);
assert.match(old.say, /wasn't renewed/);
assert.equal(end({ after: { state: "expired", hoursLeft: 0, at: T0 } }).ok, false);
assert.match(end({ after: undefined }).say, /couldn't be asked how long/);
assert.match(end({ out: "Google AI Ultra plan sign-in was canceled. Existing accounts were kept unchanged." }).say, /pressed Cancel/);
assert.match(end({ code: 1, out: "Authorization timed out waiting for the local callback." }).say, /within 10 minutes/);
assert.match(end({ code: null, out: "", stopped: "time" }).say, /within 10 minutes/);
assert.match(end({ code: null, out: "", stopped: "again" }).say, /started again/);
const broke = end({ code: 1, out: `Error: token exchange failed for someone@example.com at https://oauth2.googleapis.com/token ya29.${"a".repeat(60)}` });
assert.equal(broke.ok, false);
assert.match(broke.say, /token exchange failed/);
assert.doesNotMatch(broke.say, /example\.com|googleapis|ya29/); // no address, link or code in what is shown and kept

// 9. the card points at the button; an older version there still gets the command
assert.match(r.signInText("neon", "Legion7", { state: "soon", hoursLeft: 30, at: T0 }, T0, "button").body, /Press "Sign in again" and approve at Google/);
assert.match(soon.body, /next to Hermes · neon on Legion7 in Settings/);
assert.doesNotMatch(r.signInText("neon", "Legion7", { state: "soon", hoursLeft: 30, at: T0 }, T0, "button").body, /hermes\.exe/);
assert.match(r.signInText("neon", "Legion7", { state: "out", at: T0 }, T0, "command").body, /In PowerShell on Legion7, run: &/);

// what a snooze on its card may not outlast (rule 275)
assert.deepEqual(r.botEnds({ state: "soon", hoursLeft: 6, at: T0 }, T0 + 3600e3), { ends: T0 + 6 * 3600e3, endsFirst: true });
for (const s of [undefined, { state: "ok", hoursLeft: 144, at: T0 }, { state: "expired", hoursLeft: 0, at: T0 }, { state: "soon", at: T0 }]) assert.deepEqual(r.botEnds(s, T0), {});

console.log("hermes sign-in: all passed");
