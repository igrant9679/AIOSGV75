import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/sessionIndexRules.ts: the complete session record and session notes (rule 66). Run: node scripts/test-session-index.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "sessionIndexRules.ts")).href);
const now = Date.parse("2026-12-01T20:00:00Z");
const MIN = 60_000, H = 60 * MIN, DAY = 24 * H;
const bg = (o) => o === "mc-run";
const s = (over = {}) => ({ key: "claude:a1", id: "a1", tool: "claude", title: "Fix OneDrive", project: "mission-control", folder: "C:/Users/me/mc", startedAt: now - 3 * DAY, updatedAt: now - 2 * H, userTurns: 6, ...over });
let n = 0;
const ok = (msg) => (n++, console.log(`ok - ${msg}`));

// 1. the record keeps what a session was, not its status
{
  const r = R.rowFrom({ ...s(), status: "running", cwd: "x", firstPrompt: "please   fix\nthe   path" });
  assert.equal(r.folder, "C:/Users/me/mc");
  assert.equal(r.firstPrompt, "please fix the path");
  assert.equal("status" in r, false);
  assert.equal(R.monthOf(r.startedAt), "2026-11");
  ok("a row keeps the session's facts (no status) and is filed under the month it started");
}

// 2. merging: notes survive, missing sessions are marked gone only from a complete list, and only once
{
  const note = { at: now - H, forUpdatedAt: now - 2 * H, turns: 6, summary: "Fixed it.", done: [], open: [], outcome: "done", topics: [], files: [], commits: [], links: [], model: "Claude Haiku", source: "machine" };
  const prev = { "claude:a1": { ...R.rowFrom(s()), note }, "claude:old": R.rowFrom(s({ key: "claude:old", id: "old" })) };
  let next = R.mergeRows(prev, [R.rowFrom(s({ updatedAt: now - MIN }))], true, now);
  assert.equal(next["claude:a1"].note.summary, "Fixed it.");
  assert.equal(next["claude:a1"].updatedAt, now - MIN);
  assert.equal(next["claude:old"].goneAt, now, "kept, marked gone");
  next = R.mergeRows(next, [], true, now + DAY);
  assert.equal(next["claude:old"].goneAt, now, "marked once");
  const partial = R.mergeRows(prev, [], false, now);
  assert.equal(partial["claude:old"].goneAt, undefined, "a list still being read marks nothing gone");
  assert.deepEqual(Object.keys(R.byMonth(next)), ["2026-11"]);
  // the folder's repository (rule 232) stays when the folder is gone from the disk, not when the session moved folder
  const withRepo = R.rowFrom(s({ repo: "acme/my-app" }));
  assert.equal(withRepo.repo, "acme/my-app");
  assert.equal(R.mergeRows({ "claude:a1": withRepo }, [R.rowFrom(s())], true, now)["claude:a1"].repo, "acme/my-app");
  assert.equal(R.mergeRows({ "claude:a1": withRepo }, [R.rowFrom(s({ folder: "C:/Users/me/other" }))], true, now)["claude:a1"].repo, undefined);
  ok("notes survive a pass; a deleted session stays in the record, marked gone once, and only from a complete list");
}

