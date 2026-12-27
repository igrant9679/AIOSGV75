import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Rule 163: what the local door may do without a confirm card, and what counts as local.
// Run: node scripts/test-routine.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "routineRules.ts")).href);
const { TOOL_DEFS, planTool } = await import(pathToFileURL(path.join(here, "..", "front", "connectorTools.mjs")).href);

let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};
const yes = (m, p, b) => assert.equal(R.routineAllows(m, p, b), null, `${m} ${p} ${JSON.stringify(b)}`);
const no = (m, p, b) => assert.equal(typeof R.routineAllows(m, p, b), "string", `${m} ${p} ${JSON.stringify(b)}`);

t("a session's question is the owner's to answer: the Board's ready Yes is not a routine reply (rule 242)", () => {
  assert.match(R.routineAllows("POST", "/api/hub/sessions", { action: "reply", key: "claude:abc", prompt: "Yes", answers: 1_800_000_000_000 }), /owner's own answer/);
  assert.equal(R.routineAllows("POST", "/api/hub/sessions", { action: "reply", key: "claude:abc", prompt: "Carry on with step 2" }), null);
});
t("sessions: new, reply, stop, fanout, withdraw, relocate are routine", () => {
  for (const action of ["new", "reply", "stop", "fanout", "withdraw", "relocate"]) yes("POST", "/api/hub/sessions", { action, prompt: "x" });
  yes("post", "/api/hub/sessions", { action: "new", access: "edit", permit: "auto", host: "WINAI5", folder: "~" });
  yes("POST", "/api/hub/sessions", { action: "relocate", jobId: "abc", stop: true });
});

t("sessions: every other action asks", () => {
  for (const action of ["close-idle", "open", "hide", "move", "dismiss", "sync", "thread", "import", "export", "rename", "delete", "", undefined, 5, "NEW"]) no("POST", "/api/hub/sessions", { action });
  no("POST", "/api/hub/sessions", { action: "new", openTerminal: true });
  no("POST", "/api/hub/sessions", undefined);
  no("POST", "/api/hub/sessions", [{ action: "new" }]);
  no("DELETE", "/api/hub/sessions", { action: "new" });
  no("PUT", "/api/hub/sessions", { action: "new" });
});

t("Work: start, update, approve, start-all, sync, auto-assign, smart-assign, archive, restore are routine", () => {
  for (const action of ["start", "update", "approve", "start-all", "sync", "auto-assign", "smart-assign", "archive", "restore"]) yes("POST", "/api/work", { action, id: "t1" });
});

t("Work: delete, settings, moving Work and anything else ask", () => {
  for (const action of ["delete", "purge", "settings", "move", "move-home", "connect", "areas", "import", "routes", "picker", "coder", ""]) no("POST", "/api/work", { action });
  no("DELETE", "/api/work", { action: "start" });
  no("POST", "/api/work/find", { action: "start" });
});

t("schedules: only run-now is routine", () => {
  yes("PATCH", "/api/schedules", { id: "abc-1", runNow: true });
  yes("PATCH", "/api/schedules", { id: "abc-1", runNow: true, host: "LEGION7" });
  yes("PATCH", "/api/schedules", { id: "abc-1", runNow: true, title: undefined });
  no("PATCH", "/api/schedules", { id: "abc-1", enabled: true });
  no("PATCH", "/api/schedules", { id: "abc-1", enabled: false });
  no("PATCH", "/api/schedules", { id: "abc-1", title: "New name" });
  no("PATCH", "/api/schedules", { id: "abc-1", runNow: true, enabled: false });
  no("PATCH", "/api/schedules", { id: "abc-1", runNow: true, prompt: "something else" });
  no("PATCH", "/api/schedules", { id: "abc-1", runNow: "true" });
  no("PATCH", "/api/schedules", { runNow: true });
  no("PATCH", "/api/schedules", { id: "a b", runNow: true });
  no("POST", "/api/schedules", { title: "new", prompt: "x" });
  no("DELETE", "/api/schedules?id=abc-1", undefined);
  no("DELETE", "/api/schedules", { id: "abc-1", runNow: true });
});

t("never routine: updates, pause, settings, sharing, permissions, keys, people, vault writes, setup, terminal", () => {
  const b = { action: "new", runNow: true, id: "x" };
  for (const p of ["/api/hub/updates", "/api/hub/pause", "/api/hub/share", "/api/hub/permissions", "/api/hub/setup", "/api/registry", "/api/mcp", "/api/people", "/api/vault/notes", "/api/memory", "/api/glm", "/api/web-front", "/api/terminal", "/api/talos", "/api/code", "/api/projects", "/api/runs", "/api/runs/checks", "/api/fleet-agents", "/api/mail", "/api/modules", "/api/environments", "/api/outputs", "/api/machine-backup", "/api/session-limits"]) {
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) no(m, p, b);
  }
});

