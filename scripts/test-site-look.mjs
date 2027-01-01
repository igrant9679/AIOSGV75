import assert from "node:assert/strict";

// Rule 355: which website an alert is about, when Daedalus looks at it, and what it says. No network here.
// Run: node --experimental-transform-types scripts/test-site-look.mjs
const R = await import("../lib/siteLookRules.ts");
const LOOKOUT = "Lookout <alerts@mail.lookout.example>";
const MIN = 60_000, H = 60 * MIN, D = 24 * H, now = new Date(2027, 0, 1, 12, 0).getTime();

// 1. which website
const of = (subject, text = "", from = LOOKOUT) => ((s) => (s ? `${s.kind} ${s.host}${s.part ? " part" : ""}` : null))(R.siteIn({ subject, text, from }));
for (const [s, t, want] of [
  ["Garden.example Went Down Incident #1059 - 01/01/2027 06:02:59 - critical", "", "down garden.example"],
  ["[DOWN] www.garden.example", "", "down garden.example"],
  ["Monitor is DOWN: garden-shop.co.example", "", "down garden-shop.co.example"],
  ["garden.example is not responding", "", "down garden.example"],
  ["DOWN | garden.example", "", "down garden.example"],
  ["Incident #7 - critical", "Your site https://www.garden.example/?a=1 is down since 6:02", "down garden.example"],
  // the way one service writes: the subject has the monitor's name, the address stands below
  ["Garden SSL Expiration Incident #1056 - 31/12/2026 19:17:13 - critical", "SSL Expiration\nNew Incident Started\nHello. Garden SSL certificate will expire in 29 days 23 hours.\nView Incident\nEvent: SSL Will Expire\nMonitor: Garden\nChecked URL: https://garden.example\nSSL Expiration Date: 30/01/2027 19:11:44\nNeed help? support@lookout.example", "cert garden.example"],
  ["Garden.example Went Down Incident #1059 - critical", `${"Hello. ".repeat(100)}\nEvent: Went Down\nMonitor: Garden.example\nChecked URL: https://www.garden.example\nCause: ECONNABORTED\nNetwork Path: Traceroute to 203.0.113.7:443: 20 hops. The path reached the target.\nAlso on social.example/lookout`, "down garden.example"],
  ["Garden.example Went Down Incident #1059 - critical", "Event: Went Down\nMonitor: Garden.example\nChecked URL: https://shop.garden.example/health", "down shop.garden.example part"],
  ["Shop is down", "URL\nhttps://garden.example/\nReason\n503", "down garden.example"],
  // one page, a door of its own, a word on it: the front page proves nothing
  ["Incident #7 - critical", "Your site https://www.garden.example/shop?a=1 is down since 6:02", "down garden.example part"],
  ["garden.example/login is down", "", "down garden.example part"],
  ["garden.example went down", "Checked: https://garden.example/health every minute", "down garden.example part"],
  ["garden.example went down", "Checked: https://garden.example:443/ every minute", "down garden.example"],
  ["garden.example:8443 is down", "", "down garden.example part"],
  ["mail.garden.example is down", "SMTP on port 25: connection refused", "down mail.garden.example part"],
  ["garden.example is down", "Keyword not found: Welcome", "down garden.example part"],
  ["Garden API is down", "garden.example", "down garden.example part"],
  ["Alert: Garden shop", "garden.example went down. See https://app.lookout.example/7", "down garden.example"],
  ["Garden SSL Expiration Incident #1056", "The certificate of garden.example expires on January 14", "cert garden.example"],
  ["Certificate for garden.example ends in 14 days", "", "cert garden.example"],
]) assert.equal(of(s, t), want, `${s} | ${t}`);
for (const [s, t, from] of [
  ["garden.example is up", ""], // nothing is wrong
  ["Price is down at garden.example", "", "news@shop.example"].slice(0, 2), // (who wrote it decides: see the agent's test)
  ["garden.example and barn.example went down", ""], // which one?
  ["Incident #7 - critical", "garden.example and barn.example are down"],
  ["index.php went down", ""],
  ["Lookout.example went down", ""], // the sender's own
  ["Incident #7", "Ask sam@garden.example why it is down"],
  ["Version 2.10.3 is down", ""],
  ["Lunch on Friday", "The server at garden.example is down"],
  ["", ""],
]) if (s !== "Price is down at garden.example") assert.equal(of(s, t, from), null, `${s} | ${t}`);

