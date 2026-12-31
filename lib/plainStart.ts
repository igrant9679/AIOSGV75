import fs from "fs";
import path from "path";
import { exeExists } from "./exeExists";
import { findOnPath } from "./onPath";

/**
 * How to start a program that is given WORDS SOMEONE WROTE: a message, a goal, an alert with an email's subject in it (rule 314).
 * Such words must never be part of a command line that a shell reads. Two agents and the Telegram stand-in put them between
 * quotes and let cmd.exe start the program, but cmd.exe doesn't know \" for a quote sign: after one `"` in the text, an `&` in it
 * began a command of its own, which ran, even where the program itself isn't installed. So the program is started directly and
 * gets each argument exactly as it is. npm's launchers (.cmd) are read for the program behind them. Where a shell can't be
 * avoided (a batch file someone wrote, a command with | or &), the words lose the few signs that could end their quotes.
 */
export interface Start {
  file: string;
  args: string[];
  /** args are the finished command line: hand them over untouched (Node's windowsVerbatimArguments) */
  verbatim?: boolean;
  /** `file` is the owner's own command line, with nobody else's words in it */
  shell?: boolean;
}
export type NoStart = { why: string };
interface Where {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  platform?: NodeJS.Platform;
}

/** Windows takes 32,767 characters for a whole command line, and cmd.exe 8,191. */
const MOST = 32_000;
const MOST_CMD = 8_000;

const fromEnv = (env: NodeJS.ProcessEnv, name: string) => {
  const k = Object.keys(env).find((x) => x.toUpperCase() === name.toUpperCase());
  return k ? env[k] : undefined;
};

/** Between quotes, and nothing in it that ends them, names a variable or ends the line, however often a shell reads it again. */
export function shellWord(text: string, platform: NodeJS.Platform = process.platform): string {
  const t = text.replace(/\0/g, "");
  if (platform !== "win32") return `'${t.replace(/'/g, "'\\''")}'`;
  return `"${t.replace(/[\r\n]+/g, " ").replace(/"/g, "'").replace(/%/g, "\uFF05").replace(/\\+$/, "")}"`;
}

/**
 * The words of the owner's own command ("C:\…\hermes.exe" -z {input}), with %NAME% filled in; null when it needs a shell
 * (| & < > ^, or a sign only a shell understands).
 */
