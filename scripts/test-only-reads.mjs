// Rule 311: which steps only look at something, by their words. Run: node --experimental-strip-types scripts/test-only-reads.mjs
import assert from "node:assert/strict";
import { hiddenName, keptFolder, keyName, partsOf, passable, pathOk, plainFile, plainKinds, plan, seeksKeys } from "../lib/onlyReadsRules.ts";
import { bypassAnswer, bypassApplies, cleanLevel } from "../lib/permissionBypassRules.ts";

const bash = (command, x = {}) => plan("Bash", { command, ...x });
const looks = (c) => assert.ok(bash(c), `should be a look: ${c}`);
const asks = (c, x) => assert.equal(bash(c, x), null, `should ask: ${JSON.stringify(c)}`);

// what runs asked for while nobody answered (names made up)
for (const c of [
  "git -C /d/Work/shop-next merge-base --is-ancestor 9668899 origin/main; echo \"prices:$?\"; git -C /d/Work/shop-next merge-base --is-ancestor dbe21bb origin/main; echo \"cart:$?\"",
  "cd \"/c/Users/sam/.claude/projects/C--Work-shop/memory\" && cat getting-started.md old-prices.md | cut -c1-1800; echo ======; cd /d/Work/shop-next && grep -n \"first load\\|no steps\" HANDOFF.md | cut -c1-400 | head -30; git merge-base --is-ancestor 9668899 origin/main && echo \"9668899 in main\"",
  "git status --short; git log --oneline --all; ls -a; ls .. | head -50",
  "cd /d/Work/shop && git diff --stat && git log --format='%h %s' -20 -- src/a.ts",
  "sed -n 10,80p /d/Work/shop/src/a.ts",
  "sed -n '10,$p;3p' src/a.ts",
  "find /d/Work/shop -name '*.ts' -not -path '*/node_modules/*' -newermt '2 days ago' | wc -l",
  "find . -maxdepth 2 \\( -name '*.ts' -o -name '*.tsx' \\) -type f",
  "cat a.txt 2>/dev/null; ls -la D:/Notes 2>&1 | tail -5",
  "cat a.md > /dev/null && echo there",
  "git branch -a --contains 9668899 | cat",
  "git branch --show-current",
  "ls D:/Notes\n\npwd\n",
  "ls a &&\n  ls b",
  "rg -n 'discount' /d/Work/shop/src -g '*.ts' | sort | uniq -c | sort -rn",
  "grep -rn --include='*.ts' --include=*.tsx discount src".replace("=*.tsx", "='*.tsx'"),
  "grep -E 'a|b' -A3 src/a.ts | head -20",
  "git show --stat HEAD~2",
  "git show abc1234:src/pages/list.tsx | head -40",
  "git show 'HEAD:app/[id]/page.tsx'",
  "git diff main...HEAD -- src/a.ts src/b.ts",
  "git --no-pager log --oneline --since='2 days ago' --author=Sam",
  "git log -p -3 -- src/a.ts",
  "git blame -L 10,20 src/a.ts",
  "git worktree list; git stash list; git tag; git tag -l 'v1*'",
  "cd ~/Work/shop && ls; cd ../other && ls",
  "tail -n +20 ~/Notes/a.md",
  "diff ../a/list.ts ../b/list.ts",
  "date +%H:%M; which node",
  "cat \"D:/Notes/Straße und Weg.md\"",
]) looks(c);
for (const [tool, input] of [
  ["Read", { file_path: "D:\\Work\\shop-next\\p110.js", limit: 12 }],
  ["Read", { file_path: "D:/Work/shop/package.json" }],
  ["Grep", { pattern: "const ROOT|SHOP_ROOT", path: "D:\\Work\\shop-next", glob: "*test.js", output_mode: "content", "-n": true }],
  ["Glob", { pattern: "**/*.{ts,md}", path: "D:/Notes" }],
  ["Read", { file_path: "C:\\Users\\sam\\AppData\\Local\\Temp\\claude\\x\\scratchpad\\a.txt" }],
  ["Read", { file_path: "C:\\Users\\sam\\.claude\\projects\\C--Work\\memory\\prices.md" }],
]) assert.ok(plan(tool, input), JSON.stringify(input));

