import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/netAlertRules.ts (rule 216): a managed network's alerts reach the owner through their own network.
// Run: node --experimental-strip-types scripts/test-net-alerts.mjs
registerHooks({ resolve: (s, c, next) => next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "netAlertRules.ts")).href);
const { unheard, cleanAlerts, cleanState, emptyState, freshAlerts, netNote, noteSeen, downStep, downNote, upNote, takesAlerts, TELLS_A_DAY } = R;

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = new Date(2026, 11, 25, 15, 0).getTime();
const phone = (minAgo, tag, what, extra = {}) => ({ at: NOW - minAgo * MIN, channel: "phone", tag, what, ok: false, host: "PC-1", ...extra });
const tg = (minAgo, what, extra = {}) => ({ at: NOW - minAgo * MIN, channel: "telegram", what, ok: false, host: "PC-1", ...extra });

// 1. machines in full, everything else only its kind
{
  const list = unheard(
    [
      phone(50, "machine-quiet", "PC-1 went quiet: Nothing heard from PC-1 since 1:50 PM (15 min). It doesn't answer on the network."),
      tg(50, "PC-1 went quiet Nothing heard from PC-1 since 1:50 PM (15 min). It doesn't answer on the network."),
      phone(40, "client-pulse", "Client update ready: Acme Fruit (2 quiet or failed). Look them over before sending."),
      phone(30, "wait-needs:ev-1", "Go-ahead needed: Acme tax return (PC-2): Waiting for your go-ahead"),
      phone(20, "incident-7", "Payments fail for people using AcmePay: What went wrong: card declined"),
      phone(15, "something-new", "A secret name: details"),
    ],
    NOW,
  );
  assert.deepEqual(list.map((a) => a.kind), ["other", "other", "other", "other", "fleet"], "newest first; the Telegram copy isn't a second alert");
  const text = JSON.stringify(list.filter((a) => a.kind === "other"));
  assert.doesNotMatch(text, /Acme|secret|tax|PC-2|card/i, "no name, client or text leaves the network");
  assert.deepEqual(list.at(-1).title, "PC-1 went quiet");
  assert.match(list.at(-1).body, /^Nothing heard from PC-1 since 1:50 PM/);
  assert.ok(list.some((a) => a.title === "A session there needs your go-ahead"), "rule 251: which kind of wait, in fixed words");
}
{
  // rule 251: only Daedalus's own first words are read, never what stands behind them
  const title = (what, tag = "wait-needs:ev-1") => unheard([phone(30, tag, what)], NOW)[0].title;
  assert.equal(title("Answer needed: Acme tax return (PC-2): Which logo?"), "A session there has a question for you");
  assert.equal(title("Sign-in needed: Acme (PC-2): Sign in to the bank"), "A session there needs you to sign in");
  assert.equal(title("AI asks permission: npm publish acme"), "An AI there asks your permission");
  assert.equal(title("3 things are waiting on you: Acme · Bcme · Ccme", "wait-many"), "3 things there wait for you");
  assert.equal(title("Acme needs a payment: today"), "Something there waits for you", "anything else keeps the general sentence");
  assert.equal(title("Go-ahead needed for Acme: today"), "Something there waits for you");
  assert.equal(title("constructor: x"), "Something there waits for you");
  assert.equal(title("Confirm (from the web front): Update every machine", "wait-card:1"), "A change there waits for your Yes");
  assert.equal(title("Confirm (Acme): pay", "wait-card:1"), "A change there waits for your Yes", "what stands in the brackets isn't passed on");
}
console.log("ok - machines in full, of everything else only its kind");

