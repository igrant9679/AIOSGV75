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

const PAGE = `<!doctype html><title>Shop</title><h1>Prices</h1><p id="n">3 prices</p>
<button onclick="fetch('/api/list').then(r=>r.text()).then(t=>document.getElementById('n').textContent=t)">Show all</button>
<button onclick="fetch('/api/save',{method:'POST',body:'x'}).then(()=>say('Saved'),()=>say('Not saved'))">Save</button>
<button onclick="fetch('/api/thing',{method:'DELETE'}).then(()=>say('Gone'),()=>say('Still there'))">Delete</button>
<button onclick="navigator.sendBeacon('/api/seen','x')">Beacon</button>
<a href="/orders/5/delete">Take away order 5</a> <a href="/unsubscribe?token=ab12">Leave the list</a> <a href="/list?action=approve&amp;row=2">Approve row 2</a>
<a href="/publish/">About publishing</a>
<a href="/slow" target="_blank">Report in its own tab</a> <button onclick="window.open('/tab','_blank','noopener')">Open a tab</button>
<form method="post" action="/api/newtab" target="_blank"><button>Send in a tab</button></form>
<button onclick="new Worker('/worker.js').onmessage=(e)=>say(e.data)">Worker</button>
<button onclick="new SharedWorker('/shared.js').port.onmessage=(e)=>say(e.data)">Shared worker</button>
<button onclick="navigator.serviceWorker.register('/sw.js').then(()=>navigator.serviceWorker.ready).then((r)=>{navigator.serviceWorker.onmessage=(e)=>say(e.data);r.active.postMessage(1)})">Behind the page</button>
<button onclick="say(confirm('Empty the shop?')?'Emptied':'Kept')">Empty</button>
<iframe src="http://localhost:PORT/frame" width="300" height="60"></iframe>
<form method="post" action="/api/form"><button>Send form</button></form><p id="s"></p>
<script>const say=(t)=>document.getElementById('s').textContent=t;</script>`;
/** A shop of its own for each part: they run side by side. */
async function shop(steps) {
  const got = [];
  const server = http.createServer((q, r) => {
    got.push(`${q.method} ${q.url}`);
    const is = (type, body) => (r.setHeader("content-type", type), r.end(body));
    if (q.url === "/") return is("text/html", PAGE.replace("PORT", server.address().port));
    // the same calls from where a page's own requests aren't: another tab, a frame of another site, workers
    const tries = (name) => `fetch('/api/${name}',{method:'POST',body:'x'}).then(()=>'Sent',()=>'Not sent')`;
    if (q.url === "/tab" || q.url === "/slow") return void setTimeout(() => is("text/html", `<!doctype html><title>Tab</title><p id="s">The second tab</p><button onclick="${tries("tab")}.then((t)=>s.textContent=t)">Save here</button>`), q.url === "/slow" ? 2000 : 0);
    if (q.url === "/frame") return is("text/html", `<!doctype html><p id="s">A frame</p><script>${tries("frame")}.then((t)=>s.textContent=t)</script>`);
    if (q.url === "/worker.js") return is("text/javascript", `${tries("worker")}.then((t)=>postMessage('Worker: '+t))`);
    if (q.url === "/sw.js") return is("text/javascript", `onmessage=(e)=>e.waitUntil(${tries("sw")}.then((t)=>e.source.postMessage('Behind: '+t)))`);
    if (q.url === "/shared.js") return is("text/javascript", `onconnect=(e)=>${tries("shared")}.then((t)=>e.ports[0].postMessage('Shared: '+t))`);
    r.end(q.url === "/api/list" ? "All 12 prices" : "ok");
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  try {
    return await steps(`http://127.0.0.1:${server.address().port}/`, got);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
const sent = (got) => got.filter((g) => !g.startsWith("GET "));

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

const looks = () => shop(async (url, got) => {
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
  assert.deepEqual(sent(got), [], "nothing but plain reads arrived");
  return "at an address people use, nothing but reading gets through, and the tester is told so";
});
const around = () => shop(async (url, got) => {
  await session({ TESTER_LOOK_ONLY: "1" }, async (call) => {
    await call("open", { url });
    assert.match(await call("click", { text: "Send in a tab" }), /Now at http:\/\/127\.0\.0\.1:\d+\/\.\n\(Look only: your browser stopped POST [^)]*\/api\/newtab/, "an empty tab isn't followed");
    assert.match(await call("click", { text: "Shared worker" }), /\/api\/shared/);
    assert.match(await call("read"), /Shared: Not sent/);
    assert.match(await call("click", { text: "Worker" }), /\/api\/worker/);
    assert.match(await call("read"), /Worker: Not sent/);
    assert.match(await call("click", { text: "Behind the page" }), /\/api\/sw/);
    assert.match(await call("read"), /Behind: Not sent/);
    const tab = await call("click", { text: "Open a tab" });
    assert.match(tab, /\/tab\. It opened in a new tab, and you are in it now/);
    assert.match(await call("click", { text: "Save here" }), /stopped POST [^)]*\/api\/tab/);
    assert.match(await call("read"), /Not sent/);
    assert.match(await call("back"), /Closed that tab\. Now at http:\/\/127\.0\.0\.1:\d+\/\./);
  });
  assert.ok(got.includes("GET /frame") && got.includes("GET /tab") && got.includes("GET /shared.js") && got.includes("GET /worker.js") && got.includes("GET /sw.js"), "all of them were really there");
  assert.deepEqual(sent(got), [], "nothing but plain reads arrived");
  return "nor from another tab, a frame of another site, or a worker";
});
const free = () => shop(async (url, got) => {
  await session({}, async (call) => {
    await call("open", { url });
    assert.ok(!/Look only/.test(await call("click", { text: "Save" })));
    assert.match(await call("read"), /Saved/);
    assert.match(await call("click", { text: "Empty" }), /The page showed a box: “Empty the shop\?”, answered Cancel\./);
    assert.match(await call("read"), /Kept/);
    assert.match(await call("click", { text: "Empty", ok: true }), /answered OK/);
    assert.match(await call("read"), /Emptied/);
    assert.match(await call("click", { text: "Report in its own tab" }), /\/slow\. It opened in a new tab/, "a slow page is waited for");
    await call("click", { text: "Save here" });
    assert.match(await call("read"), /Title: Tab\n[\s\S]*Sent/);
  });
  assert.deepEqual(sent(got), ["POST /api/frame", "POST /api/save", "POST /api/tab"]);
  return "at a test address everything works, in a new tab and with the browser's own boxes too";
});
const parts = [looks, around, free];
await Promise.all(parts.map((p, i) => p().then((said) => console.log(`ok ${i + 1} - ${said}`))));
console.log(`${parts.length} tests passed`);
