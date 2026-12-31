import assert from "node:assert/strict";
const { deltaStep, mergeList, newDelta, sameSource } = await import("../lib/deltaRules.ts");

// Rule 266: a page that looks again gets what changed since its last look (GET /api/hub?since=…).
const idOf = (_l, x) => x.id;
const order = (x) => x.t;
const look = (st, page, sessions) => {
  const d = deltaStep(st, { sessions }, idOf, page.rev ?? null);
  page.list = d.full ? d.lists.sessions : mergeList(page.list, d.lists.sessions, d.gone.sessions, (x) => x.id, order);
  page.rev = d.rev;
  page.last = d;
  return page;
};
const s = (id, t, title = "a") => ({ id, t, title });

{
  const st = newDelta("abcd1234");
  let now = [s("c", 3), s("b", 2), s("a", 1)];
  const page = look(st, {}, now);
  assert.equal(page.last.full, true, "the first look gets everything");
  const same = page.list;
  look(st, page, structuredClone(now));
  assert.deepEqual([page.last.full, page.last.lists.sessions, page.last.gone.sessions], [false, [], []]);
  assert.equal(page.list, same, "nothing changed: the very same list");
  // one changed and moved up, one new, one gone
  now = [s("a", 9, "answered"), s("d", 5), s("c", 3)];
  look(st, page, now);
  assert.deepEqual(page.last.lists.sessions.map((x) => x.id), ["a", "d"]);
  assert.deepEqual(page.last.gone.sessions, ["b"]);
  assert.deepEqual(page.list, now);
  // gone and back again
  now = [s("a", 9, "answered"), s("d", 5), s("c", 3), s("b", 2)];
  look(st, page, now);
  assert.deepEqual([page.list, page.last.gone.sessions], [now, []]);
}
// several pages that look at different moments each end up with the truth
{
  const st = newDelta("0123456789ab");
  let seed = 7;
  const rnd = (n) => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) % n;
  let now = Array.from({ length: 40 }, (_, i) => s(`s${i}`, i));
  const pages = [{}, {}, {}];
  let clock = 100;
  let sent = 0;
  let whole = 0;
  for (let step = 0; step < 400; step++) {
    if (rnd(3) === 0) now = now.filter((_, i) => i !== rnd(now.length));
    if (rnd(3) === 0) now = [...now.filter((x) => x.id !== `s${rnd(60)}`), ...[]];
    if (rnd(2) === 0 && now.length) { const i = rnd(now.length); now = now.map((x, k) => (k === i ? { ...x, t: ++clock, title: `t${step}` } : x)); }
    if (rnd(4) === 0) { const id = `s${rnd(60)}`; if (!now.some((x) => x.id === id)) now = [...now, s(id, ++clock)]; }
    const sorted = [...now].sort((a, b) => b.t - a.t);
    const p = pages[rnd(3)];
    look(st, p, sorted);
    sent += p.last.lists.sessions.length;
    whole += sorted.length;
    assert.deepEqual(p.list, sorted, `step ${step}`);
  }
  assert.ok(sent < whole / 4, `${sent} entries sent instead of ${whole}`);
}
// what this server can't vouch for gets everything
{
  const st = newDelta("aaaa1111");
  const all = [s("a", 1)];
  const rev = deltaStep(st, { sessions: all }, idOf, null).rev;
  for (const bad of ["bbbb2222.1", `${rev}9`, "aaaa1111.x", "", "aaaa1111", "../x", `${rev} `]) assert.equal(deltaStep(st, { sessions: all }, idOf, bad).full, true, bad);
  assert.equal(deltaStep(st, { sessions: all }, idOf, rev).full, false);
  // so many went that the first are forgotten: a page from before that starts again, one from after it doesn't
  for (let i = 0; i < 2_100; i++) deltaStep(st, { sessions: [s(`x${i}`, i)] }, idOf, null);
  assert.equal(deltaStep(st, { sessions: all }, idOf, rev).full, true);
  assert.equal(deltaStep(st, { sessions: all }, idOf, `aaaa1111.${st.n - 5}`).full, false);
  assert.ok(st.lists.sessions.gone.size <= 2_000);
}
assert.ok(sameSource("aaaa1111.4", "aaaa1111.9") && !sameSource("aaaa1111.4", "bbbb2222.4") && !sameSource(undefined, "a.1"));

// rule 291: the job list is a third of a megabyte: a page names the job it follows (?job=) or what it has (?since=), never neither
{
  const { readdirSync, readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const root = fileURLToPath(new URL("../components", import.meta.url));
  const bare = readdirSync(root, { recursive: true }).map(String).filter((f) => /\.tsx?$/.test(f) && /fetch\(["'`]\/api\/hub\/sessions["'`]\)/.test(readFileSync(`${root}/${f}`, "utf8")));
  assert.deepEqual(bare, []);
}
console.log("delta: all tests pass");
