import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
// Rule 154: every suggested watch passes the watcher's own checks unchanged. Run: node scripts/test-watch-suggestions.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const load = (f) => import(pathToFileURL(path.join(here, "..", "lib", f)).href);
const { WATCH_SUGGESTIONS } = await load("watchSuggestions.ts");
const W = await load("webWatchRules.ts");
const keys = new Set();
for (const g of WATCH_SUGGESTIONS) {
  assert.ok(!keys.has(g.key), `duplicate ${g.key}`);
  keys.add(g.key);
  const r = W.cleanWatch({ name: g.name, url: g.url, every: g.every, render: "fast", focus: g.focus, notifyWhen: g.notifyWhen });
  assert.ok(!("error" in r), `${g.key}: ${r.error}`);
  assert.equal(r.watch.notifyWhen, g.notifyWhen, `${g.key}: notifyWhen was cut (over 500 characters)`);
  assert.equal(r.watch.focus, g.focus, `${g.key}: focus was cut`);
  assert.equal(r.watch.every, g.every);
}
console.log(`ok - ${WATCH_SUGGESTIONS.length} suggested watches pass cleanWatch\n1 test passed`);
