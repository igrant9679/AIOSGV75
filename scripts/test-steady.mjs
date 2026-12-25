import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/steadyRules.ts (rule 215). Run: node --experimental-strip-types scripts/test-steady.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const load = (f) => import(pathToFileURL(path.join(here, "..", "lib", f)).href);
const R = await load("steadyRules.ts");
const { isAnnouncer, NO_MASTER_ALERT_MS } = await load("masterWatchRules.ts");

const min = 60_000;
const t0 = Date.UTC(2026, 11, 25, 7, 0);
/** look every minute for `minutes`; `at(m)` says what the look finds at minute m */
function watch(minutes, at, from = null) {
  let s = from;
  const judged = [];
  for (let m = 0; m <= minutes; m++) {
    const look = at(m);
    if (!look) continue; // asleep or stalled: no look at all
    s = R.noteLook(s, look, t0 + m * min);
    if (R.mayJudge(s, t0 + m * min)) judged.push(m);
  }
  return { s, judged };
}
const linked = { front: true, net: null }, off = { front: false, net: false }, netOnly = { front: false, net: true }, noFront = { front: null, net: true };

{
  assert.equal(watch(10, () => linked).judged[0], 5, "five steady minutes on the front");
  assert.equal(watch(10, () => noFront).judged[0], 5, "no front set up: five on the internet");
  assert.equal(watch(30, () => netOnly).judged[0], 15, "a front that isn't connected: fifteen");
  assert.deepEqual(watch(120, () => off).judged, []);
  assert.deepEqual(watch(120, () => ({ front: null, net: false })).judged, []);
  // the front restarts for a minute (every release does that): the internet never stopped, so it goes on judging
  assert.ok(watch(60, (m) => (m === 40 ? netOnly : linked)).judged.includes(40));
  assert.equal(R.mayJudge(null, t0), false, "just started: it doesn't know yet");
  console.log("ok - a steady connection is needed to judge others");
}
{
  // Idris-2, 25 Dec: connected 2 to 4 minutes about twice an hour, from before 2:30 AM until noon
  const night = watch(10 * 60, (m) => (m % 30 < 4 ? linked : off));
  assert.deepEqual(night.judged, [], "100 false alerts that night; none now");
  // then linked on paper, but nothing got through
  assert.deepEqual(watch(53, () => ({ front: false, net: false }), night.s).judged, []);
  // and once it really is back, it may speak again
  assert.equal(watch(20, () => linked).judged.length, 16);
  console.log("ok - Idris-2's night, replayed: it never speaks");
}
{
  // asleep or stalled (no looks for a while): what it knew before doesn't count
  const s = watch(100, (m) => (m > 60 && m < 90 ? null : linked));
  assert.ok(s.judged.includes(60) && !s.judged.some((m) => m >= 90 && m < 95) && s.judged.includes(95));
  assert.equal(R.mayJudge(watch(20, () => linked).s, t0 + 24 * min), false, "an old look says nothing");
  // a clock set back doesn't count as steady either
  const back = R.noteLook(watch(20, () => linked).s, linked, t0);
  assert.equal(R.mayJudge(back, t0), false);
  console.log("ok - a pause starts it over");
}
{
  const gap = { since: t0, holder: "IdrisLegion7" };
  assert.equal(R.wasTold({}), false);
  assert.equal(R.wasTold({ alertedAt: t0 }), true, "a record from before this rule counts as told");
  const c = R.claim(gap, "WINAI5", t0);
  assert.equal(R.wasTold(c), false, "being said is not said");
  assert.equal(R.mayTell(c, "Raider18", t0 + min), false, "another machine waits while it is being sent");
  assert.equal(R.mayTell(c, "WINAI5", t0 + min), false, "and so does the next tick on the same machine");
  assert.equal(R.mayTell(c, "Raider18", t0 + 7 * min), true, "a send that never came back (it was restarted) is taken over");
  const said = R.settle(c, "WINAI5", t0 + min, true);
  assert.deepEqual(said, { ...gap, alertedAt: t0, alertedBy: "WINAI5" });
  assert.equal(R.mayTell(said, "Raider18", t0 + 99 * min), false);
  const missed = R.settle(c, "WINAI5", t0 + min, false);
  assert.deepEqual(missed, { ...gap, tried: { WINAI5: { at: t0 + min, n: 1 } } }, "no alertedAt left, so an older version doesn't read it as told");
  assert.equal(R.mayTell(missed, "WINAI5", t0 + 5 * min), false, "not every minute");
  assert.equal(R.mayTell(missed, "WINAI5", t0 + 11 * min), true);
  assert.equal(R.mayTell(missed, "Raider18", t0 + 2 * min), true, "another machine tries at once");
  let x = gap, tries = 0;
  for (let m = 0; m < 48 * 60; m++) if (R.mayTell(x, "A", t0 + m * min)) (tries++, (x = R.settle(R.claim(x, "A", t0 + m * min), "A", t0 + m * min, false)));
  assert.equal(tries, R.MAX_TRIES, "a network with no phone and no Telegram isn't asked for ever");
  console.log("ok - told means somebody was told");
}
{
  // Legion7 (master) goes off; the backup can't send; the next machine does. The owner hears it once.
  const fleet = [
    { host: "IdrisLegion7", online: false, role: "primary" },
    { host: "WINAI5", online: true, role: "backup" },
    { host: "WIN-RAIDER", online: true, role: "workstation" },
  ];
  const can = { WINAI5: false, "WIN-RAIDER": true };
  let rec = { since: t0, holder: "IdrisLegion7" };
  const sent = [], tried = [];
  for (let m = 0; m < 180; m++) {
    const now = t0 + m * min;
    for (const me of ["WINAI5", "WIN-RAIDER"]) {
      if (R.wasTold(rec) || now - rec.since < NO_MASTER_ALERT_MS || !isAnnouncer(fleet, me, null, now) || !R.mayTell(rec, me, now)) continue;
      const node = fleet.find((n) => n.host === me);
      tried.push([me, m]);
      rec = R.settle(R.claim(rec, me, now), me, now, can[me]);
      node.cantTell = can[me] ? undefined : now;
      if (can[me]) sent.push([me, m]);
    }
  }
  assert.deepEqual(sent, [["WIN-RAIDER", 10]], "told in the same minute, once");
  assert.deepEqual(tried, [["WINAI5", 10], ["WIN-RAIDER", 10]]);
  assert.equal(R.wasTold(rec), true, "so 'is master again' will be said too");
  console.log("ok - a machine that can't send hands over");
}
{
  const day = "2026-12-25", names = { D: "Idris-2-16gb" };
  const seen = {}, out = [];
  for (let h = 0; h < 12; h++) {
    const now = t0 + h * 60 * min;
    for (const ev of R.foldDrops([{ key: `off:D:${1000 + h}`, text: `drop ${h}` }, { key: "review:1", text: "r" }], seen, names, day, now)) {
      if (seen[ev.key]) continue;
      seen[ev.key] = now;
      out.push(ev);
    }
  }
  assert.deepEqual(out.map((e) => e.key), ["off:D:1000", "review:1", "off:D:1001", "off:D:1002", "flap:D:2026-12-25"], "twelve drops: three told, then the pattern once");
  assert.match(out.at(-1).text, /Idris-2-16gb keeps dropping off: this is at least the 4th time in 24 hours\..*network cable/);
  // a machine that is simply off keeps its one key, and another machine's drops don't count towards it
  assert.deepEqual(R.foldDrops([{ key: "off:D:1000", text: "a" }], seen, names, day, t0).map((e) => e.key), ["off:D:1000"]);
  assert.deepEqual(R.foldDrops([{ key: "off:E:1000", text: "a" }], seen, names, day, t0).map((e) => e.key), ["off:E:1000"]);
  // three drops two days ago are forgotten
  assert.deepEqual(R.foldDrops([{ key: "off:D:2000", text: "a" }], { "off:D:1": t0, "off:D:2": t0, "off:D:3": t0 }, names, day, t0 + 48 * 60 * min).map((e) => e.key), ["off:D:2000"]);
  console.log("ok - a machine that keeps dropping is said once as a pattern");
}
console.log("all passed");
