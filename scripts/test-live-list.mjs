// Unit test for rule 392: a long list on an open page brings what moves, not every finished entry again. Run: node scripts/test-live-list.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const L = await import("../lib/liveListRules.ts");
const P = await import("../lib/answerPartsRules.ts");
let n = 0;
const t = async (name, fn) => {
  await fn();
  console.log(`ok ${++n} - ${name}`);
};
const tag = (s) => createHash("sha1").update(s).digest("base64url").slice(0, 12);
const mission = (i, status = "done", more = {}) => ({ id: `m${i}`, title: `Beds ${i}`, prompt: "Plan the beds. ".repeat(600), status, results: [], createdAt: i, ...more });
const isLive = (m) => m.status === "running";
const list = [mission(5, "running"), mission(4), mission(3, "running"), mission(2, "error"), mission(1)];
const size = (x) => JSON.stringify(x).length;

await t("split and put together again it is the same list, in the same order", () => {
  const s = L.splitLive(list, isLive);
  assert.deepEqual(s.live.map((x) => x.id), ["m5", "m3"]);
  assert.deepEqual(L.joinLive(s), list);
  assert.deepEqual(L.joinLive({}), []);
  assert.deepEqual(L.joinLive({ order: ["m9"], live: [], rest: [] }), [], "a name without its entry is left out");
});
await t("a look without news brings nothing and draws nothing", async () => {
  const look = P.looker();
  const ask = (x) => async (have) => JSON.parse(JSON.stringify(P.partsOf(have, { ...L.splitLive(x, isLive) }, tag)));
  const first = await look(ask(list));
  const again = await look(ask(list));
  assert.equal(again, first);
  assert.equal(L.joinLive(again), L.joinLive(first), "the very same list");
  assert.ok(size(P.partsOf(P.haveOf(first), { ...L.splitLive(list, isLive) }, tag)) < 200);
});
await t("while one runs only what runs travels; when it ends the page has it once, as it ended", async () => {
  const look = P.looker();
  let sent = 0;
  const ask = (x) => async (have) => {
    const a = JSON.parse(JSON.stringify(P.partsOf(have, { ...L.splitLive(x, isLive) }, tag)));
    sent = size(a);
    return a;
  };
  await look(ask(list));
  const whole = sent;
  const moved = [mission(5, "running", { results: [{ text: "Two beds" }] }), ...list.slice(1)];
  assert.deepEqual(L.joinLive(await look(ask(moved))), moved);
  assert.ok(sent < whole / 2, `${sent} of ${whole}`);
  const ended = [mission(5, "done", { results: [{ text: "Three beds" }] }), ...list.slice(1)];
  assert.deepEqual(L.joinLive(await look(ask(ended))), ended);
  assert.deepEqual(L.joinLive(await look(ask(ended.slice(0, 4)))), ended.slice(0, 4), "one that was removed is gone");
});
await t("a machine that answers whole is read too", () => {
  assert.deepEqual(L.missionsOf({ missions: list }), list);
  assert.deepEqual(L.missionsOf({ ...L.splitLive(list, isLive) }), list);
  assert.deepEqual(L.missionsOf({}), []);
});
await t("the pages with long lists look through useParts; nothing else fetches these lists whole every few seconds", () => {
  for (const [file, api] of [["components/MissionsSection.tsx", "/api/missions"], ["components/ArenaSection.tsx", "/api/missions"], ["components/OverviewSection.tsx", "/api/missions"], ["components/hub/RunsSection.tsx", "/api/runs"], ["components/hub/RemoteLogPanel.tsx", "/api/hub/actions"], ["components/store.tsx", "/api/approvals"]]) {
    const s = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.match(s, new RegExp(`useParts<[^\\n]*\\("${api}"`), file);
    assert.ok(!s.includes(`await fetch("${api}")`), `${file} fetches ${api} whole`);
  }
});
console.log(`${n} checks passed`);
