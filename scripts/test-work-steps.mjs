import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Unit tests for lib/workStepRules.ts (rule 231: Work follows its sources).
// Run: node --experimental-strip-types scripts/test-work-steps.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { splitStep, stepKey, rewordedSteps, twinOf, mayClose, listEmptied, applySources, isLive, isOptional, ownersShare, reallyDone, CLOSE_AFTER } = await import(pathToFileURL(path.join(here, "..", "lib", "workStepRules.ts")).href);

let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};
const H = 3_600_000;
const NOW = Date.parse("2026-12-26T12:00:00Z");
const task = (id, title, more = {}) => ({ id, repo: "acme/site", title, source: { kind: "doc", path: "docs/weekly.docx" }, status: "todo", assignee: { kind: "me" }, assignedBy: "auto", firstSeen: NOW - 200 * H, lastSeen: NOW - 6 * H, ...more });
const inc = (id, title, more = {}) => ({ id, repo: "acme/site", title, source: { kind: "doc", path: "docs/weekly.docx" }, ...more });

t("a row is a name, a tag, and why and how", () => {
  assert.deepEqual(splitStep("Add your subscriptions — optional — Connections can show what you pay. — Connections → Subscriptions"), { name: "Add your subscriptions", tag: "optional", detail: "Connections can show what you pay. — Connections → Subscriptions" });
  assert.deepEqual(splitStep("Restart the router — to do — It dropped twice. — Pull the plug"), { name: "Restart the router", detail: "It dropped twice. — Pull the plug" });
  assert.equal(splitStep("Bypass permissions is off — decision — why").tag, "decision");
  assert.deepEqual(splitStep("3 — Fix the membership link — On its Railway service set X"), { no: "3", name: "Fix the membership link", detail: "On its Railway service set X" });
  assert.deepEqual(splitStep("2. Paste the secrets"), { no: "2", name: "Paste the secrets" });
  assert.deepEqual(splitStep("Let the connector send (optional)"), { name: "Let the connector send", tag: "optional" });
  assert.equal(splitStep("Optional: allow the terminal from your phone — optional — off until").name, "Allow the terminal from your phone");
  assert.deepEqual(splitStep("A title for the assistant."), { name: "A title for the assistant." });
  assert.equal(splitStep("24 Dec: call the bank").no, undefined, "a date is not a number in a list");
  assert.equal(splitStep("").name, "");
});

t("a step is known by its name, not its number or its explanation", () => {
  assert.equal(stepKey("1 — Paste the Publisher secrets, test, and switch each on — Settings"), stepKey("2 — Paste the Publisher secrets, test, and switch each on — Settings → Accounts"));
  assert.equal(stepKey("Pair your phone — to do — Only you can"), stepKey("Pair your phone — to do — Tested now. Only you can"));
  assert.notEqual(stepKey("Fix it — the header"), stepKey("Fix it — the footer"), "a name too short to tell steps apart takes the rest with it");
});

t("an open step under a new number is the same step", () => {
  const old = task("a", "1 — Turn on the shop's connection — set the key");
  const m = rewordedSteps([old], [inc("b", "3 — Turn on the shop's connection — set the key and restart")]);
  assert.equal(m.get("b"), old);
  assert.equal(rewordedSteps([old], [inc("b", "3 — Turn on the shop's connection", { source: { kind: "doc", path: "other.md" } })]).size, 0, "another document is another step");
  assert.equal(rewordedSteps([old], [inc("a", old.title), inc("b", "3 — Turn on the shop's connection — again")]).size, 0, "the old one still stands: the new one is new");
});

t("put away stays put away; done stays done only in the same words", () => {
  const away = task("a", "2 — Check two caps in the settings — both", { status: "dismissed" });
  assert.equal(rewordedSteps([away], [inc("b", "6 — Check two caps in the settings — now three")]).get("b"), away);
  const done = task("a", "2 — Check two caps in the settings — both", { status: "done" });
  assert.equal(rewordedSteps([done], [inc("b", "6 — Check two caps in the settings — both")]).get("b"), done, "only its number changed");
  assert.equal(rewordedSteps([done], [inc("b", "6 — Check two caps in the settings — the second is still open")]).size, 0, "new words: something is left");
  assert.equal(rewordedSteps([{ ...away, goneFromSource: true }], [inc("b", "6 — Check two caps in the settings — both")]).size, 0, "it had left and came back: a new step");
  assert.equal(rewordedSteps([{ ...done, closedBy: "source" }], [inc("b", "6 — Check two caps in the settings — both")]).size, 0, "closed by its document, not by the owner");
});

