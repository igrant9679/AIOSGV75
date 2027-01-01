import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawn, spawnSync } from "node:child_process";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

// Rule 361: sessions run directly in Codex, Gemini CLI and ZCode. The real readers, list, watcher, thread and search of lib/ over made-up
// files and a made-up database, in a home folder of their own.
const ME = fileURLToPath(import.meta.url);
const LIB = path.join(path.dirname(ME), "..", "lib");
if (!process.env.DIRECT_DIR) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-direct-"));
  for (const d of ["data", "vault", "home"]) fs.mkdirSync(path.join(dir, d));
  const home = path.join(dir, "home");
  const env = { ...process.env, DIRECT_DIR: dir, VAULT_DIR: path.join(dir, "vault"), USERPROFILE: home, HOME: home, LOCALAPPDATA: home, APPDATA: home };
  for (const k of ["HERMES_HOME", "HERMES_CONFIG", "CODEX_HOME"]) delete env[k];
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", ME], { cwd: dir, stdio: "inherit", env });
  for (let i = 0; i < 20; i++)
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      break;
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  process.exit(r.status ?? 1);
}

registerHooks({
  resolve: (s, c, next) => {
    if (s === "./telegram") return { url: "stub:telegram", shortCircuit: true };
    const at = s.startsWith("@/") ? path.join(LIB, "..", s.slice(2)) : /^\.\.?\//.test(s) && c.parentURL?.startsWith("file:") ? path.resolve(path.dirname(fileURLToPath(c.parentURL)), s) : "";
    return next(at && fs.existsSync(`${at}.ts`) ? new URL(`file:///${at.replace(/\\/g, "/")}.ts`).href : s, c);
  },
  load: (u, c, next) => (u === "stub:telegram" ? { format: "module", shortCircuit: true, source: "export const sendTelegram = async () => false; export const deliverTelegram = async () => false; export const telegramConfigured = () => false;" } : next(u, c)),
});
const lib = (f) => import(new URL(`file:///${path.join(LIB, `${f}.ts`).replace(/\\/g, "/")}`).href);
let n = 0;
const t = async (name, f) => {
  await f();
  console.log(`ok ${++n} - ${name}`);
};
const MIN = 60_000;
const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const HOME = path.join(process.env.DIRECT_DIR, "home");
const lines = (l) => l.map((x) => JSON.stringify(x) + "\n").join("");

// ─── the rules ───
const R = await lib("directRules");
const G = await lib("geminiChatRules");
const Z = await lib("zcodeRules");
const { stepWords, rowWords } = await lib("stepWords");

