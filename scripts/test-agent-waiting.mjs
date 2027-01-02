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
// Unit test for lib/agentWaitingRules.ts (rule 147: the agents' waiting items on the Board). Run: node scripts/test-agent-waiting.mjs
const R = await load("agentWaitingRules.ts");
const NOW = Date.UTC(2026, 11, 10, 12);
const H = 3600e3;

t("nothing waiting, no items", () => assert.deepEqual(R.agentItems({}, NOW), []));
t("emails waiting: one item; Yes / No only when there is just one", () => {
  const one = R.agentItems({ mail: { pending: [{ id: "p1", at: NOW, from: '"Shop" <a@b.com>', subject: "Sale", why: "promotion" }], asked: [] } }, NOW);
  assert.equal(one.length, 1);
  assert.deepEqual(one[0].actions.map((a) => a.label), ["Just this once", "Always for this sender", "No", "Never for this sender"]);
  assert.deepEqual(one[0].actions.map((a) => a.body.remember ?? null), [null, "always", null, "never"]);
  assert.deepEqual(one[0].actions.map((a) => a.body.yes), [true, true, false, false]);
  assert.ok(one[0].detail.startsWith("Shop: Sale"));
  const many = R.agentItems({ mail: { pending: [1, 2, 3, 4].map((n) => ({ id: `p${n}`, at: NOW + n, from: "x@y.com", subject: `S${n}`, why: "w" })), asked: [] } }, NOW);
  assert.equal(many.length, 1);
  assert.equal(many[0].title, "4 emails wait for your OK");
  assert.equal(many[0].id, "agent:mail:pending:p4", "a new email makes a new item");
  assert.deepEqual(many[0].actions, []);
});
t("asked-of-you mail: newest five, Done and Dismiss", () => {
  const asked = Array.from({ length: 7 }, (_, n) => ({ id: `a${n}`, at: NOW - n * H, from: "Ann <a@c.com>", text: `Question ${n}` }));
  const it = R.agentItems({ mail: { pending: [], asked } }, NOW);
  assert.equal(it.length, 5);
  assert.equal(it[0].title, "Question 0");
  assert.deepEqual(it[0].actions.map((a) => a.body.status), ["done", "dismissed"]);
});
t("watcher drafts: read whole before anything is sent (rule 247); old ones drop", () => {
  const it = R.agentItems({ watch: [
    { id: "c1", at: NOW, watchName: "Auction", summary: "New lot", draft: { kind: "email", to: "s@x.com", subject: "Bid?" } },
    { id: "c2", at: NOW, watchName: "Forum", summary: "Reply", draft: { kind: "message", to: "" } },
    { id: "c3", at: NOW - 8 * 24 * H, watchName: "Old", summary: "x", draft: { kind: "email", to: "a@b.com" } },
  ] }, NOW);
  assert.equal(it.length, 2);
  assert.deepEqual(it[0].actions.map((a) => a.label), ["Dismiss"]);
  assert.equal(it[0].draft, "watch:c1");
  assert.equal(it[0].hrefLabel, "Read and answer");
  assert.deepEqual(it[1].actions.map((a) => a.label), ["Dismiss"]);
});
t("meeting follow-ups: opened whole, with what is missing said; no button here sends one", () => {
  const base = { key: "k1", title: "Kickoff", end: NOW - H, to: "a@b.com", subject: "Thanks", text: "Great to meet." };
  assert.deepEqual(R.agentItems({ meetings: [base] }, NOW)[0].actions.map((a) => a.label), ["Dismiss"]);
  assert.match(R.agentItems({ meetings: [{ ...base, text: "We agreed [what we agreed]." }] }, NOW)[0].detail, /gaps/);
  assert.match(R.agentItems({ meetings: [{ ...base, to: "" }] }, NOW)[0].detail, /^To nobody yet/);
  assert.equal(R.agentItems({ meetings: [{ ...base, end: NOW - 4 * 24 * H }] }, NOW).length, 0);
});
t("spend, site health and client pulse", () => {
  const it = R.agentItems({
    spend: [{ key: "renew:netflix:2026-12-12", kind: "renews-soon", text: "Netflix renews" }],
    sites: [{ id: "s1", name: "LSI", at: NOW, high: 2, medium: 1, first: "The site didn't load" }, { id: "s2", name: "MYS", at: NOW, high: 0, medium: 3, first: "" }],
    pulse: [{ id: "d1", client: "LSI Media", at: NOW - H, subject: "Week 50", to: "c@d.com" }, { id: "d2", client: "MeYouSocial", at: NOW - H, subject: "Week 50" }],
  }, NOW);
  assert.deepEqual(it.map((i) => i.kindLabel), ["Renewal soon", "Site health", "Client update", "Client update"]);
  assert.equal(it[1].title, "LSI: 2 serious problems");
  assert.deepEqual(it.slice(2).map((i) => [i.draft, i.actions.map((a) => a.label).join()]), [["pulse:d1", "Dismiss"], ["pulse:d2", "Dismiss"]]);
  assert.match(it[3].detail, /nobody to send it to yet/);
  assert.ok(it.every((i) => i.kind === "agent" && i.state === "waiting" && i.told === true));
});

