/**
 * Rule 295: a look at a page never makes the whole server wait for another program.
 * Run: node scripts/test-standing-still.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = (name) => pathToFileURL(path.join(ROOT, "lib", `${name.replace(/^\.\//, "")}.ts`)).href;
registerHooks({ resolve: (s, c, next) => (/^\.\//.test(s) && !/\.\w+$/.test(s) ? { url: file(s), shortCircuit: true } : next(s, c)) });
const { findOnPath } = await import(file("onPath"));
const { runQuiet } = await import(file("runQuiet"));
const { rememberComputerName } = await import(file("computerName"));

let n = 0;
const t = async (name, fn) => {
  await fn();
  console.log(`ok ${++n} - ${name}`);
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-still-"));
const at = (...p) => path.join(dir, ...p);
try {
  for (const d of ["one", "two", "three", path.join("one", "folder.exe")]) fs.mkdirSync(at(d), { recursive: true });
  for (const f of ["one/tool", "one/tool.cmd", "two/tool.exe", "two/notes.txt", "three/other.bat"]) fs.writeFileSync(at(...f.split("/")), "", { mode: 0o755 });

  await t("a command is found where Windows would find it, in the order it would", () => {
    const env = { Path: `"${at("one")}";${at("missing")};;${at("two")};${at("two")}` };
    assert.deepEqual(findOnPath("tool", env, "win32"), [at("one", "tool.cmd"), at("two", "tool.exe")], "npm's script without an ending is no program");
    assert.deepEqual(findOnPath("tool.exe", env, "win32"), [at("two", "tool.exe")]);
    assert.deepEqual(findOnPath("other", env, "win32"), [], "its folder isn't on the PATH");
    assert.deepEqual(findOnPath("folder", env, "win32"), [], "a folder is no program");
    assert.deepEqual(findOnPath("notes.txt", env, "win32"), []);
    assert.deepEqual(findOnPath("tool", {}, "win32"), []);
  });
  await t("only a plain name is looked for", () => {
    for (const bad of ["..\\one\\tool", "one/tool", "tool & calc", "", "a b", "%PATH%"]) assert.deepEqual(findOnPath(bad, { PATH: dir }, "win32"), [], bad);
  });
  if (process.platform === "win32")
    await t("the same answer as Windows' own `where`, for programs that are here and one that isn't", () => {
      for (const name of ["node", "git", "cmd", "powershell", "where", "npm", "winget", "no-such-program-here"]) {
        const r = spawnSync("where", [name], { encoding: "utf8", windowsHide: true, cwd: dir });
        const real = r.status === 0 ? r.stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => /\.(com|exe|bat|cmd)$/i.test(l)) : [];
        const mine = findOnPath(name);
        assert.equal(mine[0]?.toLowerCase(), real[0]?.toLowerCase(), name);
        assert.equal(mine.length > 0, r.status === 0, name);
      }
    });

  await t("a program is run while everything else goes on", async () => {
    let ticks = 0;
    const tick = setInterval(() => ticks++, 10);
    const r = await runQuiet(process.execPath, ["-e", "setTimeout(() => { console.log('hello'); console.error('oops'); process.exitCode = 3 }, 300)"]);
    clearInterval(tick);
    assert.deepEqual([r.out.trim(), r.err.trim(), r.code], ["hello", "oops", 3]);
    assert.ok(ticks >= 10, `${ticks} ticks while it ran`);
    assert.equal((await runQuiet(process.execPath, ["-e", ""])).code, 0);
  });
  await t("one that isn't there, or takes too long, is told apart from an answer", async () => {
    assert.equal((await runQuiet("mc-no-such-program", [])).code, -1);
    const began = Date.now();
    assert.equal((await runQuiet(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], { timeoutMs: 300 })).code, -1);
    assert.ok(Date.now() - began < 5_000);
  });

  await t("the computer's name is asked for once", () => {
    const name = os.hostname();
    assert.equal(rememberComputerName(), name);
    const kept = os.hostname;
    assert.equal(rememberComputerName(), name);
    assert.equal(os.hostname, kept, "a second start changes nothing");
    const began = performance.now();
    for (let i = 0; i < 20_000; i++) os.hostname();
    assert.ok(performance.now() - began < 200, "20,000 times in no time");
  });
  await t("it is the first thing the server does", () => {
    const src = fs.readFileSync(path.join(ROOT, "instrumentation.ts"), "utf8");
    assert.ok(src.indexOf("rememberComputerName") > 0 && src.indexOf("rememberComputerName") < src.indexOf("preferHermesLauncher"));
  });

  await t("what is made anew every few minutes reads a transcript on, never whole", () => {
    for (const f of ["sessionDigest", "sessions", "transcriptIndex", "autopilot"]) {
      const src = fs.readFileSync(path.join(ROOT, "lib", `${f}.ts`), "utf8");
      assert.ok(/\breadOn\(/.test(src) && !/\beachLine\(/.test(src), f);
    }
  });
  await t("nothing new makes the server wait for a program", () => {
    // What may: someone pressed Stop, a server that is only just starting, a question asked once in an install's life.
    const may = { "lib/sessionActions.ts": 5, "lib/terminal.ts": 1, "lib/abacusSessions.ts": 1 };
    const found = {};
    const walk = (d) => {
      for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
        const p = `${d}/${e.name}`;
        if (e.isDirectory()) walk(p);
        else if (/\.tsx?$/.test(e.name)) {
          const src = fs.readFileSync(path.join(ROOT, p), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
          const c = (src.match(/\b(?:spawnSync|execFileSync|execSync)\(/g) ?? []).length;
          if (c) found[p] = c;
        }
      }
    };
    walk("lib");
    walk("app");
    assert.deepEqual(found, may, "use runQuiet (lib/runQuiet.ts) or findOnPath (lib/onPath.ts) instead");
  });
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${n} tests passed`);