await t("what a session is doing, from what its program keeps", () => {
  const at = (x) => R.directStatus({ open: false, pending: false, lastAt: NOW - MIN, now: NOW, ...x });
  assert.equal(at({ open: true }), "running");
  assert.equal(at({ open: true, lastAt: NOW - 20 * MIN }), "ended", "nobody knows whether it is still there, and nothing has come for long");
  assert.equal(at({ open: true, pending: true, lastAt: NOW - 20 * MIN }), "running", "a long build");
  assert.equal(at({ open: true, held: true, lastAt: NOW - 60 * MIN }), "running", "its program has it open");
  assert.equal(at({ open: true, held: true, asking: true }), "waiting");
  assert.equal(at({ held: true, lastAt: NOW - 600 * MIN }), "idle", "its window is open, its turn is over");
  assert.equal(at({ held: false }), "ended");
  // Gemini CLI: that its turn is over is a guess from a pause
  assert.deepEqual([1, 10, 60].map((m) => at({ unsure: "Planted.", lastAt: NOW - m * MIN })), ["running", "idle", "ended"]);
  assert.equal(at({ unsure: "I will run the whole build now.", lastAt: NOW - 10 * MIN }), "running", "the step stands in its file when it is over");
});
await t("words that announce a step are no end of a turn", () => {
  for (const yes of ["I will run the tests now.", "The beds are measured. Now I'll plant the beans.", "Let me look at the hens:", "Okay, I am going to build it", "Next, I'll check:\n"]) assert.ok(R.announcesStep(yes), yes);
  for (const no of ["Planted.", "", "I will wait for your answer.", "Let me know!", "Let me know if that fits.", "I'll stop here.", "The roof is done; I will let you decide."]) assert.ok(!R.announcesStep(no), no);
});
await t("which turns are told: each once, none from before, none that is going on", () => {
  const one = (x) => ({ key: "codex:a", at: NOW - MIN, ...x });
  const say = (x, told = {}, since = NOW - 600 * MIN) => R.toTell([one(x)], told, since, NOW).length;
  assert.equal(say({}), 1);
  assert.equal(say({}, { "codex:a": NOW - MIN }), 0, "told already");
  assert.equal(say({}, {}, NOW), 0, "before following began");
  assert.equal(say({ open: true }), 0);
  assert.equal(say({ at: NOW - 1000 }), 0, "the program's own message may still come");
  assert.equal(say({ unsure: "Planted." }), 0, "a pause in the middle of a turn looks like its end");
  assert.equal(say({ unsure: "Planted.", at: NOW - 3 * MIN }), 1);
  assert.equal(say({ unsure: "I will build it now.", at: NOW - 30 * MIN }), 0, "a long step");
  assert.equal(say({ unsure: "I will build it now.", at: NOW - 50 * MIN }), 1);
  assert.equal(say({ unsure: "", stopped: true }), 1);
  assert.equal(say({ at: NOW - 30 * 60 * MIN }), 0, "no news any more");
  assert.ok(R.toldByHook(NOW, [{ ts: NOW + 2_000, kind: "finished" }]));
  assert.ok(!R.toldByHook(NOW, [{ ts: NOW - 5 * MIN, kind: "finished" }, { ts: NOW, kind: "ended" }]));
  assert.ok(!R.toldByHook(NOW, [{ ts: NOW - 15_000, kind: "waiting" }]), "that was the turn before, answered at once");
  assert.ok(R.toldByWatch(NOW, [{ ts: NOW - 2_000, kind: "finished" }]));
  assert.ok(!R.toldByWatch(NOW, [{ ts: NOW - 2_000, kind: "ended" }, { ts: NOW - 5 * MIN, kind: "finished" }]));
});
await t("Gemini CLI's file is a diary of changes", () => {
  const d = G.geminiDiary(
    lines([
      { sessionId: "s1", startTime: iso(NOW), kind: "main" },
      { id: "1", type: "user", content: [{ text: "Plant the beans" }] },
      { id: "2", type: "gemini", content: "" },
      { id: "2", type: "gemini", content: "Done." },
      { $set: { summary: "Beans" } },
      { id: "3", type: "user", content: "And the peas" },
      { id: "4", type: "gemini", content: "No room." },
      { $rewindTo: "3" },
    ]) + '{"id":"5","type":"us',
  );
  assert.deepEqual(d.messages.map((m) => [m.id, m.content === "Done."]), [["1", false], ["2", true]]);
  assert.equal(d.meta.summary, "Beans");
  assert.equal(G.geminiDiary("not json"), null);
});
await t("…and a turn of it is over with an answer that takes no step", () => {
  const of = (...m) => G.geminiSession(lines([{ sessionId: "s1", startTime: iso(NOW), kind: "main" }, ...m]), "C:/work/garden");
  const ask = { id: "1", timestamp: iso(NOW), type: "user", content: "Plant the beans" };
  const step = (status) => ({ id: "2", timestamp: iso(NOW + 1000), type: "gemini", content: "I look first.", toolCalls: [{ id: "c", name: "read_file", args: { file_path: "beds.md" }, result: [{ functionResponse: { response: { output: "3 beds" } } }], status }], tokens: { input: 100, cached: 40, output: 5, thoughts: 2 } });
  const busy = of(ask, step("success"));
  assert.ok(busy.open && busy.unsure && !busy.last);
  assert.deepEqual([busy.tokensIn, busy.tokensCached, busy.tokensOut], [60, 40, 7]);
  assert.equal(busy.entries[2].output, "3 beds");
  const done = of(ask, step("success"), { id: "3", timestamp: iso(NOW + 5000), type: "gemini", content: "Planted." });
  assert.ok(!done.open);
  assert.deepEqual([done.last.text, done.last.calls, done.last.began], ["Planted.", 1, NOW]);
  assert.ok(of(ask, step("cancelled")).last.stopped, "every step called off: whoever sits there stopped it");
  const thinks = of(ask, { id: "2", timestamp: iso(NOW + 1000), type: "gemini", content: "", thoughts: [{}] });
  assert.ok(thinks.open && !thinks.last, "only its thoughts so far");
  assert.equal(of(), null, "nobody asked anything");
  assert.equal(G.geminiSession(lines([{ sessionId: "s1", kind: "subagent" }, ask]), ""), null);
});
const zm = (id, data) => ({ id, data: JSON.stringify(data) });
const zp = (message_id, data) => ({ message_id, data: JSON.stringify(data) });
await t("ZCode's rows: words, steps, how it ended; its own notes to the model are left out", () => {
  const row = { id: "ses_1", directory: "C:/work/shop", title: "New session - today", time_created: NOW };
  const ask = zm("m1", { role: "user", time: { created: NOW } });
  const hid = zm("m0", { role: "user", semantics: { transcriptVisibility: "hidden" }, time: { created: NOW } });
  const work = zm("m2", { role: "assistant", modelID: "glm-5.4", finish: "tool-calls", time: { created: NOW + 1, completed: NOW + 9 }, tokens: { input: 10, output: 2, reasoning: 1, cache: { read: 30, write: 4 } } });
  const parts = [zp("m0", { type: "text", text: "secret rules" }), zp("m1", { type: "text", text: "Mend the till" }), zp("m1", { type: "text", text: "<more>", synthetic: true }), zp("m2", { type: "tool", callID: "c", tool: "bash", state: { status: "completed", input: { command: "ls" }, output: "till.ts", time: { start: NOW + 2, end: NOW + 3 } } })];
  const a = Z.zcodeSession(row, [hid, ask, work], parts);
  assert.ok(a.open && !a.last, "it goes on after its step");
  assert.equal(a.title, undefined, "a name nobody gave it");
  assert.deepEqual([a.firstPrompt, a.userTurns, a.model, a.tokensIn, a.tokensCached, a.tokensOut], ["Mend the till", 1, "glm-5.4", 14, 30, 3]);
  assert.ok(!JSON.stringify(a.entries).includes("secret"));
  const b = Z.zcodeSession(row, [ask, work, zm("m3", { role: "assistant", finish: "stop", time: { created: NOW + 10, completed: NOW + 20 } })], [...parts, zp("m3", { type: "text", text: "Mended." })]);
  assert.deepEqual([b.open, b.last.text, b.last.at, b.last.calls], [false, "Mended.", NOW + 20, 1]);
  const c = Z.zcodeSession(row, [ask, zm("m3", { role: "assistant", error: { name: "MessageAbortedError" }, time: { created: NOW + 10, completed: NOW + 20 } })], parts);
  assert.deepEqual([c.open, c.last.stopped, c.last.text], [false, true, ""]);
  const asks = (status) => [zp("m1", { type: "text", text: "Mend the till" }), zp("m4", { type: "tool", callID: "q", tool: "question", state: { status, input: { questions: [{ question: "Which till?", options: [{ label: "The old one" }, { label: "The new one" }] }] }, time: { start: NOW + 12 } } })];
  const m4 = zm("m4", { role: "assistant", time: { created: NOW + 10 } });
  const d = Z.zcodeSession(row, [ask, m4], asks("running"));
  assert.deepEqual([d.open, d.pending, d.asking], [true, true, { at: NOW + 12, text: "Which till?", options: ["The old one", "The new one"] }]);
  assert.equal(Z.zcodeSession(row, [ask, m4], asks("completed")).asking, undefined, "answered");
});
await t("Codex's question card beside its work, and whose conversation a file holds", () => {
  assert.equal(R.asksOn('{"questions":[{"title":"Which  bed\\nfirst?"}]}'), "Which bed first?");
  assert.deepEqual([R.asksOn("half"), R.asksOn("{}"), R.asksOn('{"questions":[{}]}')], ["", "", ""]);
  for (const own of [{ source: "vscode", thread_source: "user" }, { source: "exec" }, { source: { custom: "shop" } }, {}]) assert.ok(!R.codexHelper(own), JSON.stringify(own));
  for (const helper of [{ source: { subagent: { thread_spawn: { depth: 1 } } } }, { source: { subagent: "review" } }, { thread_source: "subagent" }, { source: { internal: "memory_consolidation" } }]) assert.ok(R.codexHelper(helper), JSON.stringify(helper));
});
await t("a step of Codex's in words: it stands inside a small program", () => {
  const w = (code) => stepWords("exec", code);
  assert.equal(w('const r = await tools.exec_command({cmd:"npm test",workdir:"C:\\\\work"}); text(r.output);'), "Running npm test");
  assert.equal(w('await tools.exec_command({"cmd":"Set-Location shop; node \\"till.mjs\\""})'), 'Running node "till.mjs"');
  assert.equal(w("await eval(load(\"sh\"))(`Set-Location edit; npm run build`)"), "Running npm run build");
  assert.equal(stepWords("shell_command", { command: "(Get-Content beds.md | Measure-Object).Count" }), "Running Get-Content beds.md | Measure-Object");
  assert.equal(w('await eval(load("listen"))("bell.wav",3)'), "Running its own “listen”");
  assert.equal(w("await eval(load('im'))('beds.jpg','hens.jpg')"), "Looking at beds.jpg");
  assert.equal(w("await eval(load('im'))(1,2)"), "Looking at a picture");
  assert.equal(w('await eval(load("py"))(`print(1)`)'), "Running a small Python program");
  assert.equal(w('await eval(load("write"))("C:/work/beds.md",`# Beds`)'), "Writing beds.md");
  assert.equal(w('await eval(load("write"))(`# Beds`)'), "Writing a file");
  assert.equal(w("await eval(load('progress2'))()"), "Looking how far it is");
  assert.equal(w("await eval(load('check'))(0,1)"), "Checking its work");
  assert.equal(w('await tools.mcp__node_repl__js({title:"Open the shop page",code:"…"})'), "Open the shop page");
  assert.equal(w('const p = "*** Begin Patch\\n*** Update File: src/till.ts\\n@@"; await tools.apply_patch(p)'), "Changing files");
  assert.equal(w('await tools.apply_patch("*** Begin Patch\\n*** Update File: src/till.ts\\n@@\\n*** Add File: src/bell.ts\\n+x")'), "Changing till.ts and 1 more");
  assert.equal(w('await tools.web__run({search_query:[{q:"bean prices"}]})'), "Searching the web for “bean prices”");
  assert.equal(w('await tools.view_image({path:"C:/work/a.png"})'), "Looking at a.png");
  assert.equal(w("text(ALL_TOOLS.length)"), "Running a small program of its own");
  assert.equal(stepWords("wait", { cell_id: 3 }), "Waiting for a command to end");
  assert.equal(stepWords("apply_patch", "*** Begin Patch\n*** Update File: src/till.ts\n"), "Changing till.ts");
  assert.equal(rowWords("request_user_input_async", { questions: [{ title: "Which bed first?" }] }, "x"), "Asking you: Which bed first?");
  // the other programs' names for the same tools
  assert.equal(stepWords("run_shell_command", { command: "npm test", description: "run the tests" }), "Run the tests");
  assert.equal(stepWords("replace", { file_path: "C:/a/b.ts" }), "Changing b.ts");
  assert.equal(stepWords("edit", { filePath: "C:/a/b.ts" }), "Changing b.ts");
  assert.equal(stepWords("google_web_search", { query: "beans" }), "Searching the web for “beans”");
  assert.equal(stepWords("constructor", {}), "Using constructor");
  assert.equal(rowWords("read_file", { file_path: "C:/a/beds.md" }, "read_file: C:/a/beds.md"), "Reading beds.md");
  assert.equal(rowWords("Read", { file_path: "C:/a/beds.md" }, "Read: C:/a/beds.md"), "Read: C:/a/beds.md", "Claude's rows stay as they are");
});
await t("what a person said, out of what Codex's app puts around it", () => {
  const files = "\n# Files mentioned by the user:\n\n## Beds.docx: C:/work/Beds.docx\n\n## codex-clipboard-12.png: C:/Temp/codex-clipboard-12.png\n\n## My request for Codex:\nRead it: first the beds\n";
  assert.equal(R.codexSaid(files), "Read it: first the beds\n\n(with Beds.docx)");
  assert.equal(R.codexSaid("# In app browser:\n- The user has 1 tab.\n- Current URL: https://garden.example/\n\n## My request for Codex:\ntry again"), "try again");
  assert.equal(R.codexSaid('<send_user_message_question_reply>\n[{"questionItemId":"a","question":"Which bed?","answer":"The long one"}]\n</send_user_message_question_reply>\n').trim(), "The long one");
  for (const same of ["## My request:\nas a heading of their own", "# In app browser:\nno words of theirs", "<send_user_message_question_reply>no list</send_user_message_question_reply>", "Plant the beans"]) assert.equal(R.codexSaid(same), same);
});
await t("what Codex wrote, without the marks its app turns into cards", () => {
  assert.equal(R.codexWrote('::browser-complete{title="Sent the \\"Beds\\" form"}'), 'Done in the browser: Sent the "Beds" form');
  assert.equal(R.codexWrote('The beds are in.\n\n::git-stage{cwd="C:/work/garden"}\n::git-create-pr{cwd="C:/work/garden" url="https://garden.example/pull/3" isDraft=false}'), "The beds are in.\n\nhttps://garden.example/pull/3");
  assert.equal(R.codexWrote('::code-comment{title="Too deep" body="Ten centimetres is enough." file="beds.md" start=4}'), "Too deep: Ten centimetres is enough.");
  assert.equal(R.codexWrote('::git-commit{cwd="C:/work/garden"}'), "");
  for (const same of ["Plant the beans", "std::vector<int>{1}", "```\n::note{title=\"kept\"}\n```", 'In the text ::note{title="x"} stays']) assert.equal(R.codexWrote(same), same);
  const long = `::note{${'a="b" '.repeat(20_000)}}`; const t0 = Date.now(); R.codexWrote(long); assert.ok(Date.now() - t0 < 500, "quick on a long line");
});
await t("the files a step changed, for the session's note", () => {
  assert.deepEqual(R.filesChanged("apply_patch", "*** Begin Patch\n*** Update File: src/a.ts\n*** Delete File: old.ts\n*** Add File: b.md\n"), ["src/a.ts", "b.md"]);
  assert.deepEqual(R.filesChanged("exec", 'await tools.apply_patch("*** Begin Patch\\n*** Update File: C:\\\\shop\\\\a.ts\\n@@")'), ["C:/shop/a.ts"]);
  assert.deepEqual(R.filesChanged("write_file", { file_path: "/x/y.txt" }), ["/x/y.txt"]);
  assert.deepEqual(R.filesChanged("read_file", { file_path: "/x/y.txt" }), []);
});

