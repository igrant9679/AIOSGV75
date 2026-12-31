// Rule 320: a page names the network it was opened for in every request (lib/pageNet.ts), on a made-up browser.
// node --experimental-strip-types scripts/test-page-net.mjs
import assert from "node:assert/strict";
import fs from "node:fs";

let n = 0;
const t = async (what, f) => {
  await f();
  console.log(`ok ${++n} ${what}`);
};
const O = "https://front.test";
const real = globalThis.setTimeout;
/** the page's waits run a hundred times faster */
globalThis.setTimeout = (f, ms = 0, ...a) => real(f, ms / 100, ...a);
/** One opened page: `answers` are what /_front/api/state says, one after the other; the last one stays. `tab` is what the tab remembers. */
async function page(answers, tab = {}, nav = { type: "navigate", redirectCount: 0 }, path = "/goals") {
  const sent = [];
  const named = [];
  const data = {};
  const seen = {};
  const who = [];
  const went = [];
  const fetch = async (input, init) => {
    const url = typeof input === "object" && "url" in input ? input.url : String(input);
    if (!url.endsWith("/_front/api/state")) {
      sent.push([url, new Headers(init?.headers ?? input.headers).get("x-mc-net")]);
      who.push(new Headers(init?.headers ?? input.headers).get("x-mc-who"));
      return Response.json({ ok: true });
    }
    named.push(new Headers(init?.headers).get("x-mc-net"));
    const a = answers.length > 1 ? answers.shift() : answers[0];
    if (a === "down") throw new TypeError("Failed to fetch");
    return Response.json(a.body ?? {}, { status: a.status ?? 200 });
  };
  const sessionStorage = { getItem: (k) => tab[k] ?? null, setItem: (k, v) => void (tab[k] = v), removeItem: (k) => void delete tab[k] };
  Object.defineProperty(globalThis, "performance", { configurable: true, value: { getEntriesByType: () => [nav] } });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: sessionStorage });
  let loads = 0;
  Object.assign(globalThis, { window: { fetch, addEventListener: (k, f) => (seen[k] = f) }, location: { origin: O, href: O + path, search: new URL(path, O).search, reload: () => void loads++, replace: (to) => void went.push(String(to).slice(O.length)) }, history: { state: 1, replaceState: (_, __, to) => void went.push(`now ${String(to).slice(O.length)}`) }, document: { documentElement: { dataset: data } } });
  globalThis.fetch = fetch;
  const lib = await import(`../lib/pageNet.ts?page=${++pages}`);
  return { lib, sent, data, named, tab, seen, went, who, loads: () => loads };
}
let pages = 0;
const { namedFor } = await import("../lib/pageNet.ts");
const net = (init) => (init ? new Headers(init.headers).get("x-mc-net") : null);