export function commandWords(line: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string[] | null {
  const win = platform === "win32";
  const out: string[] = [];
  let word = "";
  let open = "";
  let any = false;
  const text = win ? line.replace(/%([A-Za-z_][\w()]*)%/g, (all, n: string) => fromEnv(env, n) ?? all) : line;
  for (const c of text.trim()) {
    if (open) {
      if (c === open) open = "";
      else if (!win && open === '"' && /[$`\\]/.test(c)) return null;
      else word += c;
    } else if (c === '"' || (!win && c === "'")) {
      open = c;
      any = true;
    } else if (c === " " || c === "\t") {
      if (word || any) out.push(word);
      word = "";
      any = false;
    } else if (/[&|<>\r\n]/.test(c) || (win ? c === "^" : /[$`\\;*?~#()]/.test(c))) return null;
    else word += c;
  }
  if (open) return null;
  if (word || any) out.push(word);
  return out;
}

/** npm's launcher for Windows runs `node <script> %*`, or a program of its own: which one? null = not a launcher of npm's. */
export function behindLauncher(text: string): { node: boolean; flags: string[]; target: string } | null {
  // someone's own file may look like one and set more before it starts: only npm's own words count, and only a program npm put there
  const progs = [...text.matchAll(/\bSET\s+"?_prog=([^"\r\n]*)/gi)].map((m) => m[1].trim());
  const npms = progs.length > 0 && progs.every((p) => /^(?:node|%(?:~dp0|dp0%)\\?node\.exe)$/i.test(p));
  const js = (npms ? /"%_prog%"[ \t]+((?:-[\w-]+(?:=[\w./-]+)?[ \t]+)*)"%(?:~dp0|dp0%)\\?([^"%\r\n]+)"[ \t]+%\*/.exec(text) : null) ?? /"%~dp0\\node\.exe"[ \t]+()"%~dp0\\([^"%\r\n]+)"[ \t]+%\*/.exec(text);
  if (js) return { node: true, flags: js[1].trim() ? js[1].trim().split(/[ \t]+/) : [], target: js[2] };
  const exe = /^@?"%(?:~dp0|dp0%)\\?([^"%\r\n]+\.exe)"[ \t]+%\*/im.exec(text);
  return exe && /(?:^|[\\/])node_modules[\\/]/i.test(exe[1]) ? { node: false, flags: [], target: exe[1] } : null;
}

const nameOf = (program: string) => program.replace(/^.*[\\/]/, "").replace(/\.(?:exe|cmd|bat|com)$/i, "").toLowerCase();
const asCode = (to: string): NoStart => ({ why: `This agent's command gives your text to ${to} as a program to run, so a part of it could run as a command. In the agent's settings, name the program itself instead, for example "C:\\…\\hermes.exe" -z {input}.` });
const SHELLS: Record<string, string> = { powershell: "PowerShell", pwsh: "PowerShell", bash: "a shell", sh: "a shell", zsh: "a shell", dash: "a shell", fish: "a shell", wsl: "a shell", ssh: "a shell on another computer" };
/** programs with a switch after which comes code: which one, and what they are called */
const CODE: [RegExp, RegExp, string][] = [
  [/^(?:bash|sh|zsh|dash|fish)$/, /^-[a-z]*c[a-z]*$/, "a shell"],
  [/^(?:python[\d.]*|pythonw|py)$/, /^-[a-zA-Z]*c$/, "Python"],
  [/^(?:node|bun|deno)$/, /^(?:-[a-z]*[ep][a-z]*|--eval|--print|eval)$/, "Node"],
  [/^(?:perl|ruby|php)$/, /^-[a-zA-Z]*[er]$/i, "a script"],
];
/**
 * A program that reads one of its words as code: the text must not be in that one. As a word of its own behind the code
 * (`bash -c '…"$1"' _ {input}`, `powershell -File x.ps1 {input}`) it stays a word.
 */
export function readsAsCode(words: string[]): NoStart | null {
  const at = words.findIndex((w, i) => i > 0 && w.includes("{input}"));
  if (at < 0) return null;
  const name = nameOf(words[0]);
  const ahead = words.slice(1, at);
  if (name === "powershell" || name === "pwsh") {
    // the first of the two decides: what follows -File are plain words, what follows -Command (or nothing) is code
    const how = ahead.find((w) => /^[-/](?:f|fi|fil|file|c|co|com|comm|comma|comman|command|e|ec|en|enc|encodedcommand|cwa|commandwithargs)$/i.test(w));
    return how && /^[-/]f/i.test(how) && ahead.at(-1) !== how ? null : asCode("PowerShell");
  }
  if (name === "wsl") return ahead.some((w) => w === "-e" || w === "--exec") ? null : asCode(SHELLS.wsl);
  if (name === "ssh") return asCode(SHELLS.ssh);
  const code = CODE.find(([who]) => who.test(name));
  if (!code) return null;
  const flag = words.findIndex((w, i) => i > 0 && code[1].test(w));
  return flag > 0 && (flag + 1 === at || words[flag].includes("{input}")) ? asCode(code[2]) : null;
}

/** Where a program is: its own path, or found by name; also npm's folder, which a server started before the install doesn't know. */
function whereIs(program: string, env: NodeJS.ProcessEnv, cwd: string): string {
  if (/[\\/]/.test(program)) {
    const p = path.resolve(cwd, program.trim().replace(/^"(.*)"$/, "$1"));
    if (path.extname(p) && exeExists(p)) return p;
    return [".com", ".exe", ".bat", ".cmd"].map((e) => p + e).find(exeExists) ?? "";
  }
  const found = findOnPath(program, env, "win32")[0];
  if (found) return found;
  const npm = path.join(fromEnv(env, "APPDATA") ?? "", "npm", `${program}.cmd`);
  return /^[\w.-]+$/.test(program) && path.isAbsolute(npm) && exeExists(npm) ? npm : "";
}

const tooLong = (n: number, most: number): NoStart => ({ why: `That is too long to hand over: ${n.toLocaleString("en-US")} characters, and Windows takes about ${most.toLocaleString("en-US")}.` });

/** Start this program with these arguments, each arriving exactly as it is here. */
export function howToStart(program: string, given: string[], at: Where = {}): Start | NoStart {
  const { env = process.env, cwd = process.cwd(), platform = process.platform } = at;
  const args = given.map((a) => a.replace(/\0/g, ""));
  if (platform !== "win32") return { file: program, args };
  const file = whereIs(program, env, cwd);
  if (!file) return { why: `${path.basename(program)} isn't installed on this computer, or isn't where it was.` };
  const long = args.reduce((n, a) => n + a.length + (a.match(/["\\]/g)?.length ?? 0) + 3, file.length);
  if (long > MOST) return tooLong(long, MOST);
  const kind = path.extname(file).toLowerCase();
  if (kind === ".exe" || kind === ".com") return { file, args };
  let text = "";
  try {
    if (kind === ".cmd" || kind === ".bat") text = fs.readFileSync(file, "utf8").slice(0, 20_000);
  } catch {
    /* can't be read: the careful way below */
  }
  const real = text ? behindLauncher(text) : null;
  if (real) {
    const dir = path.dirname(file);
    const target = path.join(dir, real.target);
    if (exeExists(target)) {
      if (!real.node) return { file: target, args };
      const own = path.join(dir, "node.exe");
      const node = exeExists(own) ? own : findOnPath("node", env, "win32").find((p) => /\.exe$/i.test(p)) ?? process.execPath;
      return { file: node, args: [...real.flags, target, ...args] };
    }
  }
  const line = [file, ...args].map((a) => (/^[\w.,:/\\=@+-]+$/.test(a) ? a : shellWord(a, platform))).join(" ");
  if (line.length > MOST_CMD) return tooLong(line.length, MOST_CMD);
  return { file: fromEnv(env, "ComSpec") || "cmd.exe", args: ["/d", "/s", "/c", `"${line}"`], verbatim: true };
}

/**
 * Start an agent's own command with what was said to it. Without {input} in it the words go to the program's input, and the
 * command runs as the owner wrote it. With it, each word of the command is an argument, and {input} becomes the message whole.
 */
export function startCommand(template: string, input: string, at: Where = {}): Start | NoStart {
  const { env = process.env, cwd = process.cwd(), platform = process.platform } = at;
  if (!template.includes("{input}")) return { file: template, args: [], shell: true };
  const words = commandWords(template, env, platform);
  if (words?.[0]?.includes("{input}")) return asCode("the command line"); // the text would be the program's name
  if (words?.length) {
    // `cmd /c tool -z {input}`: cmd.exe would read the text again, and it isn't needed
    if (platform === "win32" && nameOf(words[0]) === "cmd") {
      const c = words.findIndex((w, i) => i > 0 && /^\/[ck]$/i.test(w));
      if (c < 0 || c + 1 >= words.length) return asCode("the command line");
      const inner = words.slice(c + 1);
      return startCommand(inner.length === 1 ? inner[0] : inner.map((w) => (/[\s"&|<>^]/.test(w) || !w ? `"${w}"` : w)).join(" "), input, at);
    }
    // a program's path with a space in it, written without quotes (C:\Users\Ann Lee\…\hermes.exe)
    let n = 1;
    if (platform === "win32" && /[\\/]/.test(words[0])) while (n < words.length && !whereIs(words.slice(0, n).join(" "), env, cwd) && !words[n].includes("{input}")) n++;
    const whole = words.slice(0, n).join(" ");
    const use = platform === "win32" && n > 1 && whereIs(whole, env, cwd) ? n : 1;
    const code = readsAsCode([words.slice(0, use).join(" "), ...words.slice(use)]);
    if (code) return code;
    return howToStart(words.slice(0, use).join(" "), words.slice(use).map((w) => w.split("{input}").join(input)), at);
  }
  const bare = template.replace(/"\{input\}"|'\{input\}'/g, "{input}");
  // inside longer quotes the text's own quotes would end them; and another shell in the line would read the text by its own rules
  const open = bare.split("{input}").slice(0, -1).some((_, i, all) => (all.slice(0, i + 1).join("").match(platform === "win32" ? /"/g : /["']/g)?.length ?? 0) % 2 === 1);
  const nested = Object.keys(SHELLS).find((n) => new RegExp(`(?:^|[\\s&|("'\\\\/])${n}(?:\\.exe)?["']?\\s`, "i").test(bare));
  if (open || nested) return asCode(nested ? SHELLS[nested] : "the command line");
  if (/(?:^|[\s&|("'\\/])(?:python[\d.]*|py|node|bun|perl|ruby|php)(?:\.exe)?["']?\s+(?:-\S+\s+)*(?:-[a-zA-Z]*[cepr]|--eval|--print)\s+\{input\}/i.test(bare)) return asCode("a script");
  const line = bare.split("{input}").join(shellWord(input, platform));
  if (platform !== "win32") return { file: "/bin/sh", args: ["-c", line] };
  if (line.length > MOST_CMD) return tooLong(line.length, MOST_CMD);
  return { file: fromEnv(env, "ComSpec") || "cmd.exe", args: ["/d", "/s", "/c", `"${line}"`], verbatim: true };
}
