// node scripts/test-vault-backup.mjs — the vault backup's pure rules (lib/vaultBackupRules.ts, rule 61)
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ts from "typescript";

const src = fs.readFileSync(new URL("../lib/vaultBackupRules.ts", import.meta.url), "utf8");
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const f = path.join(os.tmpdir(), `vbr-${process.pid}.cjs`);
fs.writeFileSync(f, js);
const { secretIn, BACKUP_EXCLUDE, copySince, movedOn } = createRequire(import.meta.url)(f);
fs.unlinkSync(f);

let n = 0;
const t = (name, fn) => {
  fn();
  n++;
  console.log("ok", name);
};
// made-up values in the shape of real ones, assembled so this file itself holds no secret
const r = (k) => "x".repeat(k);
t("telegram token", () => assert.ok(secretIn(`TELEGRAM_BOT_TOKEN=123456789:${"A".repeat(35)}`)));
t("anthropic / openai keys", () => {
  assert.ok(secretIn(`key: sk-ant-${r(40)}`));
  assert.ok(secretIn(`sk-proj-${r(30)}`));
});
t("github tokens", () => {
  assert.ok(secretIn(`ghp_${"a1".repeat(18)}`));
  assert.ok(secretIn(`github_pat_${"b".repeat(50)}`));
});
t("private key and assignments", () => {
  assert.ok(secretIn("-----BEGIN OPENSSH PRIVATE KEY-----"));
  assert.ok(secretIn(`"apiKey": "${r(24)}"`));
  assert.ok(secretIn(`password = '${r(20)}'`));
});
t("ordinary notes pass", () => {
  assert.equal(secretIn("# Goals\n- ship the deck\n- task-123: review the sk-ewer\nThe token of thanks."), false);
  assert.equal(secretIn("Remember: the API key lives in .env.local, never in the vault."), false);
  assert.equal(secretIn("Meeting at 10:30, ticket 12345678:abc"), false);
});
t("the Cluster folder is never copied", () => assert.ok(BACKUP_EXCLUDE.includes("/Agentic OS/Cluster/")));
t("the repository says whether tonight's copy is made", () => {
  const due = Date.parse("2026-12-28T07:00:00Z"), at = due + 14 * 60_000;
  assert.deepEqual(copySince(`${at / 1000}\tVault backup 2026-12-28 07:14 from Desk PC\n`, due), { at, by: "Desk PC" });
  assert.equal(copySince(`${due / 1000 - 1}\tVault backup 2026-12-27 08:00 from Desk PC`, due), null, "last night's");
  assert.deepEqual(copySince(`${at / 1000}\tInitial commit`, due), { at, by: "" });
  for (const x of ["", "fatal: ambiguous argument", "\t"]) assert.equal(copySince(x, due), null);
});
t("another machine's copy came in first: that is looked at again, not reported (rule 368)", () => {
  for (const x of ["error: cannot lock ref 'refs/heads/main': is at a1 but expected b2", "! [rejected] main -> main (fetch first)", "Updates were rejected (non-fast-forward)", "! [remote rejected] main -> main (failed to update ref)"]) assert.ok(movedOn(x), x);
  for (const x of ["", "fatal: Authentication failed", "remote: Permission denied", "Could not resolve host: github.com", "! [remote rejected] main -> main (push declined due to secret)"]) assert.ok(!movedOn(x), x);
});
console.log(`${n} tests passed`);
