import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) }); // as Next finds "./safeWrite"

// lib/terminalFront.ts frontTerminalDenied + lib/webFrontRules.ts (rule 136).
// Run: node --experimental-strip-types scripts/test-terminal-front.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { frontTerminalDenied, FRESH_MS } = await import(pathToFileURL(path.join(here, "..", "lib", "terminalFront.ts")).href);
const { frontAllows } = await import(pathToFileURL(path.join(here, "..", "lib", "webFrontRules.ts")).href);

const now = Date.UTC(2026, 11, 10, 14, 0);
assert.match(frontTerminalDenied(false, "owner", now - 1000, now).error, /off on this machine/, "off unless switched on at the machine");
assert.equal(frontTerminalDenied(false, "owner", now - 1000, now).status, 403);
assert.match(frontTerminalDenied(true, "member", now - 1000, now).error, /owner's only/, "never a person's sign-in");
assert.match(frontTerminalDenied(true, "viewer", now - 1000, now).error, /owner's only/);
assert.equal(frontTerminalDenied(true, "owner", now - 1000, now), null, "on, the owner, passkey a second ago");
assert.equal(frontTerminalDenied(true, "owner", now - FRESH_MS + 1000, now), null);
const stale = frontTerminalDenied(true, "owner", now - FRESH_MS - 1000, now);
assert.equal(stale.status, 401);
assert.equal(stale.reauth, true, "a passkey older than 10 minutes: asked again");
assert.equal(frontTerminalDenied(true, "owner", NaN, now).reauth, true, "a sign-in from before rule 136 has no time");
assert.equal(frontTerminalDenied(true, "owner", 0, now).reauth, true);
assert.equal(frontTerminalDenied(true, "owner", now + 10 * 60_000, now).reauth, true, "a time in the future is not believed");
assert.match(frontTerminalDenied(true, "owner", now - 1000, now, "preview-start").error, /preview/, "the preview stays at the machine");
console.log("ok - who may use the terminal through the web front");

// the relay no longer refuses the path outright: the route decides
assert.equal(frontAllows("full", "POST", "/api/terminal", { op: "run" }), null);
assert.equal(frontAllows("full", "GET", "/api/hub/session-image?key=a&ref=1.2"), null, "pictures go through");
assert.match(frontAllows("view", "POST", "/api/terminal", { op: "run" }), /view only/, "a view-only front still changes nothing");
assert.match(frontAllows("full", "POST", "/api/web-front", {}), /isn't available/, "the front's own settings stay at the machine");
console.log("ok - the relay leaves the decision to the route");
console.log("all passed");
