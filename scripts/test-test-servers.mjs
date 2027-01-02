// Rule 332: whose memory it is. Test servers a coding session left running are named, the session is told, the owner can stop one.
// node --experimental-transform-types scripts/test-test-servers.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";

const stubs = {
  "./sessions": `export const liveClaudeProcesses = async () => new Map([["cccccccc-3", { pid: ${process.pid}, name: "Kitchen", status: "busy", updatedAt: 0 }]]);`,
  "./cluster": `export const readConfig = async () => ({ label: "Workshop" });`,
};
registerHooks({
  resolve: (s, c, next) => (s in stubs ? { url: `stub:${s}`, shortCircuit: true } : next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)),
  load: (u, c, next) => (u.startsWith("stub:") ? { format: "module", source: stubs[u.slice(5)], shortCircuit: true } : next(u, c)),
});
const R = await import("../lib/testServerRules.ts");

let n = 0;
const ok = (what, f) => {
  f();
  n++;
  console.log(`ok ${what}`);
};
const GB = 1024 ** 3;
const T0 = Date.UTC(2026, 11, 31, 12);
const H = 3_600_000;
const NEXT = (dir) => `"C:\\Program Files\\nodejs\\node.exe" "${dir}\\node_modules\\next\\dist\\bin\\next" dev --port 3005`;
const SERVER = (dir) => `"C:\\Program Files\\nodejs\\node.exe" ${dir}\\node_modules\\next\\dist\\server\\lib\\start-server.js`;
const p = (pid, parent, cmd, gb = 0.1, born = T0 + pid, name = "node.exe") => ({ pid, parent, name, cmd, born, bytes: gb * GB });

ok("a command line says what it serves, and builds, tests and real servers are none", () => {
  const yes = {
    "next dev": [NEXT("C:\\Users\\a\\garden-shop"), SERVER("C:\\Users\\a\\garden-shop"), '"node"   "C:\\Users\\a\\garden-shop\\node_modules\\.bin\\\\..\\next\\dist\\bin\\next" dev --webpack -p 3199', "node /home/a/shop/node_modules/next/dist/bin/next dev"],
    vite: ["node C:\\w\\app\\node_modules\\vite\\bin\\vite.js", '"node" "C:\\w\\app\\node_modules\\vite\\bin\\vite.js" --host', "node C:\\w\\app\\node_modules\\vite\\bin\\vite.js dev"],
    "tsx watch": ["node C:\\w\\app\\node_modules\\tsx\\dist\\cli.mjs watch server/index.ts"],
    "webpack serve": ["node C:\\w\\app\\node_modules\\webpack-cli\\bin\\cli.js serve", "node C:\\w\\app\\node_modules\\webpack-dev-server\\bin\\webpack-dev-server.js"],
    "astro dev": ["node C:\\w\\app\\node_modules\\astro\\astro.js dev"],
    storybook: ["node C:\\w\\app\\node_modules\\storybook\\bin\\index.cjs dev -p 6006"],
    nodemon: ["node C:\\w\\app\\node_modules\\nodemon\\bin\\nodemon.js server.js"],
  };
  for (const [tool, cmds] of Object.entries(yes)) for (const c of cmds) assert.equal(R.servesTests(c), tool, c);
  for (const c of [
    'node "C:\\Users\\a\\control\\node_modules\\next\\dist\\bin\\next" start -H 127.0.0.1',
    "node C:\\w\\app\\node_modules\\next\\dist\\bin\\next build",
    "node C:\\w\\app\\node_modules\\vite\\bin\\vite.js build",
    "node C:\\w\\app\\node_modules\\vite\\bin\\vite.js preview",
    "node C:\\w\\app\\node_modules\\vitest\\vitest.mjs run",
    "node C:\\w\\app\\node_modules\\tsx\\dist\\cli.mjs server/index.ts",
    "node C:\\Users\\a\\AppData\\Roaming\\npm\\node_modules\\gateway\\dist\\index.js gateway",
    "python manage.py runserver",
    "",
    undefined,
  ]) assert.equal(R.servesTests(c), null, String(c));
});

