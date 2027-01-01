/** Rule 288: what a session is doing right now, in plain words. Pure. */
import assert from "node:assert/strict";
import { rowWords, stepWords as w } from "../lib/stepWords.ts";

// a command: Claude's own description, else the command without what only leads it in
assert.equal(w("Bash", { command: "cd /c/x && npm test", description: "run all  tests" }), "Run all tests");
assert.equal(w("PowerShell", { command: "Get-Date", description: "" }), "Running Get-Date");
assert.equal(w("Bash", { command: 'cd /c/Users/me/shop; S="$(cygpath -u x)"; export A=1; npm run build' }), "Running npm run build");
assert.equal(w("Bash", { command: "cd /c/x && FOO=bar npm test" }), "Running npm test");
assert.equal(w("shell", { command: ["bash", "-lc", "git status"] }), "Running git status");
assert.equal(w("exec_command", { cmd: "ls -la" }), "Looking through the files");
assert.equal(w("Bash", { command: 'cd /c/x\nS="$(cygpath -u "$TEMP")/a b"\n# a note\nnpm run lint' }), "Running npm run lint");
assert.equal(w("Bash", { command: 'node "C:/Users/me/AppData/Local/Temp/run/check.mjs" --all' }), 'Running check.mjs --all');
assert.equal(w("Bash", { command: "python - <<'EOF'\nimport sys\nprint(1)\nEOF" }), "Running a small Python program");
assert.equal(w("Bash", { command: "cd /c/work && NODE_ENV=production NAME='a b' npm run build" }), "Running npm run build");
assert.equal(w("Bash", {}), "Running a command");
assert.equal(w("Bash", { command: "cd /c/x" }), "Running cd /c/x");
assert.equal(w("Bash", { command: "git clone --depth 1 https://github.com/garden/shop-tools.git work/shop-tools" }), "Running git clone --depth 1 github.com/…/shop-tools.git work/shop-tools");
assert.equal(w("Bash", { command: "curl -s https://me:pw@garden.example/a?key=1" }), "Running curl -s garden.example/a");
assert.equal(w("Bash", { command: "Get-Content work\\tools\\skills\\beds\\SKILL.md; ls work/tools/skills/beds/" }), "Reading SKILL.md");
assert.equal(w("Bash", { command: "node build.mjs --out=C:/Users/me/shop/dist" }), "Running build.mjs --out=dist");
assert.equal(w("Bash", { command: "npm test | sed 's/\\x1b//g'" }), "Running npm test");
assert.equal(w("image_gen__imagegen", {}), "Making a picture");
assert.ok(w("Bash", { command: `node x.mjs ${"a".repeat(500)}` }).length <= 90);
assert.ok(w("Bash", { command: "x", description: "word ".repeat(100) }).length <= 110);