// ─── the real readers over made-up files ───
const ID = "0199aaaa-0000-7000-8000-00000000000a";
const day = path.join(HOME, ".codex", "sessions", "2027", "01", "01");
const roll = path.join(day, `rollout-2027-01-01T10-00-00-${ID}.jsonl`);
fs.mkdirSync(day, { recursive: true });
const c = (ms, type, payload) => ({ timestamp: iso(ms), type, payload });
const PIC = "iVBORw0KGgo" + "A".repeat(40_000);
const begin = (ms, words) => [c(ms, "event_msg", { type: "task_started", turn_id: "t" }), c(ms + 1, "response_item", { type: "message", role: "user", content: [{ type: "input_text", text: words }] })];
const call = (ms, id, cmd) => c(ms, "response_item", { type: "custom_tool_call", call_id: id, name: "exec", input: `await tools.exec_command({cmd:${JSON.stringify(cmd)}})` });
const back = (ms, id, more = []) => c(ms, "response_item", { type: "custom_tool_call_output", call_id: id, output: [{ type: "input_text", text: "ok: marigold" }, ...more] });
const end = (ms, words) => [c(ms - 1, "response_item", { type: "message", role: "assistant", content: [{ type: "output_text", text: words }] }), c(ms, "event_msg", { type: "task_complete", last_agent_message: words, duration_ms: 1000 })];
const meta = c(NOW - 90 * MIN, "session_meta", { id: ID, cwd: "C:\\work\\shop", originator: "Codex Desktop" });
fs.writeFileSync(
  roll,
  lines([
    meta,
    c(NOW - 90 * MIN, "turn_context", { model: "gpt-6", cwd: "C:\\work\\shop" }),
    c(NOW - 90 * MIN, "response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>\n<cwd>C:\\work\\shop</cwd>\n</environment_context>" }] }),
    ...begin(NOW - 90 * MIN, "Repair the till of the shop"),
    call(NOW - 89 * MIN, "c1", "npm test"),
    back(NOW - 88 * MIN, "c1", [{ type: "input_image", image_url: `data:image/png;base64,${PIC}` }]),
    c(NOW - 88 * MIN, "event_msg", { type: "token_count", info: { total_token_usage: { input_tokens: 100, cached_input_tokens: 60, output_tokens: 9 }, last_token_usage: { input_tokens: 100, cached_input_tokens: 60, output_tokens: 9 } } }),
    ...end(NOW - 87 * MIN, "The till works again."),
  ]),
);
const PACKED = "0199bbbb-0000-7000-8000-00000000000b";
if (zlib.zstdCompressSync)
  fs.writeFileSync(
    path.join(day, `rollout-2027-01-01T09-00-00-${PACKED}.jsonl.zst`),
    zlib.zstdCompressSync(Buffer.from(lines([c(NOW - 200 * MIN, "session_meta", { id: PACKED, cwd: "C:\\work\\barn", originator: "codex-tui" }), ...begin(NOW - 200 * MIN, "Count the hens"), ...end(NOW - 199 * MIN, "Eleven hens.")]))),
  );