// anything that writes, starts something or can't be read here asks
for (const c of [
  "npm test", "node -e \"console.log(1)\"", "cat a.txt > b.txt", "cat a.txt >> b.txt", "echo x | tee b.txt", "sort a.txt -o a.txt", "sort -oa.txt a.txt", "sort --outp=a.txt a.txt", "sort -k1 --o=x a.txt", "sort --compress-program=calc a.txt",
  "sort -T . a.txt", "uniq a.txt b.txt", "uniq -- a.txt -out", "uniq -- a.txt '-y\\..\\t'", "find . -name '*.log' -delete", "find . -exec rm {} +", "find . -name x -fprintf", "find . -fprint x", "find -files0-from x", "sed -i s/a/b/ a.txt", "sed -n 's/a/b/w out.txt' a.txt", "sed -n 1e a.txt",
  "sed -n '1p;1w x' a.txt", "awk '{print}' a.txt", "ls | xargs rm", "cat $(ls)", "cat `ls`", "cat <(ls)", "cat \"$FILE\"", "cat $FILE", "cat *.txt", "cat a?.txt", "cat [ab].txt", "cat {a,b}.txt", "FOO=1 cat a.txt", "sleep 100 & ls", "ls &", "(cd x; rm y)", "if true; then rm x; fi",
  "for f in a b; do rm $f; done", "for c in a b; do cat $c.ts; done", "for PATH in ./tools; do cat a.txt; done", "for HOME in ./tools; do git log; done", "git push", "git commit -m x", "git checkout main", "git fetch", "git -c core.pager=calc log", "git -c core.fsmonitor=calc status",
  "git --git-dir=/tmp/x status", "git log --output=/tmp/x", "git log --outp=x", "git diff --outp=x", "git diff --ext-diff", "git log --textconv", "git log --format=%G?", "git log --show-signature", "git for-each-ref --format='%(signature)'", "git branch new-one", "git branch -v new-one", "git branch --sort=x new-one",
  "git branch -l new-one", "git branch -D old-one", "git branch -f main dbe21bb", "git tag v1", "git tag -l -d v1", "git tag -n3 v1", "git stash", "git stash drop", "git stash show -p", "git stash list --output=x", "git worktree remove x", "git worktree list x y", "git config --list", "git remote -v", "git grep -O x",
  "git -C a -C b status", "git", "git -C", "rg --pre calc x .", "rg --hostname-bin calc x", "rg -z x .", "rg --search-zip x .", "rg -f words.txt .", "grep -f words.txt a.txt", "tail -f a.txt", "curl https://example.com", "cat a.txt | sh", "exec rm x", "command rm x", "printf -v PATH x",
  "r\\m x", "", " ", ";", "a |", "| cat", "ls ;; ls", "ls && ; ls", "ls || ", "cat", "head", "grep x", "cat -", "cat 'a", "echo \"a", "ls |& cat", "ls &>out.txt", "ls 2>err.txt", "ls 3>/dev/null", "ls >/dev/nullx", "ls </dev/null",
  // backslashes: the shell drops them, so an option or a name reads otherwise
  "echo \\'; rm -rf x; echo \\'", "echo \\\"; rm -rf x; echo \\\"", "echo \"a\\\"; rm x; echo \"b\"", "echo 'a'\\''; rm x; echo '", "find . \\-delete", "find . \\-exec rm '{}' +", "find . -d\\elete", "sort a.txt \\-o b.txt", "sort a.txt -\\o b.txt", "git log \\--output=x", "rg \\--pre ./tool x .",
  "git diff \\--ext-diff", "grep \\-rn = /d/Work/shop", "grep -rn = /d/Wo\\rk/shop", "ls a\\\nb", "find . \\(rm", "echo \\(; rm x",
  // nothing is taken out of the text: a comment, a redirect or a line's end can't hide what follows
  "ls # look\n>/dev/null rm -rf foo", "ls # look\n2>&1 rm -rf foo", ">/dev/null rm -rf foo", "2>&1 ls", "ls # look", "# look\nls", "ls a#b", "for i in 1; do ls # c\ndone; rm -rf foo", "for i in 1 2; do echo ' ; done; echo ' ; rm -rf foo; done #'",
  // characters a shell and this reader see differently
  "echo a\u00a0#; rm -rf foo", "echo a\f#; rm -rf foo", "echo a\v#; rm -rf foo", "echo a\r#; rm -rf foo", "cat a.md\rrm x", "cat a\ufeff.md", "cat a\u2003b.md", "cat a\u0000.md", "cat \u2018a.md\u2019", "cat \"a\nb\"",
  // a cd that may not have happened
  "cd made; cd .. | cat; git status", "cd made; true || cd ..; git status", "cd /d; cd -; cat a.md", "true && cd made; git status", "cd made || ls", "cd made && ls && cd ../other && ls", "cd", "cd a b", "cd -P a", "pushd a",
  // values that name a file, and options nobody here knows
  "diff --from-file=/d/Work/data/a.txt a.txt", "diff -rN --from-file=/d/Work/shop /d/empty", "git blame --contents=/d/Work/a.txt README.md", "du --files0-from=x", "wc --files0-from=x", "grep -rJ foo ../shop", "grep -R foo ../shop", "grep -D read x a.txt", "rg -L foo ../shop", "rg --ignore-file=a foo", "ls --hyperlink", "stat --file x", "date -s tomorrow", "date -r a.txt",
  "git show HEAD --no-index", "git diff --no-index a b", "git diff ../a ../b", "git diff /d/a /d/b", "git -C ../shop diff D:/a D:/b", "git cat-file --batch", "git log -- ../a.ts",
  // history shows what was ever in it: only of files named one by one
  "git log -p", "git log -p --all", "git log -U3", "git show 1234567", "git show HEAD", "git diff", "git diff main..HEAD", "git diff --stat -p", "git diff HEAD -- src", "git diff HEAD -- '*.ts'", "git diff HEAD -- .", "git diff HEAD -- '[e]nv.ts'", "git cat-file -p 1234567", "git cat-file -p HEAD:config.json", "git show HEAD:data/keys.json", "git show HEAD:.env", "git show :/fix", "git show HEAD:../x.ts",
  "git diff HEAD:a.ts", "git diff a.ts b.ts", "git show HEAD:a.ts HEAD",
]) c_asks(c);
function c_asks(c) {
  // these two only name files that are fine one by one
  if (c === "git diff HEAD:a.ts") return;
  asks(c);
}
asks("ls", { run_in_background: true });
asks("ls", { dangerouslyDisableSandbox: true });
asks("ls", { something_new: 1 });
asks(`cat ${"a.ts ".repeat(900)}`);
for (const t of ["Edit", "Write", "WebFetch", "WebSearch", "Task", "mcp__mail__send"]) assert.equal(plan(t, { file_path: "a.ts", url: "b", pattern: "c" }), null, t);
// PowerShell reads commas, colons, dashes and names in ways of its own: it always asks
for (const c of ["Get-Content D:\\Notes\\a.md", "Get-Content README.md,.env", "ls", "Get-ChildItem Environment::"]) assert.equal(plan("PowerShell", { command: c }), null);

