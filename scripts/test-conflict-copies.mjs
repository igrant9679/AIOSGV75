// node --experimental-strip-types scripts/test-conflict-copies.mjs : leftovers of OneDrive write conflicts (rule 227)
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
registerHooks({ resolve: (s, c, next) => next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { losesDevice, otherChoice, stateCopyOf, sweepStateCopies } = await import("../lib/conflictCopies.ts");

const hosts = ["MAIN-PC", "WIN-06", "Small"];
assert.equal(stateCopyOf("push-MAIN-PC.json", hosts), "push.json");
assert.equal(stateCopyOf("push-main-pc-12.json", hosts), "push.json");
assert.equal(stateCopyOf("no-master-WIN-06.json", hosts), "no-master.json", "a name that ends in a number");
assert.equal(stateCopyOf("no-master-WIN-06-2.json", hosts), "no-master.json");
assert.equal(stateCopyOf("push-Other.json", hosts), null, "not a machine of this network");
assert.equal(stateCopyOf("self-test-notes.json", hosts), null);
assert.equal(stateCopyOf("push.json", hosts), null, "the real file");
for (const keep of ["settings-Small.json", "people-Small.json", "environments-Small.json", "board-dismissed-Small.json", "retired-Small.json", "front-door-Small.json"]) assert.equal(stateCopyOf(keep, hosts), null, keep);

const a = { endpoint: "a", label: "Windows (Edge)", at: 5 };
assert.equal(losesDevice({ subs: [a] }, { subs: [a] }), false);
assert.equal(losesDevice({ subs: [a] }, { subs: [{ endpoint: "b", label: "Windows (Edge)", at: 9 }] }), false, "signed up again since");
assert.equal(losesDevice({ subs: [a] }, { subs: [{ endpoint: "b", label: "Windows (Edge)", at: 1 }] }), true);
assert.equal(losesDevice({ subs: [{ ...a, pid: "sam" }] }, { subs: [{ endpoint: "b", label: "Windows (Edge)", at: 9 }] }), true, "somebody else's");
assert.equal(losesDevice(null, { subs: [] }), false);

const bk = { repo: "me/notes", enabled: true, hour: 2, lastAt: 9 };
assert.equal(otherChoice({ ...bk, lastAt: 1, lastTryBy: "Small" }, bk), false, "only an older result");
assert.equal(otherChoice({ ...bk, hour: 4 }, bk), true);
assert.equal(otherChoice({ ...bk, enabled: false }, bk), true);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-copies-"));
try {
  const put = (f, v, ageH) => {
    fs.writeFileSync(path.join(dir, f), JSON.stringify(v));
    const t = Date.now() / 1000 - ageH * 3600;
    fs.utimesSync(path.join(dir, f), t, t);
  };
  put("push.json", { subs: [{ endpoint: "new", label: "Windows (Edge)", at: 9 }] }, 0);
  put("push-Small.json", { subs: [{ endpoint: "old", label: "Windows (Edge)", at: 1 }] }, 5);
  put("push-Small-2.json", { subs: [{ endpoint: "phone", label: "iPhone (Safari)", at: 1 }] }, 5);
  put("quiet.json", {}, 0);
  put("quiet-WIN-06.json", {}, 5);
  put("quiet-WIN-06-2.json", {}, 0.2);
  put("vault-backup.json", bk, 0);
  put("vault-backup-Small.json", { ...bk, lastAt: 1 }, 5);
  put("vault-backup-Small-2.json", { ...bk, hour: 4 }, 5);
  put("no-master-Small.json", {}, 5);
  put("settings-Small.json", {}, 5);
  assert.equal(await sweepStateCopies(dir, hosts), 3);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["no-master-Small.json", "push-Small-2.json", "push.json", "quiet-WIN-06-2.json", "quiet.json", "settings-Small.json", "vault-backup-Small-2.json", "vault-backup.json"]);
  assert.equal(await sweepStateCopies(path.join(dir, "nowhere"), hosts), 0);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log("conflict copies: all tests pass");
