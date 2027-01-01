// Rule 343: a session opens on a page of its own, and its conversation reads as one. Run: node --experimental-transform-types scripts/test-session-page.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { sessionHref, sessionIn } = await import("../lib/sessionAddress.ts");
const { rowsOf, sameSteps, stepsSay } = await import("../lib/threadStepsRules.ts");
const { changeItHref } = await import("../lib/cardRules.ts");
const { pageShown } = await import("../lib/peopleRules.ts");
const { groupOf } = await import("../lib/menuGroups.ts");
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let n = 0;
const t = (name, fn) => {
  fn();
  n++;
  console.log("ok  ", name);
};
const key = "claude:0fb0a1b2-aaaa-4bbb-8ccc-0123456789ab";

t("an address says which session, and the words for its reply box", () => {
  assert.equal(sessionHref(key), "/session?key=claude%3A0fb0a1b2-aaaa-4bbb-8ccc-0123456789ab");
  for (const words of ["Yes", "Shall we? yes & no #1 + 50%", "two\nlines “so”"]) assert.deepEqual(sessionIn(sessionHref(key, words).split("?")[1]), { key, prompt: words });
  assert.deepEqual(sessionIn(`session=${encodeURIComponent(key)}&from=PC-2`), { key }, "as links named it before");
  assert.deepEqual(sessionIn(`session=x%3A1&key=${encodeURIComponent(key)}&prompt=%20`), { key }, "a link that was sent on has both; no words are no words");
  for (const bad of ["", "key=", "key=nobody", "key=%3Aabc", "key=https%2F%2Fx.test"]) assert.equal(sessionIn(bad), null, bad);
});

t("what has to write the address out itself writes the same", () => {
  const j = { mode: "reply", key, prompt: "Once more & with care" };
  assert.equal(changeItHref(j), sessionHref(key, j.prompt));
  assert.match(fs.readFileSync(path.join(root, "lib", "autopilotViewRules.ts"), "utf8"), /`\/session\?key=\$\{encodeURIComponent\(p\.key\)\}`/);
});

t("every link leads there, and the old addresses are sent on", () => {
  const left = [];
  const look = (dir) => {
    for (const f of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${f.name}`;
      if (f.isDirectory()) look(rel);
      else if (/\.tsx?$/.test(f.name))
        fs.readFileSync(path.join(root, rel), "utf8").split("\n").forEach((line, i) => {
          if (/\/(?:projects|sessions)\?session=/.test(line) && !/^\s*(?:\/\/|\*|\/\*)/.test(line)) left.push(`${rel}:${i + 1}`);
        });
    }
  };
  for (const d of ["app", "components", "lib"]) look(d);
  assert.deepEqual(left, [], "a link to a session goes through sessionHref (lib/sessionAddress.ts)");
  const config = fs.readFileSync(path.join(root, "next.config.ts"), "utf8");
  assert.match(config, /\["\/projects", "\/sessions"\]\.map\(\(source\) => \(\{ source, has: \[\{ type: "query" as const, key: "session", value: "\(\?<key>\.\+\)" \}\], destination: "\/session\?key=:key", permanent: false \}\)\)/);
});

t("who works with sessions sees the page; it stands with them in the menu", () => {
  for (const role of ["owner", "member", "viewer"]) assert.ok(pageShown(role, sessionHref(key)), role);
  assert.equal(groupOf("/session"), groupOf("/sessions"));
});

const tool = (id, more = {}) => ({ kind: "tool", ts: 1, id, name: "Read", summary: `Read: ${id}.ts`, input: "", output: "ok", ...more });
const said = (kind, text) => ({ kind, ts: 1, text });
const isAsk = (e) => e.name === "AskUserQuestion";

t("steps that follow each other are one row; a question among them stays in sight", () => {
  const entries = [said("user", "Go"), tool("a"), tool("b", { isError: true }), said("assistant", "Found it."), tool("c"), tool("d", { name: "AskUserQuestion" }), tool("e"), tool("f", { images: ["9.0", "9.1"] }), said("note", "stopped"), tool("g")];
  const rows = rowsOf(entries, 600, isAsk);
  assert.deepEqual(rows.map((r) => (r.kind === "one" ? [r.at, r.e.kind] : [r.at, r.list.map((s) => `${s.at}${s.e.id}`).join(" ")])), [[600, "user"], [601, "601a 602b"], [603, "assistant"], [604, "604c"], [605, "tool"], [606, "606e 607f"], [608, "note"], [609, "609g"]]);
  assert.deepEqual(stepsSay(rows[1].list), { last: "Read: b.ts", bad: 1, pictures: [] });
  assert.deepEqual(stepsSay(rows[5].list).pictures, ["9.0", "9.1"]);
  assert.deepEqual(rowsOf([], 0, isAsk), []);
});

t("nothing is lost, doubled or moved, whatever the conversation looks like", () => {
  let seed = 7;
  const r = (k) => (seed = (seed * 48271) % 2147483647) % k;
  for (let run = 0; run < 400; run++) {
    const from = r(5000);
    const entries = Array.from({ length: r(60) }, (_, i) => (r(3) ? tool(`t${i}`, r(9) ? {} : { name: "AskUserQuestion" }) : said(["user", "assistant", "note"][r(3)], `w${i}`)));
    const rows = rowsOf(entries, from, isAsk);
    const flat = rows.flatMap((x) => (x.kind === "one" ? [{ e: x.e, at: x.at }] : x.list));
    assert.deepEqual(flat.map((x) => x.e), entries);
    assert.deepEqual(flat.map((x) => x.at), entries.map((_, i) => from + i));
    rows.forEach((x, i) => assert.ok(!(x.kind === "steps" && rows[i + 1]?.kind === "steps"), "two rows of steps never stand together"));
    assert.equal(new Set(rows.map((x) => x.at)).size, rows.length, "a row's name is its own");
  }
});

t("a row is drawn again only when one of its steps changed", () => {
  const a = [{ e: tool("a"), at: 1 }, { e: tool("b", { output: undefined }), at: 2 }];
  assert.ok(sameSteps(a, [...a]));
  assert.ok(!sameSteps(a, [a[0], { e: { ...a[1].e, output: "ok" }, at: 2 }]), "its result came");
  assert.ok(!sameSteps(a, [...a, { e: tool("c"), at: 3 }]));
});
console.log(`\n${n} tests passed`);
