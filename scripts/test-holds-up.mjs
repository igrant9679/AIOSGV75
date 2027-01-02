import assert from "node:assert/strict";
import { byNeed, holdSay, holdsUp } from "../lib/snoozeRules.ts";
import { agentItems } from "../lib/agentWaitingRules.ts";
import { pilotItems } from "../lib/autopilotViewRules.ts";
import { briefFrom } from "../lib/inboxRules.ts";
import { roundOrder } from "../lib/oneByOneRules.ts";

// Rule 380: what holds something up stands first, and the rest says that nothing stands still for it.
// Run: node --experimental-transform-types scripts/test-holds-up.mjs
const NOW = new Date(2027, 0, 2, 9).getTime(), H = 3600e3, D = 24 * H;
const up = (kind, more = {}) => holdsUp({ kind, ...more }, NOW);

// ── what stands still until it is answered
for (const k of ["session", "permission", "approval", "card", "run", "job"]) assert.equal(up(k), true, k);
for (const k of ["agent", "work", "levelup", "report", "mission"]) assert.equal(up(k), false, `${k}: it is there to be read`);
assert.equal(up("levelup", { holds: true }), true, "a hand-off that starts only with a yes");

// ── a machine's own warning: the tasks sent there fail. One that still works for days can wait, and one others stand in for
assert.equal(up("fleet"), true);
assert.equal(up("fleet", { ends: NOW + 2 * D }), false, "signed in for two more days");
assert.equal(up("fleet", { ends: NOW + 20 * H }), true, "it ends today");
assert.equal(up("fleet", { ends: NOW - H }), true, "it may be over");
assert.equal(up("fleet", { told: true }), false, "other programs take its work");

// ── its time is near: whatever it is
assert.equal(up("agent", { told: true, soon: true }), true);
assert.equal(up("agent", { holds: false, soon: true }), true);

// ── the agents' cards: a draft, an email to sort and news can wait
{
  const mail = { pending: [{ id: "p", at: NOW, from: "Garden shop <a@garden.example>", subject: "Offer", why: "an offer" }], asked: [{ id: "a", at: NOW, from: "Ann <ann@garden.example>", text: "Send the list" }], important: [{ id: "i", at: NOW, from: "Ann <ann@garden.example>", subject: "Hello", why: "asks you something" }], troubles: [{ id: "t", label: "Nina's login", since: NOW, error: "", signIn: true }, { id: "u", label: "Shed", since: NOW, error: "no answer", signIn: false }] };
  const spend = [
    { key: "today", kind: "renews-soon", text: "Seed Ltd. renews today", at: NOW - 9 * H },
    { key: "tomorrow", kind: "due", text: "Oak Card is due", at: NOW + 20 * H },
    { key: "later", kind: "renews-soon", text: "Fern Shop renews", at: NOW + 4 * D },
    { key: "dearer", kind: "price-up", text: "Lantern Play costs more", at: NOW },
    { key: "by-itself", kind: "due", text: "It pays itself", at: NOW, auto: true },
  ];
  const act = { label: "Close", method: "POST", path: "/api/incidents", body: {} };
  const incidents = [{ id: "agent:incident:i1:new", kindLabel: "Incident", title: "Shop: it fails", href: "/incidents", actions: [act] }, { id: "agent:incident:i2:note", kindLabel: "Incident: tell them", title: "Note to Ann", href: "/incidents", draft: "note:i2", actions: [act] }];
  const community = [{ id: "agent:community:reply:1", kindLabel: "MeYouSocial: first reply overdue", title: "x", href: "/feedback", actions: [] }, { id: "agent:community:reply:2", kindLabel: "MeYouSocial: needs a first reply", title: "y", href: "/feedback", actions: [] }];
  const teams = [{ id: "d", kind: "draft", title: "Update ready", at: NOW, runId: "r" }];
  const list = agentItems({ mail, spend, incidents, community, teams }, NOW);
  assert.equal(list.length, 5 + 4 + 2 + 2 + 1);
  assert.deepEqual(list.filter((i) => holdsUp(i, NOW)).map((i) => i.id), ["agent:mail:trouble:t:" + NOW, "agent:spend:today", "agent:spend:tomorrow", "agent:incident:i1:new", "agent:community:reply:1"]);
}

// ── an Autopilot run: one that can't go on holds its work up; a question it keeps while it goes on doesn't, nor a rest
{
  const run = (more) => ({ host: "PC1", label: "Kitchen PC", id: "ap-1", key: "claude:1", title: "Shop", folder: "C:\\work\\shop", tool: "claude", goal: "", until: { live: false }, state: "running", startedAt: NOW - D, turns: 3, maxTurns: 0, maxHours: 0, did: [], testsOpen: 0, log: [], forMe: [{ id: "q1", text: "Which colour?", at: NOW - H }], ...more });
  const ask = (more) => pilotItems([run(more)], NOW).find((i) => i.id.startsWith("pilot-ask:"));
  const kept = ask({});
  assert.equal(kept.kindLabel, "Kept for you, it goes on meanwhile");
  assert.equal(holdsUp(kept, NOW), false);
  assert.equal(holdsUp({ ...kept, soon: true }, NOW), true, "but it has to be answered today");
  const blocked = ask({ rest: { why: "Which colour?", at: NOW - H, kind: "you" } });
  assert.equal(blocked.kindLabel, "Autopilot waits for you");
  assert.equal(holdsUp(blocked, NOW), true);
  const rests = ask({ rest: { why: "the plan", at: NOW - H, kind: "plan", until: NOW + D } });
  assert.equal(rests.kindLabel, "Autopilot is resting");
  assert.equal(holdsUp(rests, NOW), false, "it goes on by itself");
}

// ── the order: first what holds something up, and each part as it was
{
  const it = (id, at, more = {}) => ({ id, at, ...more });
  const list = [it("new", NOW), it("old-held", NOW - 4 * D, { holds: true }), it("older", NOW - D), it("held", NOW - D, { holds: true }), it("due", NOW - 2 * D, { holds: true, soon: true, due: NOW + H }), it("perm:pc:1", NOW - 60_000, { holds: true, stands: NOW + 60_000 })];
  assert.deepEqual([...list].sort(byNeed).map((i) => i.id), ["perm:pc:1", "due", "held", "old-held", "new", "older"]);
  assert.equal(holdSay(4, 19), "4 hold something up");
  assert.equal(holdSay(1, 19), "1 holds something up");
  assert.equal(holdSay(0, 19), "");
  assert.equal(holdSay(3, 3), "", "all of them: there is nothing to tell apart");
}

// ── the brief's sentence, and one at a time
{
  const it = (id, holds) => ({ id, kind: "agent", kindLabel: "x", title: id, state: "waiting", ...(holds ? { holds } : {}) });
  assert.match(briefFrom({ items: [it("a", true), it("b"), it("c")] }, NOW).line, /^3 things are waiting on you, 1 holds something up\./);
  assert.match(briefFrom({ items: [it("a", true), it("b", true)] }, NOW).line, /^2 things are waiting on you\./);
  assert.match(briefFrom({ items: [it("a")] }, NOW).line, /^1 thing is waiting on you\./);
  const row = (id, group, more = {}) => ({ id, group, at: NOW, ...more });
  assert.deepEqual(roundOrder([row("kept", "questions"), row("sign-in", "signins", { holds: true }), row("bill", "other", { holds: true }), row("mail", "email"), row("session", "questions", { holds: true })], []), ["session", "bill", "kept", "mail", "sign-in"], "a sign-in takes a page of its own: last all the same");
}
console.log("ok holds up");