// a helper of Codex's own, and a session that began as a copy of another: that one's first line stands after its own
const COPY = "0199cccc-0000-7000-8000-00000000000c";
fs.writeFileSync(path.join(day, "rollout-2027-01-01T08-00-00-0199dddd-0000-7000-8000-00000000000d.jsonl"), lines([c(NOW - 300 * MIN, "session_meta", { id: "0199dddd-0000-7000-8000-00000000000d", cwd: "C:\\work\\barn", originator: "Codex Desktop", source: { subagent: { thread_spawn: { parent_thread_id: ID, depth: 1 } } } }), ...begin(NOW - 300 * MIN, "Count the eggs"), ...end(NOW - 299 * MIN, "Should I count them twice?")]));
fs.writeFileSync(path.join(day, `rollout-2027-01-01T08-30-00-${COPY}.jsonl`), lines([c(NOW - 280 * MIN, "session_meta", { id: COPY, forked_from_id: ID, cwd: "C:\\work\\hay", originator: "Codex Desktop", source: "vscode" }), c(NOW - 290 * MIN, "session_meta", { id: ID, cwd: "C:\\work\\shop", originator: "Codex Desktop", source: "vscode" }), ...begin(NOW - 280 * MIN, "Mow the meadow"), ...end(NOW - 279 * MIN, "Mown.")]));
const chats = path.join(HOME, ".gemini", "tmp", "garden", "chats");
fs.mkdirSync(chats, { recursive: true });
fs.writeFileSync(path.join(chats, "..", ".project_root"), "C:\\work\\garden");
const chat = path.join(chats, "session-2027-01-01T10-00-abcdef12.jsonl");
const GID = "abcdef12-0000-4000-8000-00000000000c";
fs.writeFileSync(chat, lines([{ sessionId: GID, startTime: iso(NOW - 60 * MIN), kind: "main" }, { id: "1", timestamp: iso(NOW - 60 * MIN), type: "user", content: "Plan the rhubarb bed" }, { id: "2", timestamp: iso(NOW - 59 * MIN), type: "gemini", model: "gemini-4-pro", content: "Two rows of rhubarb." }]));
const { DatabaseSync } = await import("node:sqlite");
fs.mkdirSync(path.join(HOME, ".zcode", "cli", "db"), { recursive: true });
const db = new DatabaseSync(path.join(HOME, ".zcode", "cli", "db", "db.sqlite"));
db.exec("create table session (id text, directory text, title text, parent_id text, time_created integer, time_updated integer); create table message (id text, session_id text, time_created integer, time_updated integer, data text, sequence integer); create table part (id text, session_id text, message_id text, time_created integer, time_updated integer, data text, sequence integer);");
db.prepare("insert into session values (?,?,?,?,?,?)").run("ses_z1", "C:\\work\\oven", "The bread oven", null, NOW - 50 * MIN, NOW - 48 * MIN);
db.prepare("insert into session values (?,?,?,?,?,?)").run("ses_z2", "C:\\work\\oven", "A helper's", "ses_z1", NOW - 50 * MIN, NOW - 48 * MIN);
let q = 0;
const zsay = (sid, id, data, text, at) => {
  db.prepare("insert into message values (?,?,?,?,?,?)").run(id, sid, at, at, JSON.stringify(data), ++q);
  db.prepare("insert into part values (?,?,?,?,?,?,?)").run(`p${q}`, sid, id, at, at, JSON.stringify({ type: "text", text }), q);
};
zsay("ses_z1", "a", { role: "user", time: { created: NOW - 50 * MIN } }, "Why is the sourdough flat?", NOW - 50 * MIN);
zsay("ses_z1", "b", { role: "assistant", modelID: "glm-5.4", finish: "stop", time: { created: NOW - 49 * MIN, completed: NOW - 48 * MIN } }, "The oven is too cold.", NOW - 48 * MIN);

