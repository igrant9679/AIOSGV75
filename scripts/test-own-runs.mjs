import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

// Rule 336: the owner's sessions, not the machines' own small runs. Run: node --experimental-transform-types scripts/test-own-runs.mjs
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const lib = (f) => import(pathToFileURL(path.join(root, "lib", f)).href);
const W = await lib("workHoursRules.ts");
const P = await lib("projectNames.ts");
const B = await lib("sessionBands.ts");
let n = 0;
const ok = (m) => (n++, console.log(`ok - ${m}`));
const HELPER = "C:\\Users\\pat\\.claude-mem\\observer-sessions\\-21";

// 1. what is a program's small run
{
  const s = (o) => ({ userTurns: 1, project: "Unsorted", origin: "sdk-cli", ...o });
  assert.equal(W.isShort(s()), true);
  for (const o of [{ userTurns: 2 }, { project: "Garden" }, { origin: "claude-desktop" }, { origin: undefined }]) assert.equal(W.isShort(s(o)), false, JSON.stringify(o));
  // a helper that watches sessions: whatever its folder is called, however long it ran
  for (const o of [{ cwd: HELPER }, { folder: HELPER }, { cwd: "/home/pat/.claude-mem" }]) assert.equal(W.isShort(s({ userTurns: 80, project: "21", origin: "claude-desktop", ...o })), true, JSON.stringify(o));
  assert.equal(W.isShort(s({ userTurns: 80, project: "Garden", origin: "cli", cwd: "C:\\Work\\my.claude-memories" })), false, "only that very folder");
  assert.equal(W.isShort(s({ cwd: HELPER, project: "Notes", projectSource: "user" })), false, "what the owner sorted is theirs");
  ok("a program's single question and a helper's own sessions; never what the owner named");
}

// 2. a helper's folder is no project
{
  assert.equal(P.isScratchDir(HELPER), true);
  assert.equal(P.folderProject(HELPER), undefined);
  assert.equal(P.isScratchDir("C:\\Users\\pat\\Documents\\garden"), false);
  ok("its folders 21, 11 and 22 are no projects any more");
}

// 3. an errand in the notes vault
{
  const vault = "D:/Notes/Pat's vault";
  const run = { origin: "sdk-cli", userTurns: 1 };
  assert.equal(W.isVaultErrand(run, "D:\\Notes\\Pat's vault\\", vault), true);
  assert.equal(W.isVaultErrand({ ...run, userTurns: 5 }, "D:\\Notes\\Pat's vault", vault), false, "a talk there keeps the vault's name");
  assert.equal(W.isVaultErrand({ ...run, origin: "claude-desktop" }, "D:\\Notes\\Pat's vault", vault), false);
  assert.equal(W.isVaultErrand(run, "D:\\Notes\\Pat's vault\\Garden app", vault), false, "a project kept inside the vault stays one");
  assert.equal(W.isVaultErrand(run, undefined, vault), false);
  ok("a program's question in the vault's own folder names no project");
}

