import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
const here = path.dirname(fileURLToPath(import.meta.url));
const load = (f) => import(pathToFileURL(path.join(here, "..", "lib", f)).href);
let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};
// Unit test for lib/siteHealthRules.ts (rule 143: site health). Run: node scripts/test-site-health.mjs
const R = await load("siteHealthRules.ts");
const DAY = 86_400_000;

t("a site is cleaned: https added, private addresses refused, limits kept", () => {
  const a = R.cleanSite({ url: "example.com/about#x", maxPages: 9999, everyHours: 0 });
  assert.equal(a.site.url, "https://example.com/about");
  assert.equal(a.site.maxPages, R.MAX_PAGES);
  assert.equal(a.site.everyHours, R.MIN_HOURS);
  assert.ok("error" in R.cleanSite({ url: "http://192.168.1.10" }));
  assert.ok("error" in R.cleanSite({ url: "http://localhost:3000" }));
});
t("same site ignores www; links skip mail, phone, scripts and fragments", () => {
  assert.equal(R.sameSite("https://www.a.com/x", "https://a.com/y"), true);
  assert.equal(R.sameSite("https://a.com", "https://b.com"), false);
  assert.equal(R.normLink("mailto:x@y.com", "https://a.com"), null);
  assert.equal(R.normLink("javascript:void(0)", "https://a.com"), null);
  assert.equal(R.normLink("/p?q=1&amp;r=2#top", "https://a.com/x/"), "https://a.com/p?q=1&r=2");
});
t("a page's links, assets, forms and insecure content are read", () => {
  const html = `<!-- <a href="/hidden"> --><a href="/one">1</a><a href='https://other.com/'>o</a>
    <img src="http://cdn.x.com/i.png"><link rel="stylesheet" href="/s.css"><link rel="canonical" href="/c">
    <form method="post" action="/wp-admin/admin-ajax.php"></form><form></form>`;
  const p = R.readPage(html, "https://a.com/page");
  assert.deepEqual(p.links, ["https://a.com/one", "https://other.com/"]);
  assert.ok(p.assets.includes("https://a.com/s.css") && !p.assets.includes("https://a.com/c"));
  assert.deepEqual(p.mixed, ["http://cdn.x.com/i.png"]);
  assert.deepEqual(p.forms, [{ action: "https://a.com/wp-admin/admin-ajax.php", method: "post" }, { action: "https://a.com/page", method: "get" }]);
});
t("WordPress and plugin versions come from the page", () => {
  assert.equal(R.wpVersion('<meta name="generator" content="WordPress 6.4.2" />'), "6.4.2");
  const pl = R.pluginVersions('<script src="/wp-content/plugins/contact-form-7/x.js?ver=5.8"></script><link href="/wp-content/plugins/akismet/a.css">');
  assert.deepEqual(pl, [{ slug: "contact-form-7", version: "5.8" }, { slug: "akismet", version: undefined }]);
  assert.equal(R.compareVersions("6.4.2", "6.5"), -1);
  assert.equal(R.compareVersions("6.5.0", "6.5"), 0);
  assert.equal(R.compareVersions("trunk", "6.5"), null);
});
const base = { at: 0, tookMs: 1, pages: [{ url: "https://a.com/", status: 200, ms: 400, bytes: 1 }], links: [], mixed: [], plugins: [], formActions: [] };
t("issues: down, slow, broken links, robots-blocked links aren't broken", () => {
  assert.equal(R.issuesFrom({ url: "https://a.com/" }, { ...base, pages: [{ url: "https://a.com/", status: 0, ms: 0, bytes: 0, error: "timeout" }] })[0].kind, "down");
  const r = { ...base, pages: [...base.pages, { url: "https://a.com/slow", status: 200, ms: 7000, bytes: 1 }], links: [
    { url: "https://a.com/gone", status: 404, on: "https://a.com/", external: false },
    { url: "https://li.com/x", status: 999, on: "https://a.com/", external: true },
    { url: "https://a.com/i.png", status: 404, on: "https://a.com/", external: false, asset: true },
  ] };
  const is = R.issuesFrom({ url: "https://a.com/" }, r);
  assert.deepEqual(is.map((i) => i.kind).sort(), ["broken-asset", "broken-link", "slow"]);
  assert.equal(is.find((i) => i.kind === "slow").severity, "medium");
});
t("issues: certificate days, forms that don't answer, updates", () => {
  const now = Date.now();
  const r = { ...base, cert: { validTo: now + 4 * DAY + 1000, authorized: true }, formActions: [{ action: "https://a.com/f", status: 404, on: "https://a.com/" }, { action: "https://a.com/ok", status: 400, on: "https://a.com/" }], wordpress: { version: "6.4", latest: "6.5" }, plugins: [{ slug: "x", version: "1.0", latest: "1.2" }] };
  const is = R.issuesFrom({ url: "https://a.com/" }, r, now);
  assert.equal(is.find((i) => i.kind === "certificate").severity, "high");
  assert.equal(is.filter((i) => i.kind === "form").length, 1);
  assert.ok(is.some((i) => i.kind === "wordpress") && is.some((i) => i.kind === "plugin"));
});
t("first check tells only serious issues; later checks tell what is new and fixed", () => {
  const a = [{ key: "a", severity: "high" }, { key: "b", severity: "low" }];
  assert.deepEqual(R.diffIssues(undefined, a).added.map((i) => i.key), ["a"]);
  const d = R.diffIssues(a, [{ key: "b", severity: "low" }, { key: "c", severity: "medium" }]);
  assert.deepEqual(d.added.map((i) => i.key), ["c"]);
  assert.deepEqual(d.fixed.map((i) => i.key), ["a"]);
});
t("due by hours, headline counts", () => {
  assert.equal(R.isDue({ enabled: true, everyHours: 24 }, undefined), true);
  assert.equal(R.isDue({ enabled: true, everyHours: 24 }, Date.now() - 3600e3), false);
  assert.equal(R.isDue({ enabled: false, everyHours: 1 }, undefined), false);
  assert.equal(R.headline([]), "All good.");
  assert.equal(R.headline([{ severity: "high" }, { severity: "low" }, { severity: "low" }]), "1 serious, 2 minor");
});