// 1b. rule 257: the whole words, for the owner's devices alone
{
  const { wholeNote, wholeIds, cleanIds, cleanBox, sealedOk, WHOLE_MAX } = R;
  const session = "/sessions?session=claude%3A0fb0a1b2-aaaa-4bbb-8ccc-0123456789ab";
  const waits = (minAgo, title, body, url = "/inbox", tag = `wait-needs:ev-${minAgo}`) => phone(minAgo, tag, `${title}: ${body}`.slice(0, 160), { note: { title, body, url } });
  const whole = (list, total) => wholeNote(list, unheard(list, NOW).map((a) => a.id), total ?? 1, "Acme", "acme", NOW);
  const one = whole([waits(5, "Go-ahead needed: Budget page (PC-2)", "The page is ready and tested. Shall I put it live?", session)]);
  assert.deepEqual([one.title, one.body], ["Acme: Go-ahead needed", "Budget page (PC-2) · The page is ready and tested. Shall I put it live?"]);
  assert.equal(one.front, `/_front/env/acme?to=${encodeURIComponent(session)}`, "the very session, in its network");
  assert.deepEqual([one.url, one.away], ["/environments", true]);
  const two = whole([waits(3, "Answer needed: Budget page (PC-2)", "Which year?")]);
  assert.notEqual(one.tag, two.tag, "a newer question doesn't take an unanswered one's place");
  // a long question keeps its end, a long name is said once
  const long = whole([waits(5, "Answer needed: A very long name that had to be cut sho… (PC-2)", "A very long name that had to be cut short by the title (PC-2) · Which logo?")]);
  assert.equal(long.body, "A very long name that had to be cut short by the title (PC-2) · Which logo?");
  const far = whole([waits(5, "Answer needed: Budget page (PC-2)", `${"It says a lot first, and then more. ".repeat(12)}Which of the two years should it show?`)]);
  assert.ok(far.body.length <= 240 && far.body.startsWith("Budget page (PC-2)") && far.body.endsWith("Which of the two years should it show?"), far.body);
  // a record from before this version: the line it has
  const old = whole([phone(5, "wait-needs:ev-1", "Go-ahead needed: Budget page (PC-2): Shall I put it live?")]);
  assert.deepEqual([old.title, old.body, old.front], ["Acme: Go-ahead needed", "Budget page (PC-2): Shall I put it live?", "/_front/env/acme?to=%2Finbox"]);
  // a machine alert is what it was, and opens the machines
  const gone = whole([phone(5, "machine-quiet", "PC-1 went quiet: Nothing heard from PC-1 since 1:50 PM.")]);
  assert.deepEqual([gone.title, gone.body, gone.front], ["Acme: PC-1 went quiet", "Nothing heard from PC-1 since 1:50 PM.", "/_front/env/acme?to=%2Ffleet"]);
  // several: three named, the rest counted, the machines first, the Inbox
  const list = [waits(9, "Answer needed: One (PC-2)", "Which?", session), waits(8, "Sign-in needed: Two (PC-3)", "Sign in"), waits(7, "Go-ahead needed: Three (PC-2)", "Go?"), phone(6, "machine-quiet", "PC-1 went quiet: Nothing heard.")];
  const many = whole(list, 5);
  assert.equal(many.title, "Acme: 5 alerts");
  assert.equal(many.body, "PC-1 went quiet: Nothing heard. · Go-ahead needed: Three (PC-2) · Sign-in needed: Two (PC-3) · and 2 more");
  assert.equal(many.front, "/_front/env/acme?to=%2Finbox%3Fone%3D1", "one at a time (rule 262)");
  const asked = (n) => `/inbox?open=${encodeURIComponent(`needs:ev-${n}`)}&session=claude%3A0fb0a1b2-aaaa-4bbb-8ccc-0123456789ab`;
  const both = whole([waits(9, "Answer needed: One (PC-2)", "Which?", asked(9)), waits(8, "Answer needed: Two (PC-3)", "Which?", asked(8))], 2);
  assert.equal(decodeURIComponent(both.front.split("?to=")[1]), `/inbox?one=${encodeURIComponent("needs:ev-8")},${encodeURIComponent("needs:ev-9")}`, "the ones it names first");
  assert.equal(wholeNote(list, ["20261225-gone"], 1, "Acme", "acme", NOW), null, "answered or gone meanwhile: the general sentence then");
  assert.match(wholeNote(list, unheard(list, NOW).map((a) => a.id), 4, "Acme", "acme", NOW, true).body, /That is 40 in a day/);
  // what is asked for, and what comes back, is checked
  const ids = wholeIds(unheard([...Array(9)].map((_, i) => waits(20 + i, `Answer needed: N${i} (PC-2)`, "Which?")).concat(phone(90, "machine-quiet", "PC-1 went quiet: x")), NOW));
  assert.equal(ids.length, WHOLE_MAX);
  assert.equal(ids[0], unheard([phone(90, "machine-quiet", "PC-1 went quiet: x")], NOW)[0].id, "the machines first, then the newest");
  assert.deepEqual(cleanIds(ids.join(".")), ids);
  // rule 259: what is settled there leaves the owner's devices with that network's next alert
  {
    const list = [waits(5, "Answer needed: N5 (PC-2)", "Which?"), waits(9, "Answer needed: N9 (PC-2)", "Which?")];
    const [a5] = unheard([list[0]], NOW);
    assert.equal(whole([list[0]]).tag, `net-acme:${a5.id}`);
    assert.equal(whole(list, 2).tag, `net-acme:${a5.id}+1`, "several in one stand until the Inbox is opened");
    assert.deepEqual(R.settledNotes(list, ["wait-needs:ev-5", "wait-needs:ev-77"], "acme", NOW), [`net-acme:${a5.id}`]);
    assert.deepEqual(R.settledNotes(list, [], "acme", NOW), []);
  }
  assert.deepEqual(cleanIds("a.../../x.20261225-abc123.20261225-abc123"), ["20261225-abc123"]);
  const key = "B".repeat(87);
  assert.deepEqual(cleanBox(`${key}.${"a".repeat(22)}`), { p256dh: key, auth: "a".repeat(22) });
  for (const bad of ["", key, `${key}.x`, `${key}.${"a".repeat(22)}.y`, null]) assert.equal(cleanBox(bad), null);
  assert.ok(sealedOk("a".repeat(900)));
  for (const bad of ["", "a".repeat(9000), "<html>".repeat(40), undefined, 5]) assert.ok(!sealedOk(bad));
}
console.log("ok - the whole words for the owner's devices: what is asked, whose, and the page itself");

