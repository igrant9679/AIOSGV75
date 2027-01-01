/**
 * An address that isn't a page (rule 300): a page's own name opens it, a slip offers it, and no link inside Daedalus leads
 * to such an address. Run: node --experimental-strip-types scripts/test-lost-page.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({
  resolve(s, c, next) {
    if (/^\.\.?\//.test(s) && !/\.\w+$/.test(s) && c.parentURL?.startsWith("file:")) {
      const f = path.resolve(path.dirname(fileURLToPath(c.parentURL)), `${s}.ts`);
      if (fs.existsSync(f)) return { url: pathToFileURL(f).href, shortCircuit: true };
    }
    return next(s, c);
  },
});
const { lostPage, slips, wordsOfPath } = await import("../lib/lostPageRules.ts");
const { FIND_PAGES, chatItems, knownItems } = await import("../lib/quickFindItems.ts");
const { readItems } = await import("../lib/quickFindRules.ts");
const { ROUTE_META, metaForPath } = await import("../lib/accents.ts");

let n = 0;
const test = (name, f) => {
  f();
  n++;
  console.log(`ok ${n} ${name}`);
};
const root = fileURLToPath(new URL("..", import.meta.url));
const chats = chatItems([{ id: "hermes", name: "Hermes", tagline: "agent" }, { id: "openclaw", name: "OpenClaw", tagline: "gateway" }], { llms: [{ id: "plum", name: "Plum 7", model: "plum-7b" }], commandAgents: [{ id: "codex", name: "Codex", tagline: "coder" }] });
const ix = readItems([...knownItems(), ...chats]);
const at = (p) => lostPage(ix, p);
/** every page there is, from the app folder */
const pages = [];
(function walk(dir, href) {
  for (const f of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (f.isDirectory() && f.name !== "api" && f.name !== "fonts") walk(`${dir}/${f.name}`, `${href}/${f.name}`);
    else if (f.name === "page.tsx") pages.push(href || "/");
  }
})("app", "");

test("a page's own name typed as its address opens that page", () => {
  for (const [p, href] of [["/email", "/mail"], ["/emails", "/mail"], ["/Inbox", "/inbox"], ["/networks", "/environments"], ["/manager", "/board"], ["/client-pulse", "/pulse"], ["/Client%20Pulse", "/pulse"], ["/community", "/feedback"], ["/site_health", "/sites"], ["/schedules", "/schedule"], ["/session", "/sessions"], ["/home", "/"], ["/index.html", "/"], ["/help", "/guide"], ["/codex", "/agent/codex"], ["/agent/Codex", "/agent/codex"]]) assert.equal(at(p).go?.href, href, p);
});

test("anything less sure is offered, not opened", () => {
  for (const [p, href] of [["/inbix", "/inbox"], ["/fleat", "/fleet"], ["/reprots", "/reports"], ["/work/123", "/work"], ["/settings/models", "/settings"], ["/health", "/command#health"], ["/agent/codx", "/agent/codex"], ["/alerts", "/inbox#notifications"]]) {
    const l = at(p);
    assert.equal(l.go, undefined, p);
    assert.equal(l.near[0]?.href, href, `${p}: ${l.near.map((x) => x.href).join(" | ")}`);
  }
  assert.ok(!at("/versions").near.some((x) => x.href === "/sessions"), "a word known for something else isn't a slip");
});

test("an agent that is gone: where agents are set up", () => {
  assert.deepEqual(at("/agent/old-bot").near.map((x) => x.href), ["/settings#llm-connections"]);
});

test("nonsense, ids and broken addresses find nothing and break nothing", () => {
  for (const p of ["/xyzzy", "/%E0%A4%A", "/3f9a11cc02", "//", "/", "/🙂", `/${"a".repeat(3000)}`]) assert.ok(Array.isArray(at(p).near), p);
  assert.deepEqual(at("/xyzzy").near, []);
  assert.equal(wordsOfPath("/Client-Pulse/weekly_2/3f9a11cc02"), "client pulse weekly");
  assert.equal(wordsOfPath("/siteHealth.php?x=1#y"), "site health");
  assert.ok(wordsOfPath(`/${"long word ".repeat(40)}`).length <= 80);
});

test("never back to the address it is on, never one address twice, five at most", () => {
  for (const p of ["/work/1", "/email/x", "/agent/codx", "/settings/keys", "/fleet/setup/models"]) {
    const l = at(p);
    const hrefs = l.near.map((x) => x.href);
    assert.equal(new Set(hrefs).size, hrefs.length);
    assert.ok(hrefs.length <= 5 && !hrefs.includes(p) && l.go?.href !== p);
  }
});

test("slips: one letter changed, added, left out or swapped", () => {
  assert.deepEqual([slips("inbox", "inbix"), slips("inbox", "inbx"), slips("inbox", "inboxx"), slips("inbox", "ibnox"), slips("inbox", "inbox")], [1, 1, 1, 1, 0]);
  assert.ok(slips("inbox", "settings") > 2);
});

test("every page has its title and can be found by its name", () => {
  const fixed = pages.filter((p) => !p.includes("["));
  assert.ok(fixed.length > 45);
  const chatPages = ["/auto", "/claude", "/openclaw", "/hermes"];
  for (const p of fixed) {
    assert.ok(ROUTE_META[p], `${p} has no title in lib/accents.ts`);
    if (p === "/session") continue; // one session's page: found by the session's own name (rule 343)
    assert.ok(chatPages.includes(p) || FIND_PAGES.some((x) => x.href === p), `${p} isn't in lib/quickFindItems.ts`);
  }
  assert.equal(metaForPath("/_not-found").title, metaForPath("/email").title, "the server's page and the browser's say the same");
  assert.equal(metaForPath("/agent/plum").title, "Plum");
});

test("no link inside Daedalus leads to a page that isn't there", () => {
  const real = new Set(pages);
  const dead = [];
  let seen = 0;
  const look = (dir) => {
    for (const f of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${f.name}`;
      if (f.isDirectory()) {
        if (rel !== "app/api" && f.name !== "fonts") look(rel);
        continue;
      }
      if (!/\.tsx?$/.test(f.name)) continue;
      const text = fs.readFileSync(path.join(root, rel), "utf8");
      // href="/x", href: "/x", href={`/x?…`}, router.push("/x"), link: `/x`, url: "/x"
      for (const m of text.matchAll(/(?:\bhref=\{?|\b(?:href|url|open|to|link)\s*:\s*|router\.(?:push|replace)\(\s*|location\.(?:assign\(|href\s*=)\s*)["'`](\/[^"'`\s$]*)/g)) {
        const p = m[1].split(/[?#]/)[0].replace(/(.)\/$/, "$1");
        if (/^\/(?:api|_front|agent|peer|v\d)(?:\/|$)/.test(p) || /\.\w+$/.test(p) || p.startsWith("//")) continue;
        seen++;
        if (!real.has(p)) dead.push(`${rel}: ${m[1]}`);
      }
    }
  };
  for (const d of ["app", "components", "lib"]) look(d);
  assert.ok(seen > 200, `only ${seen} links read`);
  assert.deepEqual(dead, []);
});
console.log(`${n} tests passed`);