// 4. the sessions list itself: a made-up home with one of each
{
  // not in Temp (a folder there is never a project) and not in the repository (its root would win); removed below
  const home = fs.mkdtempSync(path.join(os.homedir(), "mc-test-own-"));
  const vault = path.join(home, "Pats Notes");
  fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
  fs.mkdirSync(path.join(home, "garden", ".git"), { recursive: true });
  const helper = path.join(home, ".claude-mem", "observer-sessions", "-21");
  fs.mkdirSync(helper, { recursive: true });
  Object.assign(process.env, { USERPROFILE: home, HOME: home, VAULT_DIR: vault, APPDATA: path.join(home, "r"), LOCALAPPDATA: path.join(home, "l") });
  const old = process.cwd();
  process.chdir(home);
  const at = new Date(Date.now() - 3_600_000).toISOString();
  const say = (id, cwd, entrypoint, prompts, word = (i) => `Question ${i} about the seeds`) => {
    const dir = path.join(home, ".claude", "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
    fs.mkdirSync(dir, { recursive: true });
    const rows = Array.from({ length: prompts }, (_, i) => [
      { type: "user", uuid: `${id}-${i}u`, sessionId: id, cwd, entrypoint, timestamp: at, message: { role: "user", content: word(i) } },
      { type: "assistant", uuid: `${id}-${i}a`, sessionId: id, cwd, entrypoint, timestamp: at, message: { role: "assistant", model: "claude-x", content: [{ type: "text", text: "Done." }], usage: { input_tokens: 1, output_tokens: 1 } } },
    ]).flat();
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  };
  const id = (k) => `${String(k).repeat(8)}-0000-4000-8000-000000000000`;
  say(id(1), path.join(home, "garden"), "claude-desktop", 3);
  say(id(2), helper, "sdk-ts", 4);
  say(id(3), vault, "sdk-cli", 1);
  say(id(4), vault, "claude-desktop", 2);
  // rule 351: begun by a slash command, by a scheduled task of the Claude app, and one in which only the model was picked
  const command = "<command-message>plant</command-message>\n<command-name>/plant</command-name>\n<command-args>the beans, in rows</command-args>";
  say(id(5), path.join(home, "garden"), "claude-desktop", 1, () => command);
  say(id(6), path.join(home, "garden"), "claude-desktop", 1, () => `<scheduled-task name="water-the-beds" file="x">\nWater every bed.\n</scheduled-task>`);
  say(id(7), path.join(home, "garden"), "claude-desktop", 1, () => "<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args>opus</command-args>");
  say(id(8), path.join(home, "garden"), "claude-desktop", 3, () => command.replace(/plant/g, "loop"));
  try {
    const { vaultInfo } = await lib("vault.ts");
    const { sessionsSnapshot } = await lib("sessions.ts");
    const { needsNaming } = await lib("sessionNaming.ts");
    let list = [];
    const look = async (good) => {
      for (let i = 0; i < 40; i++) {
        const s = await sessionsSnapshot();
        list = s.sessions.filter((x) => x.tool === "claude");
        if (list.length === 8 && list.every((x) => !x.indexing) && good(list)) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      return Object.fromEntries(list.map((s) => [s.id[0], s]));
    };
    const by = await look(() => true);
    assert.equal(list.length, 8);
    assert.deepEqual([5, 6, 7, 8].map((k) => by[k].userTurns), [1, 1, 0, 1], "a command that starts a turn is a prompt, /model isn't, and a /loop's rounds are one");
    assert.deepEqual([5, 6, 7].map((k) => by[k].title), ["/plant the beans, in rows", "Scheduled task: water the beds", "Untitled session"]);
    assert.deepEqual([5, 6, 7, 8].map((k) => W.isShort(by[k])), [false, false, true, false]);
    // one that was read before commands counted is read again, once
    const file = path.join(home, "data", "sessions-cache.json");
    const kept = JSON.parse(fs.readFileSync(file, "utf8"));
    const [key, e] = Object.entries(kept.entries).find(([f]) => path.basename(f).startsWith("5555"));
    kept.entries[key] = { ...e, cmds: undefined, summary: { ...e.summary, userTurns: 0, title: "Untitled session" } };
    fs.writeFileSync(file, JSON.stringify(kept));
    assert.equal((await look((l) => l.find((x) => x.id[0] === "5").userTurns === 1))[5].title, "/plant the beans, in rows");
    assert.equal(path.resolve(vaultInfo().root), path.resolve(vault), "the test must use its own vault");
    assert.deepEqual([1, 2, 3, 4].map((k) => by[k].project), ["Garden", "Unsorted", "Unsorted", by[4].project]);
    assert.notEqual(by[4].project, "Unsorted", "a talk in the vault keeps the vault's name");
    assert.deepEqual([1, 2, 3, 4].map((k) => W.isShort(by[k])), [false, true, true, false]);
    assert.deepEqual([2, 3].map((k) => needsNaming(by[k])), [false, false], "nothing to name there");
  } finally {
    process.chdir(old);
    for (let i = 0; i < 20; i++)
      try {
        fs.rmSync(home, { recursive: true, force: true });
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
  }
  ok("the sessions list: the project, the helper's watch, the note being written, the talk in the vault");
}

// 5. a busy night of small runs can't push the owner's sessions out of the stream
{
  const rows = Array.from({ length: 900 }, (_, i) => ({ i, own: i % 9 !== 0 })); // one in nine is the owner's
  const r = B.newestOf(rows, (x) => x.own, 500, 100);
  assert.equal(r.filter((x) => !x.own).length, 100, "all of the owner's");
  assert.equal(r.filter((x) => x.own).length, 100);
  assert.deepEqual(r.map((x) => x.i), [...r.map((x) => x.i)].sort((a, b) => a - b), "in the same order");
  ok("the stream keeps the owner's");
}

// 6. what the fleet did: a helper's time counts, its folder is no project
{
  const now = new Date(2026, 11, 31, 20).getTime();
  const row = (project, o = {}) => ({ machine: "Desk", key: `claude:${project}`, tool: "claude", project, startedAt: now - 9e6, updatedAt: now - 8e6, userTurns: 4, origin: "claude-desktop", days: { "2026-12-31": [9, 4, 30] }, ...o });
  const v = W.fleetWork([row("Garden"), row("21", { folder: HELPER, origin: "sdk-ts" })], now, 7);
  assert.deepEqual(v.projects.map((p) => p.name).sort(), ["Garden", W.NO_PROJECT]);
  assert.deepEqual([v.total.minutes, v.total.sessions, v.total.short, v.total.projects], [60, 1, 1, 1]);
  ok("the charts");
}

// 7. the pages use the one line and the one rule
{
  const src = (f) => fs.readFileSync(path.join(root, "components", f), "utf8");
  for (const f of ["hub/SessionsSection.tsx", "hub/ProjectsSection.tsx", "hub/FleetSection.tsx", "hub/TimelineSection.tsx"]) assert.match(src(f), /<ShortRuns /, f);
  const command = src("hub/CommandSection.tsx");
  assert.match(command, /label="Waiting on you" value=\{inbox \?\? "—"\} href="\/inbox"/, "the Inbox's own number");
  assert.doesNotMatch(command, /nothing waits|all clear/i, "whether nothing waits is the Inbox's to say: Command shows its number and what is its own");
  ok("Sessions, Projects, Fleet, Timeline and Command");
}
console.log(`\n${n} checks passed`);