ok("the project is the folder that holds node_modules, also with spaces, a monorepo or pnpm's own folders", () => {
  assert.equal(R.projectFolder(NEXT("C:\\Users\\a\\garden-shop")), "C:\\Users\\a\\garden-shop");
  assert.equal(R.projectFolder(NEXT("D:\\My Work\\Garden Shop")), "D:\\My Work\\Garden Shop");
  assert.equal(R.projectFolder(SERVER("C:\\Users\\a\\garden-shop")), "C:\\Users\\a\\garden-shop");
  assert.equal(R.projectFolder("node C:\\w\\shop\\node_modules\\.pnpm\\next@16\\node_modules\\next\\dist\\bin\\next dev"), "C:\\w\\shop");
  assert.equal(R.projectFolder("node C:\\w\\server.js"), null);
  assert.equal(R.projectName("C:\\Users\\a\\garden-shop"), "garden-shop");
  assert.equal(R.projectName("C:\\w\\shop\\apps\\web"), "shop");
  assert.equal(R.projectName("C:\\app"), "app");
  assert.equal(R.projectName("/home/a/shop/"), "shop");
  assert.ok(R.inFolder("C:\\w\\shop\\apps\\web", "c:/w/shop"));
  assert.ok(!R.inFolder("C:\\w\\shop-two", "C:\\w\\shop"));
});

const SHOP = "C:\\Users\\a\\garden-shop";
const list = [
  p(10, 1, "claude", 0.5, T0, "claude.exe"),
  p(20, 10, 'bash -c "npm run dev"', 0.01, T0 + 20, "bash.exe"),
  p(30, 20, NEXT(SHOP), 0.2),
  p(40, 30, SERVER(SHOP), 8),
  p(50, 40, `node ${SHOP}\\.next\\postcss.js`, 0.3),
  p(60, 1, 'node "C:\\control\\node_modules\\next\\dist\\bin\\next" start', 0.6),
  p(70, 60, "node C:\\w\\inside\\node_modules\\vite\\bin\\vite.js", 1),
  p(80, 999, "node C:\\w\\orphan\\node_modules\\vite\\bin\\vite.js", 2.5),
  p(90, 1, "node C:\\control\\node_modules\\next\\dist\\bin\\next dev", 3),
  p(95, 40, "claude", 0.7, T0 + 95, "claude.exe"),
  p(96, 95, "node C:\\w\\inner\\node_modules\\vite\\bin\\vite.js", 1.5),
];
const o = { sessions: [{ pid: 10, id: "aaaaaaaa-1", name: "Garden" }, { pid: 95, id: "bbbbbbbb-2", name: "Inner" }], own: "C:\\control", server: 60 };

ok("a server counts with all it started, belongs to the session that started it, and Daedalus is never one", () => {
  const got = R.testServers(list, o);
  assert.deepEqual(got.map((s) => [s.pid, s.project, s.tool, s.gb, s.session, s.by]), [
    [30, "garden-shop", "next dev", 8.5, "Garden", "aaaaaaaa-1"],
    [80, "orphan", "vite", 2.5, undefined, undefined],
    [96, "inner", "vite", 1.5, "Inner", "bbbbbbbb-2"],
  ]);
  assert.deepEqual(got[0].pids.sort((a, b) => a - b), [30, 40, 50]);
});

ok("a number given to another program since is no parent", () => {
  const got = R.testServers([p(5, 1, NEXT(SHOP), 1, T0 + 9 * H), p(6, 5, SERVER(SHOP), 4, T0)], { sessions: [], own: "C:\\control" });
  assert.deepEqual(got.map((s) => [s.pid, s.gb]), [[6, 4], [5, 1]]);
});

ok("a shell or a one-line script with such words in it is no test server", () => {
  const words = `cd ${SHOP} && node ${SHOP}\\node_modules\\vite\\bin\\vite.js dev`;
  const got = R.testServers([p(5, 1, `bash -c "${words}"`, 1, T0, "bash.exe"), p(6, 1, words, 1, T0, "claude.exe"), p(7, 1, `node -e "${words}"`, 1, T0)], { sessions: [], own: "C:\\control" });
  assert.deepEqual(got, []);
});

ok("short of memory starts at 85 percent and is over at 81", () => {
  assert.equal(R.shortSince(undefined, 84, T0), undefined);
  assert.equal(R.shortSince(undefined, 85, T0), T0);
  assert.equal(R.shortSince(T0, 82, T0 + H), T0);
  assert.equal(R.shortSince(T0, 80, T0 + H), undefined);
  assert.equal(R.shortSince(T0, undefined, T0 + H), undefined);
});

