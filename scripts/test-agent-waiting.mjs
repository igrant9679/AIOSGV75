import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
const here = path.dirname(fileURLToPath(import.meta.url));
const load = (f) => import(pathToFileURL(path.join(here, "..", "lib", f)).href);
let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};
// Unit test for lib/agentWaitingRules.ts (rule 147: the agents' waiting items on the Board). Run: node scripts/test-agent-waiting.mjs
const R = await load("agentWaitingRules.ts");
const NOW = Date.UTC(2026, 11, 10, 12);
const H = 3600e3;

t("nothing waiting, no items", () => assert.deepEqual(R.agentItems({}, NOW), []));
t("emails waiting: one item; Yes / No only when there is just one", () => {
  const one = R.agentItems({ mail: { pending: [{ id: "p1", at: NOW, from: '"Shop" <a@b.com>', subject: "Sale", why: "promotion" }], asked: [] } }, NOW);
  assert.equal(one.length, 1);
  assert.deepEqual(one[0].actions.map((a) => a.label), ["Yes", "No"]);
  assert.ok(one[0].detail.startsWith("Shop: Sale"));
  const many = R.agentItems({ mail: { pending: [1, 2, 3, 4].map((n) => ({ id: `p${n}`, at: NOW + n, from: "x@y.com", subject: `S${n}`, why: "w" })), asked: [] } }, NOW);
  assert.equal(many.length, 1);
  assert.equal(many[0].title, "4 emails wait for your OK");
  assert.equal(many[0].id, "agent:mail:pending:p4", "a new email makes a new item");
  assert.deepEqual(many[0].actions, []);
});
t("asked-of-you mail: newest five, Done and Dismiss", () => {
  const asked = Array.from({ length: 7 }, (_, n) => ({ id: `a${n}`, at: NOW - n * H, from: "Ann <a@c.com>", text: `Question ${n}` }));
  const it = R.agentItems({ mail: { pending: [], asked } }, NOW);
  assert.equal(it.length, 5);
  assert.equal(it[0].title, "Question 0");
  assert.deepEqual(it[0].actions.map((a) => a.body.status), ["done", "dismissed"]);
});
t("watcher drafts: email can be sent from the item, a site message can't; old ones drop", () => {
  const it = R.agentItems({ watch: [
    { id: "c1", at: NOW, watchName: "Auction", summary: "New lot", draft: { kind: "email", to: "s@x.com", subject: "Bid?" } },
    { id: "c2", at: NOW, watchName: "Forum", summary: "Reply", draft: { kind: "message", to: "" } },
    { id: "c3", at: NOW - 8 * 24 * H, watchName: "Old", summary: "x", draft: { kind: "email", to: "a@b.com" } },
  ] }, NOW);
  assert.equal(it.length, 2);
  assert.deepEqual(it[0].actions.map((a) => a.label), ["Send the email", "Dismiss"]);
  assert.deepEqual(it[1].actions.map((a) => a.label), ["Dismiss"]);
});
t("meeting follow-ups: no Send while placeholders remain or no recipient", () => {
  const base = { key: "k1", title: "Kickoff", end: NOW - H, to: "a@b.com", subject: "Thanks", text: "Great to meet." };
  assert.equal(R.agentItems({ meetings: [base] }, NOW)[0].actions[0].label, "Send");
  assert.equal(R.agentItems({ meetings: [{ ...base, text: "We agreed [what we agreed]." }] }, NOW)[0].actions[0].label, "Dismiss");
  assert.equal(R.agentItems({ meetings: [{ ...base, to: "" }] }, NOW)[0].actions[0].label, "Dismiss");
  assert.equal(R.agentItems({ meetings: [{ ...base, end: NOW - 4 * 24 * H }] }, NOW).length, 0);
});
t("spend, site health and client pulse", () => {
  const it = R.agentItems({
    spend: [{ key: "renew:netflix:2026-12-12", kind: "renews-soon", text: "Netflix renews" }],
    sites: [{ id: "s1", name: "LSI", at: NOW, high: 2, medium: 1, first: "The site didn't load" }, { id: "s2", name: "MYS", at: NOW, high: 0, medium: 3, first: "" }],
    pulse: [{ id: "d1", client: "LSI Media", at: NOW - H, subject: "Week 50", to: "c@d.com" }, { id: "d2", client: "MeYouSocial", at: NOW - H, subject: "Week 50" }],
  }, NOW);
  assert.deepEqual(it.map((i) => i.kindLabel), ["Renewal soon", "Site health", "Client update", "Client update"]);
  assert.equal(it[1].title, "LSI: 2 serious problems");
  assert.equal(it[2].actions[0].label, "Email it");
  assert.equal(it[3].actions[0].label, "Dismiss", "no recipient: no Email it");
  assert.ok(it.every((i) => i.kind === "agent" && i.state === "waiting" && i.told === true));
});
