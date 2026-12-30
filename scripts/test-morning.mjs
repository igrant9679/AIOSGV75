// Tests rule 238: the one morning message and what its written brief is told. Run: node scripts/test-morning.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({ resolve: (s, c, next) => next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const here = path.dirname(fileURLToPath(import.meta.url));
const M = await import(pathToFileURL(path.join(here, "..", "lib", "morningRules.ts")).href);
let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m); // 25 December 2026 is a Friday
const H = 3_600_000;

const chief = { title: "Chief of Staff", prompt: "Write his morning brief for {{today}}.", freq: "weekdays", time: "08:00", deliver: "telegram", enabled: true };
t("which schedule writes the brief", () => {
  assert.ok(M.isMorningBrief(chief, "08:00"));
  assert.ok(M.isMorningBrief({ ...chief, time: "07:30", freq: "daily" }, "08:00"));
  for (const x of [{ time: "06:45" }, { time: "12:00" }, { deliver: "vault" }, { enabled: false }, { freq: "weekly" }, { prompt: "Weekly ops" }, { time: "" }]) assert.ok(!M.isMorningBrief({ ...chief, ...x }, "08:00"), JSON.stringify(x));
});

t("the message waits for a brief being written, never for one that ran, failed or is late", () => {
  const w = (now, more = {}, s = chief) => M.waitForBrief({ schedules: [s], digestAt: "08:00", now, today: "2026-12-25", ...more });
  assert.ok(w(at(25, 8, 0)));
  assert.ok(w(at(25, 8, 11)));
  assert.ok(!w(at(25, 8, 12)), "twelve minutes at most");
  assert.ok(!w(at(25, 8, 1), { writtenDay: "2026-12-25" }), "it is here");
  assert.ok(w(at(25, 8, 1), { writtenDay: "2026-12-24" }), "yesterday's isn't today's");
  assert.ok(!w(at(25, 8, 1), {}, { ...chief, lastRun: at(25, 8, 0).getTime() + 30_000 }), "it ran and failed");
  assert.ok(w(at(25, 8, 1), {}, { ...chief, lastRun: at(24, 8, 1).getTime() }), "yesterday's run");
  assert.ok(!w(at(26, 8, 1)), "a Saturday");
  assert.ok(!M.waitForBrief({ schedules: [], digestAt: "08:00", now: at(25, 8), today: "2026-12-25" }));
  assert.ok(w(at(25, 8, 20), {}, { ...chief, time: "08:15" }), "one written a little after the message's time");
});

t("a report made shortly before the message is a line of it", () => {
  assert.deepEqual([420, 480, 360, 359, 481, 1080].map((m) => M.morningCarries(m, "08:00")), [true, true, true, false, false, false]);
  assert.equal(M.morningCarries(420, "bad"), false);
});

const now = at(26, 8).getTime();
const since = now - 24 * H;
const row = (o) => ({ key: "claude:a", tool: "claude", title: "Shop site", project: "Shop", machine: "Desk", updatedAt: now - 2 * H, userTurns: 9, ...o });
t("what counts as work", () => {
  assert.ok(M.isWork(row()));
  assert.ok(M.isWork(row({ userTurns: 1, viaJob: "Work task" })));
  assert.ok(!M.isWork(row({ userTurns: 1 })));
  assert.ok(!M.isWork(row({ hub: true })));
  assert.ok(!M.isWork(row({ project: "Unsorted", userTurns: 2 })));
  assert.ok(!M.isWork(row({ project: "Daedalus jobs", viaJob: "x" })));
  assert.ok(!M.isWork(row({ title: "Read-only look at a log", viaJob: "x", firstPrompt: "A read-only look for the owner on this machine. Change nothing." })));
});

const note = { summary: "Built the cart.", open: ["Owner to approve the push"], forUpdatedAt: now - 9 * H };
t("sessions: only those that went on, newest first, once each, with the newest word", () => {
  const rows = [row({ note }), row({ machine: "Laptop", updatedAt: now - 5 * H }), row({ key: "claude:b", title: "Old one", updatedAt: now - 80 * H }), row({ key: "claude:c", title: "Newest", updatedAt: now - H })];
  const events = [
    { key: "claude:a", kind: "finished", ts: now - 6 * H, message: "Half done." },
    { key: "claude:a", kind: "waiting", ts: now - 2 * H, message: "The cart is live.\nShall I push it?" },
    { key: "claude:b", kind: "started", ts: now - H, message: "x" },
    { key: "claude:c", kind: "finished", ts: now - 60 * H, message: "too old to repeat" },
  ];
  const w = M.workedOn(rows, events, since);
  assert.deepEqual(w.map((x) => [x.title, x.machine]), [["Newest", "Desk"], ["Shop site", "Desk"]]);
  assert.equal(w[1].said, "The cart is live. Shall I push it?");
  assert.ok(w[1].asks && w[1].noteOld);
  assert.equal(w[0].said, undefined);
  // the vault's record can be behind what a session just said
  assert.equal(M.workedOn([row({ updatedAt: now - 40 * H })], [{ key: "claude:a", kind: "finished", ts: now - H, message: "Done." }], since)[0].at, now - H);
});

