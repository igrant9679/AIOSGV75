// node --experimental-transform-types scripts/test-vault-copy.mjs — the vault's nightly copy made for real (lib/vaultBackup.ts, rule 61):
// into a made-up repository on this computer, with the connection coming and going. No GitHub, no sign-in.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-copy-"));
const vault = path.join(dir, "vault");
const bare = path.join(dir, "notes.git");
const conf = path.join(vault, "Agentic OS", "Cluster", "vault-backup.json");
fs.mkdirSync(path.dirname(conf), { recursive: true });
fs.mkdirSync(path.join(dir, "app"));
fs.writeFileSync(conf, JSON.stringify({ repo: "nina/notes", enabled: true, hour: 2 }));

const stub = (code) => `data:text/javascript,${encodeURIComponent(code)}`;
const V = JSON.stringify(vault);
const STUBS = {
  "./vault": stub(`export const vaultInfo = () => ({ root: ${V}, base: ${V} + "/Agentic OS" }); export const vaultAvailable = async () => true;`),
  "./runners": stub(`export const cleanEnv = () => ({ ...process.env });`),
  "./cluster": stub(`export const readConfig = async () => ({ label: "Office PC" });`),
};
registerHooks({
  resolve: (s, c, next) => (STUBS[s] ? { url: STUBS[s], shortCircuit: true } : next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)),
  load: (url, c, next) => {
    const got = next(url, c);
    if (!url.endsWith("/vaultBackup.ts")) return got;
    const was = String(got.source);
    const now = was.replace(/await canBackupHere\(c\.repo\)/g, "true"); // GitHub's own program isn't asked
    assert.notEqual(now, was);
    return { ...got, source: now };
  },
});

const git = (...a) => execFileSync("git", ["--git-dir", bare, ...a], { encoding: "utf8" });
execFileSync("git", ["init", "-q", "--bare", bare]);
git("symbolic-ref", "HEAD", "refs/heads/main");
/** where the address on GitHub leads to: for getting, and for sending */
const net = (gets, sends = gets) => {
  const to = (ok) => (ok ? bare : path.join(dir, "gone.git")).replace(/\\/g, "/");
  Object.assign(process.env, {
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: `url.${to(gets)}.insteadOf`,
    GIT_CONFIG_VALUE_0: "https://github.com/nina/notes.git",
    GIT_CONFIG_KEY_1: `url.${to(sends)}${gets === sends ? "" : "/"}.pushInsteadOf`,
    GIT_CONFIG_VALUE_1: "https://github.com/nina/notes.git",
  });
};
const note = (name, text) => fs.writeFileSync(path.join(vault, name), text);
const there = () => git("ls-tree", "-r", "--name-only", "-z", "main").split("\0").filter(Boolean);
const lastAt = () => JSON.parse(fs.readFileSync(conf, "utf8")).lastAt;

process.chdir(path.join(dir, "app"));
const { runBackup } = await import("../lib/vaultBackup.ts");
let n = 0;
const t = async (name, fn) => {
  await fn();
  n++;
  console.log("ok", name);
};
try {
  const LONG = "Water the beds on Monday and the herbs on Thursday.\n".repeat(30);
  await t("the first copy can't be sent: no night is counted, and the next one brings every note", async () => {
    note("beds.md", LONG);
    net(true, false);
    await assert.rejects(runBackup(), /git push/);
    assert.equal(lastAt(), undefined);
    net(false);
    await assert.rejects(runBackup(), /Didn't copy: the last copy on GitHub couldn't be read/);
    assert.equal(lastAt(), undefined, "offline twice is not a copy");
    net(true);
    assert.match(await runBackup(), /^Copied 1 changed file to nina\/notes/);
    assert.deepEqual(there(), ["beds.md"]);
    assert.ok(lastAt() > 0);
  });
  await t("…nor a later one: what couldn't be sent is sent when the connection is back", async () => {
    const before = lastAt();
    note("hens.md", LONG);
    net(true, false);
    await assert.rejects(runBackup(), /git push/);
    net(false);
    await assert.rejects(runBackup(), /couldn't be read/);
    assert.equal(lastAt(), before);
    net(true);
    assert.match(await runBackup(), /^Copied 1 changed file/);
    assert.deepEqual(there(), ["beds.md", "hens.md"]);
    assert.match(await runBackup(), /^No changes since the last copy\./);
  });
  await t("a note that got another name and a key the same night stays out", async () => {
    fs.renameSync(path.join(vault, "beds.md"), path.join(vault, "beds 2027.md"));
    note("beds 2027.md", `${LONG}the pump's key: ghp_${"a1".repeat(18)}\n`);
    const said = await runBackup();
    assert.match(said, /held back \(they look like they hold a key\): beds 2027\.md/);
    assert.ok(!git("log", "-p", "main").includes("ghp_"), "the key is nowhere in the repository");
    assert.ok(!there().includes("beds 2027.md"));
    note("beds 2027.md", LONG);
    assert.match(await runBackup(), /^Copied 1 changed file/);
    assert.deepEqual(there(), ["beds 2027.md", "hens.md"]);
  });
  await t("one that only got another name is copied", async () => {
    fs.renameSync(path.join(vault, "hens.md"), path.join(vault, "the hens.md"));
    assert.match(await runBackup(), /^Copied \d changed files? to/);
    assert.deepEqual(there(), ["beds 2027.md", "the hens.md"]);
  });
  console.log(`${n} passed`);
} finally {
  process.chdir(os.tmpdir());
  for (let i = 0; i < 20; i++)
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((done) => setTimeout(done, 250));
    }
}
