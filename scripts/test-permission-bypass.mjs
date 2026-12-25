// node --experimental-strip-types scripts/test-permission-bypass.mjs
import assert from "node:assert/strict";
import { bypassAnswer, bypassApplies, cleanLevel, neverBypass } from "../lib/permissionBypassRules.ts";

let n = 0;
const t = (name, fn) => {
  fn();
  n++;
};

t("levels", () => {
  assert.equal(cleanLevel("runs"), "runs");
  assert.equal(cleanLevel("all"), "all");
  assert.equal(cleanLevel("yes"), "off");
  assert.equal(cleanLevel(undefined), "off");
  assert.equal(bypassApplies("off", true), false);
  assert.equal(bypassApplies("runs", true), true);
  assert.equal(bypassApplies("runs", false), false);
  assert.equal(bypassApplies("all", false), true);
});

const bash = (command) => neverBypass("Bash", { command });
const ps = (command) => neverBypass("PowerShell", { command });

t("ordinary work is allowed", () => {
  for (const c of [
    "cd /tmp/rw && railway link --project CreateUp --environment production >/dev/null 2>&1; railway status --json",
    "npm run build",
    "rm -rf node_modules .next",
    "rm -rf ./dist/*",
    "rm -rf /tmp/rw/build",
    "rm -f ~/notes.txt",
    "git push origin feature/x",
    "git push -u origin task/fix-login",
    "git reset --soft HEAD~1",
    "git clean -n",
    "rd /s /q build",
    "del /s /q dist\\*.map",
    "Remove-Item -Recurse -Force .\\node_modules",
    "Remove-Item -Recurse C:\\Users\\idris\\Projects\\demo\\dist",
    "echo format c: is a bad idea > notes.txt",
  ]) assert.equal(bash(c), c.startsWith("echo format") ? "formats a drive" : null, c);
});

t("the destructive few always ask", () => {
  assert.match(bash("rm -rf /") ?? "", /drive or a home/);
  assert.match(bash("rm -rf ~") ?? "", /home/);
  assert.match(bash("rm -rf ~/") ?? "", /home/);
  assert.match(bash("sudo rm -fr $HOME") ?? "", /home/);
  assert.match(bash("rm -r -f /*") ?? "", /drive/);
  assert.match(bash('rm -rf "C:/"') ?? "", /drive/);
  assert.match(ps("Remove-Item C:\\ -Recurse -Force") ?? "", /drive/);
  assert.match(ps("Remove-Item -Recurse -Force $env:USERPROFILE") ?? "", /home/);
  assert.match(ps("Remove-Item -Recurse C:\\Users\\idris") ?? "", /home/);
  assert.match(bash("rd /s /q C:\\") ?? "", /drive/);
  assert.match(bash("format D: /q") ?? "", /formats/);
  assert.match(bash("diskpart /s wipe.txt") ?? "", /disks/);
  assert.match(bash("dd if=/dev/zero of=/dev/sda") ?? "", /disk/);
  assert.match(bash("git push --force origin main") ?? "", /force/);
  assert.match(bash("git push -f") ?? "", /force/);
  assert.match(bash("git push origin +main") ?? "", /force/);
  assert.match(bash("git push --force-with-lease") ?? "", /force/);
  assert.match(bash("git reset --hard origin/main") ?? "", /uncommitted/);
  assert.match(bash("git clean -fdx") ?? "", /untracked/);
  assert.match(ps("Restart-Computer -Force") ?? "", /restarts/);
  assert.match(bash("shutdown /r /t 0") ?? "", /shuts down/);
  assert.match(bash("reg delete HKCU\\Software\\X /f") ?? "", /registry/);
});

t("other tools are never held back by these patterns", () => {
  assert.equal(neverBypass("Write", { file_path: "a.txt", content: "rm -rf /" }), null);
  assert.equal(neverBypass("Edit", { command: "git reset --hard" }), null);
  assert.equal(neverBypass("Bash", {}), null);
});

t("the answer to one request (rule 211)", () => {
  assert.deepEqual(bypassAnswer("all", false, "PowerShell", { command: "powercfg /getactivescheme" }), { allow: true });
  assert.deepEqual(bypassAnswer("runs", true, "Write", { file_path: "a.txt" }), { allow: true });
  assert.equal(bypassAnswer("runs", false, "Bash", { command: "ls" }), null);
  assert.equal(bypassAnswer("off", true, "Bash", { command: "ls" }), null);
  const held = bypassAnswer("all", true, "Bash", { command: "git reset --hard origin/main" });
  assert.equal(held?.allow, false);
  assert.match(held?.held ?? "", /uncommitted/);
});

console.log(`${n} tests passed`);