t("rule 247: no waiting card sends words to anyone by itself; updates open whole, a failed post can be tried again", () => {
  const teams = [
    { id: "draft:r1", kind: "draft", title: "App: a Teams update is ready for your Yes", at: NOW, runId: "r1" },
    { id: "stale:r2", kind: "stale", title: "App: a Teams update has waited 3 days", at: NOW, runId: "r2" },
    { id: "failed:r3", kind: "failed", title: "App: the Teams update couldn't be posted", at: NOW, runId: "r3", retry: true },
    { id: "failed:r4", kind: "failed", title: "App: the Teams update couldn't be drafted", at: NOW, runId: "r4" },
    { id: "replies:r5", kind: "replies", title: "Members answered", at: NOW, runId: "r5" },
    { id: "failed:r6", kind: "failed", title: "App: the site update couldn't be drafted", at: NOW, runId: "r6", redraft: true },
  ];
  const it = R.agentItems({
    teams,
    watch: [{ id: "c1", at: NOW, watchName: "W", summary: "s", draft: { kind: "email", to: "a@b.com" } }],
    meetings: [{ key: "k1", title: "K", end: NOW - H, to: "a@b.com", subject: "S", text: "t" }],
    pulse: [{ id: "d1", client: "C", at: NOW - H, subject: "S", to: "c@d.com" }],
    incidents: [{ id: "agent:incident:i1:note", kindLabel: "Incident: tell them", title: "Note", href: "/incidents?open=i1", draft: "note:i1", actions: [] }],
  }, NOW);
  const by = (id) => it.find((i) => i.id === `agent:teams:${id}`);
  assert.equal(by("draft:r1").draft, "update:r1");
  assert.equal(by("draft:r1").href, "/inbox?draft=update%3Ar1");
  assert.equal(by("stale:r2").draft, "update:r2");
  assert.deepEqual(by("failed:r3").actions[0].body, { action: "retry", id: "r3" });
  assert.deepEqual(by("failed:r4").actions.map((a) => a.label), ["Dismiss"], "it was never approved: nothing to try again");
  assert.deepEqual(by("failed:r6").actions.map((a) => [a.label, a.body]).slice(0, 1), [["Draft it again", { action: "redraft", id: "r6" }]], "rule 261: a new draft, which waits for a Yes like any other");
  assert.equal(by("replies:r5").draft, undefined);
  assert.equal(by("replies:r5").href, "/teams-updates");
  assert.equal(it.filter((i) => i.draft).length, 6);
  for (const i of it) for (const a of i.actions) assert.ok(!/^(send|note-send|approve)$/.test(String(a.body.action)) && a.body.decision !== "send", `${i.id}: ${a.label}`);
});