const mach = (o) => ({ host: "PC-ABC123", label: "Kitchen", online: true, health: [], ...o });
t("machines: a check that couldn't look is no problem, one machine has one name", () => {
  assert.ok(M.isUnknown("Couldn't read the watchdog task") && M.isUnknown("can't be read right now") && M.isUnknown("Could not check it"));
  assert.ok(!M.isUnknown("The watchdog task is missing"));
  const list = [
    mach({ health: [{ level: "warn", label: "Watchdog", detail: "Couldn't read the watchdog task" }, { level: "warn", label: "Vault sync", detail: "PC-ABC123 and PC-ABC1234 were last synced 3 h ago" }, { level: "warn", label: "Machine group", detail: "Office is off" }] }),
    mach({ host: "OFFICE", label: "Office", online: false, lastSeenMinutesAgo: 180, health: [{ level: "fail", label: "Ollama", detail: "not answering" }] }),
    mach({ host: "BIG", label: "Big", health: [{ level: "warn", label: "Memory", detail: "commit 99% of 81 GB · biggest: Daedalus build 41.3 GB, python" }] }),
    mach({ host: "FULL", label: "Full", health: [{ level: "warn", label: "Memory", detail: "commit 99% of 81 GB · biggest: llama-server 41.3 GB, Daedalus build 2 GB" }] }),
  ];
  assert.deepEqual(M.problemsOf(list), ["Kitchen: Vault sync: Kitchen and PC-ABC1234 were last synced 3 h ago", "Full: Memory: commit 99% of 81 GB · biggest: llama-server 41.3 GB, Daedalus build 2 GB"]);
  assert.equal(M.byLabel("on pc-abc123.", list), "on Kitchen.");
});

const item = (o) => ({ id: "x", kind: "session", kindLabel: "Answer needed", title: "Shop site", machine: "Kitchen", state: "waiting", detail: "Shall I push it?", ...o });
const facts = (o) => ({ now, since, waiting: [], worked: [], machines: [mach({})], failed: [], schedules: [], limited: [], paused: false, ...o });
t("the writer's facts: what waits, without what is private, and nothing made up when all is well", () => {
  const s = M.standing(facts({ waiting: [item(), item({ kind: "work", title: "Secret repo task" }), item({ kind: "agent", title: "Invoice from a customer" })] }));
  assert.match(s, /WAITING ON THE OWNER \(3\)/);
  assert.match(s, /Shop site.*Shall I push it\?/);
  assert.ok(!/Secret repo|Invoice/.test(s) && /and 2 in Work, LevelUp or from the agents/.test(s));
  const calm = M.standing(facts());
  assert.ok(!/NEW IN DAEDALUS/.test(calm));
  assert.match(M.standing(facts({ news: ["Snooze a card", "Quicker pages"] })), /NEW IN DAEDALUS SINCE THEN \(2\)[^\n]*one line at most\.\n- Snooze a card\n- Quicker pages/);
  assert.match(calm, /WAITING ON THE OWNER \(0\)\n- nothing\n/);
  assert.match(calm, /every check on every machine passes/);
  const off = M.standing(facts({ machines: [mach({ online: false, lastSeenMinutesAgo: 60 * 50, whyOffline: "PC-ABC123 went to sleep" })], failed: [{ machine: "Kitchen", what: 'Reply "x"', error: "timed out" }] }));
  assert.match(off, /Kitchen is off \(last heard 2 days ago\)\. Kitchen went to sleep/);
  assert.match(off, /Reply "x" on Kitchen: timed out/);
});