const srv = { pid: 30, born: T0, project: "garden-shop", tool: "next dev", gb: 8.5, session: "Garden", by: "aaaaaaaa-1" };
const base = { label: "Workshop", pressure: 87, limitGb: 49, since: T0 + 9 * H, servers: [srv], now: T0 + 9 * H + R.SHORT_MS };
ok("the card: after ten minutes, with names, and quiet until the memory is nearly full", () => {
  const c = R.memoryCard(base);
  assert.equal(c.title, "Workshop is short of memory: a test server holds 8.5 GB");
  assert.match(c.detail, /^87% of its memory is in use\. The test server is “garden-shop” \(next dev, 8\.5 GB, up for 9 hours, started by the session “Garden”\)\./);
  assert.equal(c.quiet, true);
  assert.deepEqual(c.stop, [srv]);
  assert.equal(R.memoryCard({ ...base, now: base.since + R.SHORT_MS - 1 }), null, "not at once");
  assert.equal(R.memoryCard({ ...base, pressure: 60, since: undefined }), null);
  assert.equal(R.memoryCard({ ...base, servers: [{ ...srv, gb: 1 }] }), null, "a small one wouldn't help");
  assert.equal(R.memoryCard({ ...base, servers: [] }), null);
  const two = R.memoryCard({ ...base, servers: [srv, { ...srv, pid: 80, project: "orphan", session: undefined, gb: 5 }] });
  assert.equal(two.title, "Workshop is short of memory: 2 test servers hold 14 GB");
  assert.equal(two.stop.length, 2);
});

ok("a session that was told has its time first, unless the memory is nearly full", () => {
  const servers = [{ ...srv, told: base.now - 5 * 60_000 }];
  assert.equal(R.memoryCard({ ...base, servers }), null);
  assert.ok(R.memoryCard({ ...base, servers, now: base.now + R.TOLD_MS }));
  const full = R.memoryCard({ ...base, servers, pressure: 94, since: base.now });
  assert.equal(full.quiet, false);
  assert.match(full.title, /nearly out of memory/);
});

ok("what the session is told says who speaks, which server, and to leave the rest alone", () => {
  const t = R.tellSession(srv, 87, T0 + 9 * H);
  assert.match(t, /^\(This is from Daedalus, not from me\.\)/);
  assert.match(t, /“garden-shop” \(next dev, up for 9 hours\) holds 8\.5 GB/);
  assert.match(t, /leave every other program alone/);
});

ok("a program is the same one only with its number and its start", () => {
  assert.ok(R.sameServer(srv, { pid: 30, born: T0 + 1 }));
  assert.ok(!R.sameServer(srv, { pid: 30, born: T0 + H }));
  assert.ok(!R.sameServer(srv, { pid: 31, born: T0 }));
});

ok("what another machine reports is cleaned", () => {
  assert.equal(R.cleanServers("x"), undefined);
  assert.deepEqual(R.cleanServers([srv, null, { ...srv, pid: 4 }, { ...srv, born: "x" }, { ...srv, project: " " }, { ...srv, by: "<b>", session: 5 }]), [srv, { pid: 30, born: T0, project: "garden-shop", tool: "next dev", gb: 8.5 }]);
  assert.equal(R.cleanServers(Array(20).fill(srv)).length, 6);
});