// rule 365: a command line in plain words; on Windows a program gives PowerShell, and Codex describes none of its commands
const c = (cmd) => w("exec_command", { cmd });
for (const [cmd, says] of [
  // what only reads, searches or looks
  ["Get-Content edit\\beds.md -Tail 6; Get-Content hens.txt; Get-ChildItem roof -Filter '*list*' | select Name", "Reading beds.md and 1 more"],
  ["Get-Content -LiteralPath .\\till.js -Raw", "Reading till.js"],
  ["Get-Content bell.js,till.js,shop.js", "Reading bell.js and 2 more"],
  ["sed -n '1,40p' src/shop.ts", "Reading shop.ts"],
  ["head -n 5 beds.md | wc -l", "Reading beds.md"],
  ["tail -40 logs/oven.log 2>/dev/null", "Reading oven.log"],
  ["Get-Content $list", "Reading files"],
  ["Get-Content \"$dir\\docs\\beds.md\" | Select-Object -First 40", "Reading beds.md"],
  ["Get-ChildItem garden -Recurse -Include *.md | Select-String -Pattern 'rhubarb' -List | Select-Object -First 5 Path", "Searching the files for “rhubarb”"],
  ["ls | grep -i lock; tail -30 oven.log", "Searching the files for “lock”"],
  ["(Get-Content beds.md -Raw).Length", "Reading beds.md"],
  ["rg -n -g '*.ts' \"opening hours\" src", "Searching the files for “opening hours”"],
  ["Select-String -Path beds.md -Pattern 'rhubarb' -Context 2", "Searching the files for “rhubarb”"],
  ["grep -rn rhubarb garden | head -5", "Searching the files for “rhubarb”"],
  ["rg --files garden", "Looking through the files"],
  ["Get-ChildItem -Recurse garden | Where-Object { $_.Length -gt 9 } | Select-Object FullName", "Looking through the files"],
  ["Get-Command node,npm -ErrorAction SilentlyContinue", "Looking which programs there are"],
  ["Get-Process node", "Looking at what is running"],
  // a line that also changes something is never said as a look
  ["Get-ChildItem *.tmp | Remove-Item", "Running Get-ChildItem *.tmp | Remove-Item"],
  ["Get-ChildItem *.md | ForEach-Object { Remove-Item $_ }", "Running Get-ChildItem *.md | ForEach-Object { Remove-Item $_ }"],
  ["Get-ChildItem *.md | % { & $py $_ }", "Running Get-ChildItem *.md | % { & $py $_ }"],
  ["find . -name '*.tmp' -delete", "Running find . -name '*.tmp' -delete"],
  ["cat beds.md hens.md > garden.md", "Writing garden.md"],
  ["echo done > oven.log", "Writing oven.log"],
  ["(Get-Content till.py -Raw).Replace('a','b') | Set-Content till2.py", "Writing till2.py"],
  ["Copy-Item till.ts bell.ts", "Copying till.ts"],
  ["Remove-Item -Recurse -Force dist", "Deleting dist"],
  ["rm -rf dist build", "Deleting dist and 1 more"],
  ["Remove-Item -Path (Join-Path $out '*.md') -Force", "Deleting files"],
  ["mv a.md b.md && cp b.md c.md", "Moving a.md, then copying b.md"],
  ["rm -rf dist; npm run build", "Running rm -rf dist; npm run build"],
  ["New-Item -ItemType Directory -Force beds", "Making a folder"],
  ["New-Item -ItemType Directory -Force beds; Get-Content hens.md", "Reading hens.md"],
  // a program by its own name, without what starts it and where its words go
  [".venv/Scripts/python.exe -u sourdough.py 1 merge *> oven.log; Get-Content oven.log", "Running sourdough.py 1 merge"],
  ["python hay.py --until april 2>&1 | Select-Object -Last 20", "Running hay.py --until april"],
  ["& 'C:\\tools\\node.exe' '.\\bell.mjs' --loud", "Running bell.mjs --loud"],
  ["$env:SHOP_KEY='x'; $port=3100; npm test 2>&1 | Select-Object -Last 20", "Running npm test"],
  ["python -m pytest -q", "Running pytest -q"],
  ["node --check till.js", "Running node --check till.js"],
  ["npm test; if ($LASTEXITCODE -ne 0) { exit 1 }", "Running npm test"],
  ["if ($LASTEXITCODE -ne 0) { Remove-Item dist -Recurse }", "Running a small program of its own"],
  ["node \"$dir/rows.js\" --all; wc -l beds.md", "Running rows.js --all"],
  ["bash tools/roof.sh > roof.log", "Running roof.sh"],
  ["bash -n tools/roof.sh", "Running bash -n tools/roof.sh"],
  ["for i in $(seq 1 9); do sleep 20; c=$(curl -s garden.example/a); done", "Waiting for something"],
  ["powershell.exe -NoProfile -ExecutionPolicy Bypass -Command \"Get-Content beds.md\"", "Reading beds.md"],
  ["git diff -- till.js", "Running git diff -- till.js"],
  // the shell's own loops, and a shell of its own for a few commands
  ["for i in $(seq 1 9); do sleep 5; curl -s garden.example/a && break; done", "Running curl -s garden.example/a"],
  ["for f in beds hens; do grep -n rhubarb $f.md; done | head -5", "Searching the files for “rhubarb”"],
  ["for f in *.tmp; do rm $f; done", "Deleting files"],
  ["if [ -f till.js ]; then node till.js; fi", "Running till.js"],
  ["for m in Bed Hen; do n=$(grep -n \"^model $m \" shop.prisma | cut -d: -f1); sed -n \"${n},40p\" shop.prisma; done", "Reading shop.prisma"],
  ["until H=$(curl -s garden.example | head -1); [ -n \"$H\" ]; do\n  sleep 5\ndone; npm test", "Running npm test"],
  ["(cd shop && npm test)", "Running npm test"],
  ["ring () { echo ding; }\nring; ring", "Running a small program of its own"],
  // a program written on the spot
  ["@'\nfrom pathlib import Path\nprint(Path('.'))\n'@ | python -", "Running a small Python program"],
  ["$dir='C:\\work\\shop'\nAdd-Type -AssemblyName System.Drawing\nAdd-Type @'\nusing System;\npublic class Bell {}\n'@\n[Bell]::Ring()", "Running a small program of its own"],
  ["function Ring($x){ Write-Output $x }; Ring 3; Ring 4", "Running a small program of its own"],
  ["node -e \"console.log(1)\"", "Running a small program of its own"],
  ["python - <<'EOF'\nprint(1)\nEOF\nnpm test", "Running npm test"],
  ["@'\n# Beds\n'@ | Set-Content beds.md", "Writing beds.md"],
  ["cat > beds.md <<'EOF'\n# Beds; rm -rf x\nEOF", "Writing beds.md"],
  ["git commit -m @'\nBeds; rm -rf x\n'@; git status", "Running git commit -m …; git status"],
  // nothing can be told: as it stands
  ["for f in a b; do echo $f; done", "Running for f in a b; do echo $f; done"],
  ["case $1 in a) npm test;; esac", "Running case $1 in a) npm test;; esac"],
  ["Set-Location C:\\work", "Running Set-Location C:\\work"],
  ["curl.exe -s garden.example/a", "Running curl -s garden.example/a"],
]) assert.equal(c(cmd), says, cmd);
for (const odd of ["'", "\"", "@'", "<<", "a <<'E'", "((((", "))))", "|", ";;;", "&&", "&", "# only a note", "$(", "`", "\\", "' \" ' | ; &&", "Get-Content", "rm", "cp", "node", "python", ">", "> x", "$a=", "\u0000"]) assert.equal(typeof c(odd), "string", odd);
const long = performance.now();
for (const s of ["a ".repeat(40_000), "(".repeat(50_000), "'\"".repeat(30_000), "a | ".repeat(20_000), "<<".repeat(30_000), "$a='x';".repeat(9_000), "@'\n".repeat(9_000), "\\ ".repeat(30_000)]) c(s);
assert.ok(performance.now() - long < 1_500, "a very long line takes no time");

