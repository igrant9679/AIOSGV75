import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
// Rule 308: at an address people use, the tester's browser lets nothing be changed, whatever is clicked. A made-up shop and
// the real browser script. Run: node scripts/test-tester-look-only.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const EDGE = ["C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].some((p) => fs.existsSync(p));
if (!EDGE && !process.env.CHROME_PATH) {
  console.log("ok - no Edge or Chrome here: skipped");
  process.exit(0);
}

const got = [];
const PAGE = `<!doctype html><title>Shop</title><h1>Prices</h1><p id="n">3 prices</p>
<button onclick="fetch('/api/list').then(r=>r.text()).then(t=>document.getElementById('n').textContent=t)">Show all</button>
<button onclick="fetch('/api/save',{method:'POST',body:'x'}).then(()=>say('Saved'),()=>say('Not saved'))">Save</button>
<button onclick="fetch('/api/thing',{method:'DELETE'}).then(()=>say('Gone'),()=>say('Still there'))">Delete</button>
<button onclick="navigator.sendBeacon('/api/seen','x')">Beacon</button>
<a href="/orders/5/delete">Take away order 5</a> <a href="/unsubscribe?token=ab12">Leave the list</a> <a href="/list?action=approve&amp;row=2">Approve row 2</a>
<a href="/publish/">About publishing</a>
<form method="post" action="/api/form"><button>Send form</button></form><p id="s"></p>
<script>const say=(t)=>document.getElementById('s').textContent=t;</script>`;
const server = http.createServer((q, r) => {
  got.push(`${q.method} ${q.url}`);
  if (q.url === "/") return r.setHeader("content-type", "text/html"), r.end(PAGE);
  r.end(q.url === "/api/list" ? "All 12 prices" : "ok");
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const url = `http://127.0.0.1:${server.address().port}/`;

async function session(env, steps) {
  const p = spawn(process.execPath, [path.join(here, "tester-browser.mjs")], { env: { ...process.env, TESTER_SHOTS: "", TESTER_LOGINS: "", TESTER_LOGIN: "", TESTER_LOOK_ONLY: "", ...env }, stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  let buf = "";
  const wait = new Map();
  p.stdout.on("data", (c) => {
    buf += c;
    for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) {
      const m = JSON.parse(buf.slice(0, i));
      wait.get(m.id)?.(m.result);
    }
  });
  let id = 0;
  const call = (name, args = {}) => new Promise((ok) => {
    wait.set(++id, (r) => ok(r.content.at(-1).text));
    p.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })}\n`);
  });
  try {
    await steps(call);
  } finally {
    p.stdin.end();
    await new Promise((ok) => p.on("exit", ok));
  }
}

try {
  await session({ TESTER_LOOK_ONLY: "1" }, async (call) => {
    await call("open", { url });
    await call("click", { text: "Show all" });
    assert.match(await call("read"), /All 12 prices/, "reading goes on as always");
    assert.match(await call("click", { text: "Save" }), /Look only: your browser stopped POST 127\.0\.0\.1:\d+\/api\/save/);
    assert.match(await call("read"), /Not saved/);
    assert.match(await call("click", { text: "Delete" }), /stopped DELETE/);
    await call("click", { text: "Beacon" });
    assert.match(await call("click", { text: "Send form" }), /stopped POST/);
    assert.match(await call("read"), /All 12 prices/, "the page is still there after a form that wasn't sent");
    // where opening an address is enough to do something
    for (const [link, at] of [["Take away order 5", "/orders/5/delete"], ["Leave the list", "/unsubscribe"], ["Approve row 2", "/list"]]) {
      const said = await call("click", { text: link });
      assert.ok(said.includes("Look only") && said.includes(at), said);
    }
    const asked = await call("open", { url: `${url}orders/7/cancel` });
    assert.ok(asked.includes("Look only") && asked.includes("/orders/7/cancel"), asked);
    await call("click", { text: "About publishing" });
  });
  assert.ok(got.includes("GET /publish/"), "a page that is only named after something is a page");
  assert.deepEqual(got.filter((g) => /delete|unsubscribe|approve/.test(g)), []);
  assert.deepEqual(got.filter((g) => !g.startsWith("GET ")), [], "nothing but plain reads arrived");
  console.log("ok 1 - at an address people use, nothing but reading gets through, and the tester is told so");

  await session({}, async (call) => {
    await call("open", { url });
    assert.ok(!/Look only/.test(await call("click", { text: "Save" })));
    assert.match(await call("read"), /Saved/);
  });
  assert.deepEqual(got.filter((g) => !g.startsWith("GET ")), ["POST /api/save"]);
  console.log("ok 2 - at a test address everything works as before");
} finally {
  server.closeAllConnections();
  server.close();
}
console.log("2 tests passed");
