// Rule 327: what a server has loaded before an update stays there when the update takes its files away.
// Run: node --experimental-strip-types scripts/test-held-code.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { midUpdateError } from "../lib/versionWatchRules.ts";
import { holdCode } from "../lib/holdCode.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-held-"));
const make = (name, parts) => {
  const server = path.join(dir, name);
  fs.mkdirSync(path.join(server, "chunks"), { recursive: true });
  // as webpack's own runtime asks for a part: by a name made at that moment, from its own folder
  fs.writeFileSync(path.join(server, "webpack-runtime.js"), `exports.part = (id) => require("./chunks/" + id + ".js");`);
  for (const [k, v] of Object.entries(parts)) fs.writeFileSync(path.join(server, "chunks", k), v);
  return server;
};
try {
  const parts = { "11.aa.js": "globalThis.__ran = (globalThis.__ran ?? 0) + 1; exports.id = 11;", "22.bb.js": "exports.id = 22;", "33.cc.js": "this is not code", "note.txt": "x" };
  const held = make("held", parts);
  const bare = make("bare", parts);
  const run = (server) => createRequire(path.join(dir, "x.js"))(path.join(server, "webpack-runtime.js"));
  const [a, b] = [run(held), run(bare)];
  assert.equal(a.part("22.bb").id, 22);
  assert.equal(b.part("22.bb").id, 22);
  assert.deepEqual(await holdCode(held), { held: 2, missed: 1 }, "a part that can't be read stops nothing");
  for (const s of [held, bare]) fs.rmSync(path.join(s, "chunks"), { recursive: true, force: true });
  assert.equal(a.part("11.aa").id, 11, "never asked for before the update");
  assert.equal(globalThis.__ran, 1);
  let said = "";
  try {
    b.part("11.aa");
  } catch (e) {
    said = e.message;
  }
  assert.match(said, /Cannot find module '\.\/chunks\/11\.aa\.js'/, "as it was");
  assert.match(midUpdateError(said), /middle of updating/);
  // a new build in the same place, its parts named by what is in them: the old server keeps its own
  fs.mkdirSync(path.join(held, "chunks"));
  fs.writeFileSync(path.join(held, "chunks", "11.zz.js"), "exports.id = 'new';");
  assert.equal(a.part("11.aa").id, 11);
  assert.deepEqual(await holdCode(path.join(dir, "nothing")), { held: 0, missed: 0 });
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log("ok - held code");
