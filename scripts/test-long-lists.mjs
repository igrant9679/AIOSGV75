// Rule 351: a long list opens a screenful at a time. Run: node --experimental-transform-types scripts/test-long-lists.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const lib = (f) => import(pathToFileURL(path.join(root, "lib", f)).href);
const read = (f) => fs.readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");
const V = await lib("githubViewRules.ts");
const D = await lib("githubDocs.ts");
const W = await lib("workHoursRules.ts");
let n = 0;
const ok = (m) => (n++, console.log(`ok - ${m}`));

const repo = (name, o = {}) => ({
  id: `oakline/${name}`, owner: "oakline", name, relation: "owner", archived: false, waiting: [], activityCount: 0, pushedAt: "2026-12-01T00:00:00Z",
  commits: { total: 0 }, prs: { openCount: 0, merged: [] }, ...o,
});

// 1. which repository comes first
{
  const list = [
    repo("old", { archived: true, commits: { total: 90 } }),
    repo("still"),
    repo("later", { pushedAt: "2026-12-20T00:00:00Z" }),
    repo("busy", { commits: { total: 40 } }),
    repo("some", { commits: { total: 3 } }),
    repo("red", { waiting: [{ priority: 1, kind: "ci-failing", title: "x" }] }),
    repo("said", { summary: { status: "attention" } }),
  ];
  assert.deepEqual(V.orderRepos(list).map((r) => r.name), ["red", "said", "busy", "some", "later", "still", "old"]);
  assert.equal(list[0].name, "old", "the report's own list stays as it is");
  ok("what needs something first, then where the most happened; an archived one last");
}

// 2. a repository's name and its line
{
  const names = V.repoNames([repo("garden"), repo("seeds"), { ...repo("seeds"), id: "fern/seeds", owner: "fern" }, repo("other", { relation: "collaborator" })]);
  assert.equal(names.get("oakline/garden"), "garden");
  assert.equal(names.get("oakline/seeds"), "oakline/seeds", "two of one name are told apart");
  assert.equal(names.get("fern/seeds"), "fern/seeds");
  assert.equal(names.get("oakline/other"), "oakline/other", "somebody else's says whose it is");
  assert.equal(V.repoLine(repo("garden"), 7), "no commits in 7 days");
  assert.equal(
    V.repoLine(repo("garden", { commits: { total: 1 }, prs: { openCount: 1, merged: [1, 2] }, waiting: [1, 2, 3], ci: "FAILURE", alerts: { count: 2 } }), 7),
    "1 commit · 2 merged · 1 open PR · 3 waiting on you · checks failing · 2 security alerts",
  );
  ok("a line says what happened, what waits and what is broken");
}