ok("rule 372: a project's tests at work are one thing, with their start, and nothing else counts as tests", () => {
  const at = (dir, file) => `"C:\\Program Files\\nodejs\\node.exe" ${dir}\\node_modules\\${file}`;
  const shop = "C:\\w\\garden-shop";
  const runs = R.testRuns([
    p(10, 1, at(shop, "vitest\\vitest.mjs run"), 0.5, T0),
    ...Array.from({ length: 19 }, (_, i) => p(20 + i, 10, at(shop, "tinypool\\dist\\entry\\process.js"), 0.2, T0 + 60_000)),
    p(50, 1, "python -m pytest -p no:cacheprovider tests", 1.2, T0, "python.exe"),
    p(51, 1, 'python -c "import pytest" ', 3, T0, "python.exe"),
    p(60, 1, at("C:\\w\\barn", "jest\\bin\\jest.js"), 0.4), // small: not worth a word
    p(61, 1, at(shop, "next\\dist\\compiled\\jest-worker\\processChild.js"), 3), // a build's helper
    p(62, 1, NEXT(shop), 6),
    p(63, 1, 'node -e "require(\'vitest\')"', 4),
    p(64, 1, "C:\\tools\\vitest\\code.exe", 9, T0, "code.exe"),
  ]);
  assert.deepEqual(runs, [
    { project: "garden-shop", tool: "vitest", count: 20, gb: 4.3, born: T0 },
    { tool: "pytest", count: 1, gb: 1.2, born: T0 },
  ]);
  assert.deepEqual(R.testRuns([]), []);

  // what carries a test tool's name and is no test run: nobody may be told to end it
  const npx = "C:\\Users\\nina\\AppData\\Local\\npm-cache\\_npx\\9833c18b2d85bc59";
  assert.deepEqual(R.testRuns([
    p(70, 1, at(npx, "@playwright\\mcp\\cli.js"), 2, T0),
    p(71, 1, at(npx, "playwright\\cli.js run-server --port 3000"), 2, T0),
    p(72, 1, '"C:\\w\\hens\\.venv\\Lib\\site-packages\\playwright\\driver\\node.exe" C:\\w\\hens\\.venv\\Lib\\site-packages\\playwright\\driver\\package\\cli.js run-driver', 2, T0),
    p(73, 1, "node C:\\Users\\nina\\.vscode\\extensions\\vitest.explorer-1.2.3\\dist\\worker.js", 2, T0),
    p(74, 1, at("C:\\w\\playwright-garden", "express\\index.js"), 2, T0),
    p(75, 1, at("C:\\w\\roof", "metro\\src\\cli.js start"), 2, T0),
    p(76, 75, at("C:\\w\\roof", "jest-worker\\build\\workers\\processChild.js"), 2, T0 + 1000), // a bundler's helper
    p(77, 1, "python C:\\w\\pytest-garden\\serve.py", 2, T0, "python.exe"),
  ]), []);
  // and the runs themselves, with their workers
  const many = R.testRuns([
    p(80, 1, at("C:\\w\\roof", "@playwright\\test\\cli.js test --headed"), 1, T0),
    p(81, 80, at("C:\\w\\roof", "playwright\\lib\\common\\process.js"), 1, T0 + 1000),
    p(82, 1, at("C:\\w\\hay", "jest\\bin\\jest.js"), 1, T0),
    p(83, 82, at("C:\\w\\hay", "jest-worker\\build\\workers\\processChild.js"), 2, T0 + 1000),
    p(84, 1, '"C:\\w\\beds\\.venv\\Scripts\\python.exe" "C:\\w\\beds\\.venv\\Scripts\\pytest.exe" tests', 1.5, T0, "python.exe"),
  ]);
  assert.deepEqual(many.map((x) => `${x.project ?? "?"} ${x.tool} ×${x.count} ${x.gb}`), ["hay jest ×2 3", "roof Playwright ×2 2", "? pytest ×1 1.5"]);

  // as npm and npx start them on Windows: through the tool's entry in .bin
  const bin = (dir, file) => `"C:\\Program Files\\nodejs\\node.exe"  "${dir}\\node_modules\\.bin\\\\..\\${file}"`;
  const byNpm = R.testRuns([
    p(90, 1, `${bin("C:\\w\\hay", "jest\\bin\\jest.js")} --watch`, 1, T0),
    p(91, 90, at("C:\\w\\hay", "jest-worker\\build\\workers\\processChild.js"), 2, T0 + 1000),
    p(92, 1, `${bin(shop, "vitest\\vitest.mjs")} run`, 1.5, T0),
    p(93, 1, `${bin("C:\\w\\roof", "@playwright\\test\\cli.js")} test --headed`, 1.2, T0),
    p(94, 1, `${bin("C:\\w\\roof", "next\\dist\\bin\\next")} build`, 3, T0),
    p(95, 1, `${bin("C:\\w\\roof", "@playwright\\mcp\\cli.js")}`, 3, T0),
  ]);
  assert.deepEqual(byNpm.map((x) => `${x.project} ${x.tool} ×${x.count} ${x.gb}`), ["hay jest ×2 3", "garden-shop vitest ×1 1.5", "roof Playwright ×1 1.2"]);
});

