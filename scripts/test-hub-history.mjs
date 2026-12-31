import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
// Rule 158: the Hub's history. Run: node scripts/test-hub-history.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const H = await import(pathToFileURL(path.join(here, "..", "lib", "hubHistoryRules.ts")).href);
let n = 0;
const t = (name, fn) => { fn(); n++; console.log(`ok ${n} - ${name}`); };
const now = 1_800_000_000_000;

t("a new entry is cleaned; no question, no entry", () => {
  assert.equal(H.newEntry({ q: "   " }, "h1", now), null);
  const e = H.newEntry({ q: " What is running? ", route: "fleet", answer: "Nothing.", via: "Daedalus", card: { id: "c1", text: "Pause", state: "done" }, job: { id: "bad id!" } }, "h1", now, { by: "owner", web: true });
  assert.equal(e.q, "What is running?");
  assert.equal(e.route, "fleet");
  assert.equal(e.card.state, "done");
  assert.equal(e.job, undefined);
  assert.equal(e.by, undefined);
  assert.equal(e.web, true);
  assert.equal(H.newEntry({ q: "x", route: "nonsense" }, "h2", now).route, "chat");
  assert.equal(H.newEntry({ q: "x".repeat(9000) }, "h3", now).q.length, H.Q_MAX);
});

t("the list holds what people asked; a search, or the choice of Claude's, finds the rest (rule 317)", () => {
  const e = (id, q, channel) => H.newEntry({ q, answer: "Fine." }, id, now, channel ? { channel } : {});
  const all = [e("a1", "Read only: which version runs?", "connector"), e("a2", "Which version runs?"), e("a3", "And on Legion7?", "telegram")];
  const ids = (o) => H.searchHistory(all, o).map((x) => x.id).sort();
  assert.deepEqual(ids({ mine: true }), ["a2", "a3"]);
  assert.deepEqual(ids({ mine: true, q: "version" }), ["a1", "a2"]);
  assert.deepEqual(ids({}), ["a1", "a2", "a3"]);
  assert.deepEqual(ids({ channel: "connector" }), ["a1"]);
  const from = (mine) => H.mergeHistories([{ host: "PC1", machine: "Desk", entries: all }], { mine }).length; // also from a machine that doesn't leave them out yet
  assert.deepEqual([from(true), from(false)], [2, 3]);
});

t("a number in a search counts, and is meant whole", () => {
  const all = ["How is machine 3 doing?", "How is machine 13 doing?", "How is machine 1 doing?", "Release 2.9 is out"].map((q, i) => H.newEntry({ q, answer: "Fine." }, `n${i}`, now));
  const qs = (q) => H.searchHistory(all, { q }).map((x) => x.id);
  assert.deepEqual([qs("machine 3"), qs("machine 13"), qs("2.9"), qs("machine a")], [["n0"], ["n1"], ["n3"], ["n0", "n1", "n2"]]);
});

t("a patch changes the answer, card and job only", () => {
  const e = H.newEntry({ q: "Do it", route: "agent", answer: "Started on Legion7." , job: { id: "j1", machine: "Legion7", status: "sent" } }, "h1", now);
  const p = H.applyPatch(e, { q: "changed?", route: "chat", answer: "Done it.", job: { id: "j1", machine: "Legion7", status: "done", key: "claude:abc" } }, now + 5);
  assert.equal(p.q, "Do it");
  assert.equal(p.route, "agent");
  assert.equal(p.answer, "Done it.");
  assert.equal(p.job.key, "claude:abc");
  assert.equal(p.updatedAt, now + 5);
});