t("two steps of one name can't be told apart: neither takes the old one", () => {
  const old = task("a", "Update every machine — first");
  assert.equal(rewordedSteps([old], [inc("b", "Update every machine — second"), inc("c", "Update every machine — third")]).size, 0);
  const m = rewordedSteps([old, task("d", "Renew the certificate — soon", { status: "doing" })], [inc("e", "Renew the certificate — today")]);
  assert.equal(m.get("e").id, "d", "one being worked on is still the same step");
});

t("the old copies of a renumbered list find their twin", () => {
  const old = task("a", "1 — Fix the membership link — x", { goneFromSource: true });
  const cur = task("b", "4 — Fix the membership link — x");
  assert.equal(twinOf(old, [old, cur], new Set(["b"])), cur);
  assert.equal(twinOf(cur, [old, cur], new Set(["b"])), null);
  assert.equal(twinOf(task("c", "Something else entirely"), [old, cur], new Set(["b"])), null);
});

t("a step that left closes once it has stayed away, and never one that is someone's", () => {
  const gone = task("a", "Release the thing", { goneFromSource: true, goneAt: NOW - 13 * H });
  assert.equal(mayClose(gone, NOW), true);
  assert.equal(mayClose({ ...gone, goneAt: NOW - 3 * H }, NOW), false, "a document being rewritten");
  assert.equal(mayClose(gone, NOW, true), false, "the whole list went at once: wait longer");
  assert.equal(mayClose({ ...gone, goneAt: NOW - CLOSE_AFTER.unsure }, NOW, true), true);
  assert.equal(mayClose({ ...gone, goneAt: undefined, lastSeen: NOW - 100 * H }, NOW), true, "flagged before this rule");
  assert.equal(mayClose({ ...gone, status: "doing" }, NOW), false);
  assert.equal(mayClose({ ...gone, status: "review" }, NOW), false);
  assert.equal(mayClose({ ...gone, kept: true }, NOW), false, "the owner reopened it");
  assert.equal(mayClose({ ...gone, assignedBy: "you", assignee: { kind: "machine" } }, NOW), false, "the owner gave it to a machine");
  assert.equal(mayClose({ ...gone, assignedBy: "auto", assignee: { kind: "machine" } }, NOW), true);
  assert.equal(mayClose({ ...gone, goneFromSource: false }, NOW), false);
  assert.equal(listEmptied(6, 0), true);
  assert.equal(listEmptied(2, 0), false);
  assert.equal(listEmptied(6, 1), false);
});

t("what counts as the owner's: still asked for, and not optional", () => {
  const list = [
    task("a", "Restart the router — to do — why"),
    task("b", "Add your subscriptions — optional — why"),
    task("c", "Release the thing — to do — why", { goneFromSource: true }),
    task("d", "Fix the header", { assignee: { kind: "machine" } }),
    task("e", "Merge #4 (optional)", { source: { kind: "github" } }),
    task("f", "Old", { status: "done" }),
  ];
  const s = ownersShare(list);
  assert.deepEqual(s.now.map((x) => x.id), ["a", "e"], "only a document's own word makes a step optional");
  assert.deepEqual(s.later.map((x) => x.id), ["b"]);
  assert.equal(isLive({ ...list[2], status: "doing" }), true, "work under way counts whatever its document says");
  assert.equal(isLive({ ...list[2], kept: true }), true, "the owner keeps it");
  assert.equal(isOptional(list[1]), true);
});

t("a step that only left its document is not reported as work done", () => {
  assert.equal(reallyDone({ status: "done" }), true);
  assert.equal(reallyDone({ status: "done", closedBy: "source" }), false);
  assert.equal(reallyDone({ status: "todo" }), false);
});

// ─── a whole read applied to a list ───

const read = (more = {}) => ({ now: NOW, putAway: new Set(), docs: new Map([["acme/site|docs/weekly.docx", { steps: 3 }]]), repos: new Set(["acme/site"]), signals: true, settled: new Map(), ...more });
const mk = (i) => ({ ...i, status: "inbox", assignee: { kind: "none" }, firstSeen: NOW, lastSeen: NOW, updatedAt: NOW, history: [] });
const full = (id, title, more = {}) => task(id, title, { owner: true, priority: 2, updatedAt: NOW - 100 * H, history: [], ...more });
const step = (id, title, more = {}) => inc(id, title, { owner: true, priority: 2, ...more });

