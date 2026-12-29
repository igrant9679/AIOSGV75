import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

// Rule 257: a tap on a notification opens the very thing, in the network it is about. lib/frontLinkRules.ts and the
// service worker itself (public/inbox-sw.js, run here in a sandbox). Run: node scripts/test-front-link.mjs
const { frontLink, PAGE_RE, ON_FRONT_RE, HOME_NETWORK } = await import("../lib/frontLinkRules.ts");

const session = "/sessions?session=claude%3A0fb0a1b2-aaaa-4bbb-8ccc-0123456789ab&from=PC-2";
assert.equal(frontLink("acme", session), `/_front/env/acme?to=${encodeURIComponent(session)}`);
assert.equal(frontLink(HOME_NETWORK, "/inbox#brief"), "/_front/env/home?to=%2Finbox%23brief");
for (const bad of ["https://evil.example/x", "//evil.example", "/\\evil.example", "/x?to=//evil.example", "/api/x\nLocation: y", "", "/../x", `/sessions?q=${"a".repeat(500)}`]) assert.equal(frontLink("acme", bad), "/_front/env/acme?to=%2Finbox", bad);
assert.equal(frontLink("../x", "/inbox"), "/_front/env/home?to=%2Finbox", "a network id is a plain word");
for (const p of [session, "/inbox#brief", "/fleet", "/inbox", "/workbench?folder=C%3A%5Capps%5Cone&host=PC-2"]) {
  assert.ok(PAGE_RE.test(p), p);
  assert.ok(ON_FRONT_RE.test(frontLink("acme", p)), `${p} comes back as a link of ours`);
}
for (const bad of ["/_front/env/acme?to=https%3A%2F%2Fevil.example", "/_front/logout", "https://evil.example/_front/env/a?to=%2Fx", "/_front/env/acme?to=%2Finbox&x=1", "@evil.example", ""]) assert.ok(!ON_FRONT_RE.test(bad), bad);
// the front takes exactly the pages a link may hold
const server = fs.readFileSync(new URL("../front/server.mjs", import.meta.url), "utf8");
assert.ok(server.includes(PAGE_RE.source), "front/server.mjs checks a page by the same rule");
console.log("ok - a link names one page of one network, never another site");