// rule 365, what an outside reading found (2027-01-01): a line that changes something may never read as a mere look
const says = (cmd) => w("exec_command", { cmd });
const isLook = (cmd) => /^(?:Reading|Searching|Looking|Waiting|Making a folder)/.test(says(cmd));
for (const c of [
  // a shell in a shell, and what comes after it
  'bash -c "rm -rf beds"; ls', "bash -c 'bash -c \"rm hens.md\"'; ls", 'powershell -Command "Remove-Item beds.md"; ls', 'cmd /c "type hens.md & del beds.md"',
  'bash -euo pipefail -c "rm hens.md"; ls', 'bash -c "$CMD"; ls', "source ./roof.sh; ls", "Import-Module ./roof.psm1; ls", "cat roof.sh | bash -s",
  // one "&" lets a command run on beside the next
  "npm run dev & ls", "cd barn && rm hens.md & ls",
  // what stands in brackets is carried out first
  'ls "$(rm -rf beds)"', "echo `npm publish`; ls", "R=$(npm publish); ls", "X=${Y:-$(npm publish)}; ls", "X=$(git branch -D old); ls", "X=$(git log > hens.md); ls", "X=$(curl -sX DELETE http://barn.example/); ls",
  "Get-Content (Remove-Item hens.md -PassThru)", 'Write-Output "$(Remove-Item hens.md)"; gci', "(Remove-Item hens.md); ls", 'sed -n "$(rm hens.md)p" beds.md', "cat beds.md | tee >(rm hens.md)",
  // PowerShell's blocks
  "gci | % { Remove-Item $_ }", "gci | % { $_ | Remove-Item }", "gci | % { if ($_.Length -gt 5) { rm $_ } }", "gci | % { $_.Delete() }", "gci | % { $_.Name > hens.md }", "gci | % { . $_ }", "gci | % { 7z x $_ }", "gci | % { $x = Remove-Item $_ }",
  'gci | Select-Object @{n="a";e={ri $_}}', "gci | Sort-Object { $_.Kill() }", "gci | % { @{ A = 1; B = ri $_ } }",
  // what comes after a note or a text written out in the line
  "ls # and then\nrm hens.md", "cat <<< 'hens'; rm beds.md", "cat <<EOF; rm beds.md\nhello\nEOF", "cat <<'EOF' > hens.md\nit's\nEOF\nnpm publish", "cat <<A <<B\na\nA\nb\nB\nrm hens.md", `cat > hens.md <<'EOF'\n${"a line of text\n".repeat(900)}EOF\ngit push --force`,
  // what comes after a "|"
  "ls | sort -o hens.md", "ls | uniq a b", "cat hens.md | sed 's/a/b/w beds.md'", "cat hens.md | awk '{print > \"beds.md\"}'", "find . -name '*.md' | xargs rm", "for f in *; do echo $f; done | xargs rm", "true | rm hens.md", "echo x >| beds.md", "ls &> beds.md",
])
  assert.ok(!isLook(c), `${c.slice(0, 90)} → ${says(c)}`);