t("the path must be the endpoint itself", () => {
  const b = { action: "new" };
  for (const p of ["/api/hub/sessions?x=1", "/api/hub/sessions/", "/api/hub/sessions/../updates", "/api/hub/../hub/sessions", "/api/hub/sessions#x", "api/hub/sessions", "http://127.0.0.1:3000/api/hub/sessions", "/API/hub/sessions", "/api/hub/sessions%2F", "", undefined, null]) no("POST", p, b);
  no("GET", "/api/hub/sessions", b);
  no(undefined, "/api/hub/sessions", b);
});

t("the connector's own tools: which become routine, which still ask", () => {
  const routine = (name, args) => {
    const a = planTool(name, args).act;
    return R.routineAllows(a.method, a.path, a.body && JSON.parse(JSON.stringify(a.body))) === null;
  };
  assert.ok(routine("daedalus_start_session", { prompt: "Which machine are you?", on_machine: "WINAI5" }));
  assert.ok(routine("daedalus_reply_session", { key: "claude:abc", prompt: "go on" }));
  assert.ok(routine("daedalus_stop_session", { key: "claude:abc" }));
  for (const action of ["start", "update", "approve"]) assert.ok(routine("daedalus_work_task", { action, id: "t1" }), action);
  for (const action of ["archive", "restore"]) assert.ok(routine("daedalus_work_task", { action, ids: ["t1"] }), action);
  for (const action of ["start-all", "sync", "auto-assign", "smart-assign"]) assert.ok(routine("daedalus_work_task", { action }), action);
  assert.ok(routine("daedalus_schedule", { action: "run", id: "s1" }));
  assert.ok(!routine("daedalus_work_task", { action: "delete", ids: ["t1"] }));
  for (const action of ["on", "off", "delete"]) assert.ok(!routine("daedalus_schedule", { action, id: "s1" }), action);
  assert.ok(!routine("daedalus_schedule", { action: "rename", id: "s1", title: "x" }));
  assert.ok(!routine("daedalus_update", { all: true }));
  assert.ok(!routine("daedalus_update", { machine: "WINAI5" }));
  assert.ok(!routine("daedalus_pause", { paused: true }));
  assert.ok(!routine("daedalus_pause", { paused: false }));
  assert.ok(!routine("daedalus_propose", { method: "DELETE", path: "/api/work", summary: "x", body: { action: "start" } }));
  assert.ok(!routine("daedalus_propose", { method: "POST", path: "/api/hub/share", summary: "x", body: { remoteReplies: "edit" } }));
  assert.ok(routine("daedalus_propose", { method: "POST", path: "/api/hub/sessions", summary: "x", body: { action: "fanout", all: true, prompt: "hi" } }));
  assert.ok(routine("daedalus_local_task", { prompt: "Summarise in one line: the cat sat." }), "a simple task for the local model is routine (rule 168)");
  assert.ok(routine("daedalus_community_post", { thread: 3, body: "Thanks! Which browser?", kind: "follow-up" }), "a post goes through the posting policy (rule 169)");
  // every tool that changes something was judged above
  const changing = TOOL_DEFS.filter((d) => d.annotations.readOnlyHint === false).map((d) => d.name).sort();
  assert.deepEqual(changing, ["ask_daedalus", "daedalus_community_post", "daedalus_local_task", "daedalus_pause", "daedalus_propose", "daedalus_reply_session", "daedalus_schedule", "daedalus_start_session", "daedalus_stop_session", "daedalus_update", "daedalus_work_task"]);
});

