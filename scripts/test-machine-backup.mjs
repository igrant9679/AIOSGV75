import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/machineBackupRules.ts: what the machine backup copies, leaves out and blanks. Run: node scripts/test-machine-backup.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "machineBackupRules.ts")).href);
const { secretIn } = await import(pathToFileURL(path.join(here, "..", "lib", "vaultBackupRules.ts")).href);

// sign-in files never leave the machine
for (const n of [".credentials.json", "auth.json", "token.json", "access_token", "refresh-token.txt", "secrets.yaml", "Cookies", "Login Data", "id_rsa", "server.pem", ".env", ".env.local"]) {
  assert.equal(R.skipName(n, false), true, `${n} is never copied`);
}
// ...but ordinary files whose names merely contain the words are
for (const n of ["3f2a-uuid.jsonl", "SKILL.md", "tokenizer.json", "token-budget.md", "secret-santa-notes.md", "history.jsonl", "settings.json", "MEMORY.md"]) {
  assert.equal(R.skipName(n, false), false, `${n} is copied`);
}
// noise and caches
for (const n of ["x.lock", "a.tmp", "state_5.sqlite", "state_5.sqlite-wal", "debug.log"]) assert.equal(R.skipName(n, false), true, n);
for (const d of ["node_modules", ".git", "vm_bundles", "Cache", "shell-snapshots"]) assert.equal(R.skipName(d, true), true, d);
assert.equal(R.skipName("projects", true), false);

// settings: keys blanked, the rest kept
const settings = { model: "opus", env: { ANTHROPIC_BASE_URL: "https://x", ANYTHING: "v" }, permissions: { allow: ["Bash(npm *)"] }, apiKeyHelper: "/bin/key", note: "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123" };
const red = R.redactJson(settings, secretIn);
assert.equal(red.model, "opus");
assert.match(red.env.ANTHROPIC_BASE_URL, /redacted/, "every env value is blanked");
assert.match(red.apiKeyHelper, /redacted/, "a field named like a key is blanked");
assert.match(red.note, /redacted/, "a value that looks like a key is blanked");
assert.deepEqual(red.permissions, settings.permissions);

// ~/.claude.json: only MCP servers, keys blanked, no account
const cj = { oauthAccount: { emailAddress: "a@b.c", accountUuid: "u" }, userID: "x", mcpServers: { gh: { command: "npx", args: ["-y", "server"], env: { GITHUB_TOKEN: "ghp_abcdefghijklmnopqrstuvwxyz0123456789" } } }, projects: { "C:/p": { mcpServers: { db: { command: "db", headers: { Authorization: "Bearer zzz" } } }, history: [{ display: "secret prompt" }] }, "C:/q": { mcpServers: {} } } };
const out = R.claudeJsonForBackup(cj, secretIn);
const s = JSON.stringify(out);
assert.ok(!s.includes("a@b.c") && !s.includes("oauthAccount") && !s.includes("secret prompt"), "no account, no history");
assert.ok(!s.includes("ghp_") && !s.includes("Bearer zzz"), "no keys");
assert.equal(out.mcpServers.gh.command, "npx");
assert.deepEqual(Object.keys(out.projectMcpServers), ["C:/p"]);

// Codex config
const toml = 'model = "gpt-6"\napi_key = "abc"\n[mcp_servers.x]\ncommand = "npx"\nenv = { TOKEN = "sk-proj-abcdefghijklmnopqrstuvwxyz" }';
const t = R.redactToml(toml, secretIn);
assert.match(t, /model = "gpt-6"/);
assert.match(t, /api_key = "<redacted/);
assert.ok(!t.includes("sk-proj-"));
assert.match(t, /command = "npx"/);

// copy only what changed
assert.equal(R.needsCopy({ size: 5, mtimeMs: 1000 }, null), true);
assert.equal(R.needsCopy({ size: 5, mtimeMs: 1000 }, { size: 5, mtimeMs: 2500 }), false);
assert.equal(R.needsCopy({ size: 5, mtimeMs: 1000 }, { size: 6, mtimeMs: 1000 }), true);
assert.equal(R.needsCopy({ size: 5, mtimeMs: 10_000 }, { size: 5, mtimeMs: 1000 }), true);

// the night's run
const at = (h) => new Date(2026, 10, 30, h, 5);
assert.equal(R.backupDue({ enabled: true, off: false, hour: 2, now: at(3), lastDay: "2026-11-29", running: false }), true);
assert.equal(R.backupDue({ enabled: true, off: false, hour: 2, now: at(1), lastDay: "2026-11-29", running: false }), false, "before the hour");
assert.equal(R.backupDue({ enabled: true, off: false, hour: 2, now: at(3), lastDay: "2026-11-30", running: false }), false, "once a day");
assert.equal(R.backupDue({ enabled: true, off: true, hour: 2, now: at(3), running: false }), false, "taken off here");
assert.equal(R.backupDue({ enabled: false, off: false, hour: 2, now: at(3), running: false }), false);

// settings cleaning
const c = R.cleanConfig({ rel: "x", hour: 30, include: { desktop: false }, maxFileMB: -1 });
assert.equal(c.hour, 23);
assert.equal(c.include.desktop, false);
assert.equal(c.include.skills, true);
assert.equal(c.maxFileMB, 500);
const c2 = R.cleanConfig({ include: { skills: false } }, c);
assert.equal(c2.include.desktop, false, "an earlier choice is kept");
assert.equal(c2.rel, "x");
assert.equal(R.machineFolder('Idris: "Legion7"'), "Idris_ _Legion7_");

console.log("machine backup rules: all passed");

// long paths are shortened the same way every time, and short ones are left alone
{
  const longDir = "local_0c706472-fde9-4cc5-87e5-c6d5ab866b2d";
  const proj = "C--Users-idris-AppData-Roaming-Claude-local-agent-mode-sessions-1be1c2af-c1bb-4694-a56f-facf7bf3574f-e2fc832e-5663-46db-9dfd-6da0bf3f2948-local-0c706472-fde9-4cc5-87e5-c6d5ab866b2d-outputs";
  const rel = `claude-app/local-agent-mode-sessions/1be1c2af-c1bb-4694-a56f-facf7bf3574f/e2fc832e-5663-46db-9dfd-6da0bf3f2948/${longDir}/.claude/projects/${proj}/3f2a9c1e-aaaa-bbbb-cccc-1234567890ab.jsonl`;
  const s = R.shortRel(rel);
  assert.ok(s.length <= R.MAX_REL, `shortened to ${s.length}`);
  assert.equal(R.shortRel(rel), s, "deterministic");
  assert.ok(s.startsWith("claude-app/local-agent-mode-sessions/"), "short top folders kept");
  assert.ok(s.endsWith(".jsonl"), "extension kept");
  assert.equal(s.split("/").length, rel.split("/").length, "same depth");
  // two files in the same long folder land in the same short folder
  const a = R.shortRel(`claude-app/x/${proj}/a.jsonl`, 60), b = R.shortRel(`claude-app/x/${proj}/b.jsonl`, 60);
  assert.equal(path.posix.dirname(a), path.posix.dirname(b));
  assert.equal(R.shortRel("skills/claude/watch/SKILL.md"), "skills/claude/watch/SKILL.md");
}
console.log("long paths ok");