// and what only looks still does
for (const c of [
  "gci|%{$_.Name}", "gci | ? { $_.Name -match 'x' } | % { Get-Content $_.FullName }", "gci | % { $n = $_.Name; $n.ToUpper() }", "gci | % { [pscustomobject]@{ Name = $_.Name; MB = [math]::Round($_.Length / 1MB, 1) } }",
  "gci | % { ffprobe -v error -show_entries stream=codec_name,width -of csv $_.FullName }", 'echo "$(date) $(git rev-parse HEAD)"; ls', "X=$(( $(wc -l < hens.md) + 1 )); ls", "echo 'a `rm x`'; ls", "ls 2>&1 |& grep hens", "ls >&2", "cat hens.md &>/dev/null",
  'echo "=== a new-tab GET ==="; grep -rn "const key = \\`" src | head', 'sed -n "$(grep -n hens beds.md | cut -d: -f1)p" beds.md', "(gci).Count", "# first\nls",
])
  assert.ok(isLook(c), `${c.slice(0, 90)} → ${says(c)}`);
assert.equal(says("bash -lc 'bash -c \"rm hens.md\"'"), "Deleting hens.md");
assert.equal(says("cmd /c type hens.md"), "Reading hens.md");
assert.equal(w("shell", { command: ["bash", "-lc", 'grep -n "it\'s" beds.md'] }), "Searching the files for “it's”");
// the names it says are the ones the command was given
for (const [cmd, words] of [
  ["del /q /s hens.md", "Deleting hens.md"], ["copy /y hens.md beds.md", "Copying hens.md"], ["cp -t barn hens.md", "Copying hens.md"], ["rm /tmp/hens.md", "Deleting hens.md"], ["wc -l < hens.md", "Reading hens.md"],
  ["grep -c hens beds.md", "Searching the files for “hens”"], ["grep -e hens beds.md", "Searching the files for “hens”"], ["grep -- -x beds.md", "Searching the files for “-x”"], ['grep -rn --include "*.md" hens barn', "Searching the files for “hens”"],
  ['findstr /c:"opening hours" hens.md', "Searching the files for “opening hours”"], ["grep -f words.txt hens.md", "Searching the files"], ["sed -n -e '1,5p' hens.md", "Reading hens.md"], ["rm roof.sh", "Deleting roof.sh"],
])
  assert.equal(says(cmd), words, cmd);
assert.match(says("robocopy barn shed /MIR"), /^Running robocopy/); // it may delete what stands there
// a very long or a broken line is still told quickly
for (const c of ["$(".repeat(20000), '"'.repeat(50000), "`".repeat(50000), " ".repeat(200000) + "ls", "ls;".repeat(19000), "bash -c '".repeat(5000), `gci | % { ${"$x = ".repeat(9000)}}`, "<<A ".repeat(12000)]) {
  const t = performance.now();
  assert.equal(typeof says(c), "string");
  assert.ok(performance.now() - t < 1500, `${c.slice(0, 20)}… took ${Math.round(performance.now() - t)} ms`);
}