const worked = M.workedOn([row({ note })], [{ key: "claude:a", kind: "waiting", ts: now - 2 * H, message: "Shall I push it?" }], since);
t("the writer's sessions: the newest word first, a cut is said, the last brief isn't repeated", () => {
  const s = M.workNotes(worked, since, { day: "2026-12-25", text: "Watch the router." });
  assert.ok(s.indexOf("Last said") < s.indexOf("Its note (written earlier than that): Built the cart."));
  assert.match(s, /a question for the owner: Shall I push it\?/);
  assert.match(s, /YOUR LAST BRIEF, 2026-12-25/);
  const many = Array.from({ length: 60 }, (_, i) => ({ ...worked[0], title: `S${i}`, summary: "x".repeat(690) }));
  const cut = M.workNotes(many, since);
  assert.ok(cut.length < 14_500);
  assert.match(cut, /\(\d+ more sessions left out here by Daedalus/);
  assert.match(M.workNotes([], since), /- none/);
});

t("a week: every project gets its share, and a cut is said", () => {
  const many = [...Array.from({ length: 40 }, (_, i) => ({ ...worked[0], title: `Shop ${i}`, summary: "x".repeat(300) })), { ...worked[0], project: "Garden", title: "Beds" }, { ...worked[0], project: "", title: "Loose" }];
  const s = M.weekOfWork(many, since, 4_000);
  assert.ok(s.length < 4_600);
  for (const x of ["Shop:", "Garden:", "Beds", "No project:", "Loose", "more sessions left out here by Daedalus"]) assert.ok(s.includes(x), x);
});

t("notes people wrote, not what the app saves all day", () => {
  for (const x of ["Agentic OS/Session Notes/Desk/2026-12.md", "Agentic OS/Sessions/a.md", "Agentic OS/Self-test/2026-12-26.md", "Agentic OS/Guide.md", "Agentic OS/Daily Summaries/x.md"]) assert.ok(!M.isWrittenNote(x), x);
  for (const x of ["Ideas/shop.md", "Agentic OS/Goals.md", "Agentic OS/Workspaces/Shop/Plan.md", "Agentic OS/Project Pages/Shop.md"]) assert.ok(M.isWrittenNote(x, "# Plan"), x);
  assert.ok(!M.isWrittenNote("Agentic OS/Missions/a.md", "---\ndate: x\n---\n\n# Mission: ⏰ Chief of Staff\n"));
  assert.ok(M.isWrittenNote("Agentic OS/Missions/a.md", "# Mission: Compare hosts\n"));
  assert.equal(M.noteExcerpt("a.md", " short ", 50), "short");
  assert.match(M.noteExcerpt("a.md", "start " + "x".repeat(99), 50), /^start x+…\n\(the rest is left out here by Daedalus\)$/);
  assert.match(M.noteExcerpt("Agentic OS/Memory.md", `old\n${"x".repeat(40)}\nnewest line`, 30), /newest part.*\nnewest line$/s);
});

const brief = "**Today**\n1. **Neon sign-in** ends on 29 December.\n2. Approve step 5, see [PR 9](https://example.com/9).\n3. Third.\n\n**Watch**\n- all clear";
t("the phone's line: the first points, in plain words", () => {
  assert.deepEqual(M.firstPoints(brief), ["Neon sign-in ends on 29 December.", "Approve step 5, see PR 9."]);
  assert.deepEqual(M.firstPoints("## Today\n\n- One thing\n\n## Watch\n- Other"), ["One thing"]);
  assert.deepEqual(M.firstPoints("Just a sentence."), ["Just a sentence."]);
  assert.deepEqual(M.firstPoints(""), []);
  assert.equal(M.plainWords("## Plan\n[[Agentic OS/Goals|Goals]] and [[Agentic OS/Memory]]"), "Plan\nGoals and Memory");
});

t("the message: the brief on top, then the lists; without one, the sessions say it", () => {
  const all = { agents: ["📅 Today: 10:00 Call"], yours: 3, held: ["Desk came back"] };
  const m = M.morningMessage({ ...facts({ waiting: Array.from({ length: 8 }, () => item()), worked }), ...all, written: brief });
  assert.ok(m.startsWith("☀️ Saturday, December 26\n\nToday\n1. Neon sign-in ends"));
  assert.match(m, /Waiting on you \(8\):/);
  assert.match(m, /- and 2 more/);
  assert.match(m, /Machines: all 1 on, every check passes\./);
  assert.match(m, /While it was quiet:\nDesk came back/);
  assert.match(m, /Your own to-dos in Work: 3\./);
  assert.ok(!m.includes("Worked on since") && !m.includes("**"));
  const bare = M.morningMessage({ ...facts({ worked }), agents: [], yours: 0, held: [] });
  assert.match(bare, /Nothing is waiting on you\.\n\nWorked on since yesterday:\n- Shop site \(Desk\): Shall I push it\?/);
  assert.match(M.morningMessage({ ...facts({ worked, since: at(23, 8).getTime() }), agents: [], yours: 0, held: [] }), /Worked on since Wednesday:/);
});

t("schedules: only real problems are listed", () => {
  for (const s of ["saved to vault", "delivered to Telegram", "in the morning message", undefined]) assert.ok(!M.badStatus(s), String(s));
  for (const s of ["mission failed: timed out", "error: x", "ran, but Telegram delivery failed: x"]) assert.ok(M.badStatus(s), s);
});
