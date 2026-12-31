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
  const js = /"%_prog%"[ \t]+((?:-[\w-]+(?:=[\w./-]+)?[ \t]+)*)"%(?:~dp0|dp0%)\\?([^"%\r\n]+)"[ \t]+%\*/.exec(text) ?? /"%~dp0\\node\.exe"[ \t]+()"%~dp0\\([^"%\r\n]+)"[ \t]+%\*/.exec(text);
  if (js) return { node: true, flags: js[1].trim() ? js[1].trim().split(/[ \t]+/) : [], target: js[2] };
  const exe = /^@?"%(?:~dp0|dp0%)\\?([^"%\r\n]+\.exe)"[ \t]+%\*/im.exec(text);
  return exe ? { node: false, flags: [], target: exe[1] } : null;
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
  if (words?.length && !words[0].includes("{input}")) {
    // a program's path with a space in it, written without quotes (C:\Users\Ann Lee\…\hermes.exe)
    let n = 1;
    if (platform === "win32" && /[\\/]/.test(words[0])) while (n < words.length && !whereIs(words.slice(0, n).join(" "), env, cwd) && !words[n].includes("{input}")) n++;
    const whole = words.slice(0, n).join(" ");
    const use = platform === "win32" && n > 1 && whereIs(whole, env, cwd) ? n : 1;
    return howToStart(words.slice(0, use).join(" "), words.slice(use).map((w) => w.split("{input}").join(input)), at);
  }
  const line = template.replace(/"\{input\}"|'\{input\}'/g, "{input}").split("{input}").join(shellWord(input, platform));
  if (platform !== "win32") return { file: "/bin/sh", args: ["-c", line] };
  if (line.length > MOST_CMD) return tooLong(line.length, MOST_CMD);
  return { file: fromEnv(env, "ComSpec") || "cmd.exe", args: ["/d", "/s", "/c", `"${line}"`], verbatim: true };
}