t("one read: renumbered steps carry over, finished ones close, new ones come in", () => {
  const list = [
    full("a", "1 — Paste the secrets and test — x", { notes: "ask Sam", assignedBy: "you" }),
    full("b", "2 — Turn on the connection — y"),
    full("c", "3 — Release the old thing — z", { goneFromSource: true, goneAt: NOW - 20 * H }),
    full("d", "1 — Turn on the connection — y", { goneFromSource: true, firstSeen: NOW - 900 * H, notes: "key is in the safe" }),
  ];
  const c = applySources(list, [step("a2", "2 — Paste the secrets and test — x"), step("b", "2 — Turn on the connection — y"), step("n", "Buy a cable — optional — why")], read(), mk);
  assert.deepEqual(c, { added: 1, updated: 2, reworded: 1, gone: 0, closed: 2, back: 0 });
  const by = Object.fromEntries(list.map((x) => [x.id, x]));
  assert.equal(by.a, undefined);
  assert.equal(by.a2.notes, "ask Sam");
  assert.equal(by.a2.assignedBy, "you");
  assert.equal(by.c.status, "done");
  assert.equal(by.c.closedBy, "source");
  assert.equal(by.d.status, "done", "the second copy closes at once");
  assert.equal(by.b.notes, "key is in the safe", "and what it knew moves to the one that stays");
  assert.equal(by.b.firstSeen, NOW - 900 * H);
  assert.equal(by.n.status, "inbox");
});

t("a step that comes back opens again, unless the owner had closed it", () => {
  const list = [full("a", "Restart the router", { status: "done", closedBy: "source", goneFromSource: true }), full("b", "Call the bank", { status: "done", goneFromSource: true })];
  const c = applySources(list, [step("a", "Restart the router"), step("b", "Call the bank")], read(), mk);
  assert.equal(c.back, 1);
  assert.equal(list[0].status, "todo");
  assert.equal(list[0].closedBy, undefined);
  assert.equal(list[1].status, "done");
});

t("absent means nothing where the list was cut off, or couldn't be read", () => {
  const gone = () => [full("a", "Restart the router")];
  const cut = gone();
  applySources(cut, [], read({ docs: new Map([["acme/site|docs/weekly.docx", { steps: 60, cut: true }]]) }), mk);
  assert.equal(cut[0].goneFromSource, undefined);
  const unread = gone();
  applySources(unread, [], read({ docs: new Map(), repos: new Set() }), mk);
  assert.equal(unread[0].goneFromSource, undefined);
  const renamed = gone();
  applySources(renamed, [], read({ docs: new Map() }), mk);
  assert.equal(renamed[0].goneFromSource, true, "the document itself is gone from the repository");
  applySources(renamed, [], read({ docs: new Map(), now: NOW + 20 * H }), mk);
  assert.equal(renamed[0].status, "todo", "which may only be a new file name: wait three days");
  applySources(renamed, [], read({ docs: new Map(), now: NOW + 73 * H }), mk);
  assert.equal(renamed[0].status, "done");
});

t("GitHub's word: merged closes at once; an old report's silence says nothing", () => {
  const pr = (id) => full(id, "Your open PR: merge or close #168", { source: { kind: "github" } });
  const merged = [pr("a")];
  applySources(merged, [], read({ signals: false, settled: new Map([["a", "merged on GitHub"]]) }), mk);
  assert.equal(merged[0].status, "done");
  assert.equal(merged[0].closedBy, undefined, "that one really is finished");
  const quiet = [pr("a")];
  applySources(quiet, [], read({ signals: false }), mk);
  assert.equal(quiet[0].goneFromSource, undefined);
  applySources(quiet, [], read(), mk);
  assert.equal(quiet[0].goneFromSource, true);
});

t("what the owner archived stays away", () => {
  const list = [];
  const c = applySources(list, [step("a", "Restart the router")], read({ putAway: new Set(["a"]) }), mk);
  assert.equal(c.added, 0);
  assert.equal(list.length, 0);
});

console.log(`\n${n} tests passed`);
