// Rule 320: a page names the network it was opened for in every request (lib/pageNet.ts), on a made-up browser.
// node --experimental-strip-types scripts/test-page-net.mjs
import assert from "node:assert/strict";

let n = 0;
const t = async (what, f) => {
  await f();
  console.log(`ok ${++n} ${what}`);
};
const O = "https://front.test";
const real = globalThis.setTimeout;
/** the page's waits run a hundred times faster */
globalThis.setTimeout = (f, ms = 0, ...a) => real(f, ms / 100, ...a);
/** One opened page: `answers` are what /_front/api/state says, one after the other; the last one stays. */
async function page(answers) {
  const sent = [];
  const data = {};
  const fetch = async (input, init) => {
    const url = typeof input === "object" && "url" in input ? input.url : String(input);
    if (!url.endsWith("/_front/api/state")) return void sent.push([url, new Headers(init?.headers ?? input.headers).get("x-mc-net")]);
    const a = answers.length > 1 ? answers.shift() : answers[0];
    if (a === "down") throw new TypeError("Failed to fetch");
    return Response.json(a.body ?? {}, { status: a.status ?? 200 });
  };
  Object.assign(globalThis, { window: { fetch }, location: { origin: O }, document: { documentElement: { dataset: data } } });
  globalThis.fetch = fetch;
  const lib = await import(`../lib/pageNet.ts?page=${++pages}`);
  return { lib, sent, data };
}
let pages = 0;
const { namedFor } = await import("../lib/pageNet.ts");
const net = (init) => (init ? new Headers(init.headers).get("x-mc-net") : null);

await t("the network is named to Daedalus only, and what a request already says stays", () => {
  assert.equal(net(namedFor("shop", O, "/api/board")), "shop");
  assert.equal(net(namedFor("shop", O, new URL("/api/board?x=1", O))), "shop");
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
console.log(`${n} ok`);