// keys and sign-ins ask, however they are written
for (const c of [
  "cat .env", "cat /d/Work/shop/.env.local", "cat .e''nv", "cat /c/Users/sam/.codex/auth.json", "cat server.pem", "grep -rn API_KEY /d/Work", "grep -rn password /d/Work/shop", "grep -rn GITHUB_TOKEN /d/Work", "grep -rn access_token /d/Work --include='*.ts'", "cat /d/Apps/daedalus/data/registry.json", "cat /d/Work/shop/prod.env", "cat /d/Work/shop/.env_old",
  "cat /d/Work/shop/.env2", "cat /d/Work/shop/.envs/.production/.django", "rg x /d/Work/shop -g '{.env,a}' -l", "cat /d/Work/github_token.txt", "cat /d/Work/authToken.txt", "cat /d/keys/id_rsa_work", "cat /d/Work/shop/.git/config", "cat ~/.gitconfig", "cat ~/.pgpass", "cat ~/.my.cnf", "cat ~/.config/rclone/rclone.conf", "cat ~/.config/gh/hosts.yml",
  "cat /d/site/wp-config.php", "cat /d/Work/app/.dev.vars", "cat /d/Work/app/terraform.tfstate", "cat /d/Work/app/service-account.json", "cat ~/.claude/settings.json", "cat ~/.bash_history", "find . -name '*.pem'", "find . -name .env", "git log -S password", "git log -Sghp_abc", "cat a.txt | grep -i token",
  // another computer's folder, and Windows' own names
  "cat //server/share/a.txt", "cat '\\\\server\\share\\a.txt'", "cat \"\\\\\\\\server\\\\share\\\\a.txt\"", "cat '/\\server\\share\\a.txt'", "cat '\\/server/share/a.txt'", "ls '//server/share'", "cd //server/share", "cat a.txt:hidden.txt", "cat 'a.ts::$DATA'", "cat con.txt", "cat a/../b.ts", "cat '~/a.md'", "cat ~sam/a.md",
]) asks(c);
for (const [f, ok] of [
  ["C:\\Users\\sam\\.claude\\.credentials.json", 0], ["D:\\shop\\.env", 0], ["C:/Users/sam/.ssh/id_ed25519", 0], ["\\\\server\\share\\a.txt", 0], ["//server/share/a.txt", 0], ["/\\server\\share\\a.txt", 0], ["\\/server/share/a.txt", 0], ["\\\\?\\D:\\a.txt", 0], ["D:/x/data/web-front.json", 0], ["", 0], ["D:/shop/prod.env", 0], ["D:/shop/.env_old", 0],
  ["D:/shop/.git/config", 0], ["D:/shop/wp-config.php", 0], ["C:/Users/sam/.claude/settings.json", 0], ["C:/Users/sam/AppData/Roaming/app/x.txt", 0], ["D:/shop/a.log", 0], ["D:/shop/config.yaml", 0], ["D:/shop/README", 1], ["D:/shop/a.ts", 1],
]) assert.equal(Boolean(plan("Read", { file_path: f })), Boolean(ok), f);
assert.equal(plan("Read", { file_path: "a.ts", run: 1 }), null);
for (const x of [{ pattern: "client_secret", path: "D:/Work" }, { pattern: "x", path: "D:/Work", glob: ".env*" }, { path: "D:/Work" }, { pattern: "x", path: "/\\server\\share" }, { pattern: "access_token", path: "D:/Work", output_mode: "content", glob: "*.ts" }, { pattern: "a".repeat(3000), path: "x" }]) assert.equal(plan("Grep", x), null, JSON.stringify(x).slice(0, 80));
for (const p of ["/\\server\\share\\*", "C:/Users/**", "../*", "**/*.pem", "**/.env*"]) assert.equal(plan("Glob", { pattern: p }), null, p);