// rule 150: today from your agents (the morning brief). Local time: build "now" from local parts so any zone works.
const at = (h, m = 0, dayOffset = 0) => new Date(2026, 11, 10 + dayOffset, h, m).getTime();
t("agent day: today's email report is a line, yesterday's is not (rule 238)", () => {
  const m = (d) => ({ mail: { pending: [], asked: [], report: { at: at(8) - d * 86_400_000 - 3_600_000, line: "Email, the last 24 hours: 2 filed." } } });
  assert.deepEqual(R.agentDay(m(0), at(8)).lines, ["📬 Email, the last 24 hours: 2 filed."]);
  assert.deepEqual(R.agentDay(m(1), at(8)).lines, []);
});
t("agent day: nothing connected says nothing", () => assert.deepEqual(R.agentDay({}, at(8)), { lines: [], short: "" }));
t("agent day: today's meetings still to come, sorted, with others", () => {
  const d = R.agentDay({ calendar: [
    { title: "Late call", start: at(16), end: at(17), others: 1 },
    { title: "Standup", start: at(9), end: at(9, 15), others: 3 },
    { title: "Over already", start: at(6), end: at(7), others: 0 },
    { title: "Tomorrow thing", start: at(10, 0, 1), end: at(11, 0, 1), others: 0 },
  ] }, at(8));
  assert.equal(d.lines.length, 1);
  assert.ok(d.lines[0].startsWith("📅 Today:"));
  assert.ok(d.lines[0].indexOf("Standup") < d.lines[0].indexOf("Late call"));
  assert.ok(d.lines[0].includes("(with 3 others)") && d.lines[0].includes("(with 1 other)"));
  assert.ok(!d.lines[0].includes("Over already") && !d.lines[0].includes("Tomorrow thing"));
  assert.equal(d.short, "2 meetings", "it stands after “Today:”");
});
t("agent day: evening with today done shows tomorrow; morning with none says so", () => {
  const cal = [{ title: "Tomorrow thing", start: at(10, 0, 1), end: at(11, 0, 1), others: 0 }];
  assert.ok(R.agentDay({ calendar: cal }, at(18)).lines[0].startsWith("📅 Tomorrow: "));
  assert.equal(R.agentDay({ calendar: cal }, at(12)).lines[0], "📅 No more meetings today.");
  assert.equal(R.agentDay({ calendar: cal }, at(8)).lines[0], "📅 No meetings today.", "rule 383: in the morning there was none to be over");
  assert.equal(R.agentDay({ calendar: [{ title: "Early", start: at(6), end: at(7), others: 0 }] }, at(8)).lines[0], "📅 No more meetings today.");
  assert.equal(R.agentDay({ calendar: [] }, at(19)).lines[0], "📅 Nothing left on the calendar today or tomorrow.");
});
t("agent day: money, sites, and what waits", () => {
  const d = R.agentDay({
    spend: [{ key: "a", kind: "renews-soon", text: "Netflix renews about Fri Dec 12 2026 (GBP 10.99)." }, { key: "b", kind: "price-up", text: "Adobe went up from 50.00 to 55.00 GBP." }, { key: "c", kind: "only-receipts", text: "Old thing: still using it?" }],
    sites: [{ id: "s1", name: "lsi-media.com", at: at(7), high: 2, medium: 1, first: "Home page is down" }, { id: "s2", name: "meyousocial.com", at: at(7), high: 0, medium: 0, first: "" }],
    mail: { pending: [{ id: "p", at: at(7), from: "x", subject: "y", why: "z" }], asked: [] },
    pulse: [{ id: "q", client: "LSI Media", at: at(7), subject: "s" }],
  }, at(8));
  assert.equal(d.lines.length, 3);
  assert.ok(d.lines[0].startsWith("💳 Netflix renews") && d.lines[0].includes("Adobe went up") && !d.lines[0].includes("Old thing"));
  assert.ok(d.lines[1].startsWith("🩺 lsi-media.com: 2 serious problems (Home page is down)") && !d.lines[1].includes("meyousocial"));
  assert.equal(d.lines[2], "✉️ 1 email waits for your OK; client update drafted for LSI Media");
  assert.equal(d.short, "1 bill or renewal due · 1 site with problems", "rule 383: what waits is counted and named before it");
});
t("rule 383: what only says that all is well stands last, and nothing is said twice", () => {
  const d = R.agentDay({
    calendar: [],
    sites: [{ id: "s", name: "a", at: at(7), high: 0, medium: 0, first: "" }],
    incidents: [{ id: "agent:incident:i1:review", kindLabel: "Incident: fix ready", title: "Garden shop: the till is failing", at: at(7), href: "/incidents", actions: [] }],
    mail: { pending: [{ id: "p", at: at(7), from: "x", subject: "y", why: "z" }], asked: [], report: { at: at(7), line: "Email, the last 24 hours: 7 important, 28 filed, 0 moved to Trash, 0 unsubscribed, 35 waiting for you." } },
    teams: ["Garden shop updates: a site update is ready for your Yes", "Barn: a Teams update is ready for your Yes"].map((title, i) => ({ id: `t${i}`, kind: "draft", title, detail: "", at: at(7) })),
  }, at(8));
  assert.deepEqual(d.lines, [
    "🚨 1 incident waits on you: Garden shop: the till is failing",
    "📬 Email, the last 24 hours: 7 important, 28 filed.",
    "✉️ 1 email waits for your OK; 2 updates wait for your Yes: Garden shop, Barn",
    "📅 No meetings today.",
    "🩺 1 site checked, nothing serious",
  ]);
  assert.equal(d.short, "");
  // a quiet night has no email line; a line of another shape stays as it is
  assert.equal(R.reportLine("Email, the last 24 hours: 0 filed, 0 moved to Trash, 0 unsubscribed, 0 waiting for you."), "");
  assert.equal(R.reportLine("Email, the last 24 hours: Nina's mail not read (sign in again), 0 filed, 2 waiting for you."), "Email, the last 24 hours: Nina's mail not read (sign in again).");
  assert.equal(R.reportLine("Nothing came."), "Nothing came.");
});
t("agent day: healthy sites are one quiet line", () => {
  const d = R.agentDay({ sites: [{ id: "s", name: "a", at: at(7), high: 0, medium: 3, first: "" }, { id: "t", name: "b", at: at(7), high: 0, medium: 0, first: "" }] }, at(8));
  assert.deepEqual(d.lines, ["🩺 2 sites checked, nothing serious"]);
  // a site nobody looked at isn't good news
  const site = (id, days) => ({ id, name: id, at: at(7) - days * 86_400_000, high: 0, medium: 0, first: "" });
  assert.deepEqual(R.agentDay({ sites: [site("a", 0), site("b", 5)] }, at(8)).lines, ["🩺 1 of 2 sites checked in the last two days, nothing serious there"]);
  assert.deepEqual(R.agentDay({ sites: [site("a", 4), site("b", 5)] }, at(8)).lines, ["🩺 None of your 2 sites was checked in the last two days"]);
  assert.deepEqual(R.agentDay({ sites: [site("a", 4)] }, at(8)).lines, ["🩺 Your site wasn't checked in the last two days"]);
  assert.equal(d.short, "");
});
t("rule 152: a certificate warning is a Board item and a brief line even at medium", () => {
  const f = { sites: [{ id: "m", name: "meyousocial.com", at: at(7), high: 0, medium: 1, first: "", cert: "The security certificate expires in 22 days and hasn't renewed yet." }] };
  const it = R.agentItems(f, at(8));
  assert.equal(it.length, 1);
  assert.equal(it[0].kindLabel, "Certificate");
  assert.ok(it[0].title.startsWith("meyousocial.com: The security certificate expires in 22 days"));
  const d = R.agentDay(f, at(8));
  assert.ok(d.lines.some((l) => l.startsWith("🔒 meyousocial.com: its certificate expires in 22 days")));
});
t("a website that keeps going down: one item, with its own Done, and a line in the brief (rule 358)", () => {
  const f = { mail: { pending: [], asked: [], keeps: [{ host: "garden.example", at: NOW, title: "garden.example was reported down 4 times since Dec 30", says: "Each time for about 15 min." }] } };
  const [it, ...more] = R.agentItems(f, NOW);
  assert.equal(more.length, 0);
  assert.deepEqual([it.id, it.kindLabel, it.href], ["agent:mail:keeps:garden.example", "Website", "/mail#keeps-going-down"]);
  assert.match(it.detail, /^Each time for about 15 min\. Its times are on the Email page/);
  assert.deepEqual(it.actions.map((a) => [a.label, a.path, a.body]), [["Done", "/api/mail", { action: "keeps-down-done", host: "garden.example" }]]);
  assert.match(R.agentDay(f, NOW).lines.join("\n"), /🔁 garden\.example was reported down 4 times since Dec 30/);
});
t("important email: one item each, with Done / Dismiss, and a brief line", () => {
  const it = R.agentItems({ mail: { pending: [], asked: [], important: [{ id: "i1", at: NOW, from: '"Sam Lee" <sam@client.com>', subject: "Contract to sign", why: "Sign by Friday" }] } }, NOW);
  assert.equal(it.length, 1);
  assert.equal(it[0].id, "agent:mail:important:i1");
  assert.equal(it[0].title, "Sam Lee: Contract to sign");
  assert.equal(it[0].detail, "Sign by Friday");
  assert.deepEqual(it[0].actions.map((a) => a.body.status), ["done", "dismissed"]);
  assert.ok(R.agentDay({ mail: { pending: [], asked: [], important: [{ id: "i1", at: NOW, from: "a@b.c", subject: "s", why: "w" }] } }, NOW).lines.join(" ").includes("1 important email"));
});
t("2026-12-20: Add to LevelUp only when LevelUp is connected and the item isn't there yet", () => {
  const imp = (levelup, sent) => R.agentItems({ mail: { pending: [], asked: [], levelup, important: [{ id: "i1", at: NOW, from: "a@b.c", subject: "s", why: "w", levelup: sent }] } }, NOW)[0];
  assert.deepEqual(imp(false).actions.map((a) => a.label), ["Done", "Dismiss"]);
  assert.deepEqual(imp(true).actions.map((a) => a.label), ["Done", "Add to LevelUp", "Dismiss"]);
  assert.deepEqual(imp(true).actions[1].body, { action: "to-levelup", what: "important", id: "i1" });
  assert.deepEqual(imp(true, "task 7").actions.map((a) => a.label), ["Done", "Dismiss"]);
  const ask = R.agentItems({ mail: { pending: [], levelup: true, asked: [{ id: "a1", at: NOW, from: "Ann <a@c.com>", text: "Can you send it?" }] } }, NOW)[0];
  assert.deepEqual(ask.actions[1].body, { action: "to-levelup", what: "followup", id: "a1" });
});
t("2026-12-20: a meeting invite is an item with Accept (+ LevelUp) / Decline / Dismiss, and a brief line", () => {
  const inv = { id: "v1", at: NOW, from: "Pat <pat@x.com>", title: "Quarterly review", when: "Tue 5 Jan, 10:00-11:00", organizer: "Pat Kim", location: "Teams" };
  const on = R.agentItems({ mail: { pending: [], asked: [], levelup: true, invites: [inv] } }, NOW)[0];
  assert.equal(on.id, "agent:mail:invite:v1");
  assert.equal(on.kindLabel, "Meeting invite");
  assert.equal(on.title, "Quarterly review · Tue 5 Jan, 10:00-11:00");
  assert.equal(on.detail, "From Pat Kim · Teams");
  assert.deepEqual(on.actions.map((a) => a.label), ["Accept + add to LevelUp", "Accept only", "Decline", "Dismiss"]);
  assert.deepEqual(on.actions.map((a) => a.body.answer), ["accept", "accept", "decline", "dismiss"]);
  assert.deepEqual(on.actions.map((a) => a.body.levelup), [true, false, undefined, undefined]);
  const off = R.agentItems({ mail: { pending: [], asked: [], invites: [inv] } }, NOW)[0];
  assert.deepEqual(off.actions.map((a) => a.label), ["Accept", "Decline", "Dismiss"]);
  assert.ok(R.agentDay({ mail: { pending: [], asked: [], invites: [inv, { ...inv, id: "v2" }] } }, NOW).lines.join(" ").includes("2 meeting invites to answer"));
});
t("rule 244: failure notices are one item per sender, the newest five senders; a mailbox that isn't read is one too", () => {
  const f = (id, from, at, subject = `Export ${id}`) => ({ id, at, from, subject, why: "The export stopped" });
  const failed = [f("l1", "App <a@app.com>", NOW - 3), f("l2", "App <a@app.com>", NOW - 1), ...[1, 2, 3, 4, 5].map((n) => f(`x${n}`, `s${n}@x.com`, NOW - 10 * n))];
  const it = R.agentItems({ mail: { pending: [], asked: [], failed } }, NOW);
  assert.equal(it.length, 5);
  assert.equal(it[0].id, "agent:mail:failed:l2");
  assert.ok(it.every((x) => x.told), "listed, never a phone note of its own");
  assert.equal(it[0].title, "App: Export l2");
  assert.match(it[0].detail, /and 1 more from there/);
  assert.deepEqual(it[0].actions.map((a) => [a.label, a.body]), [["Done", { action: "look-done", ids: ["l2", "l1"] }], ["Tell me next time", { action: "look-tell", id: "l2" }]]);
  assert.match(R.agentDay({ mail: { pending: [], asked: [], failed } }, NOW).lines.join(" "), /7 failure notices in your mail/);
  const tr = (signIn) => R.agentItems({ mail: { pending: [], asked: [], troubles: [{ id: "m1", label: "Personal", since: NOW - H, error: "no answer", signIn }] } }, NOW)[0];
  assert.equal(tr(true).id, `agent:mail:trouble:m1:${NOW - H}`);
  assert.equal(tr(true).title, "Personal isn't being read");
  assert.match(tr(true).detail, /sign in again/);
  assert.equal(tr(false).detail, "no answer");
});
t("rule 191: incidents pass through as shaped, and the brief counts them", () => {
  const inc = { id: "agent:incident:i1:review", kindLabel: "Incident: fix ready", title: "App: Portal is failing", detail: "d", at: NOW, href: "/incidents?open=i1", actions: [{ label: "Ship it (pull request)", method: "POST", path: "/api/incidents", body: { action: "ship", id: "i1" } }] };
  const items = R.agentItems({ incidents: [inc] }, NOW);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, "agent");
  assert.equal(items[0].actions[0].path, "/api/incidents");
  const day = R.agentDay({ incidents: [inc] }, NOW);
  assert.ok(day.lines.some((l) => l.startsWith("🚨 1 incident waits on you: App: Portal is failing")));
});

