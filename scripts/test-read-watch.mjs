// Rule 322: a page that couldn't read something says so, once, and only then (lib/readWatch.ts), and what is asked only once is asked again.
// node --experimental-strip-types scripts/test-read-watch.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { pageSays, readPath, readWatch } from "../lib/readWatch.ts";
import { untilAnswered } from "../lib/askFor.ts";

let n = 0;
const t = async (what, f) => {
  await f();
  console.log(`ok ${++n} ${what}`);
};
const O = "https://front.test";
const ok = (body = {}) => Promise.resolve(Response.json(body));
const no = (status, error) => Promise.resolve(Response.json({ error }, { status }));
const down = () => Promise.reject(new TypeError("Failed to fetch"));

await t("which requests are reads that a page shows", () => {
  assert.equal(readPath(O, "/api/schedules?host=a"), "/api/schedules");
  assert.equal(readPath(O, new URL("/api/board", O)), "/api/board");
  assert.equal(readPath(O, new Request(`${O}/api/work`)), "/api/work");
  for (const [input, init] of [["/api/schedules", { method: "POST" }], [new Request(`${O}/api/work`, { method: "PATCH" })], ["/api/board?count=1"], ["/api/build"], ["/api/memory"], ["/_front/api/state"], ["/hub?_rsc=1"], ["https://elsewhere.test/api/work"], ["http://"]])
    assert.equal(readPath(O, input, init), null, String(input.url ?? input));
});
await t("a read without any answer counts; an answer takes it back; a later look that fails doesn't count", async () => {
  const w = readWatch();
  let told = 0;
  w.watch(() => told++);
  await w.asked("/api/a", "/x", no(503, "Legion7 is restarting."));
  assert.deepEqual([w.missed(), told], [{ why: ["Legion7 is restarting."], old: false }, 1]);
  await w.asked("/api/a", "/x", no(503, "Legion7 is restarting."));
  assert.equal(told, 1, "nothing new");
  await w.asked("/api/a", "/x", ok());
  assert.equal(w.missed(), null);
  await w.asked("/api/a", "/x", down());
  assert.equal(w.missed(), null, "what was read is still on the page");
  await w.asked("/api/b", "/x", down());
  assert.deepEqual(w.missed(), { why: [], old: false });
});
await t("a no, or that there is none, is an answer; an address the machine doesn't know is an older version", async () => {
  const w = readWatch();
  for (const status of [400, 401, 403, 404]) await w.asked(`/api/s${status}`, "/x", no(status, "no"));
  await w.asked("/api/away", "/x", Promise.reject(new DOMException("gone", "AbortError")));
  assert.equal(w.missed(), null);
  const unknown = () => Promise.resolve(new Response("<html>", { status: 404, headers: { "content-type": "text/html" } }));
  await w.asked("/api/new", "/x", unknown());
  assert.deepEqual(w.missed(), { why: [], old: true });
  await w.asked("/api/c", "/x", Promise.resolve(new Response("Bad gateway", { status: 502 })));
  assert.deepEqual(w.missed(), { why: [], old: false }, "not only that");
});
await t("another page starts anew, but for what the frame asks once for all of them", async () => {
  const w = readWatch();
  await w.asked("/api/a", "/x", down());
  w.opened("/y");
  assert.equal(w.missed(), null);
  let late;
  const going = w.asked("/api/a", "/y", new Promise((r) => (late = r)));
  w.opened("/z");
  late(await no(500, "x"));
  await going;
  assert.equal(w.missed(), null, "the page that asked is gone");
  await w.asked("/api/registry", "/z", down());
  w.opened("/x");
  assert.deepEqual(w.missed(), { why: [], old: false });
  await w.asked("/api/registry", "/x", ok());
  assert.equal(w.missed(), null);
});
await t("whoever asked still gets the whole answer", async () => {
  const w = readWatch();
  const answer = no(503, "busy");
  const mine = answer.then((r) => r.json());
  void w.asked("/api/a", "/x", answer);
  assert.deepEqual(await mine, { error: "busy" });
});
await t("a page that says so itself is enough", () => {
  assert.equal(pageSays("Mail Legion7 is restarting. Nothing waits", ["Legion7 is restarting."]), true);
  for (const s of ["Daedalus on this machine isn't answering.", "Your goals can’t be shown right now.", "Couldn't load hub data", "Failed to fetch"]) assert.equal(pageSays(s, []), true, s);
  assert.equal(pageSays("ALL SYSTEMS NOMINAL Nothing is blocked on you. NOTHING SCHEDULED", ["busy"]), false);
});
await t("what is asked once is asked again until there is an answer, and not after the page is gone", async () => {
  const real = globalThis.setTimeout;
  const waits = [];
  globalThis.setTimeout = (f, ms) => (waits.push(ms), real(f, 0));
  try {
    let asked = 0;
    untilAnswered(async () => (++asked === 3 ? Promise.reject(new Error("x")) : asked === 7));
    await new Promise((r) => real(r, 60));
    assert.deepEqual([asked, waits], [7, [5_000, 10_000, 20_000, 40_000, 60_000, 60_000]]);
    let more = 0;
    const stop = untilAnswered(async () => (more++, false));
    stop();
    await new Promise((r) => real(r, 20));
    assert.equal(more, 1);
  } finally {
    globalThis.setTimeout = real;
  }
});
await t("the watcher stands above every page, before anything on it asks", () => {
  const shell = fs.readFileSync(new URL("../components/Shell.tsx", import.meta.url), "utf8");
  assert.match(shell, /<div className="page-content">\s*<CouldntRead \/>/);
});
console.log(`${n} ok`);