// rule 152: a free certificate that should have renewed by now
t("certificates: auto-renewing ones warned at 25 days, others at 30, everyone at 14", () => {
  const now = Date.now();
  const at = (d, issuer) => R.issuesFrom({ url: "https://a.com/" }, { ...base, cert: { validTo: now + d * DAY + 3600e3, authorized: true, issuer } }, now).find((i) => i.kind === "certificate");
  assert.equal(at(45, "Let's Encrypt"), undefined);
  assert.equal(at(29, "Let's Encrypt").severity, "low", "renewal time: should clear by itself");
  assert.match(at(29, "Let's Encrypt").text, /renew about now/);
  assert.equal(at(22, "Let's Encrypt").severity, "medium");
  assert.match(at(22, "Let's Encrypt").text, /automatic renewal may be failing/);
  assert.equal(at(22, "DigiCert Inc").severity, "low", "a paid certificate: a reminder, not a warning");
  assert.equal(at(28, "DigiCert Inc").severity, "low");
  assert.equal(at(10, "DigiCert Inc").severity, "medium");
  assert.match(at(10, "Google Trust Services").text, /still hasn't renewed/);
  assert.equal(at(3, "ZeroSSL").severity, "high");
  assert.equal(R.autoRenews("cPanel, Inc."), true);
  assert.equal(R.autoRenews(undefined), false);
});
t("rule 153: Fix with Claude's request names the site, the problem and where; asks before publishing", () => {
  const p = R.fixPrompt({ name: "LSI Media", url: "https://lsi-media.com" }, { kind: "mixed-content", text: "https://lsi-media.com/ loads http://lsi-media.com/v.mp4 without https", url: "http://lsi-media.com/v.mp4", on: "https://lsi-media.com/" });
  assert.ok(p.startsWith("Site health found a problem on LSI Media (https://lsi-media.com): "));
  assert.match(p, /Address: http:\/\/lsi-media\.com\/v\.mp4\nFound on: https:\/\/lsi-media\.com\//);
  assert.match(p, /Change the address to https/);
  assert.match(p, /Ask me before publishing anything on the live site/);
  const c = R.fixPrompt({ name: "M", url: "https://m.com" }, { kind: "certificate", text: "expires in 20 days" });
  assert.ok(!c.includes("Address:"), "no address line when there is none");
  assert.match(c, /AutoSSL/);
});

t("rule 237: an answer that may be over a moment later is looked at again", () => {
  assert.deepEqual([500, 502, 503, 0].map((status) => R.mayPass({ status })), [true, true, true, true]);
  assert.deepEqual([200, 301, 404, 410, 403].map((status) => R.mayPass({ status })), [false, false, false, false, false]);
  assert.equal(R.mayPass({ status: 0, error: "no answer in 20 s" }), true);
  assert.equal(R.mayPass({ status: 0, error: "too many redirects" }), false);
});