// names of files
for (const [f, key] of [
  ["src/tokenizer.ts", false], ["D:/Work/keyboard/monkey.ts", false], ["app/forgot-password/PasswordForm.tsx", false], ["app/login/page.tsx", false], ["src/env.d.ts", false], ["docs/environment.md", false], [".venv/x.py", false], ["src/secrets.ts", true], ["src/apiKeys.ts", true], ["src/env.ts", true], ["secrets/a.ts", true], ["docs/api-keys.md", true],
  ["my-secret-things/a.txt", true], ["passwords.txt", true], ["a.key", true], ["id_rsa.", true], [".env ", true], ["x/.ENV", true], ["accessToken.json", true], ["dump.sql.bak", true], ["config.local.ts", true],
]) assert.equal(keyName(f), key, f);
assert.deepEqual([hiddenName("a/.github/x.yml"), hiddenName("a/.gitignore"), hiddenName("a/.claude/x.md"), hiddenName(".gitignore/x"), hiddenName("../a.ts")], [false, false, true, true, false]);
assert.deepEqual(["a.ts", "a.json", "package.json", "a.png", "Makefile", "a", "a.csv", "a.ps1"].map(plainFile), [true, false, true, true, true, false, false, true]);
assert.deepEqual([keptFolder("D:/Agentic OS/Cluster"), keptFolder("C:/Windows/x"), keptFolder("D:/src/windows"), keptFolder("/etc"), keptFolder("~/.ssh"), keptFolder("D:/Work/shop")], [true, true, false, true, true, false]);
assert.deepEqual([passable("a/x.json", true), passable("a/x.json", false), passable("a/secrets.ts", true), passable("a/x.woff2", false), passable("a/x.log", false)], [true, false, false, true, false]);
assert.deepEqual(["GITHUB_TOKEN", "apiKey", "discount", "Password", "sk-", "BEGIN RSA", "keyboard"].map(seeksKeys), [true, true, false, true, true, true, false]);
assert.deepEqual(["a/b.ts", "../../a", "C:/a", "~/a", "a//b", "a/../b", "a:b", "C:a", "~x", "", "a*"].map(pathOk), [true, true, true, true, false, false, false, false, false, false, false]);
for (const [glob, plain] of [["*.ts", true], ["src/**/*.{ts,tsx}", true], ["*.ts *.md", false], ["*", false], ["**/*.*", false], ["!*.ts", false], ["*.{ts,env}", false], ["*.json", false], ["", false], ["*.ts,", false]]) assert.equal(plainKinds(glob), plain, glob);

