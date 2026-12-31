// Rule 311: which steps only look at something. Run: node --experimental-strip-types scripts/test-only-reads.mjs
import assert from "node:assert/strict";
import { holdsKeys, onlyReads, partsOf, placesOf, plainKinds } from "../lib/onlyReadsRules.ts";
import { bypassAnswer, bypassApplies, cleanLevel } from "../lib/permissionBypassRules.ts";

const bash = (command, x = {}) => onlyReads("Bash", { command, ...x });
const ps = (command) => onlyReads("PowerShell", { command });

// what a run asked for while nobody answered (names made up)
for (const c of [
  "git -C /d/Work/shop-next merge-base --is-ancestor 9668899 origin/main; echo \"prices:$?\"; git -C /d/Work/shop-next merge-base --is-ancestor dbe21bb origin/main; echo \"cart:$?\"",
  "for c in 9668899 6e9dd10 dbe21bb; do git -C /d/Work/shop-next merge-base --is-ancestor $c origin/main && echo \"$c in main\" || echo \"$c NOT in main\"; done",
  "cd \"/c/Users/sam/.claude/projects/C--Work-shop/memory\" && cat getting-started.md old-prices.md | cut -c1-1800; echo ======; cd /d/Work/shop-next && grep -n \"first load\\|no steps\" HANDOFF.md | cut -c1-400 | head -30; git merge-base --is-ancestor 9668899 origin/main && echo \"9668899 in main\"",
  "git status --short; git log --oneline --all; ls -a; ls .. | head -50",
  "cd /d/Work/shop && git diff --stat && git log --format='%h %s' -20 -- src/a.ts",
  "sed -n 10,80p /d/Work/shop/src/a.ts",
  "find /d/Work/shop -name '*.ts' -newer README.md | wc -l",
  "cat a.txt 2>/dev/null; ls -la D:/Notes 2>&1 | tail -5",
  "git branch -a --contains 9668899 | cat",
  "git branch --show-current",
  "# what is there\nls D:/Notes\n\npwd",
  "rg -n 'discount' /d/Work/shop/src | sort | uniq -c",
]) assert.equal(bash(c), true, c);
for (const [tool, input] of [
  ["Read", { file_path: "D:\\Work\\shop-next\\p110.js", limit: 12 }],
  ["Grep", { pattern: "const ROOT|SHOP_ROOT", path: "D:\\Work\\shop-next", glob: "p{110,111}test.js", output_mode: "content" }],
  ["Glob", { pattern: "**/*.md", path: "D:/Notes" }],
  ["Read", { file_path: "C:\\Users\\sam\\AppData\\Local\\Temp\\claude\\x\\scratchpad\\a.txt" }],
]) assert.equal(onlyReads(tool, input), true, JSON.stringify(input));

// anything that writes, starts something or can't be read here asks
for (const c of [
  "npm test",
  "node -e \"console.log(1)\"",
  "cat a.txt > b.txt",
  "cat a.txt >> b.txt",
  "echo x | tee b.txt",
  "sort a.txt -o a.txt",
  "sort --outp=a.txt a.txt",
  "uniq a.txt b.txt",
  "find . -name '*.log' -delete",
  "find . -exec rm {} +",
  "sed -i s/a/b/ a.txt",
  "sed -n 's/a/b/w out.txt' a.txt",
  "sed -n 1e a.txt",
  "awk '{print}' a.txt",
  "ls | xargs rm",
  "cat $(ls)",
  "cat `ls`",
  "cat <(ls)",
  "cat \"$FILE\"",
  "cat $FILE",
  "cat *.txt",
  "FOO=1 cat a.txt",
  "sleep 100 & ls",
  "(cd x; rm y)",
  "if true; then rm x; fi",
  "for f in a b; do rm $f; done",
  "for f in $(ls); do cat $f; done",
  "for f in a b; do cat $f; done; rm x",
  "for f in a; do for g in b; do cat $g; done; done",
  "git push",
  "git commit -m x",
  "git checkout main",
  "git fetch",
  "git -c core.pager=calc log",
  "git -c core.fsmonitor=calc status",
  "git --git-dir=/tmp/x status",
  "git log --output=/tmp/x",
  "git diff --outp=x",
  "git diff --ext-diff",
  "git branch new-one",
  "git branch -D old-one",
  "git branch -f main dbe21bb",
  "git tag v1",
  "git stash",
  "git stash drop",
  "git worktree remove x",
  "git config --list",
  "rg --pre calc x .",
  "curl https://example.com",
  "cat a.txt | sh",
  "exec rm x",
  "command rm x",
  "r\\m x",
  "",
  // a backslash takes the meaning from a quote: the shell runs what stands between these
  "echo \\'; rm -rf x; echo \\'",
  "echo \\\"; rm -rf x; echo \\\"",
  "echo \"a\\\"; rm x; echo \"b\"",
  "echo 'a'\\''; rm x; echo '",
]) assert.equal(bash(c), false, c);
assert.equal(bash("ls", { run_in_background: true }), false);
assert.equal(bash("ls", { dangerouslyDisableSandbox: true }), false);
for (const t of ["Edit", "Write", "WebFetch", "WebSearch", "Task", "mcp__mail__send"]) assert.equal(onlyReads(t, { file_path: "a", url: "b", pattern: "c" }), false, t);