// 2. twice in a row is over; one answer may be luck; a certificate that lasts was renewed
{
  const g = { host: "garden.example", kind: "down" };
  const a = R.afterLook(undefined, g, { ok: true, what: "it says 200" }, now);
  assert.ok(!R.isBack(a) && R.mayBeBack(a, now + MIN) && !R.mayBeBack(a, now + 6 * MIN));
  const b = R.afterLook(a, g, { ok: true, what: "it says 200" }, now + MIN);
  assert.ok(R.isBack(b) && !R.mayBeBack(b, now + MIN));
  assert.equal(b.ok, now, "since the first answer");
  const c = R.afterLook(a, g, { ok: false, what: "it says 503" }, now + MIN);
  assert.ok(!R.isBack(c) && c.ok === undefined && c.row === 0);
  assert.ok(!R.isBack(R.afterLook(c, g, { ok: true, what: "" }, now + 2 * MIN)), "counted from the start again");
  assert.ok(!R.isBack(undefined) && !R.mayBeBack(undefined, now));
  // about one page of it: told that the front page answers, never taken away, and not asked every half minute
  const p = { ...g, part: true };
  let q = R.afterLook(undefined, p, { ok: true, what: "it says 200" }, now);
  assert.ok(!R.mayBeBack(q, now), "the phone doesn't wait for it");
  q = R.afterLook(q, p, { ok: true, what: "it says 200" }, now + MIN);
  assert.ok(!R.isBack(q) && !R.lookDue({ at: now - MIN, site: q }, now + 2 * MIN));
  assert.equal(R.siteSays(q, now + MIN), "The front page of garden.example answers (Daedalus looked, 12:01 PM); the email is about another part of it");
  const s = { host: "garden.example", kind: "cert" };
  const soon = R.afterLook(undefined, s, { ok: false, what: "", until: now + 13 * D }, now);
  assert.ok(!R.isBack(soon));
  assert.equal(R.siteSays(soon, now), "Daedalus looked at 12:00 PM: its certificate ends Jan 14");
  assert.ok(!R.isBack(R.afterLook(soon, s, { ok: false, what: "", until: now + 13 * D }, now + D)), "the same one");
  const renewed = R.afterLook(soon, s, { ok: false, what: "", until: now + 40 * D }, now + D);
  assert.ok(R.isBack(renewed));
  assert.equal(R.backWords(renewed).title, "The certificate of garden.example was renewed");
  assert.ok(R.isBack(R.afterLook(undefined, s, { ok: false, what: "", until: now + 88 * D }, now)), "renewed before the first look");
  assert.ok(!R.isBack(R.afterLook(undefined, s, { ok: false, what: "", until: now + 29 * D }, now)), "a warning a month ahead is still one");
  assert.match(R.siteSays(R.afterLook(undefined, s, { ok: false, what: "", until: now - D }, now), now), /its certificate ended Dec 31$/);
}

// 3. when
{
  const x = (age, since, o = {}) => ({ at: now - age, ...(since === null ? {} : { site: { host: "g.example", kind: "down", at: now - since, what: "", row: 0, ...o } }) });
  const due = (...a) => R.lookDue(x(...a), now);
  assert.ok(due(MIN, null) && due(3 * D, null) && !due(8 * D, null));
  assert.ok(!due(10 * MIN, 4 * MIN) && due(10 * MIN, 5 * MIN) && !due(3 * H, 10 * MIN) && due(3 * H, 15 * MIN) && !due(10 * H, 50 * MIN) && due(10 * H, H) && !due(2 * D, 2 * H) && due(2 * D, 3 * H));
  assert.ok(due(2 * D, MIN, { ok: now - MIN, row: 1 }), "it answered: the second look comes a minute later");
  assert.ok(!due(20 * D, 5 * H, { kind: "cert" }) && due(20 * D, 6 * H, { kind: "cert" }) && !due(46 * D, D, { kind: "cert" }));
}

// 4. what is said
{
  const s = { host: "garden.example", kind: "down", at: now, what: "no answer in 12 seconds", row: 0 };
  assert.equal(R.siteSays(s, now), "garden.example doesn't answer Daedalus either (no answer in 12 seconds, 12:00 PM)");
  assert.equal(R.siteSays({ ...s, at: now - D }, now), "garden.example doesn't answer Daedalus either (no answer in 12 seconds, Dec 31, 12:00 PM)");
  assert.equal(R.siteSays({ ...s, ok: now, row: 1 }, now), "garden.example answers now (Daedalus looked, 12:00 PM)");
  assert.equal(R.siteWords(s, 4, now), `${R.siteSays(s, now)} · reported down 4 times in 7 days`);
  assert.equal(R.siteWords(undefined, undefined, now), "");
  assert.equal(R.backWords(s).title, "garden.example answers again");
}

// 5. how often: an incident is one however many emails it sends
{
  const matter = (s) => ((m) => (m ? `incident ${m[1]}` : s.toLowerCase()))(/#(\d+)/.exec(s));
  const m = (subject, hoursAgo) => ({ at: now - hoursAgo * H, subject, from: LOOKOUT });
  const n = (list, host = "garden.example") => R.timesDown(list, host, matter, now);
  assert.equal(n([m("garden.example Went Down Incident #1", 3), m("garden.example Went Down Incident #1", 2), m("garden.example Went Down Incident #2", 1), m("barn.example Went Down Incident #3", 1)]), 2);
  assert.equal(n([m("[DOWN] garden.example", 3), m("[DOWN] garden.example", 2.9), m("[DOWN] garden.example", 1)]), 2);
  assert.equal(n([m("garden.example Went Down Incident #1", 24 * 8), m("Certificate of garden.example ends soon", 1)]), 0);
  assert.equal(n([]), 0);
}
console.log("site look: ok");