ok("rule 372: the warning says that tests give their memory back, or that they were left behind", () => {
  const t = { project: "garden-shop", tool: "vitest", count: 20, gb: 4.3, born: T0 };
  assert.equal(R.testsSay(undefined, T0), "");
  assert.equal(R.testsSay([], T0), "");
  assert.equal(R.testsSay([t], T0 + 12 * 60_000), " Tests of “garden-shop” are running (vitest ×20, 4.3 GB, for 12 minutes): they give the memory back when they end.");
  assert.equal(R.testsSay([{ tool: "pytest", count: 1, gb: 1.2 }], T0), " Tests are running (pytest, 1.2 GB): they give the memory back when they end.");
  assert.equal(R.testsSay([t], T0 + 9 * H), " Tests of “garden-shop” (vitest ×20, 4.3 GB) have been running for 9 hours: if nobody waits for them any more, they were left behind and can be ended.");
});

{
  const { group } = await import("../lib/machineLoad.ts");
  ok("rule 372: the list of what holds the memory names tools, not the files of their helpers", () => {
    const rows = [
      ...Array.from({ length: 19 }, () => ({ name: "node.exe", cmd: '"node" C:\\w\\garden-shop\\node_modules\\tinypool\\dist\\entry\\process.js', bytes: 0.2 * GB })),
      ...Array.from({ length: 5 }, () => ({ name: "node.exe", cmd: "node C:\\w\\garden-shop\\node_modules\\vitest\\vitest.mjs run", bytes: 0.3 * GB })),
      { name: "claude.exe", cmd: "claude --resume x", bytes: 2 * GB },
      { name: "python.exe", cmd: "python C:\\w\\wgp.py", bytes: 3.9 * GB },
      { name: "MsMpEng.exe", cmd: "", bytes: 1 * GB },
      { name: "node.exe", cmd: "x", bytes: 8 * GB, as: "test server of garden-shop" },
      { name: "ollama.exe", cmd: "ollama serve", bytes: 0.5 * GB },
      { name: "nothing.exe", cmd: "", bytes: 0 },
    ];
    assert.deepEqual(group(rows, "Daedalus").map((x) => `${x.name} ×${x.count} ${x.gb}`), ["test server of garden-shop ×1 8", "vitest ×24 5.3", "wgp.py ×1 3.9", "claude ×1 2", "Windows Defender ×1 1", "ollama ×1 0.5"]);
  });
}

// the real thing, on the real list of programs: a pretend test server that holds some memory, and the button
if (process.platform === "win32") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-server-"));
  const bin = path.join(dir, "garden-shop", "node_modules", "vite", "bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, "vite.js"), `if (process.argv[2] === "dev") require("child_process").spawn(process.execPath, [__filename, "helper"], { stdio: "ignore" }); globalThis.b = Buffer.alloc(60e6, 1); setInterval(() => {}, 1000);`);
  const child = spawn(process.execPath, [path.join(bin, "vite.js"), "dev"], { stdio: "ignore" });
  const gone = new Promise((done) => child.on("exit", done));
  try {
    const { testServersHere } = await import("../lib/machineLoad.ts");
    const { stopServerLocal } = await import("../lib/stopServer.ts");
    let here;
    for (let i = 0; i < 40 && here?.pids.length !== 2; i++) {
      await new Promise((done) => setTimeout(done, 750));
      here = (await testServersHere())?.find((s) => s.pid === child.pid);
    }
    assert.equal(here?.project, "garden-shop");
    assert.deepEqual([here.tool, here.session, here.by, here.pids.length], ["vite", "Kitchen", "cccccccc-3", 2]);
    assert.ok(here.gb >= 0.1, `both are counted: ${here.gb}`);
    await assert.rejects(stopServerLocal({ pid: 4, born: 1 }), (e) => e.status === 400);
    assert.match((await stopServerLocal({ pid: child.pid, born: here.born - 60_000 }, false)).said, /isn't running any more/, "another program had that number before");
    assert.equal(child.exitCode, null, "it still runs");
    assert.match((await stopServerLocal({ pid: here.pid, born: here.born }, false)).said, /^Stopped the test server of “garden-shop” on Workshop: [\d.]+ GB is free again\./);
    await gone;
    const helper = here.pids.find((x) => x !== child.pid);
    assert.throws(() => process.kill(helper, 0), "what it started is gone too");
    n++;
    console.log("ok a real one is found with its session, and the button stops that one and what it started");
  } finally {
    child.kill();
    for (let i = 0; i < 20; i++)
      try {
        fs.rmSync(dir, { recursive: true, force: true });
        break;
      } catch {
        await new Promise((done) => setTimeout(done, 250));
      }
  }
}

console.log(`${n} passed`);