t("an Agent answer is filled in from its job, following a move", () => {
  const e = H.newEntry({ q: "Check disk", route: "agent", answer: "Started on Idris-2.", job: { id: "j1", machine: "Idris-2", status: "running" } }, "h1", now);
  assert.equal(H.fillFromJobs(e, [{ id: "j1", status: "running" }], now), null);
  const f = H.fillFromJobs(e, [{ id: "j1", status: "error", movedTo: "j2", movedToLabel: "Legion7" }, { id: "j2", status: "done", reply: "120 GB free", resultKey: "claude:x" }], now + 9);
  assert.equal(f.answer, "120 GB free");
  assert.equal(f.job.machine, "Legion7");
  assert.equal(f.job.id, "j2");
  assert.equal(f.job.key, "claude:x");
  const g = H.fillFromJobs(e, [{ id: "j1", status: "error", error: "not signed in" }], now);
  assert.match(g.answer, /didn't finish: not signed in/);
});

t("a group's machines are filled in one by one", () => {
  const e = H.newEntry({ q: "Free disk on all", route: "agent", answer: "Sent to 2", group: { id: "g1", items: [{ jobId: "ja", machine: "A", status: "sent" }, { jobId: "jb", machine: "B", status: "done", text: "50 GB" }] } }, "h1", now);
  const f = H.fillFromJobs(e, [{ id: "ja", status: "done", reply: "10 GB" }, { id: "jb", status: "done", reply: "other" }], now);
  assert.equal(f.group.items[0].text, "10 GB");
  assert.equal(f.group.items[1].text, "50 GB");
  assert.equal(H.entryLine(f), "2 of 2 machines answered");
});

t("search: every word, question matches first, by route, since, and per person", () => {
  const mk = (id, at, q, answer, route = "chat", by) => ({ ...H.newEntry({ q, answer, route }, id, at), ...(by ? { by } : {}) });
  const all = [
    mk("1", now - 1000, "How do I deploy?", "Railway deploys on push", "chat"),
    mk("2", now - 2000, "Railway variables for Velocity", "List: A, B", "fleet"),
    mk("3", now - 10 * 86_400_000, "Old railway thing", "x", "fleet"),
    mk("4", now - 500, "Railway for a member", "y", "chat", "pat"),
  ];
  assert.deepEqual(H.searchHistory(all, { q: "railway" }).map((e) => e.id), ["4", "2", "3", "1"]);
  assert.deepEqual(H.searchHistory(all, { q: "railway velocity" }).map((e) => e.id), ["2"]);
  assert.deepEqual(H.searchHistory(all, { q: "railway", route: "fleet" }).map((e) => e.id), ["2", "3"]);
  assert.deepEqual(H.searchHistory(all, { q: "railway", since: H.cleanSince("7d", now) }).map((e) => e.id), ["4", "2", "1"]);
  assert.deepEqual(H.searchHistory(all, { who: "pat" }).map((e) => e.id), ["4"]);
  assert.deepEqual(H.searchHistory(all, { who: "owner" }).map((e) => e.id), ["1", "2", "3"]);
  assert.equal(H.cleanSince("24h", now), now - 86_400_000);
  assert.equal(H.cleanSince("soon", now), null);
});

t("trim keeps the newest, within a year", () => {
  const many = Array.from({ length: H.KEEP + 20 }, (_, i) => H.newEntry({ q: `q${i}` }, `h${i}`, now - i * 1000));
  many.push(H.newEntry({ q: "ancient" }, "old", now - 400 * 86_400_000));
  const kept = H.trim(many, now);
  assert.equal(kept.length, H.KEEP);
  assert.equal(kept[0].q, "q0");
  assert.ok(!kept.some((e) => e.id === "old"));
});

t("one line for the list", () => {
  assert.equal(H.entryLine(H.newEntry({ q: "x", answer: "**Two** machines\nare up" }, "a", now)), "Two machines are up");
  assert.equal(H.entryLine(H.newEntry({ q: "x", job: { id: "j9", machine: "Legion7", status: "running" } }, "a", now)), "Still running on Legion7");
  assert.equal(H.entryLine(H.newEntry({ q: "x", card: { id: "c9", text: "t" } }, "a", now)), "A card waited for your yes");
});
t("rule 159: questions from Telegram, JARVIS and the connector carry their channel", () => {
  assert.equal(H.cleanChannel("telegram"), "telegram");
  assert.equal(H.cleanChannel("hub"), undefined);
  const tg = H.newEntry({ q: "Is Legion7 up?", route: "fleet", answer: "Yes." }, "t1", now, { channel: "telegram" });
  const hub = H.newEntry({ q: "Is Legion7 up?", route: "fleet", answer: "Yes." }, "t2", now - 1);
  const jv = H.newEntry({ q: "Pause the fleet", route: "fleet", card: { id: "card1", text: "Pause" } }, "t3", now - 2, { channel: "jarvis" });
  const all = [tg, hub, jv];
  assert.deepEqual(H.searchHistory(all, { channel: "telegram" }).map((e) => e.id), ["t1"]);
  assert.deepEqual(H.searchHistory(all, { channel: "hub" }).map((e) => e.id), ["t2"]);
  assert.deepEqual(H.searchHistory(all, { q: "jarvis" }).map((e) => e.id), ["t3"]);
  const after = H.withCardState(all, "card1", "done", now + 1);
  assert.equal(after.find((e) => e.id === "t3").card.state, "done");
  assert.equal(H.withCardState(after, "card1", "done", now + 2), null);
  assert.equal(H.withCardState(all, "nope", "done", now), null);
});
t("rule 160: several machines' histories merge into one ranked list, each entry once, tagged", () => {
  const a1 = H.newEntry({ q: "Railway keys for Velocity", answer: "A, B" }, "x1", now - 10);
  const a2 = H.newEntry({ q: "Lunch?", answer: "No" }, "x2", now - 5);
  const b1 = H.newEntry({ q: "Deploy notes", answer: "Railway deploys on push" }, "x1", now - 1);
  const parts = [
    { host: "RAIDER", machine: "Raider18", entries: [a1, a2] },
    { host: "LEGION", machine: "Legion7", entries: [b1] },
    { host: "raider", machine: "Raider18", entries: [a1] },
  ];
  const all = H.mergeHistories(parts, {});
  assert.deepEqual(all.map((e) => `${e.machine}:${e.id}`), ["Legion7:x1", "Raider18:x2", "Raider18:x1"]);
  const hits = H.mergeHistories(parts, { q: "railway" });
  assert.deepEqual(hits.map((e) => e.machine), ["Raider18", "Legion7"]);
  assert.equal(H.mergeHistories(parts, { limit: 1 }).length, 1);
});
console.log(`${n} tests passed`);