// 2. what got through on any channel isn't handed over; the morning summary and a test never are
assert.equal(unheard([phone(50, "no-master", "Nothing is master since 1:00 PM: PC-1 is off."), tg(50, "Nothing is master since 1:00 PM PC-1 is off.", { ok: true })], NOW).length, 0);
assert.equal(unheard([phone(50, "brief", "Morning brief: 2 things"), phone(49, "test", "Daedalus: Notifications work"), tg(48, "☀️ Mission Control this morning Machines: 4 of 6 up")], NOW).length, 0);
assert.equal(unheard([phone(25 * 60, "no-master", "Nothing is master since 1:00 PM: old")], NOW).length, 0, "a day at most");

// 3. one alert tried again and again is one, with the same id
{
  const tries = [0, 10, 20, 80, 140].map((m) => phone(200 - m, "machine-quiet", `PC-1 went quiet: Nothing heard from PC-1 since 11:40 AM (${15 + m} min). It was the master.`));
  const a = unheard(tries, NOW);
  assert.equal(a.length, 1);
  assert.equal(unheard(tries.slice(2), NOW)[0].id, a[0].id, "the id doesn't hang on which try is still in the log");
  const again = unheard([...tries, phone(5, "machine-quiet", "PC-1 went quiet: Nothing heard from PC-1 since 2:40 PM (15 min). It was the master.")], NOW);
  assert.equal(again.length, 2, "the next time it happens is a new alert");
  const night = new Date(2026, 11, 25, 0, 20).getTime();
  const over = [{ ...tries[0], at: night - 40 * MIN }, { ...tries[1], at: night - 5 * MIN }];
  assert.equal(unheard(over, night).length, 1, "tries on both sides of midnight are one");
}
console.log("ok - heard ones stay out, tries of one alert are one");

// 4. alerts written for Telegram alone
{
  const list = unheard(
    [
      tg(60, "📴 PC-3 has been offline for 11 minutes. Its last report looked normal. ✅ Ready for your review: Acme tax return (Sam) 📴 PC-4 has been offline for 10 minutes. Mail boss@acme.test"),
      tg(30, "🩺 Daedalus on PC-2 ⚠️ Claude Code CLI login: Signed out as sam@acme.test since noon ⚠️ Free disk space: 2 GB free in Acme"),
      tg(20, "🩺 Daedalus on PC-2 ✅ Free disk space is healthy again."),
      tg(10, "📶 PC-3 keeps dropping off: this is at least the 4th time in 24 hours."),
      tg(9, "⚠️ Didn't finish on PC-1: Acme tax return"),
      tg(8, "🚨 AcmePay is down"),
    ],
    NOW,
  );
  const say = list.map((a) => `${a.title}: ${a.body}`).reverse();
  assert.equal(say.length, 5, say.join("\n"));
  assert.doesNotMatch(say.join(), /acme|sam|boss/i);
  assert.match(say[0], /PC-3 has been offline/);
  assert.match(say[1], /PC-4 has been offline/);
  assert.equal(say[2], "A health check fails: PC-2: Claude Code CLI login, Free disk space");
  assert.equal(say[3], "Healthy again: PC-2: Free disk space");
  const both = unheard([phone(31, "machine-quiet", "PC-3 went quiet: Nothing heard from PC-3 since 2:15 PM (15 min)."), tg(29, "📴 PC-3 has been offline for 16 minutes.")], NOW);
  assert.equal(both.length, 1, "'went quiet' already said it");
}
console.log("ok - offline, health and dropping alerts, without details of anything else");