await t("the network is named to Daedalus only, and what a request already says stays", () => {
  assert.equal(net(namedFor("shop", O, "/api/board")), "shop");
  assert.equal(net(namedFor("shop", O, new URL("/api/board?x=1", O))), "shop");
  assert.equal(net(namedFor("shop", O, "/_front/api/status")), "shop", "which network the page shows");
  for (const other of ["https://elsewhere.test/api/board", "//elsewhere.test/api/x", "/_front/api/env", "/hub", "data:text/plain,x", "http://"]) assert.equal(net(namedFor("shop", O, other)), null, other);
  assert.equal(net(namedFor("shop", O, "/api/board", { headers: { "X-MC-Net": "home" } })), "home", "one that names a network itself");
  const put = namedFor("shop", O, "/api/memory", { method: "PUT", body: "{}", headers: { "content-type": "application/json" }, keepalive: true });
  assert.deepEqual([put.method, put.body, put.keepalive, new Headers(put.headers).get("content-type"), net(put)], ["PUT", "{}", true, "application/json", "shop"]);
  assert.equal(new Headers(namedFor("shop", O, new Request(`${O}/api/x`, { headers: { a: "b" } })).headers).get("a"), "b");
});
await t("on the web front: every request after it is known, whoever makes it", async () => {
  const p = await page([{ body: { machines: 2, env: "shop" } }]);
  assert.equal(p.lib.netNow(), undefined);
  assert.equal(await p.lib.pageNet(), "shop");
  assert.equal(p.lib.netNow(), "shop");
  await window.fetch("/api/board");
  await window.fetch("/_front/api/env", { method: "POST" });
  assert.deepEqual(p.sent, [["/api/board", "shop"], ["/_front/api/env", null]]);
  assert.deepEqual(p.data, { front: "1", where: "front" });
});
await t("at a machine there is nothing to name", async () => {
  const p = await page([{ status: 404 }]);
  assert.equal(await p.lib.pageNet(), null);
  await window.fetch("/api/board");
  assert.deepEqual([p.sent, p.data, p.lib.netNow()], [[["/api/board", null]], { where: "machine" }, null]);
});
await t("a bad moment, a front that just started or a sign-in that ran out prove nothing: it asks again", async () => {
  const p = await page(["down", { status: 502 }, { body: {} }, { body: { machines: 0 } }, { body: { machines: 1, env: "shop" } }]);
  const asked = p.lib.pageNet();
  assert.equal(p.lib.pageNet(), asked, "once for a page");
  await new Promise((r) => real(r, 15));
  assert.equal(p.lib.netNow(), undefined);
  assert.equal(await asked, "shop");
});
await t("a tab loaded again stays with its network, whatever another tab picked since; a new tab takes the picked one", async () => {
  const p = await page([{ body: { machines: 2, env: "shop" } }]);
  assert.equal(await p.lib.pageNet(), "shop");
  assert.deepEqual([p.named, p.tab], [[null], { "mc-net": "shop" }]);
  const again = await page([{ body: { machines: 2, env: "shop" } }], p.tab, { type: "reload", redirectCount: 0 });
  await window.fetch("/api/vault/goals");
  assert.deepEqual(again.sent, [["/api/vault/goals", "shop"]], "from its first request on, before the front said anything");
  assert.equal(again.lib.netNow(), undefined);
  await again.lib.pageNet();
  await window.fetch("/api/board");
  assert.deepEqual([again.named, again.sent[1], again.loads()], [["shop"], ["/api/board", "shop"], 0], "it says which network it was on");
  // the switcher
  again.lib.pickNet("home");
  const picked = await page([{ body: { machines: 2, env: "home" } }], again.tab);
  assert.equal(await picked.lib.pageNet(), "home");
  assert.deepEqual(picked.named, ["home"]);
});
await t("a link that opens a network goes before what the tab remembers, also when the page is loaded again right away", async () => {
  const tab = { "mc-net": "shop" };
  const p = await page(["down"], tab, { type: "navigate", redirectCount: 1 });
  void p.lib.pageNet();
  await new Promise((r) => real(r, 3));
  assert.deepEqual([p.named[0], tab], [null, {}]);
  // the web front was starting again when the link was tapped: the page that stood in for it loaded the address once more
  const again = await page([{ body: { machines: 2, env: "home" } }], { "mc-net": "shop" }, { type: "reload", redirectCount: 1 });
  assert.equal(await again.lib.pageNet(), "home");
  assert.deepEqual([again.named, again.tab, again.loads()], [[null], { "mc-net": "home" }, 0]);
});
await t("back to a page the browser had kept: the tab is on that page's network again", async () => {
  const p = await page([{ body: { machines: 2, env: "shop" } }]);
  p.seen.pageshow({ persisted: true });
  assert.deepEqual(p.tab, {}, "not known yet: nothing to say");
  await p.lib.pageNet();
  p.lib.pickNet("home"); // the switcher, and another page
  p.seen.pageshow({ persisted: false });
  assert.deepEqual(p.tab, { "mc-net": "home" }, "a page that was only loaded");
  p.seen.pageshow({ persisted: true });
  assert.deepEqual(p.tab, { "mc-net": "shop" });
});
await t("none of the tab's network's machines is connected: its own address names the network then, and nothing is picked for the other tabs", async () => {
  const p = await page([{ body: { machines: 2, env: "shop", away: true } }], { "mc-net": "shop" }, { type: "reload", redirectCount: 0 }, "/goals?day=1#x");
  assert.equal(await p.lib.pageNet(), "shop");
  assert.deepEqual([p.sent, p.went, p.loads()], [[], ["/goals?day=1&mc-net=shop#x"], 0]);
  // a machine was back by then: the page itself, in a tab that had none or another
  for (const away of [undefined, true]) {
    const q = await page([{ body: { machines: 2, env: "shop", away } }], { "mc-net": "home" }, undefined, "/goals?day=1&mc-net=shop#x");
    assert.equal(await q.lib.pageNet(), "shop");
    assert.deepEqual([q.named, q.tab, q.went], [["shop"], { "mc-net": "shop" }, ["now /goals?day=1#x"]], "once, never round and round");
  }
});
await t("who is signed in is known with the network, and said with every request from then on", async () => {
  const p = await page([{ body: { machines: 2, env: "home", person: "ann" } }], { "mc-net": "home" });
  assert.equal(p.lib.personNow(), null);
  await window.fetch("/api/board");
  await p.lib.pageNet();
  assert.equal(p.lib.personNow(), "ann");
  await window.fetch("/api/board");
  assert.deepEqual(p.who, [null, "ann"]);
});
await t("the tab's network isn't one of theirs any more: the picked one, and the page is loaded once more", async () => {
  const tab = { "mc-net": "shop" };
  const p = await page([{ body: { machines: 2, env: "home" } }], tab, { type: "reload", redirectCount: 0 });
  assert.equal(await p.lib.pageNet(), "home");
  assert.deepEqual([p.loads(), tab], [1, { "mc-net": "home" }]);
  const again = await page([{ body: { machines: 2, env: "home" } }], tab, { type: "reload", redirectCount: 0 });
  await again.lib.pageNet();
  assert.equal(again.loads(), 0, "once");
});
await t("what the browser fetches by its address names the network in there", async () => {
  const p = await page([{ body: { machines: 2, env: "shop" } }]);
  assert.equal(p.lib.ofNet("/api/reports/export?id=1"), "/api/reports/export?id=1", "not known yet: the picked one");
  await p.lib.pageNet();
  assert.deepEqual([p.lib.ofNet("/api/reports/export?id=1"), p.lib.ofNet("/api/x")], ["/api/reports/export?id=1&mc-net=shop", "/api/x?mc-net=shop"]);
  const root = new URL("../", import.meta.url);
  for (const f of ["components", "app"].flatMap((d) => fs.readdirSync(new URL(d, root), { recursive: true }).map((x) => `${d}/${x}`)).filter((x) => x.endsWith(".tsx")))
    assert.doesNotMatch(fs.readFileSync(new URL(f.replaceAll("\\", "/"), root), "utf8"), /\b(?:src|href)=(?:\{\s*[`"]|")\/api\//, `${f}: say it with ofNet (lib/pageNet.ts)`);
});
await t("no storage in this browser: the picked network, as before", async () => {
  const p = await page([{ body: { machines: 2, env: "shop" } }]);
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, get: () => { throw new Error("denied"); } });
  assert.equal(await p.lib.pageNet(), "shop");
});
console.log(`${n} ok`);