// 3. something that waits: a line, and the rest of it
{
  assert.deepEqual(V.splitWaiting("Plug in the cable — to do — Its Wi-Fi drops. — Behind the desk"), { line: "Plug in the cable", rest: "Its Wi-Fi drops. — Behind the desk" });
  assert.deepEqual(V.splitWaiting("Water the seeds"), { line: "Water the seeds" });
  assert.deepEqual(V.splitWaiting("Water the seeds — done by hand"), { line: "Water the seeds", rest: "done by hand" });
  const long = "Auth is on the client only. Roles gate the page with `can()`, but the passwords live in the page and every address answers, so real protection needs the server.";
  const s = V.splitWaiting(long);
  assert.equal(s.line, "Auth is on the client only");
  assert.ok(s.rest.startsWith("Roles gate the page with can(),"));
  const one = V.splitWaiting("word ".repeat(60));
  assert.ok(one.line.endsWith("…") && one.line.length <= 112 && one.rest.length > 250, "what can't be split opens whole");
  // nothing is lost: every word of the text stands in the line or in the rest
  for (const t of [long, "A b c — to do — d e f — g", "Cut the **grass**: front, back and side — optional — needs a dry day; the mower stands in the shed, its key hangs by the door of the house and the can is half full"]) {
    const { line, rest } = V.splitWaiting(t);
    const all = `${line} ${rest ?? ""}`.replace(/…/g, "");
    for (const w of t.replace(/[`*]|\((?=\))|to do|optional|—/g, " ").split(/\s+/).map((x) => x.replace(/[^\w]/g, "")).filter((x) => x.length > 2)) assert.ok(all.replace(/[^\w\s]/g, "").includes(w), `${w} of: ${t}`);
  }
  assert.equal(V.waitingPlace({ detail: "docs/notes.md · Waiting on you · updated 2026-12-31" }), "docs/notes.md · Waiting on you");
  ok("a table row gives its name, a long sentence its first one, and nothing is left out");
}

// 4. optional is not this week
{
  for (const t of ["Sign in — optional — only for backups", "Optional: a second account", "(optional) paint the fence"]) assert.equal(D.isOptional(t), true, t);
  for (const t of ["Sign in — to do — the optional part is over", "Choose the optional colour", "Optionally known"]) assert.equal(D.isOptional(t), false, t);
  const rep = read("lib/githubReport.ts");
  assert.match(rep, /w\.direct && !isOptional\(w\.text\)/);
  ok("what a status document calls optional has time");
}

// 5. a session nobody asked anything in
{
  const s = (o) => ({ userTurns: 0, project: "Unsorted", origin: "claude-desktop", titleSource: "prompt", status: "ended", ...o });
  assert.equal(W.isShort(s()), true);
  assert.equal(W.isShort(s({ project: "Garden", origin: "hermes push" })), true, "a chat with nothing but alerts in it");
  for (const o of [{ userTurns: 1 }, { titleSource: "user" }, { projectSource: "user" }, { status: "running" }, { status: "waiting" }, { status: "idle" }, { indexing: true }]) assert.equal(W.isShort(s(o)), false, JSON.stringify(o));
  ok("is no session of the owner's, unless it is on, unread or named");
}

// 6. agents and machines on the Conversations page: one name however it was written, and a snippet without its marks
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-long-"));
  const old = process.cwd();
  process.env.VAULT_DIR = path.join(dir, "vault");
  const chats = path.join(dir, "vault", "Agentic OS", "Chats");
  fs.mkdirSync(chats, { recursive: true });
  fs.mkdirSync(path.join(dir, "data"));
  const say = (agent, host, q, a) => `### 10:0${q.length % 10}:00 · [[Agentic OS/Agents/${agent}|${agent}]] · 🖥 ${host}\n\n**You:** ${q}\n\n**${agent}:** ${a}\n`;
  fs.writeFileSync(path.join(chats, "2026-12-01.md"), [say("Seeker", "OFFICE", "Which seeds", "- **Beans:** sow in `May`"), say("seeker", "office", "When to water", "Every [[Garden/Plan|evening]]")].join("\n"));
  process.chdir(dir);
  try {
    const C = await lib("conversations.ts");
    const all = await C.searchConversations({});
    assert.equal(all.total, 2);
    assert.deepEqual(all.facets.agents, [{ key: "Seeker", count: 2 }]);
    assert.equal(all.facets.hosts.length, 1);
    assert.equal((await C.searchConversations({ agent: "Seeker", host: "OFFICE" })).total, 2, "a filter finds both ways of writing it");
    assert.equal(C.topicTitle("Seed list — related: [[Garden Plan]]", "- x"), "Seed list");
    assert.equal(C.topicTitle("Seed list — [[garden-plan]]", "- x"), "Seed list");
    assert.equal(C.topicTitle("Beans — and peas", "- x"), "Beans — and peas");
    assert.equal(C.topicTitle("About [[Garden/Plan|the plan]]", "- x"), "About the plan");
    assert.equal(C.topicTitle("Durable facts about the owner", "- **Grows** beans by the wall. Waters at night.\n- Has a shed"), "About you: Grows beans by the wall");
    assert.equal(C.topicTitle("Durable facts about the owner", "nothing listed"), "About you");
    const text = all.results.map((r) => r.snippet).join(" ");
    assert.ok(!/\*\*|`|\[\[/.test(text), text);
    assert.match(text, /evening/);
  } finally {
    process.chdir(old);
    for (let i = 0; i < 20; i++) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
  }
  ok("one agent is one filter, and a snippet reads like a sentence");
}

// 7. the three pages draw a few rows first
{
  for (const f of ["components/hub/GithubSection.tsx", "components/hub/TimelineSection.tsx", "components/ConversationsSection.tsx"]) assert.match(read(f), /<FewFirst\b/, f);
  assert.ok(!/\{\s*(list|results|sorted|shown|rows)\.map\(/.test(read("components/hub/GithubSection.tsx") + read("components/ConversationsSection.tsx") + read("components/hub/TimelineSection.tsx")), "a whole list is never drawn at once");
  assert.match(read("components/hub/TimelineSection.tsx"), /sessionHref\(/, "a session on the Timeline opens its page (rule 343)");
  ok("GitHub, Conversations and Timeline");
}
console.log(`\n${n} checks passed`);