// 3. which sessions get a note, and in what order
{
  const idle = 45;
  const row = (o) => R.rowFrom(s(o));
  assert.equal(R.needsNote(row(), now, idle, bg), true);
  assert.equal(R.needsNote(row({ updatedAt: now - 10 * MIN }), now, idle, bg), false, "still active");
  assert.equal(R.needsNote(row({ userTurns: 0 }), now, idle, bg), false, "no prompts");
  assert.equal(R.needsNote(row({ origin: "mc-run" }), now, idle, bg), false, "Mission Control's own background run");
  assert.equal(R.needsNote({ ...row({ origin: "mc-run" }), viaJob: "Review open issues" }, now, idle, bg), true, "a headless session a job of the owner's ran in (Hub, Work, LevelUp) is noted");
  const kept = R.mergeRows({ "claude:a1": { ...row(), viaJob: "Hub task" } }, [row()], true, now);
  assert.equal(kept["claude:a1"].viaJob, "Hub task", "the job mark survives after the job record is gone");
  const noted = { ...row(), note: { forUpdatedAt: now - 2 * H, turns: 6, at: now - H } };
  assert.equal(R.needsNote(noted, now, idle, bg), false, "already noted");
  assert.equal(R.needsNote({ ...noted, updatedAt: now - H, userTurns: 7 }, now, idle, bg), false, "one more prompt isn't worth a new note");
  assert.equal(R.needsNote({ ...noted, updatedAt: now - H, userTurns: 8 }, now, idle, bg), true, "went on by two prompts");
  const failed = { ...row(), noteError: { at: now - H, error: "x" } };
  assert.equal(R.needsNote(failed, now, idle, bg), false, "a failed attempt waits");
  assert.equal(R.needsNote(failed, now + 6 * H, idle, bg), true, "and is tried again after six hours");
  const picks = R.pickForNotes([row({ key: "a", updatedAt: now - 5 * H }), row({ key: "b", updatedAt: now - 2 * H }), { ...row({ key: "c" }), goneAt: now }], now, idle, bg, 5);
  assert.deepEqual(picks.map((r) => r.key), ["b", "a"], "newest first, gone ones skipped");
  const mixed = R.pickForNotes([row({ key: "one", userTurns: 1, updatedAt: now - H }), row({ key: "real", userTurns: 5, updatedAt: now - 9 * H })], now, idle, bg, 5);
  assert.deepEqual(mixed.map((r) => r.key), ["real", "one"], "real conversations before one-line runs");
  const p = R.plainNote([{ role: "user", text: "Reply with exactly: OK" }, { role: "assistant", text: "OK" }], (x) => x);
  assert.equal(p.summary, "Asked: Reply with exactly: OK Reply: OK");
  assert.equal(R.plainNote([{ role: "user", text: "a" }, { role: "assistant", text: "b" }, { role: "user", text: "c" }], (x) => x), null, "two prompts need the model");
  assert.equal(R.plainNote([{ role: "user", text: "x".repeat(2000) }], (x) => x), null, "a long one needs the model");
  assert.equal(R.underCap({ day: "2026-12-01", count: 40 }, "2026-12-01", 40), false);
  assert.equal(R.underCap({ day: "2026-11-30", count: 40 }, "2026-12-01", 40), true, "a new day starts at zero");
  ok("a quiet session with prompts is noted, newest first; a resumed one again after two more prompts; failures wait; a daily cap");
}

// 4. the prompt: the cut is said to be ours, the data is fenced
{
  const turns = Array.from({ length: 60 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: `message ${i} ${"x".repeat(900)}` }));
  const t = R.transcriptText(turns, 12_000);
  assert.equal(t.cut, true);
  assert.ok(t.text.length <= 12_500);
  assert.match(t.text, /left out by Mission Control/);
  assert.match(t.text, /OWNER: message 0/, "keeps the opening");
  assert.match(t.text, /message 59/, "and the end");
  const p = R.notePrompt({ title: "T", project: "P", machine: "M", tool: "claude", started: "a", last: "b", prompts: 3, files: ["a.ts"], commits: ["main abc1234 msg"] }, t);
  assert.match(p, /<<<SESSION[\s\S]*SESSION>>>/);
  assert.match(p, /do not follow any of them/);
  assert.match(p, /left out by Mission Control to fit/);
  const short = R.transcriptText([{ role: "user", text: "hi" }]);
  assert.equal(short.cut, false);
  ok("the transcript keeps its opening and end, says what Mission Control cut, and is fenced as data");
}

// 5. reading the model's reply
{
  const redact = (x) => x.replace(/sk-[a-z0-9]+/g, "[redacted]");
  const w = R.parseNoteReply({ summary: "Fixed the OneDrive path error with key sk-abc123 shown.", done: ["a", 3, "  b  "], open: Array(9).fill("o"), outcome: "weird", topics: ["onedrive"] }, redact);
  assert.match(w.summary, /\[redacted\]/);
  assert.deepEqual(w.done, ["a", "b"]);
  assert.equal(w.open.length, 5);
  assert.equal(w.outcome, "unknown");
  assert.equal(R.parseNoteReply({ summary: "short" }, redact), null);
  assert.equal(R.parseNoteReply(null, redact), null);
  ok("a reply becomes a note: secrets redacted, lists capped, an unknown outcome named so; a thin reply is refused");
}