t("an important email that asks something is one card with both (rule 271)", () => {
  const x = { id: "i1", at: NOW, from: '"Sam Lee" <sam@client.com>', subject: "The form is broken", why: "An interview tomorrow", ask: { id: "f1", text: "Sam: fix it today", by: "today" } };
  const it = R.agentItems({ mail: { pending: [], asked: [], levelup: true, important: [x] } }, NOW);
  assert.equal(it.length, 1);
  assert.equal(it[0].id, "agent:mail:important:i1", "the card the phone was told about keeps its id");
  assert.equal(it[0].detail, "Asked of you: Sam: fix it today, by today · An interview tomorrow");
  assert.deepEqual(it[0].actions.map((a) => a.body.id), ["i1", "f1", "i1"], "LevelUp gets the ask, which has the day");
});

t("the brief names a client once, however many updates are drafted for them", () => {
  const p = (id, client) => ({ id, client, at: NOW - 3_600_000, subject: "" });
  assert.match(R.agentDay({ pulse: [p("a", "Oak Bakery"), p("b", "Oak Bakery"), p("c", "Quay")] }, NOW).lines.join(" "), /client updates drafted for Oak Bakery, Quay$/);
});
t("a payment that goes out by itself is a line in the brief, not a card", () => {
  const spend = [{ key: "due:a", kind: "due", text: "Card payment ($40.00) goes out by itself Monday, January 4.", at: NOW + 3 * 86_400_000, auto: true }];
  assert.equal(R.agentItems({ spend }, NOW).length, 0);
  const charged = { key: "extra:claude:abc:2026-12-10", kind: "extra-use", text: "Nina's login is past its plan and charged by use now.", at: NOW };
  assert.equal(R.agentItems({ spend: [charged] }, NOW)[0].kindLabel, "Charged by use"); // rule 378
  assert.match(JSON.stringify(R.agentDay({ spend: [charged] }, NOW)), /charged by use now/);
  const d = R.agentDay({ spend }, NOW);
  assert.match(d.lines.join(" "), /goes out by itself Monday/);
  assert.ok(!/bill/.test(JSON.stringify(d.short ?? "")), "nothing is due");
});
t("rule 363: a card that only a rule of the owner's made can say so, behind more", () => {
  const x = { id: "i3", at: NOW - 3_600_000, from: "Oakline <news@oakline.example>", subject: "A market on Sunday", why: "your rule: Notifications" };
  const acts = (o) => R.agentItems({ mail: { pending: [], asked: [], important: [{ ...x, ...o }] } }, NOW)[0].actions;
  assert.deepEqual(acts({ quiet: true }).map((a) => [a.label, a.rest === true]), [["Done", false], ["Stop telling me about these", true], ["Dismiss", true]]);
  assert.deepEqual(acts({ quiet: true })[1].body, { action: "rule-quiet", id: "i3" });
  assert.deepEqual(acts({}).map((a) => a.label), ["Done", "Dismiss"], "from a machine that can't do it yet: no button");
});
t("rule 334: one matter is one card, it says what the email says and where a rule put it, and news leaves by itself", () => {
  const x = { id: "i3", at: NOW - 3_600_000, from: "Lookout <alerts@lookout.example>", subject: "garden.example Went Down Incident #1055", why: "your rule: Notifications", says: "The website doesn't answer", went: "Trash", ids: ["i3", "i2"] };
  const items = (...important) => R.agentItems({ mail: { pending: [], asked: [], important } }, NOW);
  const [c] = items(x);
  assert.equal(c.detail, "The website doesn't answer · your rule (Notifications) put it in Trash · and 1 earlier about the same");
  assert.deepEqual(c.actions.map((a) => a.body), [{ action: "important", id: "i3", ids: ["i3", "i2"], status: "done" }, { action: "important", id: "i3", ids: ["i3", "i2"], status: "dismissed" }]);
  assert.equal(items({ ...x, went: undefined, ids: ["i3"] })[0].detail, "The website doesn't answer · your rule: Notifications");
  assert.equal(items({ ...x, says: undefined, went: undefined, ids: undefined })[0].detail, "your rule: Notifications", "from a machine that doesn't say more yet");
  // news only: gone after two days, from the brief too; what matters, or asks something, stays
  const old = { ...x, at: NOW - 49 * 3_600_000 };
  const day = (...important) => R.agentDay({ mail: { pending: [], asked: [], important } }, NOW).lines.join(" ");
  assert.equal(items(old).length, 0);
  assert.ok(!/important/.test(day(old)) && /1 important email/.test(day(x, old)));
  assert.equal(items({ ...old, why: "Sign by Friday" }).length, 1);
  assert.equal(items({ ...old, ask: { id: "f1", text: "Nina: send the key" } }).length, 1);
});
t("rule 328: an email's card leads to a rule for it, by its id alone", () => {
  const p = (id) => ({ id, at: NOW, from: '"Nina" <nina@fernhill.example>', subject: "Roses & co", why: "w" });
  const one = R.agentItems({ mail: { pending: [p("p/1")], asked: [], important: [{ ...p("i1") }] } }, NOW);
  assert.deepEqual(one.map((x) => x.also), [{ label: "Make a rule", href: "/mail?tab=rules&email=p%2F1" }, { label: "Make a rule", href: "/mail?tab=rules&email=i1" }]);
  assert.ok(one.every((x) => !/fernhill|Roses/.test(x.also.href)), "no address and no subject in an address line");
  assert.equal(R.agentItems({ mail: { pending: [p("p1"), p("p2")], asked: [] } }, NOW)[0].also, undefined, "two emails are not one rule");
  const asked = R.agentItems({ mail: { pending: [], asked: [{ id: "f1", at: NOW, from: "x@y.example", text: "send it" }] } }, NOW);
  assert.match(asked[0].also.href, /email=f1$/);
});
t("rule 330: an email without a readable sender is said in words, never lumped with others, and nothing is offered about nobody", () => {
  const no = { from: "", subject: "", why: "the site is down" };
  const l = R.agentItems({ mail: { pending: [{ id: "p", at: 9, ...no }], asked: [], failed: [{ id: "a", at: 5, ...no }, { id: "b", at: 4, ...no }], important: [{ id: "c", at: 3, from: "Tess <tess@quay.example>", subject: "", why: "" }] } }, NOW);
  const of = (k) => l.filter((x) => x.kindLabel === k);
  assert.equal(of("Email agent")[0].title, "An email waits for your OK");
  assert.deepEqual(of("Email agent")[0].actions.map((a) => a.label), ["Just this once", "No"]);
  assert.deepEqual(of("Failure notice (email)").map((x) => x.title), Array(2).fill("An email whose sender and subject couldn't be read"));
  assert.deepEqual(of("Failure notice (email)")[0].actions.map((a) => a.label), ["Done"]);
  assert.equal(of("Important email")[0].title, "Tess: (no subject)");
});