/** the worker, as one browser runs it */
function worker(hostname, lists = true) {
  const on = {};
  const shown = [];
  const opened = [];
  const closed = [];
  let windows = [];
  let net = async () => new Response("ok");
  const self = {
    addEventListener: (k, f) => (on[k] = f),
    location: { hostname },
    skipWaiting: () => {},
    registration: {
      showNotification: async (title, o) => void shown.push({ title, ...o }),
      ...(lists ? { getNotifications: async () => shown.map((n) => ({ tag: n.tag ?? "", close: () => void closed.push(n.tag) })) } : {}),
    },
    clients: { claim: async () => {}, matchAll: async () => windows, openWindow: async (u) => void opened.push(u) },
  };
  vm.runInNewContext(fs.readFileSync(new URL("../public/inbox-sw.js", import.meta.url), "utf8"), { self, caches: { match: async (u) => new Response(`kept ${typeof u === "string" ? u : new URL(u.url).pathname}`) }, fetch: (r) => net(r), URL, Response, encodeURIComponent, Promise });
  const run = async (k, e) => {
    const waits = [];
    on[k]({ ...e, waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
  };
  return {
    closed,
    push: async (n) => (await run("push", { data: { json: () => n, text: () => JSON.stringify(n) } }), shown.at(-1)),
    tap: async (open = null) => {
      const went = [];
      const told = [];
      windows = open ? [{ focus: () => {}, navigate: async (u) => { if (open === "refuses") throw new TypeError("not this worker's window"); went.push(u); }, postMessage: (m) => void told.push(m) }] : [];
      await run("notificationclick", { notification: { close: () => {}, data: shown.at(-1).data } });
      await new Promise((r) => setTimeout(r, 0));
      return told.length ? { told: { ...told[0] } } : went.length ? { sameWindow: went[0] } : { newWindow: opened.at(-1) };
    },
    /** one request of a page, with the net answering so */
    get: async (url, mode, answer) => {
      net = answer;
      let out;
      on.fetch({ request: { method: "GET", mode, url }, respondWith: (p) => (out = p) });
      return out === undefined ? "not touched" : (await out).text();
    },
  };
}
const front = frontLink("acme", session);
{
  const phone = worker("front.example");
  const long = "x".repeat(390);
  const n = await phone.push({ title: "Acme: Answer needed", body: long, tag: "net-acme:1", url: "/environments", front, away: true });
  assert.equal(n.body, long, "a whole question fits");
  assert.equal(n.tag, "net-acme:1");
  assert.deepEqual(await phone.tap(), { newWindow: front });
  assert.deepEqual(await phone.tap("open"), { sameWindow: front }, "the app that is open goes there");
  assert.deepEqual(await phone.tap("refuses"), { told: { type: "mc-open", url: front } }, "a window the worker can't move is told where to go");
  await phone.push({ title: "Ours", body: "b", url: "/inbox", front: "/_front/env/home?to=%2Finbox" });
  assert.deepEqual(await phone.tap("open"), { sameWindow: "/_front/env/home?to=%2Finbox" }, "our own alert opens our network, whichever was looked at last");
  for (const bad of ["https://evil.example/", "//evil.example", "/_front/logout", "/\\evil.example", 7]) {
    await phone.push({ title: "t", url: "/fleet", front: bad });
    assert.deepEqual(await phone.tap(), { newWindow: "/fleet" }, String(bad));
  }
  await phone.push({ title: "t", url: "https://evil.example/" });
  assert.deepEqual(await phone.tap(), { newWindow: "/inbox" });
}
{
  const pc = worker("localhost");
  await pc.push({ title: "Acme: Answer needed", url: "/environments", front, away: true, site: "https://evil.example" });
  const went = await pc.tap("open");
  assert.deepEqual(went, { newWindow: `/api/web-front/open?to=${encodeURIComponent(front)}` }, "through the machine, which knows its own web front; no address in a message counts");
  assert.ok(ON_FRONT_RE.test(new URL(went.newWindow, "http://localhost:3000").searchParams.get("to")));
  await pc.push({ title: "Ours", url: session, front: frontLink("home", session) });
  assert.deepEqual(await pc.tap("open"), { sameWindow: session }, "our own: this machine's page");
}
console.log("ok - a tap opens it, on a phone and on a machine");
{
  // rule 258: while the web front restarts its host says 502, and the tap's page waits there instead of being lost
  const phone = worker("front.example");
  const page = "https://front.example/inbox?open=needs%3A1";
  const says = (status) => async () => new Response(`host ${status}`, { status });
  for (const s of [502, 503, 504]) assert.equal(await phone.get(page, "navigate", says(s)), "kept /offline.html", String(s));
  assert.equal(await phone.get(page, "navigate", async () => { throw new TypeError("offline"); }), "kept /offline.html");
  for (const s of [200, 404, 500]) assert.equal(await phone.get(page, "navigate", says(s)), `host ${s}`, "anything Daedalus itself answers is shown");
  assert.equal(await phone.get("https://front.example/api/inbox", "cors", says(502)), "not touched", "only pages");
  assert.equal(await phone.get("https://front.example/icons/icon-192.png", "no-cors", says(502)), "kept /icons/icon-192.png", "and its own picture");
  const waits = fs.readFileSync(new URL("../public/offline.html", import.meta.url), "utf8");
  assert.ok(/fetch\(location\.href/.test(waits) && /location\.reload\(\)/.test(waits), "it opens the page it stands for");
}
console.log("ok - a page that can't load yet waits at its own address");
{
  // rule 259: what is settled leaves with the next alert, which is shown whatever happens to the others
  const phone = worker("front.example");
  await phone.push({ title: "Answer needed", tag: "wait-1", url: "/inbox" });
  await phone.push({ title: "3 emails", tag: "wait-2", url: "/inbox" });
  assert.deepEqual(phone.closed, []);
  const n = await phone.push({ title: "Answer needed", tag: "wait-3", url: "/inbox", done: ["wait-1", "wait-3", "gone-long-ago", 7, ""] });
  assert.deepEqual(phone.closed, ["wait-1"], "that one, never the new one itself");
  assert.equal(n.renotify, true, "one that takes another's place rings too");
  const plain = await phone.push({ title: "t", url: "/inbox", done: "wait-2" });
  assert.deepEqual([plain.tag, plain.renotify, phone.closed.length], [undefined, false, 1], "a browser refuses renotify without a tag");
  const old = worker("front.example", false);
  await old.push({ title: "a", tag: "a", url: "/inbox" });
  assert.equal((await old.push({ title: "b", tag: "b", url: "/inbox", done: ["a"] })).title, "b", "a browser that can't list them shows the new one all the same");
}
console.log("ok - settled notifications leave with the next one");