// 5. the owner's network: what is new, what is history, and quiet hours
const A = (id, minAgo, kind = "fleet", title = "PC-1 went quiet") => ({ id, at: NOW - minAgo * MIN, kind, title, body: "since 2 PM" });
{
  const list = [A("20261225-aaa", 5), A("20261225-bbb", 300), A("20261225-ccc", 4, "other", "Something there waits for you")];
  const first = freshAlerts(list, null, NOW, false);
  assert.deepEqual(first.say.map((a) => a.id), ["20261225-aaa", "20261225-ccc"]);
  assert.deepEqual(first.skip, ["20261225-bbb"], "asked for the first time: five hours ago is history");
  assert.deepEqual(freshAlerts(list, { ...emptyState(), lastUp: NOW }, NOW, false).skip, ["20261225-bbb"], "known to be connected isn't the same as asked");
  const later = { ...emptyState(), asked: true };
  assert.equal(freshAlerts(list, later, NOW, false).say.length, 3, "after that, five hours without anybody asking is made up for");
  const night = freshAlerts(list, later, NOW, true);
  assert.deepEqual(night.say.map((a) => a.kind), ["fleet", "fleet"]);
  assert.deepEqual(night.skip, [], "what waits for the morning is not marked as dealt with");
  const seen = noteSeen(later, ["20261225-aaa"], NOW, true);
  assert.ok(!freshAlerts(list, seen, NOW, false).say.some((a) => a.id === "20261225-aaa"));
  assert.equal(noteSeen({ ...later, seen: { "20261220-zzz": NOW - 72 * HOUR } }, [], NOW, false).seen["20261220-zzz"], undefined, "forgotten after two days");
}
{
  const one = netNote("Acme", [A("20261225-aaa", 5)], null, NOW);
  assert.deepEqual(one, { title: "Acme: PC-1 went quiet", body: "since 2 PM", last: false });
  const many = netNote("Acme", [A("x1", 5, "other", "Something there waits for you"), A("x2", 5)], null, NOW);
  assert.equal(many.title, "Acme: 2 alerts");
  assert.match(many.body, /^PC-1 went quiet · Something/, "machines first");
  assert.equal(netNote("Acme", [], null, NOW), null);
  const told = Array.from({ length: TELLS_A_DAY - 1 }, (_, i) => NOW - i * MIN);
  assert.match(netNote("Acme", [A("x1", 5)], { ...emptyState(), told }, NOW).body, /the rest of today's are only on its own pages/, "the last one of the day says so");
  assert.equal(netNote("Acme", [A("x1", 5)], { ...emptyState(), told: [...told, NOW] }, NOW), null);
}
console.log("ok - news, history, quiet hours and a limit a day");

// 6. none of its machines connected
{
  const known = { ...emptyState(), lastUp: NOW };
  const run = (state, minutes, { judge = true, gapAt = -1, backAt = Infinity } = {}) => {
    let look = null;
    const said = [];
    for (let s = 0; s <= minutes * 60; s += 20) {
      if (gapAt >= 0 && s > gapAt * 60 && s < (gapAt + 5) * 60) continue;
      const r = downStep(look, state, s >= backAt * 60 ? 2 : 0, NOW + s * 1000, judge);
      look = r.look;
      if (r.say) {
        said.push([r.say, Math.round(s / 60)]);
        state = r.say === "down" ? { ...state, down: { since: r.since, told: NOW } } : { ...state, down: undefined };
      }
    }
    return said;
  };
  assert.deepEqual(run(known, 60), [["down", 10]], "once, after ten minutes");
  assert.deepEqual(run(known, 60, { backAt: 30 }), [["down", 10], ["back", 30]]);
  assert.deepEqual(run(known, 60, { backAt: 3 }), [], "a redeploy of the web front");
  assert.deepEqual(run(known, 60, { judge: false }), [], "this machine's own connection isn't steady (rule 215)");
  assert.deepEqual(run(known, 60, { gapAt: 8 }), [["down", 23]], "a gap in the looking starts the ten minutes over");
  assert.deepEqual(run(emptyState(), 60), [], "never seen connected: nothing to miss");
  assert.deepEqual(run({ ...emptyState(), lastUp: NOW - 20 * 24 * HOUR }, 60), [], "put away weeks ago");
  assert.match(downNote("Acme", NOW).title, /^Acme can't be reached$/);
  assert.match(upNote("Acme", NOW - 25 * MIN, NOW).body, /after 25 min/);
}
console.log("ok - a whole network going silent is said once, and only when it really did");

// 7. lists and state from files are data
assert.deepEqual(cleanAlerts({ alerts: [{ id: "../x", at: 1, title: "a" }, { id: "20261225-ok1", at: 1, kind: "root", title: " a\n b ", body: 5, extra: 1 }, null] }), [{ id: "20261225-ok1", at: 1, kind: "other", title: "a b", body: "" }]);
assert.deepEqual(cleanAlerts("nope"), []);
assert.equal(cleanState(null), null);
assert.deepEqual(cleanState({ seen: { "20261225-ok1": 5, "a b": 1 }, told: [1, "x"], asked: true, down: { since: 1, told: 2 }, lastUp: 3 }), { asked: true, seen: { "20261225-ok1": 5 }, told: [1], lastUp: 3, down: { since: 1, told: 2 } });
assert.equal(takesAlerts(NOW - 5 * MIN, NOW), true);
assert.equal(takesAlerts(NOW - 20 * MIN, NOW), false, "nobody has asked for 20 minutes: nobody passes anything on");
assert.equal(takesAlerts(undefined, NOW), false);
console.log("ok - only known fields; and somebody must really be asking");

// 9. rule 237: a finished update is in the owner's own network's message, for every network at once
{
  const { foldUpdates, updateIn, cleanUpdatesTold, noteUpdateTold, UPDATE_HOLD_MS } = R;
  const up = (minAgo, what) => unheard([phone(minAgo, "update", what)], NOW)[0];
  const ok = up(2, "Update finished: Installed by itself. 4 machines now run 8978d3c. PC-3 and PC-4 are off and update when back on.");
  assert.equal(updateIn(ok), "8978d3c");
  const part = up(2, "Update finished, but not everywhere: 3 machines now run 8978d3c. Didn't update: PC-2.");
  const stuck = up(2, "The update is stuck: PC-1 couldn't update to 8978d3c. The other 3 keep the version they have.");
  assert.deepEqual([updateIn(part), updateIn(stuck)], [null, null], "anything that went wrong is said at once");
  const coming = () => true;
  const there = () => false;
  const ids = (x) => [x.say.length, x.skip.length];
  assert.deepEqual(ids(foldUpdates([ok, part, stuck], "acme", {}, coming, NOW)), [2, 0], "it waits for the owner's own network");
  assert.deepEqual(foldUpdates([ok], "acme", { "8978d3c": { at: NOW, nets: ["acme"] } }, there, NOW), { say: [], skip: [ok.id] }, "said already");
  assert.deepEqual(ids(foldUpdates([ok], "acme", { "8978d3c": { at: NOW, nets: [] } }, there, NOW)), [1, 0], "that message couldn't wait: this one is said by itself");
  assert.deepEqual(ids(foldUpdates([ok], "acme", {}, there, NOW)), [1, 0], "only that network was updated");
  assert.deepEqual(ids(foldUpdates([ok], "acme", {}, coming, NOW - 2 * MIN + UPDATE_HOLD_MS)), [1, 0], "never lost: said after 20 minutes at the latest");
  const told = noteUpdateTold(cleanUpdatesTold({ "1111111": { at: 1, nets: ["a", 5] }, "../x": { at: 1 }, "2222222": null }), "8978d3c", ["acme"], NOW);
  assert.deepEqual(told, { "8978d3c": { at: NOW, nets: ["acme"] }, "1111111": { at: 1, nets: ["a"] } });
}
console.log("ok - a finished update is said once for every network");

// 8. the switch works on the web front; making a key there still doesn't
{
  const { frontAllows } = await import(pathToFileURL(path.join(here, "..", "lib", "webFrontRules.ts")).href);
  assert.equal(frontAllows("full", "POST", "/api/environments", { action: "alerts", id: "acme", on: false }), null);
  assert.ok(frontAllows("full", "POST", "/api/environments", { action: "add", name: "Acme" }));
  assert.ok(frontAllows("view", "POST", "/api/environments", { action: "alerts", id: "acme", on: false }));
}
console.log("ok - the switch per network works on the web front, a new key doesn't");
