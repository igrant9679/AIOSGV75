import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// server.cmd's end (rule 298): the REAL file with a stand-in server, another port and a stand-in for the scheduled task.
// Every machine starts with this file, so what it does when the server ends is run here, not read.
// Run: node scripts/test-server-cmd.mjs (Windows; elsewhere there is nothing to test)
if (process.platform !== "win32") {
  console.log("ok - server.cmd is Windows' (skipped here)");
  process.exit(0);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const real = fs.readFileSync(path.join(here, "..", "server.cmd"), "utf8");
assert.ok(real.includes("\r\n"), "Windows line ends");
const stand = (text) => {
  const t = text
    .replaceAll(":3000 ", ":39871 ")
    .replaceAll('"%SystemRoot%\\System32\\schtasks.exe"', 'echo asked>>"data\\asked.txt" & rem')
    .replaceAll("-n 61 127", "-n 3 127")
    .replaceAll("-n 4 127", "-n 2 127");
  assert.ok(!t.includes(":3000 ") && !t.includes("schtasks.exe"), "the test must not touch the real port or the real task");
  return t;
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), "mc-server-cmd-"));
const make = (name, { code, steady = true, wait = 0, text = real }) => {
  const dir = path.join(root, name);
  fs.mkdirSync(path.join(dir, "node_modules/next/dist/bin"), { recursive: true });
  fs.mkdirSync(path.join(dir, "data"));
  if (steady) fs.writeFileSync(path.join(dir, "data/server.steady"), "");
  // the stand-in: says that it runs, waits, and ends with the wanted code
  fs.writeFileSync(path.join(dir, "node_modules/next/dist/bin/next"), `require("fs").writeFileSync("data/args.txt", process.argv.slice(2).join(" ")); setTimeout(() => process.exit(${code}), ${wait});`);
  fs.writeFileSync(path.join(dir, "server.cmd"), stand(text));
  return dir;
};
const has = (dir, f) => fs.existsSync(path.join(dir, "data", f));
const read = (dir, f) => fs.readFileSync(path.join(dir, "data", f), "utf8");
const run = (dir) => {
  const t = Date.now();
  const r = spawnSync("cmd.exe", ["/d", "/c", path.join(dir, "server.cmd"), "--log"], { cwd: dir, encoding: "utf8", windowsHide: true, timeout: 30_000 });
  return { ms: Date.now() - t, out: `${r.stdout}${r.stderr}`.trim() };
};

try {
  let d = make("crash", { code: 1 });
  let r = run(d);
  assert.equal(read(d, "args.txt"), "start -H 127.0.0.1");
  assert.match(read(d, "server.log"), /server\.cmd: starting =====[\s\S]*server ended, exit code 1 =====/);
  assert.equal(read(d, "asked.txt").trim(), "asked", "the watchdog is asked to look, once");
  assert.equal(has(d, "server.steady"), false);
  assert.equal(r.out, "", "nothing is written to a window");
  console.log("ok - the server ended by itself: its number is written down and the watchdog looks at once");

  d = make("native", { code: -1073740791 });
  run(d);
  assert.match(read(d, "server.log"), /exit code -1073740791 =====/);
  assert.ok(has(d, "asked.txt"));

  d = make("planned", { code: -1 });
  r = run(d);
  assert.match(read(d, "server.log"), /exit code -1 =====/);
  assert.ok(has(d, "asked.txt"));
  assert.ok(r.ms >= 1_900, "ended by a program (an update): it is given time to start it itself");
  console.log("ok - a crash's own number, and the longer wait after an update");

  d = make("loop", { code: 1, steady: false });
  run(d);
  assert.equal(has(d, "asked.txt"), false, "a server that died at once is left to the 5-minute round");
  console.log("ok - a server that can't start isn't started over and over");

  // an update replaces server.cmd while the old one waits for its server: cmd.exe goes on in the NEW file, by position
  const cut = real.indexOf('set "MC_CODE=');
  assert.ok(cut > 0 && real.slice(0, cut).trimEnd().endsWith('>> "data\\server.log" 2>&1'), "nothing comes between the server's own line and what follows it");
  const before = `${real.slice(0, cut)}echo ===== %date% %time% server.cmd: server ended, exit code %errorlevel% =====>> "data\\server.log"\r\n`;
  d = make("replaced", { code: 1, wait: 1_500, text: before });
  const p = spawn("cmd.exe", ["/d", "/c", path.join(d, "server.cmd"), "--log"], { cwd: d, windowsHide: true });
  let said = "";
  p.stdout.on("data", (x) => (said += x));
  p.stderr.on("data", (x) => (said += x));
  await new Promise((ok) => setTimeout(ok, 700));
  fs.writeFileSync(path.join(d, "server.cmd"), stand(real));
  await new Promise((ok) => p.on("close", ok));
  assert.match(read(d, "server.log"), /exit code 1 =====/);
  assert.ok(has(d, "asked.txt"), "the new end of the file is used");
  assert.equal(said.trim(), "", "no half line was run as a command");
  console.log("ok - replaced by an update while it runs: it goes on in the new file at the right place");
} finally {
  for (let i = 0; i < 20; i++) {
    try {
      fs.rmSync(root, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((ok) => setTimeout(ok, 200));
    }
  }
}
