/**
 * Rule 314: words someone wrote reach a program exactly as they are, and never become a command.
 * Run: node scripts/test-plain-start.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = (name) => pathToFileURL(path.join(ROOT, "lib", `${name.replace(/^\.\//, "")}.ts`)).href;
registerHooks({ resolve: (s, c, next) => (/^\.\//.test(s) && !/\.\w+$/.test(s) ? { url: file(s), shortCircuit: true } : next(s, c)) });
const { behindLauncher, commandWords, readsAsCode, howToStart, shellWord, startCommand } = await import(file("plainStart"));

let n = 0;
const t = async (name, fn) => {
  await fn();
  console.log(`ok ${++n} - ${name}`);
};
const win = process.platform === "win32";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc plain "));
const at = (...p) => path.join(dir, ...p);
const run = (s) =>
  new Promise((done) => {
    assert.ok(!("why" in s), s.why);
    const c = spawn(s.file, s.args, { cwd: dir, shell: !!s.shell, windowsVerbatimArguments: !!s.verbatim, windowsHide: true, env: { ...process.env, MCPROBE: "LEAKED" } });
    let out = "";
    c.stdout.on("data", (d) => (out += d));
    c.stderr.on("data", (d) => (out += d));
    c.on("error", (e) => done({ code: -1, out: e.message }));
    c.on("close", (code) => done({ code, out: out.trim() }));
    c.stdin.end();
  });
/** What someone could write, most of it harmless, each of it a way to end the quotes around it. */
const mark = at("RAN.txt");
const texts = [
  "plain words",
  `Need the 5" pipe & echo x> RAN.txt`,
  `"&echo x>RAN.txt&"`,
  `a" | echo x> RAN.txt`,
  `a\\" & echo x> RAN.txt & rem \\"`,
  `ends with a backslash \\`,
  `two \\\\" & echo x> RAN.txt`,
  `^" & echo x> RAN.txt`,
  `%MCPROBE% and %MCPROBE:~0,3% 100%`,
  "first line\nsecond & echo x> RAN.txt\r\nthird",
  "$(echo x > RAN.txt) `echo x > RAN.txt` $HOME '; echo x > RAN.txt; '",
  "!MCPROBE! (brackets) <in >out ~ * ? [a] {b} # ; ,",
  "Grüße, “quotes” and 漢字 🎯",
  "$& $1 $' {input}",
  "",
  "-x --help",
];
try {
  fs.writeFileSync(at("say.mjs"), "console.log(JSON.stringify(process.argv.slice(2)));");
  fs.writeFileSync(at("real.mjs"), "console.log(JSON.stringify(process.argv.slice(2)));");
  fs.mkdirSync(at("npm"));
  fs.writeFileSync(at("npm", "tool.mjs"), "console.log(JSON.stringify(process.argv.slice(2)));");
  const npm = (line) => `@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\n${line}\r\n`;
  fs.writeFileSync(at("npm", "tool.cmd"), npm(`endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\tool.mjs" %*`));
  fs.writeFileSync(at("npm", "gone.cmd"), npm(`endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\not-here.mjs" %*`));
  // a batch file someone wrote: the only way is through cmd.exe, twice
  fs.writeFileSync(at("hand.cmd"), `@"${process.execPath}" "%~dp0say.mjs" %*\r\n`);

  await t("npm's launchers are read for the program behind them", () => {
    assert.deepEqual(behindLauncher(npm(`endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\openclaw\\openclaw.mjs" %*`)), { node: true, flags: [], target: "node_modules\\openclaw\\openclaw.mjs" });
    assert.deepEqual(behindLauncher(`SET "_prog=node"\r\n"%_prog%" --no-warnings --max-old-space-size=4096 "%dp0%\\..\\x\\cli" %*`), { node: true, flags: ["--no-warnings", "--max-old-space-size=4096"], target: "..\\x\\cli" });
    assert.deepEqual(behindLauncher(`@IF EXIST "%~dp0\\node.exe" (\r\n  "%~dp0\\node.exe"  "%~dp0\\node_modules\\a\\b.js" %*\r\n) ELSE (`), { node: true, flags: [], target: "node_modules\\a\\b.js" });
    assert.deepEqual(behindLauncher(`@ECHO off\r\n"%dp0%\\node_modules\\claude\\bin\\claude.exe"   %*\r\n`), { node: false, flags: [], target: "node_modules\\claude\\bin\\claude.exe" });
    assert.equal(behindLauncher(`@echo off\r\nnode "%~dp0say.mjs" %*\r\n`), null, "someone's own batch file");
    // …also when it looks like one of npm's: what it sets before the start would be lost
    assert.equal(behindLauncher(`@echo off\r\nset _prog=C:\\py\\python.exe\r\n"%_prog%" "%~dp0\\say.py" %*\r\n`), null);
    assert.equal(behindLauncher(`@echo off\r\n"%_prog%" "%~dp0\\say.mjs" %*\r\n`), null);
    assert.equal(behindLauncher(`@echo off\r\nset HOME=D:\\x\r\n"%~dp0\\hermes.exe" %*\r\n`), null);
  });
  await t("the owner's own command is split into its words, or left to a shell", () => {
    const env = { Home2: "C:\\Program Files (x86)\\H" };
    assert.deepEqual(commandWords(`"C:\\Program Files\\h.exe" -z {input}`, env, "win32"), ["C:\\Program Files\\h.exe", "-z", "{input}"]);
    assert.deepEqual(commandWords(`%HOME2%\\h.exe  -m "" --say="{input}"`, env, "win32"), ["C:\\Program", "Files", "(x86)\\H\\h.exe", "-m", "", "--say={input}"]);
    assert.deepEqual(commandWords(`"%HOME2%\\h.exe" %NOT_SET% {input}`, env, "win32"), ["C:\\Program Files (x86)\\H\\h.exe", "%NOT_SET%", "{input}"]);
    for (const needs of ["a {input} | more", "a & b {input}", "a {input} > out.txt", "a ^{input}", `a "open {input}`]) assert.equal(commandWords(needs, env, "win32"), null, needs);
    assert.deepEqual(commandWords(`hermes -z '{input}' "a b"`, {}, "linux"), ["hermes", "-z", "{input}", "a b"]);
    for (const needs of ["a $HOME {input}", "a `b`", "a; b", "a *.txt", `a "$X"`]) assert.equal(commandWords(needs, {}, "linux"), null, needs);
  });
  await t("a program that isn't there is said, never handed to a shell to look for", () => {
    const s = howToStart("no-such-program-here", ["a"], { platform: "win32", env: {}, cwd: dir });
    assert.match(s.why, /isn't installed/);
    assert.match(startCommand("no-such-program-here -z {input}", `x" & echo x> RAN.txt`, { platform: "win32", env: {}, cwd: dir }).why, /isn't installed/);
    if (win) assert.match(howToStart(process.execPath, ["x".repeat(40_000)]).why, /too long.*40,0\d\d characters/s);
  });
  await t("every text arrives exactly as it was written, and nothing in it runs", async () => {
    for (const text of texts) {
      const s = howToStart(process.execPath, [at("say.mjs"), "-z", text]);
      assert.ok(!s.shell && !s.verbatim);
      assert.deepEqual(JSON.parse((await run(s)).out), ["-z", text], text);
      const q = startCommand(`"${process.execPath}" say.mjs -z {input} --end`, text);
      assert.deepEqual(JSON.parse((await run(q)).out), ["-z", text, "--end"], text);
      assert.ok(!fs.existsSync(mark), `ran: ${text}`);
    }
  });
  await t("a command that gives the text to a program as code is refused, and says so", () => {
    const o = { platform: "win32", env: {}, cwd: dir };
    const no = (line, name) => assert.match(startCommand(line, "hello", o).why ?? "it started", name, line);
    for (const line of ["powershell {input}", "powershell -NoProfile -Command {input}", `powershell -c "hermes -z '{input}'"`, "pwsh.exe -nop -Command hermes -z {input}", `"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" hermes -z {input}`, "powershell -File {input}", "powershell -Command x.ps1 -File {input}", "powershell x | more & echo {input}"]) no(line, /PowerShell/);
    for (const line of [`bash -c "hermes -z '{input}'"`, `bash -lc "hermes {input}"`, "sh -c {input}", "wsl hermes -z {input}", `"C:\\Program Files\\Git\\bin\\bash.exe" -c "x {input}" | more`, "ssh kitchen hermes -z {input}"]) no(line, /shell/);
    for (const line of [`python -c "print('{input}')"`, "py -3 -c {input}", "node -e {input}", `node --eval "say('{input}')"`, "node -pe {input}", "ruby -e {input}", "node -e {input} | more"]) no(line, /as a program to run/);
    for (const line of [`tool "say {input}" | more`, `tool --x="a {input}" > o.txt`]) no(line, /command line/);
    assert.match(startCommand(`bash -c 'x {input}'`, "hello", { ...o, platform: "linux" }).why, /shell/);
    // a word of its own behind the code stays a word
    for (const words of [["bash", "-c", 'tool -z "$1"', "_", "{input}"], ["powershell", "-NoProfile", "-File", "x.ps1", "{input}"], ["python", "-c", "import sys", "{input}"], ["python", "say.py", "{input}"], ["node", "say.mjs", "-e", "x", "{input}"], ["wsl", "-e", "tool", "{input}"], ["bash", "x.sh", "{input}"], ["hermes", "-c", "{input}"], ["tool", "no text"]]) assert.equal(readsAsCode(words), null, words.join(" "));
  });
  if (win) {
    await t("a cmd /c in front is left out: the program behind it is started itself", async () => {
      const node = `"${process.execPath}"`;
      for (const text of texts) {
        for (const line of [`cmd /c ${node} say.mjs -z {input}`, `cmd.exe /d /s /c ${node} say.mjs -z "{input}"`]) {
          const s = startCommand(line, text, { cwd: dir });
          assert.ok(!s.verbatim && !s.shell && /node\.exe$/i.test(s.file), JSON.stringify(s));
          assert.deepEqual(JSON.parse((await run(s)).out), ["-z", text], text);
        }
      }
      const one = startCommand(`cmd /c "tool -z {input}"`, texts[1], { env: { APPDATA: dir }, cwd: dir });
      assert.deepEqual(one.args?.slice(-2), ["-z", texts[1]], JSON.stringify(one));
      assert.match(startCommand("cmd {input}", "x", { cwd: dir }).why, /as a program to run/);
      assert.match(startCommand("cmd /c {input}", "x", { cwd: dir }).why, /as a program to run/);
      assert.match(startCommand(`cmd /c "powershell hermes {input}"`, "x", { cwd: dir }).why, /PowerShell/);
      assert.ok(!fs.existsSync(mark));
    });
    await t("so does it through npm's launcher, without cmd.exe in between", async () => {
      const env = { ...process.env, Path: at("npm"), PATH: undefined, APPDATA: dir };
      delete env.PATH;
      const s = howToStart("tool", ["message", texts[1]], { env: { ...env, Path: `${at("npm")};${process.env.PATH}` } });
      assert.ok(!s.verbatim && /node\.exe$/i.test(s.file) && s.args[0] === at("npm", "tool.mjs"), JSON.stringify(s));
      for (const text of texts) assert.deepEqual(JSON.parse((await run(howToStart("tool", ["message", text], { env }))).out), ["message", text], text);
      assert.ok(howToStart("tool", [], { env: { APPDATA: dir } }).args[0] === at("npm", "tool.mjs"), "npm's own folder, when the PATH doesn't have it");
      assert.ok(howToStart("gone", ["x"], { env }).verbatim, "a launcher whose program is gone goes the careful way");
      assert.ok(!fs.existsSync(mark));
    });
    await t("through a batch file someone wrote, or a command with | in it, nothing runs either", async () => {
      for (const text of texts) {
        const s = howToStart(at("hand.cmd"), ["-z", text]);
        assert.ok(s.verbatim);
        const got = JSON.parse((await run(s)).out);
        assert.equal(got.length, 2, text);
        assert.equal(got[1], text.replace(/[\r\n]+/g, " ").replace(/"/g, "'").replace(/%/g, "\uFF05").replace(/\\+$/, ""), text);
        const p = startCommand(`"${process.execPath}" say.mjs -z "{input}" | findstr /v NOTHERE`, text);
        assert.ok(p.verbatim);
        const out = (await run(p)).out;
        assert.ok(!out.includes("LEAKED"), out);
        if (/^[ -~]*$/.test(text)) assert.equal(JSON.parse(out)[1], got[1], text);
        assert.ok(!fs.existsSync(mark), `ran: ${text}`);
      }
      assert.match(howToStart(at("hand.cmd"), ["x".repeat(9_000)]).why, /too long/);
    });
    await t("a program's path with a space, written without quotes, is still found", async () => {
      fs.mkdirSync(at("Ann Lee"));
      fs.writeFileSync(at("Ann Lee", "tool.cmd"), `@"${process.execPath}" "%~dp0..\\say.mjs" %*\r\n`);
      const s = startCommand(`${at("Ann Lee", "tool.cmd")} -z {input}`, "hello there");
      assert.deepEqual(JSON.parse((await run(s)).out), ["-z", "hello there"]);
      fs.copyFileSync(at("Ann Lee", "tool.cmd"), at("Ann Lee", "bash.cmd"));
      assert.match(startCommand(`${at("Ann Lee", "bash.cmd")} -c {input}`, "hello there").why, /a shell/);
    });
  }
  await t("a command without {input} runs as the owner wrote it; the words go to its input", () => {
    assert.deepEqual(startCommand("codex exec | tee log", "x"), { file: "codex exec | tee log", args: [], shell: true });
  });
  await t("a word for a shell can't end its quotes", () => {
    for (const text of texts) {
      const w = shellWord(text, "win32");
      assert.ok(/^"[^"%\r\n]*"$/.test(w) && !w.endsWith('\\"'), w);
    }
    assert.equal(shellWord("it's $HOME", "linux"), `'it'\\''s $HOME'`);
  });

  /* Every place that lets a shell start something: which, and why nothing in it is anyone's words. A new one fails here. */
  const KNOWN = {
    "lib/acpClient.ts": "the machine's own agent command (rule 39)",
    "lib/claudeSignIn.ts": "fixed words",
    "lib/codexSignIn.ts": "fixed words",
    "lib/health.ts": "fixed words",
    "lib/hermesConfig.ts": "fixed words",
    "lib/hermesWebapp.ts": "fixed words",
    "lib/machineSetup.ts": "fixed words and checked names",
    "lib/runners.ts": "Claude and Codex: the prompt goes in on stdin; an owner's own command without {input}",
    "lib/sessionActions.ts": "checked ids and quoted folders; the prompt goes in on stdin; the owner's own checks",
    "lib/system.ts": "fixed words",
    "lib/terminal.ts": "the owner's typed command (rule 85)",
    "lib/tester.ts": "fixed words, ids and a path; the prompt goes in on stdin",
    "app/api/agents/route.ts": "fixed words",
    "app/api/agents/run/route.ts": "an owner's own command without {input}",
    "app/api/claude/route.ts": "checked ids; the prompt goes in on stdin",
  };
  await t("no other place lets a shell start a program, and none puts a text between quotes for one", () => {
    const files = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
        if (e.isDirectory()) walk(`${d}/${e.name}`);
        else if (/\.tsx?$/.test(e.name)) files.push(`${d}/${e.name}`);
      }
    };
    for (const d of ["lib", "app"]) walk(d);
    const seen = [];
    for (const f of files) {
      const src = fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/[^\n]*/g, "$1");
      if (/\bfrom "(?:node:)?child_process"/.test(src) && /\bshell(?::(?!\s*false)|\s*[,}])/.test(src)) seen.push(f);
      if (f !== "lib/plainStart.ts") assert.ok(!/\{input\}"\s*,\s*JSON\.stringify|"--message", JSON\.stringify/.test(src), `${f}: a text between quotes for a shell`);
    }
    const unknown = seen.filter((f) => !KNOWN[f]);
    assert.deepEqual(unknown, [], `start it with howToStart / startCommand (lib/plainStart.ts), or say here why no text gets in: ${unknown.join(", ")}`);
    assert.ok(seen.length >= 8, `${seen.length} found`);
  });
} finally {
  for (let i = 0; i < 20; i++)
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
}
console.log(`\n${n} passed`);