const hdr = (h) => (name) => h[name.toLowerCase()];
t("a simple task for the local model is routine (rule 168)", () => {
  assert.equal(R.routineAllows("POST", "/api/hub/sessions", { action: "local", prompt: "Summarise: …" }), null);
  assert.equal(R.routineAllows("POST", "/api/hub/sessions", { action: "local", prompt: "x", host: "IdrisLegion7" }), null);
});

t("local: a program on this machine, nothing relayed", () => {
  assert.equal(R.localDoor(hdr({ host: "127.0.0.1:3000", "content-type": "application/json" })), null);
  assert.equal(R.localDoor(hdr({ host: "localhost:3000" })), null);
  assert.equal(R.localDoor(hdr({ host: "127.0.0.1" })), null);
});

t("local: the forwarding headers Next adds to every request by itself don't count", () => {
  // what a direct call to 127.0.0.1 looks like inside a route (found by the first live test, 13 Dec 2026)
  for (const from of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
    const h = hdr({ host: "127.0.0.1:3000", "x-forwarded-for": from, "x-forwarded-host": "127.0.0.1:3000", "x-forwarded-proto": "http", "x-forwarded-port": "3000" });
    assert.equal(R.localDoor(h), null, from);
    assert.equal(R.relayed(h), false, from);
  }
  assert.equal(R.localDoor(hdr({ host: "localhost:3000", "x-forwarded-for": "::1", "x-forwarded-host": "localhost:3000" })), null);
  // a real proxy in front names someone else
  assert.equal(typeof R.localDoor(hdr({ host: "127.0.0.1:3000", "x-forwarded-for": "203.0.113.7" })), "string");
  assert.equal(typeof R.localDoor(hdr({ host: "127.0.0.1:3000", "x-forwarded-for": "127.0.0.1, 203.0.113.7" })), "string");
  assert.equal(typeof R.localDoor(hdr({ host: "127.0.0.1:3000", "x-forwarded-for": "192.168.1.20" })), "string");
  assert.equal(typeof R.localDoor(hdr({ host: "127.0.0.1:3000", "x-forwarded-for": "127.0.0.1", "x-forwarded-host": "daedalus.example.com" })), "string");
  assert.equal(typeof R.localDoor(hdr({ host: "127.0.0.1:3000", "x-forwarded-host": "127.0.0.1.evil.example" })), "string");
});

t("not local: the web front, the Claude connector, a person, Talos / a card / a peer, a proxy", () => {
  for (const h of ["x-mc-web-front", "x-mc-connector", "x-mc-person", "x-mc-origin", "x-mc-front-auth-at", "x-mc-peer", "x-mc-peer-key", "x-mc-peer-from", "x-mc-work-proxied", "x-forwarded-for", "x-forwarded-host", "forwarded"]) {
    assert.equal(typeof R.localDoor(hdr({ host: "127.0.0.1:3000", [h]: "1" })), "string", h);
  }
});

t("not local: a browser page, or any other host name", () => {
  assert.equal(typeof R.localDoor(hdr({ host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000" })), "string");
  assert.equal(typeof R.localDoor(hdr({ host: "127.0.0.1:3000", origin: "https://evil.example" })), "string");
  assert.equal(typeof R.localDoor(hdr({ host: "127.0.0.1:3000", "sec-fetch-site": "cross-site" })), "string");
  for (const host of ["192.168.1.20:3000", "legion7:3000", "daedalus.example.com", "127.0.0.1.evil.example", "localhost.evil.example:3000", "", undefined]) assert.equal(typeof R.localDoor(hdr({ host })), "string", String(host));
});

t("the Claude connector can never use the routine door or its switch (it keeps confirm cards)", async () => {});
{
  const W = await import(pathToFileURL(path.join(here, "..", "lib", "webFrontRules.ts")).href);
  for (const op of ["do", "door", "confirm", "settings"]) assert.equal(typeof W.connectorAllows("POST", "/api/talos", { op, method: "POST", path: "/api/hub/sessions", body: { action: "new", prompt: "x" }, summary: "x", routine: true }), "string", op);
  assert.equal(W.connectorAllows("POST", "/api/talos", { op: "act", method: "POST", path: "/api/hub/sessions", body: { action: "new", prompt: "x" }, summary: "x" }), null);
}

console.log(`\n${n} tests passed`);