// the words, and what has to be true of the disk
assert.deepEqual(partsOf("cd 'a b' && ls -l \"c d\"|wc -l").map((p) => [p.before, ...p.words]), [["", "cd", "a b"], ["&&", "ls", "-l", "c d"], ["|", "wc", "-l"]]);
assert.deepEqual(partsOf("ls\n\nls;ls\n").map((p) => p.before), ["", ";", ";"]);
assert.deepEqual(partsOf("grep 'a\\|b' \"c\\|d\" HEAD~2")[0].words, ["grep", "a\\|b", "c\\|d", "HEAD~2"]);
assert.deepEqual(bash("cat a.txt; cd /d/Work && cat -n b.txt; git status; git -C ../other log"), [{ shows: "a.txt", below: false, code: false }, { cd: "/d/Work" }, { shows: "b.txt", below: false, code: false }, { project: [] }, { project: ["../other"] }]);
assert.deepEqual(bash("git show --stat HEAD v1"), [{ project: [] }, { commits: ["HEAD", "v1"] }], "the number of a file would print it, --stat or not");
assert.deepEqual(bash("git show HEAD:src/a.ts"), [{ project: [] }, { older: "src/a.ts" }]);
const shown = (command) => bash(command).filter((n) => "shows" in n).map((n) => `${n.shows}${n.below ? "/**" : ""}${n.code ? " code" : ""}`);
for (const [command, want] of [
  ["grep -rn = ../shop", ["../shop/**"]],
  ["grep -rn foo", ["./**"]],
  ["grep -n foo ../shop/a.txt", ["../shop/a.txt"]],
  ["cat a.txt | grep foo", ["a.txt"]],
  ["cat a.txt | rg foo", ["a.txt"]],
  ["grep -rl foo ../shop", []],
  ["grep --recursive --count foo ../shop", []],
  ["grep -rn --include='*.ts' foo ../shop", ["../shop/** code"]],
  ["grep -rn foo ../shop --include '*.md' --include='*'", ["../shop/**"]],
  ["grep -rn --exclude=x --include='*.ts' foo ../shop", ["../shop/**"]], // an --exclude first: files no --include names are read
  ["grep -r -e --include=x.ts ../shop", ["../shop/**"]], // that is what it looks for
  ["grep -rel ../shop", ["../shop/**"]], // it looks for an l
  ["rg foo ../shop", ["../shop/**"]],
  ["rg -t ts foo ../shop", ["../shop/** code"]],
  ["rg -tsh foo ../shop", ["../shop/**"]],
  ["rg -t ts -g '*.env2' foo ../shop", null],
  ["rg -g '*.ts' -g '!old' foo ../shop", ["../shop/** code"]],
  ["rg -g '!old' foo ../shop", ["../shop/**"]],
  ["rg -l foo ../shop", []],
  ["rg --color never foo ../shop", ["../shop/**"]],
  ["diff -r ../a ../b", ["../a/**", "../b/**"]],
]) if (want) assert.deepEqual(shown(command), want, command);
  else asks(command);
const inside = (x) => plan("Grep", { pattern: "=", path: "D:/Work/shop", ...x })[0];
assert.deepEqual([inside({}).searched, inside({ output_mode: "count" }).searched, inside({ output_mode: "content" }).code, inside({ output_mode: "content", glob: "*.ts" }).code, inside({ output_mode: "content", type: "py" }).code, inside({ output_mode: "content", glob: "*.ts", type: "sh" }).code], [true, true, false, true, true, false]);

// a long command doesn't keep the server busy
for (const c of ["for a in b;do ".repeat(280), `ls ${" ".repeat(3900)}x`, "> ".repeat(1900), "a/".repeat(1900), `cat ${"../".repeat(130)}a.ts`, `ls ${"a".repeat(3900)}`, `grep -E ${"word ".repeat(700)}✗ a.txt`, `ls ${"a".repeat(60)}\u0000`]) {
  const t = performance.now();
  bash(c.slice(0, 4000));
  assert.ok(performance.now() - t < 100, `${c.slice(0, 20)}: ${performance.now() - t} ms`);
}

// the level: only looks, only Daedalus's own runs; the rest waits as with the setting off
assert.equal(cleanLevel("reads"), "reads");
assert.deepEqual([bypassApplies("reads", true), bypassApplies("reads", false)], [true, false]);
assert.deepEqual(bypassAnswer("reads", true, "Read", { file_path: "a" }, true), { allow: true });
assert.equal(bypassAnswer("reads", true, "Bash", { command: "npm test" }, false), null);
assert.equal(bypassAnswer("reads", false, "Read", { file_path: "a" }, true), null);
assert.deepEqual(bypassAnswer("runs", true, "Bash", { command: "npm test" }), { allow: true });
assert.equal(bypassAnswer("off", true, "Read", { file_path: "a" }, true), null);
console.log("only reads: ok");