// files: the name is enough
assert.equal(w("Edit", { file_path: "C:\\Users\\me\\shop\\lib\\cart.ts" }), "Changing cart.ts");
assert.equal(w("Write", { file_path: "/home/me/notes.md" }), "Writing notes.md");
assert.equal(w("Read", { file_path: "/home/me/pic.png" }), "Reading pic.png");
assert.equal(w("Edit", {}), "Changing files");
assert.equal(w("Grep", { pattern: "add  to\ncart" }), "Searching the files for “add to cart”");
assert.equal(w("Glob", {}), "Searching the files");

// the web, a browser, the screen
assert.equal(w("WebFetch", { url: "https://www.example.com/docs/a?b=secret" }), "Reading a page on example.com");
assert.equal(w("WebSearch", { query: "opening hours" }), "Searching the web for “opening hours”");
assert.equal(w("mcp__Claude_Browser__navigate", { url: "http://localhost:3000/x" }), "Opening localhost:3000 in a browser");
assert.equal(w("mcp__Claude_Browser__navigate", { url: "back" }), "Working in a browser");
assert.equal(w("mcp__claude-in-chrome__computer", { action: "screenshot" }), "Working in a browser");
assert.equal(w("mcp__windows-mcp__Click", { loc: [1, 2] }), "Working on this computer's screen");
assert.equal(w("mcp__windows-mcp__PowerShell", { command: "x", description: "read the clock" }), "Read the clock");

// helpers, steps, questions
assert.equal(w("Agent", { description: "Check the prices", prompt: "a long one" }), "A helper is at work: Check the prices");
assert.equal(w("TaskUpdate", { taskId: "3" }), "Going over its list of steps");
assert.equal(w("mcp__ccd_turn__update_plan", {}), "Going over its list of steps");
assert.equal(w("AskUserQuestion", { questions: [] }), "Asking you a question");
assert.equal(w("Skill", { skill: "docx" }), "Following its “docx” instructions");

// add-ons: by name, or by what is asked when they only have a number
assert.equal(w("mcp__media_tools__make_cover", {}), "Using media tools: make cover");
assert.equal(w("mcp__1ffeb963-4944-481c-9522-5d1beb5570d9__list_labels", {}), "Using a connected app: list labels");
assert.equal(w("mcp__1ffeb963-4944-481c-9522-5d1beb5570d9__daedalus_read", { path: "/api/board" }), "Asking Daedalus");
assert.equal(w("SomethingNew", {}), "Using SomethingNew");

assert.equal(w("mcp__ccd_session_mgmt__list_sessions", {}), "Using the Claude app: list sessions");
assert.equal(w("mcp__Claude_in_Chrome", {}), "Working in a browser");

// nothing it is given may break it
for (const x of [undefined, null, 3, "text", [], { file_path: 4 }, { command: null }, { url: {} }, { description: 7 }]) for (const n of ["Bash", "Edit", "WebFetch", "Agent", "mcp__a__b", "mcp__", ""]) assert.equal(typeof w(n, x), "string");

// a session's page keeps the tool's name and the exact call where nothing describes it
assert.equal(rowWords("Bash", { command: "npm test", description: "run all tests" }, "Bash: npm test"), "Bash: Run all tests");
assert.equal(rowWords("Bash", { command: "npm test" }, "Bash: npm test"), "Bash: npm test");
// rule 343: a connector's step is named by what it asks for, not by its number
assert.equal(rowWords("mcp__1ffeb963-4944-481c-9522-5d1beb5570d9__daedalus_versions", { network: "x" }, "mcp__1ffeb963-4944-481c-9522-5d1beb5570d9__daedalus_versions"), "Asking Daedalus: versions");
assert.equal(rowWords("mcp__1ffeb963-4944-481c-9522-5d1beb5570d9__ask_daedalus", {}, "x"), "Asking Daedalus");
assert.equal(rowWords("mcp__1ffeb963-4944-481c-9522-5d1beb5570d9__list_labels", {}, "x"), "Using a connected app: list labels");
assert.equal(rowWords("mcp__Claude_Browser__navigate", { url: "http://localhost:3000/x" }, "x"), "Opening localhost:3000 in a browser");
assert.equal(rowWords("Agent", { description: "x", prompt: "y" }, "Agent: x"), "Agent: x");
console.log("step-words: ok");
