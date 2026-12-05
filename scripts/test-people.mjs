import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/peopleRules.ts: what an owner, a member and a viewer may do. Run: node scripts/test-people.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { roleAllows, mayChangeCode, cleanPerson, personId, OWNER } = await import(pathToFileURL(path.join(here, "..", "lib", "peopleRules.ts")).href);
const member = { id: "dana", name: "Dana", role: "member" };
const viewer = { id: "sam", name: "Sam", role: "viewer" };
const ok = (...a) => assert.equal(roleAllows(...a), null, JSON.stringify(a.slice(1)));
const no = (...a) => assert.equal(typeof roleAllows(...a), "string", JSON.stringify(a.slice(1)));

// 1. the owner: everything
ok(OWNER, "POST", "/api/registry", { apiKey: "x" });
ok(OWNER, "POST", "/api/hub/updates", { action: "update" });
ok(OWNER, "POST", "/api/people", { action: "add" });
ok(OWNER, "POST", "/api/terminal", { op: "run" });
console.log("ok - the owner may do everything");

// 2. a member: the work, not the settings
ok(member, "GET", "/api/registry");
ok(member, "POST", "/api/hub/sessions", { action: "reply", key: "claude:x", prompt: "hi" });
ok(member, "POST", "/api/hub/sessions", { action: "new", folder: "C:\\Projects\\app", prompt: "hi" });
ok(member, "POST", "/api/projects", { action: "create", name: "app" });
ok(member, "POST", "/api/code", { op: "commit" });
ok(member, "POST", "/api/work", { action: "start", id: "t" });
ok(member, "POST", "/api/hub/permissions", { id: "p", behavior: "allow" });
ok(member, "POST", "/api/runs/checks", { action: "run", folder: "x", name: "test" });
ok(member, "POST", "/api/terminal", { op: "preview-start", folder: "x" });
no(member, "POST", "/api/terminal", { op: "run", command: "dir" });
no(member, "POST", "/api/runs/checks", { folder: "x", checks: [] });
no(member, "POST", "/api/registry", { apiKey: "x" });
no(member, "PATCH", "/api/registry/abc", {});
no(member, "POST", "/api/hub/updates", { action: "update", host: "a" });
no(member, "POST", "/api/hub/sharing", { remoteReplies: "edit" });
no(member, "POST", "/api/hub/setup", { action: "winsec-sac-off" });
no(member, "POST", "/api/people", { action: "add", name: "x" });
no(member, "POST", "/api/talos", { op: "act" });
no(member, "POST", "/api/web-front", {});
no(member, "POST", "/api/projects", { action: "root", root: "C:\\" });
no(member, "POST", "/api/projects", { action: "remove", name: "app" });
no(member, "POST", "/api/projects", { action: "restore", name: "app" });
no(member, "POST", "/api/projects", { action: "purge", name: "app" });
no(member, "POST", "/api/hub/sessions", { action: "new", folder: "~", prompt: "hi" });
no(member, "POST", "/api/hub/sessions", { action: "open", key: "claude:x" });
no(member, "POST", "/api/hub/pause", { on: true });
console.log("ok - a member may do the work, not change settings, keys, updates or people");

// 3. a viewer: reading only
ok(viewer, "GET", "/api/hub/sessions");
ok(viewer, "POST", "/api/vault/search", { q: "x" });
ok(viewer, "POST", "/api/help/ask", { q: "x" });
no(viewer, "POST", "/api/hub/sessions", { action: "reply" });
no(viewer, "POST", "/api/code", { op: "commit" });
no(viewer, "DELETE", "/api/work", {});
console.log("ok - a viewer reads only");

// 4. the Workbench
assert.equal(mayChangeCode(OWNER, "push", { allowBase: true }), null);
assert.equal(mayChangeCode(member, "push", {}), null);
assert.equal(typeof mayChangeCode(member, "push", { allowBase: true }), "string");
assert.equal(mayChangeCode(member, "commit", {}), null);
assert.equal(typeof mayChangeCode(viewer, "checkpoint", {}), "string");
console.log("ok - Workbench: members push branches, only the owner pushes the main line");

// 5. names and ids
assert.equal(personId("Dana Lee"), "dana-lee");
assert.equal(personId("  José  Álvarez!! "), "jose-alvarez");
assert.equal(cleanPerson({ id: "owner", name: "X", role: "owner" }), null);
assert.equal(cleanPerson({ id: "Bad Id", name: "X" }), null);
assert.equal(cleanPerson({ id: "dana", name: "<b>Dana</b>\nLee", role: "weird" }).role, "member");
assert.ok(!cleanPerson({ id: "dana", name: "<b>Dana</b>\nLee" }).name.includes("<"));
console.log("ok - names are cleaned, 'owner' can't be taken");
// a member's menu is the work; the owner's is everything
const { pageShown, WORK_HOME } = await import("../lib/peopleRules.ts");
for (const p of ["/projects", "/workbench", "/workbench?folder=x", "/inbox", "/inbox#brief", "/work", "/sessions", "/city", "/flow", "/tools", "/github", "/guide"]) {
  assert.ok(pageShown("member", p), p);
  assert.ok(pageShown("viewer", p), p);
}
for (const p of ["/", "/fleet", "/settings", "/environments", "/connections", "/modules", "/claude", "/agent/grok", "/schedule", "/workbenchx", "/appearance", "/jarvis"]) {
  assert.ok(!pageShown("member", p), p);
  assert.ok(!pageShown("viewer", p), p);
  assert.ok(pageShown("owner", p), p);
}
assert.ok(pageShown(undefined, "/fleet"), "until we know who it is, nothing is hidden (the owner is the usual case)");
assert.ok(pageShown("member", WORK_HOME));
console.log("ok - a member's and a viewer's menu is the work pages");
console.log("\nall people tests passed");
