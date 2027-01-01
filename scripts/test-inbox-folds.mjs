/**
 * Rule 350: what the Inbox folds away still says how it stands, and nothing that was on a card is gone from it.
 * node scripts/test-inbox-folds.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { deviceSays } = await import("../lib/alertRouteRules.ts");
const { alertsTold, phoneDetail, sentShort, toldSays } = await import("../lib/notifyLogRules.ts");
const { wideWords } = await import("../lib/needsYouRules.ts");
const { firstAsks, pilotBrief } = await import("../lib/autopilotViewRules.ts");
const { agentItems } = await import("../lib/agentWaitingRules.ts");
const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// ── this device's notifications, in one line ──
const on = { state: "on", others: 3, phone: false };
assert.deepEqual(deviceSays(on), { text: "On here, and on 3 other devices." });
assert.deepEqual(deviceSays({ ...on, others: 0 }), { text: "On here." });
assert.equal(deviceSays({ ...on, others: 1 }).text, "On here, and on 1 other device.");
assert.equal(deviceSays({ ...on, elsewhere: "Telegram" }).text, "On here, but your alerts go to Telegram.");
// alerts that go somewhere else need nothing here: no device on the list is no trouble then
for (const state of ["off", "blocked", "lost", "ios-install"]) assert.deepEqual(deviceSays({ state, others: 0, phone: true, elsewhere: "the Hermes app" }), { text: "They go to the Hermes app." }, state);
// a computer without them is no trouble while others get them; a phone without them, or nobody at all, is
assert.deepEqual(deviceSays({ state: "off", others: 4, phone: false }), { text: "Not on this device. 4 other devices get them." });
assert.equal(deviceSays({ state: "blocked", others: 1, phone: false }).text, "Not on this device. 1 other device gets them.");
for (const state of ["off", "blocked", "ios-install", "unsupported"])
  for (const o of [{ others: 0, phone: false }, { others: 4, phone: true }, { others: 0, phone: true }]) {
    const s = deviceSays({ state, ...o });
    assert.equal(s.bad && s.open, true, `${state} ${JSON.stringify(o)}`);
    assert.match(s.text, o.phone ? /^On this phone they are / : /^No device gets them yet: here they are /);
  }
// it thinks it gets them and doesn't: the worst case stands open, whoever else gets them
assert.deepEqual([deviceSays({ state: "lost", others: 4, phone: false })].map((s) => [s.bad, s.open]), [[true, true]]);
assert.equal(deviceSays({ state: "checking", others: 0, phone: true }).bad, undefined, "nothing is claimed before it has looked");
assert.equal(deviceSays({ state: "off", others: 0, phone: true, viaHome: true }).bad, undefined, "a managed network's alerts come through the owner's own");
assert.match(deviceSays({ ...on, unsure: true }).text, /say which it is\.$/);
assert.equal(deviceSays({ state: "off", others: 0, phone: true, viewer: true }).bad, undefined, "a viewer misses only the brief");

// ── what was sent ──
const day = "in the last day";
assert.deepEqual(toldSays(null, day), { text: "Looking…" });
assert.deepEqual(toldSays({ alerts: 0, failed: 0 }, day), { text: "Nothing in the last day." });
assert.deepEqual(toldSays({ alerts: 1, failed: 0 }, day), { text: "1 alert in the last day, and it got through." });
assert.deepEqual(toldSays({ alerts: 32, failed: 0 }, day), { text: "32 alerts in the last day, all got through." });
assert.deepEqual(toldSays({ alerts: 32, failed: 2 }, day), { text: "2 of 32 alerts in the last day didn't get through.", bad: true });
assert.deepEqual(toldSays({ alerts: 1, failed: 1 }, day), { text: "1 alert in the last day, and it didn't get through.", bad: true });
assert.deepEqual(toldSays({ alerts: 2, failed: 2 }, day), { text: "2 alerts in the last day, and none got through.", bad: true });
{
  const T = Date.UTC(2027, 0, 1, 9);
  const e = (channel, what, ok, more = {}) => ({ at: T, channel, what, ok, detail: "", host: "PC", ...more });
  const both = [e("phone", "Healthy again: the disk on Office PC", true, { at: T + 900 }), e("telegram", "✅ *Healthy again:* the disk on Office PC has room", false)];
  assert.deepEqual(alertsTold(both), { alerts: 1, failed: 0 }, "the phone had it: nothing was missed");
  assert.deepEqual(alertsTold([{ ...both[0], ok: false }, both[1]]), { alerts: 1, failed: 1 });
  assert.deepEqual(alertsTold([both[0], { ...both[1], host: "Attic" }]), { alerts: 2, failed: 1 }, "another machine's is another alert");
  assert.deepEqual(alertsTold([both[0], { ...both[1], at: T - 120_000 }]), { alerts: 2, failed: 1 }, "so is one two minutes earlier");
  assert.deepEqual(alertsTold([both[0], { ...both[0], at: T }]), { alerts: 2, failed: 0 }, "the same words twice to the phones are two");
  assert.deepEqual(alertsTold([e("phone", "", false), e("telegram", "", true)]), { alerts: 2, failed: 1 }, "without words nothing can be said about it");
  assert.deepEqual(alertsTold([e("telegram", "A backup is late", false, { passed: "home" })]), { alerts: 1, failed: 0 });
}
const sent = (r, more = "") => sentShort({ channel: "phone", ok: r.sent > 0, detail: phoneDetail({ failed: 0, gone: 0, labels: ["iPhone (Safari)", "Windows (Edge)"], ...r }) + more });
assert.equal(sent({ sent: 4, total: 4 }), "to 4 devices");
assert.equal(sent({ sent: 4, total: 4 }, ", in full: the words were sealed there and aren't kept here"), "to 4 devices");
assert.equal(sent({ sent: 1, total: 1 }), "to 1 device");
assert.equal(sent({ sent: 3, total: 4, failed: 1 }), "to 3 of 4 devices");
assert.match(sent({ sent: 0, total: 4, failed: 4 }), /4 refused by the push service/, "one that failed says why, at once");
assert.equal(sentShort({ channel: "telegram", ok: true, detail: "accepted by Telegram (chat)" }), "on Telegram");

// ── the buttons of an email's card: fewer at once, none gone ──
const now = Date.UTC(2027, 0, 1, 12);
const mail = { id: "m1", from: "Fern Shop <hello@garden.example>", subject: "Your order", why: "money owed", at: now - 1000 };
const items = agentItems({ mail: { levelup: true, pending: [{ ...mail, id: "p1" }], important: [{ ...mail }], asked: [{ id: "a1", from: mail.from, text: "Send the plan", at: now }], look: [], invites: [] } }, now);
const labels = (k, rest) => items.find((i) => i.id.startsWith(k)).actions.filter((a) => Boolean(a.rest) === rest).map((a) => a.label);
assert.deepEqual([labels("agent:mail:important", false), labels("agent:mail:important", true)], [["Done"], ["Add to LevelUp", "Dismiss"]]);
assert.deepEqual([labels("agent:mail:asked", false), labels("agent:mail:asked", true)], [["Done"], ["Add to LevelUp", "Dismiss"]]);
assert.deepEqual([labels("agent:mail:pending", false), labels("agent:mail:pending", true)], [["Just this once", "No"], ["Always for this sender", "Never for this sender"]]);
for (const i of items) assert.ok(i.actions.some((a) => !a.rest), `${i.id}: what it is there for is never behind "more"`);
const card = src("components/hub/WaitingCard.tsx");
assert.match(card, /folds \? others\.filter\(\(a\) => !a\.rest\) : others/, "with nothing to fold every button stands there");
assert.match(card, /seldom\.map\(/, "and what is folded comes back with more");

// ── the runs that are on, two lines each ──
const H = 3_600_000;
const run = { id: "r", host: "PC", label: "Office PC", key: "claude:x", title: "Garden shop", state: "running", startedAt: now - 5 * H, turns: 4, maxTurns: 0, maxHours: 0, until: { live: true, keep: 20 }, forMe: [], did: [], log: [], now: "Turn 4: running the tests", sofar: { steps: [], said: { at: now - 4 * 60_000, text: "The basket holds its prices." } } };
assert.deepEqual(pilotBrief(run, now), { how: "Office PC · turn 4 · on for 5 h", text: "It wrote 4 min ago: The basket holds its prices." });
assert.equal(pilotBrief({ ...run, sofar: undefined }, now).text, "Turn 4: running the tests", "nothing written yet: what it does");
assert.match(pilotBrief({ ...run, rest: { kind: "plan", why: "80% of the plan is used.", at: now, until: now + H } }, now).text, /^80% of the plan is used\. It goes on at /, "one that rests says so, not what it wrote before");

// ── which of many questions stand there first ──
{
  const q = (id, more = {}) => ({ id, text: `Question ${id}`, at: now - 1000 * (10 - Number(id)), ...more });
  const list = [1, 2, 3, 4, 5, 6, 7].map((n) => q(String(n)));
  const ids = (o, l = list) => firstAsks(l, { most: 3, ...o }).map((x) => x.id);
  assert.deepEqual(ids({}), ["5", "6", "7"], "the newest, in the run's own order");
  assert.deepEqual(ids({ why: "Question 1" }), ["1", "6", "7"], "the one it stands still on is never behind the button");
  assert.deepEqual(ids({}, list.map((x) => (x.id === "2" ? { ...x, due: now + H } : x))), ["2", "6", "7"]);
  assert.deepEqual(ids({ held: ["3"] }), ["3", "5", "6", "7"], "nor is one whose answer is being written");
  assert.deepEqual(ids({}, list.map((x) => (x.id === "7" ? { ...x, sent: { at: now, text: "Yes", what: "answer" } } : x))), ["4", "5", "6"], "what is on its way comes last");
  assert.equal(ids({}, list.slice(0, 4)).length, 4, "one more than three is no button's worth");
}

// ── an answer that half a row would break in two ──
for (const w of ["Yes", "No", "LSI Media's own", "Both may use them", "It’s done"]) assert.equal(wideWords(w), false, w);
for (const w of ["Oakline-Garden's", "Keep it as it is now", "garden-shop.example"]) assert.equal(wideWords(w), true, w);

// ── what is folded opens by a link to it ──
assert.match(src("components/InboxSection.tsx"), /<Anchor id="notifications"[\s\S]{0,80}<Notifications /);
assert.match(src("components/InboxSection.tsx"), /<FoldCard id="notifications" title="Notifications on this device"/);
console.log("the Inbox's folds: all good");
