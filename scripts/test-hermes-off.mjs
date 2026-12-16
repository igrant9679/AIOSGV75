import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests rule 177 in lib/hermesBin.ts: HERMES_BIN=off switches Hermes off on a machine, and an "off" is never
// replaced by the launcher found on disk (an EMPTY HERMES_BIN is, which is why "off" exists).
// Run: node --experimental-strip-types scripts/test-hermes-off.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const B = await import(pathToFileURL(path.join(here, "..", "lib", "hermesBin.ts")).href);
let n = 0;
const t = (name, fn) => { fn(); n++; console.log(`ok ${n} - ${name}`); };

const saved = { bin: process.env.HERMES_BIN, cmd: process.env.HERMES_CMD, lad: process.env.LOCALAPPDATA };
const fake = fs.mkdtempSync(path.join(os.tmpdir(), "hermes-off-"));
fs.mkdirSync(path.join(fake, "hermes", "bin"), { recursive: true });
const launcher = path.join(fake, "hermes", "bin", "hermes.exe");
fs.writeFileSync(launcher, "");
process.env.LOCALAPPDATA = fake;

try {
  t("off, none, disabled and no switch Hermes off; paths and unset don't", () => {
    for (const v of ["off", "OFF", " off ", "none", "disabled", "no"]) { process.env.HERMES_BIN = v; assert.equal(B.hermesSwitchedOff(), true, v); }
    for (const v of ["", "hermes", "C:\\x\\hermes.exe", "office"]) { process.env.HERMES_BIN = v; assert.equal(B.hermesSwitchedOff(), false, v); }
    delete process.env.HERMES_BIN;
    assert.equal(B.hermesSwitchedOff(), false);
  });

  if (process.platform === "win32") {
    t("an unset HERMES_BIN is filled in from the launcher (why an empty value can't mean off)", () => {
      delete process.env.HERMES_BIN;
      assert.equal(B.preferHermesLauncher(), launcher);
      assert.equal(process.env.HERMES_BIN, launcher);
    });
    t("HERMES_BIN=off is left alone even though the launcher is there", () => {
      process.env.HERMES_BIN = "off";
      process.env.HERMES_CMD = "off -z {input}";
      assert.equal(B.preferHermesLauncher(), null);
      assert.equal(process.env.HERMES_BIN, "off");
      assert.equal(process.env.HERMES_CMD, "off -z {input}");
    });
  }
} finally {
  for (const [k, v] of [["HERMES_BIN", saved.bin], ["HERMES_CMD", saved.cmd], ["LOCALAPPDATA", saved.lad]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  fs.rmSync(fake, { recursive: true, force: true });
}
console.log(`\n${n} tests passed`);
