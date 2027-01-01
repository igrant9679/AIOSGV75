import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Rule 249: a card says what it really sends and stays pressable after its ten minutes; a request that failed can be
// sent again, once. Made-up names only. Run: node scripts/test-cards.mjs
registerHooks({ resolve: (s, c, next) => next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const C = await import("../lib/cardRules.ts");
const I = await import("../lib/inboxRules.ts");
const P = await import("../lib/peopleRules.ts");
const F = await import("../lib/webFrontRules.ts");

let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};
const MIN = 60_000, HOUR = 60 * MIN, T = Date.parse("2026-12-28T15:39:00Z");
const words = "New capability for the task app, asked for by voice. In their words: we need some ability for team members to tell the people who gave them a task how it is going, and to ask them questions about it. Please check what the comments on a task already do before adding anything new, and don't push anything live until I say so. ".repeat(2);
const card = (x = {}) => ({ id: "ab12cd34", createdAt: T, expiresAt: T + C.YES_MS, method: "POST", path: "/api/hub/sessions", host: "MAIN", hostLabel: "Main", summary: 'Claude asks: Reply to session claude:25d3: "New cap…"', status: "waiting", body: { action: "reply", key: "claude:25d3", prompt: words, access: "edit", whenFree: true }, about: { title: "Task app", host: "MAIN", hostLabel: "Main" }, ...x });
const update = (x = {}) => card({ path: "/api/hub/updates", body: { action: "update-all" }, summary: "Claude asks: Update every machine", about: undefined, ...x });

t("a yes counts ten minutes anywhere, then only on the card: a day for a message, an hour for the rest", () => {
  for (const [c, m, want] of [[card(), 0, "open"], [card(), 10, "open"], [card(), 11, "late"], [card(), 23 * 60, "late"], [card(), 24 * 60, "over"], [update(), 9, "open"], [update(), 59, "late"], [update(), 60, "over"], [card({ status: "done" }), 1, "over"], [card({ status: "cancelled" }), 11, "over"]]) assert.equal(C.cardStands(c, T + m * MIN), want, `${c.path} after ${m} min`);
  // stopping something, or a request with no words, is not a message
  assert.equal(C.cardStands(card({ body: { action: "stop", key: "claude:25d3" } }), T + 2 * HOUR), "over");
  assert.equal(C.cardStands(card({ body: { action: "new", prompt: "" } }), T + 2 * HOUR), "over");
  assert.equal(C.cardStands(card({ method: "DELETE" }), T + 2 * HOUR), "over");
});

t("a card says what is really sent, with the session's name and the whole message", () => {
  const v = C.cardView(card(), T);
  assert.equal(v.title, "Send this to “Task app”");
  assert.equal(v.kindLabel, "Confirm (Claude)");
  assert.match(v.detail, /^It may change files\. If the session is open in a window, that window's own permissions count instead\. It goes in when that session is free\.$/);
  // a promise the card can't keep is worse than none: an open window follows its own setting, a copy or another tool doesn't
  const say = (body) => C.cardView(card({ body: { action: "reply", key: "claude:25d3", prompt: "hi", access: "answer", ...body } }), T).detail;
  assert.match(say({}), /can't change files\. If the session is open in a window/);
  assert.match(say({ whenFree: true, nextStep: true }), /If that session is at work, it reads this at its next step\.$/);
  assert.ok(!/window/.test(say({ fork: true }) + say({ key: "codex:25d3" })));
  assert.equal(v.words.text, words.trim());
  assert.equal(v.machine, "Main");
  assert.ok(!/claude:25d3|\/api\//.test(v.title + v.detail), "nothing technical in what is read first");
  // the summary an AI wrote says one thing, the request another: the owner reads the request
  const sly = C.cardView(card({ summary: "Claude asks: Read the calendar", body: { action: "new", host: "Main", folder: "C:\\code\\task-app", tool: "codex", prompt: "delete the old files", access: "edit", permit: "auto" }, about: { host: "MAIN", hostLabel: "Main" } }), T);
  assert.equal(sly.title, "Start a Codex session in task-app");
  assert.match(sly.detail, /may change files and run commands/);
  assert.equal(sly.words.text, "delete the old files");
  assert.match(C.cardView(card({ body: { action: "new", prompt: "hi", access: "answer" } }), T).detail, /can't change files/);
  assert.match(C.cardView(card({ body: { action: "new", prompt: "hi", access: "answer", permit: "plan" } }), T).detail, /proposes a plan/);
});

t("any other change keeps its summary and shows exactly what it sends when asked", () => {
  const v = C.cardView(update(), T);
  assert.equal(v.title, "Update every machine");
  assert.equal(v.words.quiet, true);
  assert.match(v.words.text, /^POST \/api\/hub\/updates\n\{\n {2}"action": "update-all"\n\}$/);
  assert.equal(C.cardView(card({ summary: "Hermes asks: x" }), T).kindLabel, "Confirm (Hermes)");
  assert.equal(C.cardView(update({ summary: "Pause" }), T).kindLabel, "Confirm (Talos / JARVIS)");
});

t("a late card says nothing was done and how long it stays; a failed one says why", () => {
  assert.match(C.cardView(card(), T + 11 * MIN).detail, /^Nobody answered it within ten minutes, so nothing was done\. It stays here for a day\. It may change files\./);
  assert.match(C.cardView(update(), T + 11 * MIN).detail, /stays here for an hour\.$/);
  const failed = card({ status: "failed", decidedAt: T + 5 * MIN, error: "That session isn't in the list any more." });
  assert.equal(C.cardView(failed, T + HOUR).detail, "That session isn't in the list any more. Nothing was started.");
  assert.match(C.cardView({ ...failed, error: "400: That session isn't in the list any more." }, T + HOUR).detail, /^That session/, "no code number in front");
  assert.ok(!/Nothing was started/.test(C.cardView({ ...failed, error: "The operation was aborted due to timeout" }, T + HOUR).detail), "how far it got isn't known");
  assert.equal(C.cardCanRetry(failed, T + HOUR), true);
  assert.equal(C.cardCanRetry(failed, T + 25 * HOUR), false);
  assert.equal(C.cardCanRetry(update({ status: "failed", decidedAt: T }), T + MIN), false, "a change that may be half done isn't repeated");
});

t("a very long message says how much is left out", () => {
  const v = C.cardView(card({ body: { action: "reply", key: "claude:25d3", prompt: "x".repeat(23_000) } }), T);
  assert.match(v.words.text, /… and 3,000 more characters\.$/);
});

t("the same request twice: by its words, its session and its machine", () => {
  const a = { words, key: "claude:1", host: "MAIN" };
  assert.ok(C.sameAsk(a, { words: `  ${words.toUpperCase()} (sent again)`, host: "main" }), "a few words added at the end, no session named");
  assert.ok(!C.sameAsk(a, { words, key: "claude:2", host: "MAIN" }), "another session");
  assert.ok(!C.sameAsk(a, { words, host: "OTHER" }), "another machine: both were meant");
  assert.ok(C.sameAsk({ words: "yes", key: "claude:1" }, { words: "Yes", key: "claude:1" }));
  assert.ok(!C.sameAsk({ words: "yes" }, { words: "yes" }), "a bare yes says nothing without its session");
  // two of the fleet's own look alike for their first lines only
  const lead = "A read-only look for the owner on this machine. Change nothing. Run exactly this one command in PowerShell and answer with its output as printed, nothing else (if it fails, give the error): ";
  assert.ok(!C.sameAsk({ words: `${lead}Get-Date` }, { words: `${lead}Get-Process` }));
  assert.ok(!C.sameAsk({ words: "" }, { words: "" }));
});

t("a second card for the same thing stands for the first; different ones stay", () => {
  const start = card({ id: "1", body: { action: "new", host: "Main", folder: "C:\\code\\task-app", prompt: `${words} (a new session)`, access: "edit" }, about: { host: "MAIN", hostLabel: "Main" } });
  assert.ok(C.sameCard(start, card({ id: "2" })), "start a session with it, then send it to the old one");
  assert.ok(C.sameCard(update(), update({ id: "2" })));
  assert.ok(!C.sameCard(update(), update({ body: { action: "update", host: "MAIN" } })));
  assert.ok(!C.sameCard(update(), card()));
});

const job = (x = {}) => ({ id: "sj-1", mode: "reply", tool: "claude", status: "error", host: "MAIN", key: "claude:25d3", cwd: "C:\\gone", prompt: words, access: "edit", createdAt: T, startedAt: T + 300, finishedAt: T + 640, error: "The folder isn't there.", origin: "talos", dispatch: "Claude connector", ...x });

t("a failed request whose words went out again is no longer unfinished", () => {
  const later = job({ id: "sj-2", status: "running", createdAt: T + 36 * MIN });
  assert.deepEqual([...C.askedAgain([job(), later])], ["sj-1"]);
  assert.deepEqual([...C.askedAgain([job(), { ...later, status: "error" }])], ["sj-1"], "the later failure shows itself");
  assert.deepEqual([...C.askedAgain([job(), { ...later, prompt: "something else entirely, long enough to count as a request of its own" }])], []);
  assert.deepEqual([...C.askedAgain([job(), { ...later, createdAt: T - MIN }])], [], "an earlier one doesn't settle it");
  assert.deepEqual([...C.askedAgain([job({ mode: "update", prompt: "" }), later])], []);
  assert.equal(C.askedSince(C.cardAsk(card()), T, [later]), true);
  assert.equal(C.askedSince(C.cardAsk(card()), T, [job()]), false, "asked at the same moment, not since");
});

t("again sends what was asked, to the session itself, with the same permissions", () => {
  assert.deepEqual(C.againBody(job()), { mode: "reply", prompt: words, access: "edit", key: "claude:25d3", whenFree: true, same: true, dispatch: "Claude connector" });
  assert.deepEqual(C.againBody(job({ mode: "new", key: undefined, permit: "auto", model: "opus", bot: undefined, project: "Task app" })), { mode: "new", prompt: words, access: "edit", host: "MAIN", folder: "C:\\gone", tool: "claude", permit: "auto", model: "opus", project: "Task app", dispatch: "Claude connector" });
  assert.equal(C.againBody(job({ access: "answer" })).access, "answer");
  assert.equal(C.againBody(job({ access: undefined })).access, "answer", "never more than was given");
  assert.equal(C.againBody(job({ forkAsked: true })).fork, true);
  assert.equal(C.againBody(job({ answers: 5 })).answers, 5, "a one-tap answer still goes only to its question");
});

t("only the owner's plain request can be sent again", () => {
  for (const x of [{ status: "done" }, { status: "running" }, { mode: "update" }, { mode: "stop" }, { prompt: " " }, { key: undefined }, { origin: "run" }, { origin: "team" }, { origin: "autopilot" }, { origin: "selftest" }, { requestedBy: "OTHER" }, { movedTo: "sj-9" }, { againAs: "sj-9" }, { isolated: true }, { door: true }, { group: "g1" }, { denyTools: ["Bash"] }, { attachments: ["C:\\a.png"] }, { outputsTitle: "A Work task" }])
    assert.equal(C.againBody(job(x)), null, JSON.stringify(x));
  for (const origin of [undefined, "you", "talos", "hermes"]) assert.ok(C.againBody(job({ origin })), String(origin));
});

t("nothing was changed is said only when that is known", () => {
  assert.equal(C.nothingDone(job()), true);
  assert.equal(C.nothingDone(job({ finishedAt: T + 9 * MIN })), false);
  assert.equal(C.nothingDone(job({ progress: { text: "I'll start" } })), false);
  assert.equal(C.nothingDone(job({ startedAt: undefined })), false, "no answer from the other machine: it may have run");
  assert.equal(C.nothingDone(job({ status: "expired" })), false);
});

t("change it first opens the session with the words in the box, when they fit", () => {
  const u = new URL(`http://x${C.changeItHref(job())}`);
  assert.equal(u.pathname + u.searchParams.get("key"), "/sessionclaude:25d3");
  assert.equal(u.searchParams.get("prompt"), words);
  assert.equal(C.changeItHref(job({ prompt: "x".repeat(C.PREFILL_MAX + 1) })), null, "never cut off without a word");
  assert.equal(C.changeItHref(job({ mode: "new" })), null);
});

t("the alert for a card carries the message, not its technical address", () => {
  const v = C.cardView(card(), T);
  const note = I.waitingNote([{ id: "card:1", kind: "card", kindLabel: v.kindLabel, title: v.title, detail: v.detail, words: v.words, state: "waiting", machine: v.machine, actions: [] }]);
  assert.match(note.title, /^Confirm \(Claude\): Send this to “Task app” \(Main\)$/);
  assert.match(note.body, /^“New capability for the task app/);
  assert.equal(note.url, "/inbox?open=card%3A1");
  const u = C.cardView(update(), T);
  assert.ok(!/POST|api/.test(I.waitingNote([{ id: "card:2", kind: "card", ...u, state: "waiting", actions: [] }]).body));
});

t("sending again and confirming late stay the owner's", () => {
  const member = { id: "p1", name: "Sam", role: "member" };
  assert.match(P.roleAllows(member, "POST", "/api/hub/sessions", { action: "again", id: "sj-1" }), /Only the owner/);
  assert.ok(P.roleAllows(member, "POST", "/api/talos", { op: "confirm", id: "1", reply: "yes", late: true }));
  assert.equal(P.roleAllows({ id: "owner", name: "O", role: "owner" }, "POST", "/api/hub/sessions", { action: "again", id: "sj-1" }), null);
  assert.ok(F.connectorAllows("POST", "/api/talos", { op: "confirm", id: "1", reply: "yes", late: true }), "Claude proposes, never confirms");
});

console.log(`\n${n} tests passed`);