// keys and sign-ins ask, however they are written
for (const c of [
  "cat .env",
  "cat /d/Work/shop/.env.local",
  "cat .e\\nv",
  "cat .e''nv",
  "cat ~/.ssh/config",
  "ls ~/.aws",
  "cat /c/Users/sam/.codex/auth.json",
  "cat server.pem",
  "git show HEAD:.env",
  "grep -rn API_KEY /d/Work",
  "grep -rn password /d/Work/shop",
  "cat /d/Apps/daedalus/data/registry.json",
  "cd /d/Apps/daedalus/data && cat registry.json",
  "cd /d/Apps/daedalus && cat data/registry.json",
  "cat /proc/self/environ",
  "cat C:/Users/sam/AppData/Roaming/app/x.txt",
  "for f in .env; do cat $f; done",
  "for f in env; do cat .$f; done",
  "grep -rn x ~",
  "grep -rn x C:/",
  "rg x /c/Users/sam",
  "cat //server/share/a.txt",
  "cat '\\\\server\\share\\a.txt'",
]) assert.equal(bash(c), false, c);
for (const f of ["C:\\Users\\sam\\.claude\\.credentials.json", "D:\\shop\\.env", "C:/Users/sam/.ssh/id_ed25519", "\\\\server\\share\\a.txt", "//server/share/a.txt", "D:/x/data/web-front.json", ""]) assert.equal(onlyReads("Read", { file_path: f }), false, f);
assert.equal(onlyReads("Grep", { pattern: "client_secret", path: "D:/Work" }), false);
assert.equal(onlyReads("Grep", { pattern: "x", path: "C:\\Users\\sam" }), false);
assert.equal(onlyReads("Grep", { pattern: "x", path: "D:/Work", glob: ".env*" }), false);
assert.equal(onlyReads("Grep", { path: "D:/Work" }), false);
assert.equal(holdsKeys("src/tokenizer.ts"), false);
assert.equal(holdsKeys("D:/Work/keyboard/monkey.ts"), false);

// PowerShell reads some of it otherwise
for (const c of ["Get-Content D:\\Notes\\a.md | Select-Object -First 20", "gci D:\\Notes -Recurse | Measure-Object", "Set-Location D:\\Work; Test-Path src"]) assert.equal(ps(c), true, c);
for (const c of [
  "Get-Content a.md | Out-File b.md",
  "gci | % { ri $_ }",
  "gci | Where-Object { $_.Length }",
  "gc env:OPENAI",
  "gc -Path:env:PATH",
  "gci HKCU:\\Software",
  "& notepad",
  ". .\\x.ps1",
  "Remove-Item x",
  "Get-Content 'a\u2019; Remove-Item x; \u2019b'",
  "gc @'\na\n'@",
  "iex 'x'",
  "git status",
]) assert.equal(ps(c), false, c);

// the parts, and where its git works
assert.deepEqual(partsOf("cd 'a b' && ls -l \"c d\"|wc -l"), [["cd", "a b"], ["ls", "-l", "c d"], ["wc", "-l"]]);
assert.deepEqual(placesOf("Bash", { command: "git status; cd /d/Work/shop && git log; git -C ../other show; cd sub; git status" }).git, [[], ["/d/Work/shop"], ["/d/Work/shop", "../other"], ["/d/Work/shop", "sub"]]);
assert.deepEqual(placesOf("Bash", { command: "cat a.txt; cd /d/Work && cat -n b.txt" }).files, [["a.txt"], ["/d/Work"], ["/d/Work", "b.txt"]]);
assert.deepEqual(placesOf("Read", { file_path: "git" }), { files: [], git: [], whole: [] });