const S = await lib("sessions");
const list = async () => {
  for (let i = 0; i < 100; i++) {
    const all = (await S.sessionsSnapshot()).sessions;
    if (!all.some((s) => s.indexing)) return all;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("still reading");
};
const row = async (key) => (await list()).find((s) => s.key === key);

await t("all three stand in the list, with their own words, folder, time and launch point", async () => {
  const all = await list();
  assert.equal(all.length, zlib.zstdCompressSync ? 5 : 4);
  assert.ok(!all.some((s) => s.title === "Count the eggs"), "a helper's conversation isn't the owner's");
  assert.deepEqual(all.filter((s) => s.key === `codex:${COPY}`).map((s) => [s.title, s.cwd]), [["Mow the meadow", "C:\\work\\hay"]], "a copy is a session of its own");
  const a = all.find((s) => s.key === `codex:${ID}`);
  assert.deepEqual([a.title, a.userTurns, a.cwd, a.model, a.origin, a.tokensIn, a.tokensOut, a.status], ["Repair the till of the shop", 1, "C:\\work\\shop", "gpt-6", "Codex Desktop", 40, 9, "ended"]);
  const g = all.find((s) => s.key === `gemini:${GID}`);
  assert.deepEqual([g.title, g.cwd, g.model, g.userTurns, g.status], ["Plan the rhubarb bed", "C:\\work\\garden", "gemini-4-pro", 1, "ended"]);
  const z = all.find((s) => s.key === "zcode:ses_z1");
  assert.deepEqual([z.title, z.firstPrompt, z.cwd, z.model, z.updatedAt], ["The bread oven", "Why is the sourdough flat?", "C:\\work\\oven", "glm-5.4", NOW - 48 * MIN]);
  assert.ok(!all.some((s) => s.key === "zcode:ses_z2"), "a helper's conversation isn't the owner's");
});
const T = await lib("sessionThread");
await t("their conversations open, with Codex's steps in words and the pictures it looked at", async () => {
  const th = await T.readThread({ key: `codex:${ID}`, tool: "codex" });
  assert.deepEqual(th.entries.map((e) => e.kind), ["user", "tool", "assistant"]);
  const step = th.entries[1];
  assert.equal(step.summary, "Running npm test");
  assert.match(step.output, /marigold/);
  assert.ok(!step.output.includes("AAAA"), "the picture isn't spelled out in words");
  const pic = await T.readThreadImage(`codex:${ID}`, step.images[0]);
  assert.deepEqual([pic.mediaType, pic.data], ["image/png", PIC]);
  assert.equal(await T.readThreadImage(`codex:${ID}`, "1.0"), null);
  assert.deepEqual((await T.readThread({ key: `gemini:${GID}`, tool: "gemini" })).entries.map((e) => e.text), ["Plan the rhubarb bed", "Two rows of rhubarb."]);
  assert.deepEqual((await T.readThread({ key: "zcode:ses_z1", tool: "zcode" })).entries.map((e) => e.text), ["Why is the sourdough flat?", "The oven is too cold."]);
  if (zlib.zstdCompressSync) assert.equal((await T.readThread({ key: `codex:${PACKED}`, tool: "codex" })).entries[1].text, "Eleven hens.");
});
await t("they are found by what was said in them, and their notes get the whole conversation", async () => {
  const { searchLocal } = await lib("sessionSearch");
  const keys = async (w) => (await searchLocal(w)).map((h) => h.key);
  assert.deepEqual(await keys("marigold"), [`codex:${ID}`]);
  assert.deepEqual(await keys("rhubarb"), [`gemini:${GID}`]);
  assert.deepEqual(await keys("sourdough"), ["zcode:ses_z1"]);
  const { turnsOf } = await lib("sessionDigest");
  for (const [key, tool, last] of [[`codex:${ID}`, "codex", "The till works again."], [`gemini:${GID}`, "gemini", "Two rows of rhubarb."], ["zcode:ses_z1", "zcode", "The oven is too cold."]]) {
    const turns = await turnsOf({ key, id: key.slice(tool.length + 1), tool });
    assert.deepEqual([turns.length, turns[1].role, turns[1].text], [2, "assistant", last]);
  }
  const { transcriptIndexTick, candidates, queryWords } = await lib("transcriptIndex");
  await transcriptIndexTick();
  assert.ok(candidates(queryWords("marigold"))?.has(`codex:${ID}`), "the word index has Codex's words");
});

const { directTurnsTick } = await lib("directTurns");
const { ownEvents } = await lib("sessionEvents");
const newest = async (key) => (await ownEvents(50)).find((e) => e.key === key);
const look = async () => {
  await list();
  await directTurnsTick();
};
await t("what ended before following began is no news", async () => {
  await look();
  await look();
  assert.equal((await ownEvents(50)).length, 0);
});
// following began an hour ago: the turns below are made up as if they had just ended
const ledger = path.join("data", "direct-turns.json");
const since = (ms) => fs.writeFileSync(ledger, JSON.stringify({ ...JSON.parse(fs.readFileSync(ledger, "utf8")), since: ms }));
await t("Codex at work, then its question: read on from where the last look stopped", async () => {
  since(NOW - 30 * MIN);
  fs.appendFileSync(roll, lines([...begin(NOW - 3 * MIN, "Now the bell"), c(NOW - 2.5 * MIN, "event_msg", { type: "token_count", info: { total_token_usage: { input_tokens: 200, cached_input_tokens: 120, output_tokens: 18 }, last_token_usage: { input_tokens: 100, cached_input_tokens: 60, output_tokens: 9, total_tokens: 109 } } }), call(NOW - 2 * MIN, "c2", "npm run bell")]));
  let s = await row(`codex:${ID}`);
  assert.deepEqual([s.status, s.userTurns], ["running", 2]);
  const { liveSnapshot } = await lib("sessionLive");
  const live = (await liveSnapshot()).find((l) => l.key === s.key);
  assert.deepEqual([live.step, live.turnTokens], ["Running npm run bell", 49], "40 new ones read, 9 written; the 60 from its cache don't count");
  await look();
  assert.equal(await newest(s.key), undefined, "a turn that is going on is told to nobody");
  fs.appendFileSync(roll, lines([back(NOW - MIN, "c2"), ...end(NOW - 30_000, "The bell is ready.\n\nShould I put it on the shop's door today?")]));
  s = await row(s.key);
  assert.equal(s.status, "ended");
  await look();
  const e = await newest(s.key);
  assert.deepEqual([e.kind, e.tool, e.project !== undefined, e.ts], ["waiting", "codex", true, NOW - 30_000]);
  assert.match(e.message, /Should I put it on the shop's door today\?/);
  assert.ok(!e.windowOnly && !e.onlyThere, "it can be answered from here");
  const many = (await ownEvents(50)).length;
  await look();
  assert.equal((await ownEvents(50)).length, many, "told once");
});
await t("stopped by whoever sits there: nothing to tell, and the old question is over", async () => {
  fs.appendFileSync(roll, lines([...begin(NOW - 26_000, "No, wait"), c(NOW - 25_000, "event_msg", { type: "turn_aborted", reason: "interrupted" })]));
  await look();
  const e = await newest(`codex:${ID}`);
  assert.deepEqual([e.kind, e.message, e.ask, e.long], ["finished", "Stopped before it was done.", undefined, false]);
});
await t("ended by an error: that waits for somebody", async () => {
  fs.appendFileSync(roll, lines([...begin(NOW - 22_000, "Ring it"), c(NOW - 21_000, "event_msg", { type: "error", message: "You've hit your usage limit." }), c(NOW - 20_500, "event_msg", { type: "task_complete", last_agent_message: null })]));
  await look();
  const e = await newest(`codex:${ID}`);
  assert.deepEqual([e.kind, e.ask, e.message], ["waiting", "action", "It stopped with an error: You've hit your usage limit."]);
});
await t("a question asked in a card while it worked on still stands at the end of the turn; an answer ends it", async () => {
  const asks = (ms) => [c(ms, "response_item", { type: "function_call", call_id: `q${ms}`, name: "request_user_input_async", arguments: '{"questions":[{"title":"Brass or iron?"}]}' }), c(ms + 10, "response_item", { type: "function_call_output", call_id: `q${ms}`, output: '{"accepted":true}' })];
  fs.appendFileSync(roll, lines([...begin(NOW - 17_000, "Choose a bell"), ...asks(NOW - 16_500), ...end(NOW - 16_000, "The plan is ready.")]));
  await look();
  const e = await newest(`codex:${ID}`);
  assert.deepEqual([e.kind, e.ask, e.message, e.said], ["waiting", "question", "Brass or iron?", "The plan is ready."]);
  const answer = c(NOW - 11_000, "response_item", { type: "message", role: "user", content: [{ type: "input_text", text: '<send_user_message_question_reply>[{"question":"Brass or iron?","answer":"Brass"}]</send_user_message_question_reply>' }] });
  fs.appendFileSync(roll, lines([...begin(NOW - 12_000, "And a rope"), ...asks(NOW - 11_500), answer, ...end(NOW - 10_000, "Hung with a rope.")]));
  await look();
  assert.deepEqual([(await newest(`codex:${ID}`)).kind, (await newest(`codex:${ID}`)).message], ["finished", "Hung with a rope."]);
});
await t("the hook's own message about a turn that is told already, late after a start: one event", async () => {
  const { ingestHook } = await lib("sessionEvents");
  const many = (await ownEvents(50)).length;
  assert.equal(await ingestHook({ source: "codex", at: NOW - 9_500, payload: { type: "agent-turn-complete", "thread-id": ID, cwd: "C:\\work\\shop", "last-assistant-message": "Hung with a rope." } }), null);
  assert.equal((await ownEvents(50)).length, many);
});
await t("Gemini CLI asks: told after a pause, and that it is answered at its own window", async () => {
  const more = (ms, text) => fs.appendFileSync(chat, lines([{ id: `u${ms}`, timestamp: iso(ms - 1000), type: "user", content: "Go on" }, { id: `g${ms}`, timestamp: iso(ms), type: "gemini", content: text }]));
  more(NOW - MIN, "Should I order the plants now?");
  await look();
  assert.equal(await newest(`gemini:${GID}`), undefined, "a minute of quiet may be a long step");
  more(NOW - 10 * MIN, "Should I order the plants for 12 euros now?");
  await look();
  const e = await newest(`gemini:${GID}`);
  assert.deepEqual([e.kind, e.onlyThere, e.windowOnly, e.options, e.suggest], ["waiting", true, true, undefined, undefined]);
});
await t("…and an end that was only a pause gives way to the real one of the same turn", async () => {
  const put = (...m) => fs.appendFileSync(chat, lines(m));
  put({ id: "u8", timestamp: iso(NOW - 9 * MIN), type: "user", content: "Count the seeds" }, { id: "g8", timestamp: iso(NOW - 8 * MIN), type: "gemini", content: "The bags are open." });
  await look();
  const first = await newest(`gemini:${GID}`);
  assert.deepEqual([first.kind, first.message], ["finished", "The bags are open."]);
  const many = (await ownEvents(50)).length;
  put({ id: "g9", timestamp: iso(NOW - 3 * MIN), type: "gemini", content: "Ninety seeds." });
  await look();
  const then = await newest(`gemini:${GID}`);
  assert.deepEqual([then.message, then.id === first.id, (await ownEvents(50)).length], ["Ninety seeds.", true, many]);
});
await t("ZCode stands at a question of its own: told, and that it is answered there", async () => {
  db.prepare("insert into message values (?,?,?,?,?,?)").run("qa", "ses_z1", NOW - 2 * MIN, NOW - 2 * MIN, JSON.stringify({ role: "user", time: { created: NOW - 2 * MIN } }), ++q);
  db.prepare("insert into part values (?,?,?,?,?,?,?)").run(`p${q}`, "ses_z1", "qa", NOW - 2 * MIN, NOW - 2 * MIN, JSON.stringify({ type: "text", text: "Bake again" }), q);
  db.prepare("insert into message values (?,?,?,?,?,?)").run("qb", "ses_z1", NOW - MIN, NOW - MIN, JSON.stringify({ role: "assistant", time: { created: NOW - MIN } }), ++q);
  db.prepare("insert into part values (?,?,?,?,?,?,?)").run(`p${q}`, "ses_z1", "qb", NOW - MIN, NOW - MIN, JSON.stringify({ type: "tool", callID: "q", tool: "question", state: { status: "running", input: { questions: [{ question: "Rye or wheat?", options: [{ label: "Rye" }, { label: "Wheat" }] }] }, time: { start: NOW - MIN } } }), q);
  assert.equal((await row("zcode:ses_z1")).status, "waiting");
  await look();
  const e = await newest("zcode:ses_z1");
  assert.deepEqual([e.kind, e.ask, e.message, e.onlyThere], ["waiting", "question", "Rye or wheat? (Rye / Wheat)", true]);
  const many = (await ownEvents(50)).length;
  await look();
  assert.equal((await ownEvents(50)).length, many, "told once");
});
await t("a reply isn't taken for a program that reads none; a Codex session gets one", async () => {
  const { startJob } = await lib("sessionActions");
  await assert.rejects(startJob({ mode: "reply", key: "zcode:ses_z1", prompt: "Warmer", access: "answer" }), /ZCode \(GLM\) takes no messages from outside/);
  await assert.rejects(startJob({ mode: "reply", key: `gemini:${GID}`, prompt: "Yes", access: "answer" }), /Gemini CLI takes no messages from outside/);
  const { asSessionTool, START_TOOL_IDS, SESSION_KEY_RE } = await lib("sessionTools");
  assert.equal(asSessionTool("gemini"), "claude", "no work is started in them by mistake");
  assert.ok(START_TOOL_IDS.includes("codex") && !START_TOOL_IDS.includes("zcode") && SESSION_KEY_RE.test("zcode:ses_z1"));
});
if (process.platform === "win32") {
  // a pretend Codex as npm installs one: it writes down what it was given, and knows `queue` from its version on
  const bin = path.join(HOME, "npm");
  const js = path.join(bin, "node_modules", "@openai", "codex", "bin");
  fs.mkdirSync(js, { recursive: true });
  fs.writeFileSync(path.join(bin, "codex.cmd"), '@ECHO off\r\nSETLOCAL\r\nSET dp0=%~dp0\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\n"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n');
  const given = path.join(HOME, "given.json");
  const able = (can) => {
    globalThis.__mcCodexQueue = undefined; // asked once an hour
    fs.writeFileSync(path.join(js, "codex.js"), `const a = process.argv.slice(2);
if (a[0] !== "queue" || !${can}) { console.error("error: unrecognized subcommand 'queue'"); process.exit(2); }
if (a[1] === "--help") console.log("Usage: codex queue --thread <ID> --message <TEXT>");
else if (a.some((x) => x.includes("refuse me"))) { console.error("WARNING: old settings\\nno rollout found for thread id"); process.exit(1); }
else { require("fs").writeFileSync(${JSON.stringify(given)}, JSON.stringify(a)); console.log("Queued message 7 for thread " + a[2] + "."); }`);
  };
  process.env.PATH = `${bin};${process.env.PATH}`;
  const W = await lib("codexWindow");
  await t("words for a session that is open go in exactly as written", async () => {
    able(true);
    assert.equal(await W.codexListens(ID), undefined, "nobody has it open: the ordinary way");
    const words = '--yes, do "it"\nand 100% of the % PATH% & more';
    await W.tellCodex(ID, words, HOME);
    assert.deepEqual(JSON.parse(fs.readFileSync(given, "utf8")), ["queue", "--thread", ID, `--message=${words}`]);
    await assert.rejects(W.tellCodex(ID, "refuse me", HOME), /^Error: no rollout found for thread id$/);
    fs.appendFileSync(path.join(js, "codex.js"), '\nconsole.log = () => {};');
    fs.writeFileSync(path.join(js, "codex.js"), fs.readFileSync(path.join(js, "codex.js"), "utf8").replace("Queued message 7 for thread", "Accepted, number 7 of"));
    await W.tellCodex(ID, "Ring", HOME); // another version's words for "taken"
  });
  await t("a session its program has open: open, not closed; and closed once it lets go", async () => {
    const locks = path.join(HOME, ".codex", "thread-writer-locks");
    fs.mkdirSync(locks, { recursive: true });
    const lock = path.join(locks, `${ID}.lock`);
    fs.writeFileSync(lock, "x");
    // one that began as a run of a script's, and that a window has now
    const RUN = "0199eeee-0000-7000-8000-00000000000e";
    fs.writeFileSync(path.join(day, `rollout-2027-01-01T10-30-00-${RUN}.jsonl`), lines([c(NOW - 9 * MIN, "session_meta", { id: RUN, cwd: "C:\\work\\hay", originator: "codex_exec", source: "exec" }), ...begin(NOW - 9 * MIN, "Count the bales"), ...end(NOW - 8 * MIN, "Forty bales.")]));
    await look();
    assert.equal(await newest(`codex:${RUN}`), undefined, "a run's end is told to nobody");
    const lock2 = path.join(locks, `${RUN}.lock`);
    fs.writeFileSync(lock2, "x");
    assert.equal((await row(`codex:${ID}`)).status, "ended", "a lock left lying says nothing");
    const held = spawn("powershell", ["-NoProfile", "-Command", `$f=[IO.File]::Open('${lock}','Open','ReadWrite','ReadWrite'); $f.Lock(0,1); $g=[IO.File]::Open('${lock2}','Open','ReadWrite','ReadWrite'); $g.Lock(0,1); 'held'; [Console]::In.ReadLine() | Out-Null; $f.Close(); $g.Close(); 'free'; [Console]::In.ReadLine() | Out-Null`], { windowsHide: true });
    const said = (w) => new Promise((r, no) => (held.stdout.on("data", (d) => String(d).includes(w) && r()), held.on("exit", () => no(new Error("the lock's holder ended")))));
    await said("held");
    try {
      assert.equal((await row(`codex:${ID}`)).status, "idle");
      assert.equal(await W.codexListens(ID), true);
      assert.equal((await row(`codex:${RUN}`)).status, "idle");
      await look();
      assert.deepEqual([(await newest(`codex:${RUN}`)).kind, (await newest(`codex:${RUN}`)).message], ["finished", "Forty bales."], "somebody sits at it now");
      able(false);
      assert.equal(await W.codexListens(ID), false, "one has it open, but this Codex is too old to be told anything");
      held.stdin.write("\n");
      await said("free");
      assert.equal((await row(`codex:${ID}`)).status, "ended");
    } finally {
      held.removeAllListeners("exit");
      held.stdin.end("\n\n");
      await new Promise((r) => (held.exitCode !== null ? r() : held.once("exit", r)));
    }
  });
}
if (zlib.zstdCompressSync)
  await t("a packed session is read line by line, as if it lay there unpacked", async () => {
    const C = await lib("codexFile");
    const all = [JSON.stringify({ a: "é€🌾".repeat(700_000) }), "", ...Array.from({ length: 3000 }, (_, i) => JSON.stringify({ i, say: "Bäume €" })), "the last has no end"];
    const [plain, packed] = [path.join(HOME, "x.jsonl"), path.join(HOME, "x.jsonl.zst")];
    fs.writeFileSync(plain, `${all.join("\n")}\n`);
    fs.writeFileSync(packed, zlib.zstdCompressSync(Buffer.from(all.join("\n"))));
    const read = async (f, want) => {
      const got = [];
      await C.codexLines(f, (l, n) => void got.push([n, l]), want);
      return got;
    };
    const full = all.map((l, n) => [n, l]).filter(([, l]) => l);
    assert.deepEqual(await read(packed), full);
    assert.deepEqual((await read(plain)).filter(([, l]) => l), full);
    assert.deepEqual(await read(packed, ['"i":2999']), [[3001, all[3001]]]);
    let n = 0;
    await C.codexLines(packed, () => ++n < 2);
    assert.equal(n, 2, "enough is enough");
    fs.writeFileSync(packed, "no such thing");
    await assert.rejects(read(packed));
  });
db.close();
process.exit(0);
