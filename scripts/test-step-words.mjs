/** Rule 288: what a session is doing right now, in plain words. Pure. */
import assert from "node:assert/strict";
import { rowWords, stepWords as w } from "../lib/stepWords.ts";

// a command: Claude's own description, else the command without what only leads it in
assert.equal(w("Bash", { command: "cd /c/x && npm test", description: "run all  tests" }), "Run all tests");
assert.equal(w("PowerShell", { command: "Get-Date", description: "" }), "Running Get-Date");
assert.equal(w("Bash", { command: 'cd /c/Users/me/shop; S="$(cygpath -u x)"; export A=1; npm run build' }), "Running npm run build");
assert.equal(w("Bash", { command: "cd /c/x && FOO=bar npm test" }), "Running npm test");
assert.equal(w("shell", { command: ["bash", "-lc", "git status"] }), "Running git status");
assert.equal(w("exec_command", { cmd: "ls -la" }), "Running ls -la");
assert.equal(w("Bash", { command: 'cd /c/x\nS="$(cygpath -u "$TEMP")/a b"\n# a note\nnpm run lint' }), "Running npm run lint");
assert.equal(w("Bash", { command: 'node "C:/Users/me/AppData/Local/Temp/run/check.mjs" --all' }), 'Running node "check.mjs" --all');
assert.equal(w("Bash", { command: "python - <<'EOF'\nimport sys\nprint(1)\nEOF" }), "Running python (a short script)");
assert.equal(w("Bash", { command: "cd /c/work && NODE_ENV=production NAME='a b' npm run build" }), "Running npm run build");
assert.equal(w("Bash", {}), "Running a command");
assert.equal(w("Bash", { command: "cd /c/x" }), "Running cd /c/x");
assert.equal(w("Bash", { command: "git clone --depth 1 https://github.com/garden/shop-tools.git work/shop-tools" }), "Running git clone --depth 1 github.com/…/shop-tools.git work/shop-tools");
assert.equal(w("Bash", { command: "curl -s https://me:pw@garden.example/a?key=1" }), "Running curl -s garden.example/a");
assert.equal(w("Bash", { command: "Get-Content work\\tools\\skills\\beds\\SKILL.md; ls work/tools/skills/beds/" }), "Running Get-Content SKILL.md; ls beds");
assert.equal(w("Bash", { command: "node build.mjs --out=C:/Users/me/shop/dist" }), "Running node build.mjs --out=dist");
assert.equal(w("Bash", { command: "npm test | sed 's/\\x1b//g'" }), "Running npm test | sed 's/\\x1b//g'");
assert.equal(w("image_gen__imagegen", {}), "Making a picture");
assert.ok(w("Bash", { command: `node x.mjs ${"a".repeat(500)}` }).length <= 90);
assert.ok(w("Bash", { command: "x", description: "word ".repeat(100) }).length <= 110);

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
