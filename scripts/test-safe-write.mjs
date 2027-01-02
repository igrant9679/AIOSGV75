import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";

// Rule 285: a stored list is never lost to a moment in which Windows has it open. Real files, really locked.
// Run: node --experimental-strip-types scripts/test-safe-write.mjs
registerHooks({ resolve: (s, c, next) => next(s.startsWith("./") && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const lib = new URL("../lib/safeWrite.ts", import.meta.url).href;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mc-safe-write-"));
const dir = path.join(home, "data"); // this app's own folder
fs.mkdirSync(dir);
process.chdir(home);
process.env.VAULT_DIR = path.join(home, "notes");
const { mustRead, readStored, readStoredSync, readSwitch, readSwitchSync, readText, readToChange, renameOver, replaceFile, replaceFileSync, replaceWhole, shortenLog, sweepAll, sweepTemps } = await import(lib);
const { tellWhy } = await import(new URL("../lib/tellWhy.ts", import.meta.url).href);
const f = (n) => path.join(dir, n);
const temps = () => fs.readdirSync(dir).filter((x) => x.endsWith(".tmp"));
const put = (n, v) => (fs.writeFileSync(f(n), typeof v === "string" ? v : JSON.stringify(v)), f(n));
const got = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
console.warn = () => {};

/** Another program has the file open and shares it with nobody ("Read": others may read, not replace): `closed` when it lets go. */
async function held(file, ms, share = "None") {
  const p = spawn("powershell", ["-NoProfile", "-Command", `$s=[IO.File]::Open('${file.replace(/'/g, "''")}','Open','Read','${share}'); 'open'; Start-Sleep -Milliseconds ${ms}; $s.Close(); 'closed'`], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
  let out = "";
  p.stdout.on("data", (d) => (out += d));
  const done = new Promise((r) => p.once("exit", r));
  while (!out.includes("open")) {
    assert.equal(p.exitCode, null, "the other program couldn't open it");
    await new Promise((r) => setTimeout(r, 20));
  }
  return { closed: done };
}

let n = 0;
const t = async (name, fn) => {
  await fn();
  console.log(`ok ${++n} - ${name}`);
};
/** what every store does: read, change, write back; a failed read shows as nothing */
const add = async (file, x) => {
  const list = await readStored(file).catch(() => []);
  list.push(x);
  await replaceFile(file, JSON.stringify(list));
};

await t("read, change, write; a file that isn't there yet is an empty list", async () => {
  await add(f("new.json"), 1);
  await add(f("new.json"), 2);
  assert.deepEqual(got(f("new.json")), [1, 2]);
  assert.throws(() => readStoredSync(f("none.json")), { code: "ENOENT" });
});
if (process.platform === "win32") {
  await t("open elsewhere for a moment: it waits, and nothing is lost", async () => {
    const file = put("busy.json", ["a", "b"]);
    const { closed } = await held(file, 700);
    await add(file, "c");
    await closed;
    assert.deepEqual(got(file), ["a", "b", "c"]);
  });
  await t("open elsewhere for long: the change is refused, never written over the rest", async () => {
    const file = put("long.json", ["a", "b"]);
    const { closed } = await held(file, 3500);
    await assert.rejects(add(file, "c"), (e) => e.status === 503 && /nothing was changed/.test(e.message));
    assert.throws(() => readStoredSync(file, 2));
    await closed;
    assert.deepEqual(got(file), ["a", "b"]);
    await add(file, "c");
    assert.deepEqual(got(file), ["a", "b", "c"], "readable again: saved again");
  });
  await t("looking something up in a file that can't be read is not 'not found', and a route says so in words", async () => {
    const file = put("look.json", ["a"]);
    const { closed } = await held(file, 2500);
    const res = await tellWhy(async () => Response.json(await readToChange(file)))();
    assert.equal(res.status, 503);
    assert.match((await res.json()).error, /^look\.json couldn't be read just now, so nothing was changed\. Try again in a moment\.$/);
    await closed;
    assert.deepEqual(await readToChange(file), ["a"]);
    assert.equal(await readToChange(f("none.json")), undefined);
    await assert.rejects(tellWhy(async () => { throw new TypeError("a mistake of ours"); })(), TypeError);
  });
  await t("held open for good: the change is refused in plain words, the list stays as it was", async () => {
    const file = put("held.json", ["a"]);
    const { closed } = await held(file, 2500, "Read");
    await assert.rejects(replaceFile(file, "[]", 3), (e) => e.status === 503 && e.code && /held open by another program, so this change wasn't saved/.test(e.message));
    await closed;
    assert.deepEqual(got(file), ["a"]);
  });
  await t("readable but not replaceable for a moment (a virus scan): saved a little later, no copy left behind", async () => {
    const file = put("scan.json", ["a"]);
    const { closed } = await held(file, 700, "Read");
    await add(file, "b");
    await closed;
    assert.deepEqual(got(file), ["a", "b"]);
  });
}
await t("two parts of one server save the same file at once: both go through, and it is whole", async () => {
  const file = put("both.json", []);
  const big = (x) => JSON.stringify(Array.from({ length: 20_000 }, () => x));
  await Promise.all(["a", "b", "c", "d"].map((x) => replaceFile(file, big(x))));
  assert.equal(new Set(got(file)).size, 1);
  assert.equal(got(file).length, 20_000);
});
await t("the one that can't wait: its folder is made, a held file is saved a moment later or refused, no copy stays", async () => {
  const file = f("deep/er/sync.json");
  replaceFileSync(file, "[1]");
  replaceFileSync(file, "[1,2]");
  assert.deepEqual(got(file), [1, 2]);
  if (process.platform === "win32") {
    const { closed } = await held(file, 200, "Read");
    replaceFileSync(file, "[3]", 6);
    await closed;
    assert.deepEqual(got(file), [3]);
    const long = await held(file, 1500, "Read");
    assert.throws(() => replaceFileSync(file, "[4]", 2));
    await long.closed;
    assert.deepEqual(got(file), [3]);
  }
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["sync.json"]);
});
await t("copies left by a stop in the middle of a save go after a day; nothing else does", async () => {
  const d = path.join(home, "sweep");
  fs.mkdirSync(d);
  const old = Date.now() / 1000 - 2 * 86_400;
  const make = (n, when = old) => (fs.writeFileSync(path.join(d, n), "x"), fs.utimesSync(path.join(d, n), when, when));
  for (const n of ["jobs.json.30672.1798555560863.tmp", "jobs.json.30672.1798555560863.a1b2c.tmp", "jobs.json", "notes.tmp", "jobs.json.30672.tmp", "report.2026.1798555560863.txt"]) make(n);
  make("jobs.json.4.1798555560864.tmp", Date.now() / 1000);
  fs.mkdirSync(path.join(d, "x.1.1798555560863.tmp"));
  assert.equal(await sweepTemps(d), 2);
  assert.deepEqual(fs.readdirSync(d).sort(), ["jobs.json", "jobs.json.30672.tmp", "jobs.json.4.1798555560864.tmp", "notes.tmp", "report.2026.1798555560863.txt", "x.1.1798555560863.tmp"]);
  assert.equal(await sweepTemps(path.join(home, "not there")), 0);
});
await t("everywhere this app saves, one level of folders with it; not a folder of anybody else's", async () => {
  const app = path.join(home, "app"), shared = path.join(home, "shared");
  const left = "x.json.7.1798555560863.ab1.tmp";
  const at = [path.join(app, ".env.local.7.1798555560863.ab1.tmp"), path.join(app, "data", left), path.join(app, "data", "semantic", left), path.join(shared, left), path.join(shared, "Journal", left), path.join(shared, "Cluster", "nodes", left)];
  const stays = [path.join(app, ".env.local"), path.join(app, "lib", left), path.join(app, "data", "a", "b", left)];
  for (const p of [...at, ...stays]) {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, "x");
    fs.utimesSync(p, 1e9, 1e9);
  }
  assert.equal(await sweepAll(shared, app), 6);
  assert.deepEqual([at.filter((p) => fs.existsSync(p)), stays.filter((p) => !fs.existsSync(p))], [[], []]);
});
await t("a full disk: the save is refused, and half a copy doesn't stay", async () => {
  const file = put("full.json", ["a"]);
  const real = fs.promises.writeFile;
  fs.promises.writeFile = async (f) => {
    fs.writeFileSync(f, "[");
    throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
  };
  try {
    await assert.rejects(replaceFile(file, "[1]"), { code: "ENOSPC" });
  } finally {
    fs.promises.writeFile = real;
  }
  assert.deepEqual([got(file), temps()], [["a"], []]);
});
await t("a log is shortened only when nothing was written to it meanwhile", async () => {
  const log = f("remote.jsonl");
  fs.writeFileSync(log, "é1\n2\n3\n");
  const was = fs.readFileSync(log, "utf8");
  fs.appendFileSync(log, "4\n");
  assert.equal(await shortenLog(log, was, "3\n"), false);
  assert.equal(fs.readFileSync(log, "utf8"), "é1\n2\n3\n4\n");
  assert.equal(await shortenLog(log, fs.readFileSync(log, "utf8"), "3\n4\n"), true);
  assert.equal(fs.readFileSync(log, "utf8"), "3\n4\n");
  if (process.platform === "win32") {
    const { closed } = await held(log, 700, "Read");
    const at = Date.now();
    assert.equal(await shortenLog(log, "3\n4\n", "4\n"), false);
    assert.ok(Date.now() - at < 400, "it doesn't wait for it");
    await closed;
    assert.equal(fs.readFileSync(log, "utf8"), "3\n4\n");
  }
});
await t("a file that begins with PowerShell's mark is a good file", async () => {
  const file = put("mark.json", '\uFEFF["a"]');
  fs.utimesSync(file, 1e9, 1e9);
  assert.deepEqual([await readStored(file), readStoredSync(file)], [["a"], ["a"]]);
});
if (process.platform === "win32")
  await t("ten readers of one busy file don't stand still ten times, and what they would save is refused", async () => {
    const file = put("ten.json", { a: 1 });
    const { closed } = await held(file, 2500);
    const at = Date.now();
    for (let i = 0; i < 10; i++) assert.throws(() => readStoredSync(file));
    assert.ok(Date.now() - at < 900, `${Date.now() - at} ms`);
    assert.throws(() => replaceFileSync(file, "{}"), { status: 503 });
    await closed;
    assert.deepEqual(readStoredSync(file), { a: 1 });
    replaceFileSync(file, '{"a":2}');
    assert.deepEqual(got(file), { a: 2 });
  });
await t("somebody else has read it since: a save made from the empty list is still refused, an ordinary one goes through", async () => {
  const file = put("since.json", ["a", "b", "c", "d"]);
  const busy = Object.assign(new Error("busy"), { code: "EBUSY" });
  const real = fs.promises.readFile;
  fs.promises.readFile = () => Promise.reject(busy);
  const mine = await readStored(file, 2).catch(() => []);
  fs.promises.readFile = real;
  assert.throws(() => mustRead(file), { status: 503 });
  assert.deepEqual(await readStored(file), ["a", "b", "c", "d"], "a page reads the same list");
  await assert.rejects(replaceFile(file, JSON.stringify([...mine, "e"])), { status: 503 });
  assert.throws(() => replaceFileSync(file, "[]"), { status: 503 });
  await replaceFile(file, JSON.stringify(["a", "b", "c", "e"]));
  assert.deepEqual(got(file), ["a", "b", "c", "e"]);
});
await t("what is written whole and never from what was read doesn't wait for a look that failed", async () => {
  const file = put("pause.json", { paused: true, why: "a long enough reason" });
  const busy = Object.assign(new Error("busy"), { code: "EBUSY" });
  const real = fs.promises.readFile;
  fs.promises.readFile = () => Promise.reject(busy);
  await assert.rejects(readStored(file, 1), { code: "EBUSY" });
  fs.promises.readFile = real;
  await assert.rejects(replaceFile(file, "{}"), { status: 503 });
  await replaceWhole(file, "{}");
  assert.deepEqual(got(file), {});
});
await t("a switch that is damaged keeps what it said last, and stays where it is", async () => {
  const file = put("door.json", { off: true });
  assert.deepEqual(readSwitchSync(file), { off: true });
  fs.writeFileSync(file, '{"off":');
  fs.utimesSync(file, 1e9, 1e9);
  assert.deepEqual(readSwitchSync(file), { off: true });
  assert.deepEqual(got(file), { off: true }, "written back");
  fs.writeFileSync(f("never.json"), '{"off":');
  fs.utimesSync(f("never.json"), 1e9, 1e9);
  await assert.rejects(readSwitch(f("never.json")), SyntaxError);
  assert.ok(fs.existsSync(f("never.json")), "never read, damaged: closed, not taken away");
  await replaceFile(f("never.json"), "{}");
});
await t("a damaged file that is asked for all the time is put aside as well", async () => {
  const file = put("polled.json", '["a",');
  fs.utimesSync(file, 1e9, 1e9);
  const m = readStoredSync;
  let code;
  for (let i = 0; i < 4 && code !== "ENOENT"; i++) {
    try {
      m(file);
    } catch (e) {
      code = e.code;
    }
  }
  assert.equal(code, "ENOENT");
});
{
  const vault = await import(new URL("../lib/vault.ts", import.meta.url).href);
  const base = vault.vaultInfo().base;
  assert.ok(base.startsWith(home), "a made-up vault");
  const day = vault.todayStamp();
  const notes = [
    ["the goals", path.join(base, "Goals.md"), () => vault.addGoal("new")],
    ["the journal", path.join(base, "Journal", `${day}.md`), () => vault.appendJournalEntry("new", "claude")],
    ["the shared memory", path.join(base, "Memory.md"), async () => vault.changeMemory(`${await vault.readMemory()}new\n`)],
    ["the profile", path.join(base, "User Profile.md"), async () => vault.writeUserProfile(`${await vault.readUserProfile()}new\n`)],
  ];
  const before = "# Mine\n\nwords of my own\n\n- [ ] one\n- [x] two\n";
  await t("a note that isn't there yet begins with what is added", async () => {
    for (const [name, file, change] of notes) {
      await change();
      assert.match(fs.readFileSync(file, "utf8"), /new/, name);
    }
  });
  if (process.platform === "win32")
    await t("the owner's own notes, busy for a moment or for long: nothing in them is ever lost", async () => {
      for (const [, file] of notes) fs.writeFileSync(file, before);
      const kept = (file, name) => ["words of my own", "- [ ] one", "- [x] two"].forEach((w) => assert.ok(fs.readFileSync(file, "utf8").includes(w), `${name}: ${w}`));
      await Promise.all(notes.map(async ([name, file, change]) => {
        const { closed } = await held(file, 600);
        await change();
        await closed;
        kept(file, name);
        assert.match(fs.readFileSync(file, "utf8"), /new/, name);
      }));
      for (const [, file] of notes) fs.writeFileSync(file, before);
      await Promise.all(notes.map(async ([name, file, change]) => {
        const { closed } = await held(file, 4000);
        await assert.rejects(change(), (e) => e.status === 503 && /couldn't be read just now, so nothing was changed/.test(e.message), name);
        await closed;
        assert.equal(fs.readFileSync(file, "utf8"), before, name);
      }));
    });
  await t("two hands in one note: a page's save and what others write at that moment, all of it is there (rule 319)", async () => {
    for (const [, file] of notes) fs.writeFileSync(file, before);
    const [goals, memory, journal] = [await vault.readGoals(), before, before];
    const many = Array.from({ length: 12 }, (_, i) => i);
    await Promise.all([
      ...many.map((i) => vault.addGoal(`added ${i}`)),
      vault.changeGoals([{ text: "one", done: true }, { text: "two", done: true }, { text: "from the page", done: false }], goals),
      ...many.map((i) => vault.appendMemory(`fact ${i}`, "claude")),
      vault.changeMemory(memory.replace("words of my own", "words of my own, longer"), memory),
      ...many.map((i) => vault.appendJournalEntry(`entry ${i}`, "claude")),
      vault.changeJournal(day, `${journal}typed on the page`, journal),
    ]);
    const now = await vault.readGoals();
    assert.deepEqual(now.map((g) => g.text).sort(), ["one", "two", "from the page", ...many.map((i) => `added ${i}`)].sort());
    assert.equal(now.find((g) => g.text === "one").done, true);
    assert.match(fs.readFileSync(path.join(base, "Goals.md"), "utf8"), /words of my own/);
    const mem = await vault.readMemory();
    const { content } = await vault.readJournal(day);
    for (const i of many) {
      assert.equal(mem.split(`fact ${i}\n`).length, 2, `fact ${i}`);
      assert.equal(content.split(`entry ${i}\n`).length, 2, `entry ${i}`);
    }
    assert.match(mem, /words of my own, longer/);
    assert.match(content, /typed on the page/);
    // one that is there and open isn't added twice; one that is done may be a goal again
    await vault.addGoal(" added   3 ");
    await vault.addGoal("two");
    const later = (await vault.readGoals()).map((g) => g.text);
    assert.equal(later.filter((x) => x === "added 3").length, 1);
    assert.equal(later.filter((x) => x === "two").length, 2);
    // an older page doesn't say what it started from: as before
    const whole = `${before}${"a line of its own\n".repeat(60)}`;
    assert.equal(await vault.changeMemory(whole), whole);
    // a long goal, an empty one and the 600th are found again by their words
    const long = "a goal of many words ".repeat(40).trim();
    fs.writeFileSync(path.join(base, "Goals.md"), `# Goals\n\n- [ ] ${long}\n- [ ] \n${many.map((i) => `- [ ] goal ${i}${" and more".repeat(15)}\n`).join("")}`);
    const all = await vault.readGoals();
    assert.equal((await vault.changeGoals(all.map((g, i) => (i ? g : { ...g, done: true })), all))[0].done, true);
    const less = await vault.changeGoals(all.slice(2), all);
    assert.deepEqual([less.length, less[0].text], [many.length, all[2].text], "both removed");
    assert.deepEqual((await vault.changeGoals([...less, { text: " two\n lines ", done: false }, { text: "  ", done: false }], less)).slice(-2).map((g) => g.text), [all.at(-1).text, "two lines"]);
    // the last line has no line end, or a blank somebody just typed: what is added stands below it, and it stays as it was
    fs.writeFileSync(path.join(base, "Memory.md"), "# Shared Memory\n\n- closes at five");
    await vault.appendMemory("moved", "claude");
    assert.match(await vault.readMemory(), /\n- closes at five\n- \[[^\n]+ moved\n$/);
    const page = (words) => fs.writeFileSync(path.join(base, "Journal", `${day}.md`), words);
    for (const [words, between] of [["by Friday and ", "\n\n"], ["one\n", "\n"], ["one\n\n", "\n\n"], ["one\r\n", "\n"], ["\n", null]]) {
      page(words);
      await vault.appendJournalEntry("entry", "claude");
      const after = (await vault.readJournal(day)).content;
      assert.ok(after.startsWith(between === null ? "**" : `${words}${between}**`) && after.endsWith("entry\n"), JSON.stringify(after));
    }
    // the profile was put right by hand while it was being written anew
    fs.writeFileSync(path.join(base, "User Profile.md"), "mine\n");
    assert.equal(await vault.writeUserProfile("written anew\n", "older\n"), false);
    assert.equal(await vault.readUserProfile(), "mine\n");
    assert.equal(await vault.writeUserProfile("written anew\n", "mine\n"), true);
    assert.equal(await vault.readUserProfile(), "written anew\n");
  });
  await t("a text that isn't there is none; one that is busy is told", async () => {
    assert.equal(await readText(path.join(base, "Nothing.md")), null);
    const real = fs.promises.readFile;
    fs.promises.readFile = () => Promise.reject(Object.assign(new Error("x"), { code: "UNKNOWN" }));
    try {
      await assert.rejects(readText(path.join(base, "Goals.md"), 2), { status: 503 });
    } finally {
      fs.promises.readFile = real;
    }
  });
}
await t("a machine's setup file that is busy is never written back with one line", async () => {
  const { setEnvVar } = await import(new URL("../lib/envFile.ts", import.meta.url).href);
  assert.equal(typeof setEnvVar, "function");
  await setEnvVar("A", "1");
  await setEnvVar("B", "2");
  await setEnvVar("A", "3");
  const env = path.join(home, ".env.local");
  assert.equal(fs.readFileSync(env, "utf8"), "A=3\nB=2\n");
  if (process.platform === "win32") {
    const { closed } = await held(env, 500);
    await assert.rejects(setEnvVar("C", "4"), { status: 503 });
    await closed;
    assert.equal(fs.readFileSync(env, "utf8"), "A=3\nB=2\n");
  }
});
await t("every save goes through replaceFile", () => {
  // these rename for another reason: a claim (who renames first has it), putting aside, moving a folder, a log, a big file made by a program
  const KNOWN = new Set(["bridge.ts", "buildShare.ts", "hermesChatName.ts", "hermesGateway.ts", "hookSpool.ts", "machineBackup.ts", "outputsBackfill.ts", "projectFolders.ts", "rollup.ts", "safeWrite.ts", "serverLog.ts", "sessionActions.ts", "sessionInbox.ts", "skillCopy.ts"]);
  // shared files of the group in which a claim or a lease is written in place on purpose
  const STRAIGHT = new Set(["cluster.ts", "masterWatch.ts", "morningOnce.ts", "quietWatch.ts", "wake.ts", "wifiWatch.ts"]);
  const root = new URL("../lib/", import.meta.url);
  const bad = [];
  for (const n of fs.readdirSync(root).filter((x) => x.endsWith(".ts")))
    fs.readFileSync(new URL(n, root), "utf8").split("\n").forEach((l, i) => {
      if (/^\s*(\/\/|\*)/.test(l)) return;
      if (/\brename(Sync)?\(/.test(l) && !KNOWN.has(n)) bad.push(`lib/${n}:${i + 1} renames by itself`);
      if (/\bwriteFile(Sync)?\((?!tmp)[^\n]*JSON\.stringify\(/.test(l) && !STRAIGHT.has(n)) bad.push(`lib/${n}:${i + 1} writes straight over the file`);
      if (/process\.pid\}\.tmp`/.test(l) && !["buildShare.ts", "connections.ts"].includes(n)) bad.push(`lib/${n}:${i + 1} gives its copy a name that another part of the server uses too`);
    });
  assert.deepEqual(bad, [], "use replaceFile / replaceFileSync (lib/safeWrite.ts), or say here why not");
});
await t("what is read to be changed and saved is read with readStored", () => {
  const WHOLE = new Set([
    // written whole every time, never from what was read: a busy moment costs that look and nothing else
    "abacusSessions.ts file", "alertRing.ts FILE", "buildShare.ts meta", "cpuLook.ts FILE()", "environments.ts reportFile(id)",
    "environments.ts FRONT_STATUS", "githubReport.ts REPORT", "githubReport.ts PROGRESS", "giveWay.ts FILE()", "hermesPush.ts FILE",
    "hermesWebapp.ts FILE", "keepAwake.ts FILE()", "levelup.ts STATUS", "machineLoad.ts FILE", "netAlerts.ts ASKED()",
    "netAlerts.ts stateFile(id)", "netWaits.ts file(id)", "nousModels.ts CACHE", "ollamaAdmin.ts PROGRESS", "repoTasks.ts SMART_LAST", "restarts.ts FILE()",
    "semanticIndex.ts META", "sessionShare.ts STATE_FILE", "siteHealth.ts PROGRESS", "terminalFront.ts FILE", "wake.ts INFO_FILE()",
    "webFront.ts STATE",
    // written by another machine or program, looked at and taken away: one that can't be read now is read at the next look
    "cluster.ts leaseFile()", "cluster.ts file", "environments.ts p", "machineUpkeep.ts ADMIN_RESULT", "masterWatch.ts file",
    "onedrivePing.ts file", "runs.ts file", "sessionActions.ts handoffFile(job.id)", "sessionActions.ts handoffFile(j.id)", "sessionActions.ts file",
    "sessionInbox.ts f", "wake.ts p", "windowWatch.ts out", "windowWatch.ts RESULT()",
    // with a care of their own: another tool's file (never touched when it can't be read), the list of jobs (listJobsSure), Work's move
    "hooks.ts file", "sessionActions.ts JOBS_FILE", "workHome.ts target",
  ]);
  const root = new URL("../lib/", import.meta.url);
  const bad = [];
  for (const n of fs.readdirSync(root).filter((x) => x.endsWith(".ts") && x !== "safeWrite.ts")) {
    const text = fs.readFileSync(new URL(n, root), "utf8");
    if (!/\breplaceFile(Sync)?\(/.test(text)) continue;
    for (const m of text.matchAll(/JSON\.parse\(\(?(?:await )?(?:\w+\.)*readFile(?:Sync)?\((\w+(?:\([^()\n]*\))?), "utf8"\)/g)) {
      const at = `${n} ${m[1]}`;
      if (!WHOLE.has(at)) bad.push(`lib/${at} (line ${text.slice(0, m.index).split("\n").length})`);
    }
  }
  assert.deepEqual(bad, [], "readStored / readStoredSync (lib/safeWrite.ts), or say here that it is written whole");
});
await t("a text that can't be read isn't taken for an empty one where that would be saved, sent or let through", () => {
  // looked at only, compared with what is about to be written, or made anew from somewhere else: a busy moment costs that look and nothing else
  const LOOKS = new Set([
    "bridge.ts readme", "bridge.ts path.join(outboxDir(), f)", "bridge.ts src", "bridge.ts file", "conversations.ts abs", "health.ts cfgFile", "hooks.ts CODEX_CONFIG",
    "machineBackup.ts dest", "outputsBackfill.ts file", 'outputsBackfill.ts path.join(src, "README.md")', "projectPages.ts path.join(dir(), n)",
    "projectReports.ts path.join(DATA, `${e.id}.html`)", "rollup.ts file", "runLessons.ts path.join(lessonsDir(), `${lessonsKey(run)}.md`)", "runs.ts mdFile",
    "sessionActions.ts outFile", "sessionDigest.ts file", "vault.ts file",
  ]);
  const root = new URL("../lib/", import.meta.url);
  const bad = [];
  for (const n of fs.readdirSync(root).filter((x) => x.endsWith(".ts") && x !== "safeWrite.ts")) {
    const text = fs.readFileSync(new URL(n, root), "utf8");
    if (!/\b(writeFile(Sync)?|replaceFile(Sync)?|replaceWhole|git)\(/.test(text)) continue;
    for (const m of text.matchAll(/readFile\(([^;\n]*?), "utf8"\)\.catch\(\(\) => (?:""|null|\[\]|\(?\{\}\)?)\)/g))
      if (!LOOKS.has(`${n} ${m[1]}`)) bad.push(`lib/${n}:${text.slice(0, m.index).split("\n").length} ${m[1]}`);
  }
  assert.deepEqual(bad, [], "readText (lib/safeWrite.ts), or say here that it is only looked at");
});
await t("half-written: not a list, and not wiped; read whole a moment later", async () => {
  const file = put("half.json", '["a","b"');
  setTimeout(() => put("half.json", ["a", "b"]), 300);
  await add(file, "c");
  assert.deepEqual(got(file), ["a", "b", "c"]);
  put("half.json", '["a"');
  await assert.rejects(add(file, "d"), { status: 503 });
  assert.equal(fs.readFileSync(file, "utf8"), '["a"', "someone is still writing it");
});
await t("damaged for good: kept beside it, and a new one begins", async () => {
  for (const [name, read] of [["broken.json", readStored], ["brokensync.json", async (x) => readStoredSync(x)]]) {
    const file = put(name, '["a",');
    const old = Date.now() / 1000 - 3600;
    fs.utimesSync(file, old, old);
    await assert.rejects(read(file), { code: "ENOENT" });
    const aside = fs.readdirSync(dir).filter((x) => x.startsWith(name.replace(".json", ".broken-")));
    assert.equal(aside.length, 1);
    assert.equal(fs.readFileSync(f(aside[0]), "utf8"), '["a",');
    await add(file, 1);
    assert.deepEqual(got(file), [1]);
  }
});
await t("the same in the vault: a file that is still arriving keeps its place", async () => {
  const cluster = path.join(home, "vault", "Agentic OS", "Cluster"); // not in this app's own folder
  const file = path.join(cluster, "people.json");
  fs.mkdirSync(cluster, { recursive: true });
  fs.writeFileSync(file, '["a",');
  const old = Date.now() / 1000 - 3600; // OneDrive gives a file the time it was made
  fs.utimesSync(file, old, old);
  const real = Date.now;
  try {
    await assert.rejects(readStored(file), SyntaxError);
    await assert.rejects(replaceFile(file, "[]"), { status: 503 });
    Date.now = () => real() + 9 * 60_000;
    assert.throws(() => readStoredSync(file), SyntaxError);
    assert.ok(fs.existsSync(file));
    Date.now = () => real() + 11 * 60_000;
    assert.throws(() => readStoredSync(file), { code: "ENOENT" }, "ten minutes the same: damaged, or nothing could be saved there again");
    assert.equal(fs.readdirSync(cluster).filter((x) => x.startsWith("people.broken-")).length, 1);
  } finally {
    Date.now = real;
  }
});
await t("a file that holds something back says what it said last while it can't be read, and its defaults only when there is none", async () => {
  const file = f("limits.json");
  assert.deepEqual([await readSwitch(file), readSwitchSync(file)], [undefined, undefined]);
  const busy = Object.assign(new Error("busy"), { code: "EBUSY" });
  const real = { a: fs.promises.readFile, s: fs.readFileSync };
  const hold = () => {
    fs.promises.readFile = () => Promise.reject(busy);
    fs.readFileSync = () => {
      throw busy;
    };
  };
  const free = () => {
    fs.promises.readFile = real.a;
    fs.readFileSync = real.s;
  };
  put("limits.json", { commands: false });
  try {
    hold();
    await assert.rejects(readSwitch(file), { code: "EBUSY" }, "never read: the caller takes the strictest");
    free();
    assert.deepEqual(readSwitchSync(file), { commands: false });
    hold();
    assert.deepEqual([await readSwitch(file), readSwitchSync(file)], [{ commands: false }, { commands: false }]);
    readSwitchSync(file).commands = true;
    assert.deepEqual(readSwitchSync(file), { commands: false }, "whoever got it can't change what it said");
  } finally {
    free();
  }
  await assert.doesNotReject(readSwitch(file));
  fs.unlinkSync(file);
  assert.equal(readSwitchSync(file), undefined);
});
await t("a file of another program is never moved away, however damaged", async () => {
  const file = path.join(home, ".claude.json");
  fs.writeFileSync(file, '{"mcpServers":');
  fs.utimesSync(file, 1e9, 1e9);
  const real = Date.now;
  try {
    for (const later of [0, 11 * 60_000, 60 * 60_000]) {
      Date.now = () => real() + later;
      assert.throws(() => readStoredSync(file), SyntaxError);
      await assert.rejects(readStored(file), SyntaxError);
    }
  } finally {
    Date.now = real;
  }
  assert.deepEqual([fs.readFileSync(file, "utf8"), fs.readdirSync(home).filter((x) => x.includes("broken"))], ['{"mcpServers":', []]);
});
await t("a failure that isn't about being busy is still told, and leaves nothing behind", async () => {
  fs.writeFileSync(f("x.tmp"), "1");
  await assert.rejects(renameOver(f("x.tmp"), path.join(dir, "no", "such", "folder.json")), { code: "ENOENT" });
});
await t("an event the hook kept is stored, or stays for the next minute; never both gone", async () => {
  const { drainSpoolFile } = await import(new URL("../lib/hookSpool.ts", import.meta.url).href);
  const file = f("hook-spool.jsonl");
  const now = Date.now();
  const line = (id, at = now) => `${JSON.stringify({ id, at })}\n`;
  const store = [];
  let held = new Set(["b", "old"]);
  const take = async (e) => {
    if (e.id === "a") fs.appendFileSync(file, line("new")); // the hook writes one meanwhile
    if (held.has(e.id)) throw Object.assign(new Error("held"), { status: 503 });
    if (e.id === "bad") throw new Error("nothing to do with being busy");
    store.push(e.id);
  };
  assert.deepEqual(await drainSpoolFile(file, take), { taken: 0, kept: 0 });
  fs.writeFileSync(file, line("a") + line("b") + '{"half\n' + line("bad") + line("old", now - 7 * 3600_000));
  assert.deepEqual(await drainSpoolFile(file, take), { taken: 1, kept: 1 });
  assert.deepEqual(store, ["a"]);
  assert.equal(fs.readFileSync(file, "utf8"), line("new") + line("b"));
  held = new Set();
  // stopped in the middle: what was taken aside goes first, the rest a minute later
  fs.renameSync(file, `${file}.taking`);
  fs.writeFileSync(file, line("c"));
  await Promise.all([drainSpoolFile(file, take), drainSpoolFile(file, take)]);
  assert.deepEqual(store, ["a", "new", "b"]);
  await drainSpoolFile(file, take);
  assert.deepEqual(store, ["a", "new", "b", "c"]);
  assert.deepEqual(fs.readdirSync(dir).filter((x) => x.startsWith("hook-spool")), []);
});
assert.deepEqual(temps(), [], "no temporary copy stays");
process.chdir(os.tmpdir());
for (let i = 0; i < 20; i++) {
  try {
    fs.rmSync(home, { recursive: true, force: true });
    break;
  } catch {
    await new Promise((r) => setTimeout(r, 200));
  }
}
console.log(`${n} tests passed`);