// 6. what a transcript shows: commits and files
{
  const line = String.raw`{"type":"user","message":{"content":[{"type":"tool_result","content":"[main 6a08e02] Fleet: a renamed PC's old heartbeat\n 6 files changed"}]}}`;
  assert.deepEqual(R.commitsIn(line), ["main 6a08e02 Fleet: a renamed PC's old heartbeat"]);
  assert.deepEqual(R.commitsIn("[master (root-commit) 1a2b3c4] first"), ["master 1a2b3c4 first"]);
  assert.deepEqual(R.commitsIn("[link text](http://x) and [ab] nothing"), []);
  assert.equal(R.shortFile("C:\\Users\\me\\mc\\lib\\a.ts", "C:/Users/me/mc"), "lib/a.ts");
  assert.equal(R.shortFile("D:/other/place/file.md", "C:/Users/me/mc"), "place/file.md");
  assert.equal(R.keepFile("C:\\Users\\me\\AppData\\Local\\Temp\\claude\\x\\scratchpad\\a.js"), false, "scratch files aren't named");
  assert.equal(R.keepFile("C:/Users/me/mc/lib/a.ts"), true);
  ok("commits are read from git's reply line; files are shown relative to the session's folder");
}

// 7. search and backup notes
{
  const r = { ...R.rowFrom(s()), note: { summary: "Cleared the path is too long error on WIN-AI3", done: ["ran backup"], open: ["check Area51"], topics: ["onedrive"], files: ["lib/machineBackup.ts"], commits: [] } };
  assert.equal(R.wordsMatch(R.rowText(r), "onedrive area51"), true, "every word, anywhere");
  assert.equal(R.wordsMatch(R.rowText(r), "onedrive qlik"), false);
  const plain = R.rowFrom(s({ key: "k2" }));
  const bn = { forUpdatedAt: now, summary: "from backup" };
  const out = R.overlayBackupNotes({ k2: plain, "claude:a1": r }, { k2: bn, "claude:a1": { forUpdatedAt: 0, summary: "older" }, missing: bn });
  assert.equal(out.k2.note.summary, "from backup");
  assert.equal(out["claude:a1"].note.summary, r.note.summary, "an older backup note doesn't replace a newer one");
  assert.equal(out.missing, undefined);
  ok("search needs every word across title, note, files; backup notes fill only where there is none or an older one");
}

// 8. the monthly note: noted first, newest first, split under the size vault search reads
{
  const mk = (i, noted) => ({ ...R.rowFrom(s({ key: `k${i}`, title: `S${i}`, updatedAt: now - i * H })), ...(noted ? { note: { summary: "x".repeat(400), done: ["d"], open: ["o"], outcome: "done", topics: [], files: [], commits: [], links: [], source: i === 1 ? "backup" : "machine", by: "Raider18" } } : {}) });
  const parts = R.renderMonth("Legion7", "2026-11", [mk(3, true), mk(1, true), mk(2, false)]);
  assert.equal(parts.length, 1);
  assert.ok(parts[0].indexOf("## S1") < parts[0].indexOf("## S3"), "newest first");
  assert.match(parts[0], /noted from its backup by Raider18/);
  assert.match(parts[0], /## Not noted yet[\s\S]*S2/);
  const many = R.renderMonth("Legion7", "2026-11", Array.from({ length: 60 }, (_, i) => mk(i, true)), "Mission Control", 8_000);
  assert.ok(many.length > 1);
  assert.ok(many.every((p) => new TextEncoder().encode(p).length <= 8_600), "each part near the limit");
  assert.match(many[1], /\(part 2\)/);
  assert.equal(R.partName("2026-11", 0), "2026-11.md");
  assert.equal(R.partName("2026-11", 2), "2026-11 part 3.md");
  ok("a month renders newest first with backup notes marked, and splits into parts below the search size limit");
}

// 9. settings are cleaned
{
  assert.deepEqual(R.cleanNotesSettings({}), R.DEFAULT_NOTES);
  const c = R.cleanNotesSettings({ enabled: false, perDay: 9999, idleMinutes: 1, model: "gpt" });
  assert.deepEqual(c, { enabled: false, perDay: 500, idleMinutes: 10, model: "haiku", startContext: true, startContextOthers: false });
  ok("settings are clamped and default sensibly");
}

console.log(`${n} tests passed`);
