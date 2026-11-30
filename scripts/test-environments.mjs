// node scripts/test-environments.mjs — environments' pure rules (lib/environmentsRules.ts, rule 62)
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "environmentsRules.ts")).href);
let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok", name); };
const secret = "A".repeat(40);

t("an environment key names its environment; a relay key or 'home' doesn't", () => {
  assert.equal(R.envIdOfKey(`mce_communityforce_${secret}`), "communityforce");
  assert.equal(R.envIdOfKey(`mce_lsi-ops_${secret}`), "lsi-ops");
  assert.equal(R.envIdOfKey(`mce_home_${secret}`), null);
  assert.equal(R.envIdOfKey(`mce_CF_${secret}`), null);
  assert.equal(R.envIdOfKey(`mce_cf_short`), null);
  assert.equal(R.envIdOfKey("x".repeat(48)), null);
  assert.equal(R.envIdOfKey(undefined), null);
});
t("ids from names", () => {
  assert.equal(R.envIdFrom("CommunityForce"), "communityforce");
  assert.equal(R.envIdFrom("LSI Media Ops!"), "lsi-media-ops");
  assert.equal(R.envIdFrom("Home"), "env-home");
  assert.equal(R.envIdFrom("é"), "env-e");
  assert.ok(R.ENV_ID_RE.test(R.envIdFrom("A very long environment name that keeps going and going")));
});
t("a row and its concerns from an overview", () => {
  const now = Date.parse("2026-11-29T20:00:00Z");
  const overview = {
    machines: [{ online: true, issues: ["Ollama: not answering"] }, { online: false, issues: [] }, { online: true }],
    counts: { working: 2, jobsActive: 1, failed24h: 3 },
    work: { open: 40, yours: 12 },
    accounts: [{ status: "limited" }, { status: "ok" }],
    schedules: [{ ok: true }, { ok: false }],
    backup: { lastAt: "2026-11-27T20:00:00Z" },
    paused: false,
  };
  const r = R.envRow("cf", "CommunityForce", { at: now - 30 * 60000, overview }, now);
  assert.deepEqual([r.machines, r.machinesOn, r.working, r.failed24h, r.workOpen, r.yours, r.loginsAtLimit, r.schedulesFailing, r.issues, r.backupAgeHours], [3, 2, 2, 3, 40, 12, 1, 1, 1, 48]);
  assert.deepEqual(R.envConcerns(r, 12, now), ["1 of 3 machines off", "3 jobs didn't finish", "1 login at the limit", "1 schedule failing", "1 machine warning", "vault backup 48 h old"]);
  const none = R.envRow("x", "X", null, now);
  assert.deepEqual([none.machines, none.workOpen, none.at], [0, null, null]);
  assert.deepEqual(R.envConcerns(none, 12, now), ["no report yet"]);
  assert.deepEqual(R.envConcerns(R.envRow("y", "Y", { at: now - 20 * 3600e3, overview: { machines: [] } }, now), 12, now), ["report is 20 h old"]);
  assert.match(R.envConcerns(R.envRow("z", "Z", { at: now, error: "no machine connected" }, now), 12, now)[0], /^no report: no machine connected/);
});
t("the comparison table", () => {
  const now = Date.now();
  const md = R.rowsMarkdown([R.envRow("home", "This fleet", { at: now, overview: { machines: [{ online: true }], counts: {}, work: { open: 5, yours: 2 } } }, now), R.envRow("cf", "Community|Force", null, now)], now);
  const lines = md.split("\n");
  assert.equal(lines.length, 4);
  assert.match(lines[2], /^\| This fleet \| 1\/1 \| 0 \| 0 \| 0 \| 5 \| 2 \|/);
  assert.match(lines[3], /Community\/Force .* none \|$/);
});
console.log(`${n} tests passed`);