// showing what is in every file of a folder: only of plain kinds, or after a look at that folder
for (const [glob, plain] of [["*.ts", true], ["src/**/*.{ts,tsx}", true], ["p{110,111}test.js", true], ["*.ts *.md", true], ["*.ts,*.json", false], ["*", false], ["**/*.*", false], ["!*.ts", false], ["*.{ts,env}", false], ["*.json", false], ["*.ts !a.ts", false], ["", false]]) assert.equal(plainKinds(glob), plain, glob);
const whole = (command) => placesOf("Bash", { command }).whole.map((w) => w.join(">"));
for (const [command, want] of [
  ["grep -rn = ../shop", ["../shop"]],
  ["grep -rn foo", [""]],
  ["cd ../shop && grep -nr foo", ["../shop>"]],
  ["grep -n foo ../shop/a.txt", []],
  ["cat a.txt | grep foo", []],
  ["grep -rl foo ../shop", []],
  ["grep -rc foo ../shop", []],
  ["grep --recursive --count foo ../shop", []],
  ["grep -rn --include='*.ts' foo ../shop", []],
  ["grep -rn foo ../shop --include '*.md' --include='*.ts'", []],
  ["grep -rn foo ../shop --include '*.md' --include='*'", ["../shop"]],
  ["grep -r -e --include=x.ts ../shop", ["../shop"]], // that is what it looks for
  ["grep -r -e -l ../shop ../other", ["../shop", "../other"]],
  ["grep -rel ../shop", ["../shop"]], // it looks for an l
  ["grep -rn -A3 foo ../shop", ["../shop"]],
  ["grep -rJ foo ../shop", ["", "foo", "../shop"]], // an option nobody here knows
  ["rg foo ../shop", ["../shop"]],
  ["rg -t ts foo ../shop", []],
  ["rg -tsh foo ../shop", ["../shop"]], // a shell's own start files
  ["rg -g '*.ts' -g '!old' foo ../shop", []],
  ["rg -g '!old' foo ../shop", ["../shop"]],
  ["rg -rl foo ../shop", ["../shop"]], // -r puts an l in its place
  ["rg -l foo ../shop", []],
  ["rg --color never foo ../shop", ["../shop"]],
  ["diff -r ../a ../b", ["../a", "../b"]],
]) assert.deepEqual(whole(command), want, command);
const inside = (x) => placesOf("Grep", { pattern: "=", path: "D:/Work/shop", ...x }).whole.length;
assert.deepEqual([inside({}), inside({ output_mode: "count" }), inside({ output_mode: "content" }), inside({ output_mode: "content", glob: "*.ts" }), inside({ output_mode: "content", type: "py" }), inside({ output_mode: "content", glob: "*.ts", type: "sh" })], [0, 0, 1, 0, 0, 1]);
// git compares whatever lies outside its project
for (const c of ["git diff --no-index a b", "git diff ../a ../b", "git diff /d/a /d/b", "git -C ../shop diff D:/a D:/b", "git cat-file --batch"]) assert.equal(bash(c), false, c);
for (const c of ["git diff main..HEAD", "git diff HEAD~2 -- src/a.ts"]) assert.equal(bash(c), true, c);
for (const [c, ok] of [
  ['Get-Content "D:\\shop\\*"', false],
  ['Get-Content "D:\\shop\\*.md"', true],
  ['Select-String -Path "D:\\shop\\*" -Pattern x', false],
  ['Select-String -Path "D:\\shop\\*" x', false],
  ['Select-String -Path "D:\\shop\\*.ts" -Pattern "a.*b"', true],
  ['Select-String "a.*b" D:\\shop\\a.txt', true],
  ['Get-ChildItem -Recurse D:\\shop | Get-Content', false],
  ['Get-ChildItem -Recurse D:\\shop -Filter "*.md" | Select-String price', true],
  ['Get-ChildItem -Recurse D:\\shop -Exclude "*.md" | Select-String price', false],
  ['Get-ChildItem -Recurse D:\\shop | Select-Object -First 5', true],
]) assert.equal(ps(c), ok, c);

// the level: only looks, only Daedalus's own runs; the rest waits as with the setting off
assert.equal(cleanLevel("reads"), "reads");
assert.deepEqual([bypassApplies("reads", true), bypassApplies("reads", false)], [true, false]);
assert.deepEqual(bypassAnswer("reads", true, "Read", { file_path: "a" }, true), { allow: true });
assert.equal(bypassAnswer("reads", true, "Bash", { command: "npm test" }, false), null);
assert.equal(bypassAnswer("reads", false, "Read", { file_path: "a" }, true), null);
assert.deepEqual(bypassAnswer("runs", true, "Bash", { command: "npm test" }), { allow: true });
assert.equal(bypassAnswer("off", true, "Read", { file_path: "a" }, true), null);
console.log("only reads: ok");
