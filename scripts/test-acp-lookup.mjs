/**
 * Where an ACP agent's program is (lib/acpAgents.ts): asked for every shared summary, looked up once in ten minutes.
 * Windows only (`where`). Run: node scripts/test-acp-lookup.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

if (process.platform !== "win32") {
  console.log("skipped: Windows only");
  process.exit(0);
}
const LIB = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "lib");
const file = (name) => pathToFileURL(path.join(LIB, `${name.replace(/^\.\//, "")}.ts`)).href;
registerHooks({ resolve: (s, c, next) => (/^\.\//.test(s) && !/\.\w+$/.test(s) ? { url: file(s), shortCircuit: true } : next(s, c)) });

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-lookup-"));
const other = path.join(dir, "other");
fs.mkdirSync(other);
const exe = path.join(dir, "mc-test-agent.cmd");
fs.writeFileSync(exe, "@echo off\r\n");
const was = process.env.PATH;
let clock = Date.now();
Date.now = () => clock;
try {
  process.env.PATH = `${dir};${was}`;
  const { resolveAcpCommand, acpInstalled } = await import(file("acpAgents"));
  const same = (a, b, say) => assert.equal(a?.toLowerCase(), b?.toLowerCase(), say);
  same(resolveAcpCommand("mc-test-agent"), exe);
  process.env.PATH = `${other};${was}`;
  same(resolveAcpCommand("mc-test-agent"), exe, "kept: Windows isn't asked again");
  const moved = path.join(other, "mc-test-agent.cmd");
  fs.renameSync(exe, moved);
  same(resolveAcpCommand("mc-test-agent"), moved, "the program is gone from there: looked up at once");
  fs.rmSync(moved);
  assert.equal(resolveAcpCommand("mc-test-agent"), null);
  fs.writeFileSync(moved, "@echo off\r\n");
  assert.equal(acpInstalled("mc-test-agent"), false, "a miss is believed for a minute");
  clock += 61_000;
  assert.equal(acpInstalled("mc-test-agent"), true, "installed since");
  assert.equal(resolveAcpCommand("bad name & more"), null);
  same(resolveAcpCommand(moved), moved);
  console.log("ACP lookup: ok");
} finally {
  process.env.PATH = was;
  fs.rmSync(dir, { recursive: true, force: true });
}
