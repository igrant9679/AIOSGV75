/**
 * Rule 311: does this step only LOOK at something? Then a machine whose Bypass permissions stand on "reads" answers it by
 * itself (lib/permissionBypassRules.ts). Claude Code lets an unattended run read inside its own folder; every look outside
 * of it asks, and all the steps one machine's runs were refused in an evening were such looks.
 *
 * Strict on purpose: whatever isn't plainly a look is `false`, and waits for a person as it always did. A command counts
 * only when every part of it is on the list below, with nothing that writes, starts another program or fills in a value
 * the reader of this file can't see ($…, `…`, a file name with * or ?). Files that hold keys or sign-ins, and a search for one,
 * always ask; so does showing what is in all the files of a folder, unless plain kinds of files are named (`plainKinds`) or a
 * look at the folder finds nothing like a key in it (`whole` in placesOf). No imports; tested by scripts/test-only-reads.mjs.
 */

/** Names that keys, passwords and sign-ins go by. `/` for every slash. */
const SECRET = [
  /(?:^|[/\s=:'"])\.env(?:rc)?\b/i,
  /\.(?:ssh|gnupg|aws|azure|kube|docker|git-credentials|netrc|npmrc|pypirc|claude\.json|codex|hermes)\b/i,
  /credential|secret|passw|passphrase|private.?key|api.?key|access.?key|auth.?key|\btokens?\b|bearer|cookies?\b|keychain|keystore|wallet/i,
  /\.(?:pem|pfx|p12|key|kdbx|ppk|jks|asc|gpg)\b/i,
  /\bid_(?:rsa|dsa|ecdsa|ed25519)\b|\bauth\.json|\bpairing\.json|\blogin data\b|\bshadow\b|\benviron\b/i,
  /(?:^|[\s'"])\/(?:proc|dev|sys)\//i,
  // Daedalus's own: the models' keys, the web front's, the group's
  /\/data\/[\w.-]+\.json\b|\/cluster(?:\/|$)|\/hermes(?:\/|$)|\/openclaw(?:\/|$)/i,
  /\/appdata\/(?!local\/temp\/)/i,
];
/** a drive or a home folder as a whole */
const WHOLE = /^(?:\/|~\/?|[a-z]:\/?|\/[a-z]\/?|(?:[a-z]:|\/[a-z])?\/users(?:\/[^/]+)?\/?|\/home(?:\/[^/]+)?\/?)$/i;
/** a folder of another computer: opening one tells it who is signed in here */
const FAR = /(?:^|[\s'"=:,])(?:\\\\|\/\/)[^\s\\/]/;

const slashed = (s: string) => s.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
/** Does this path, or this search, touch something that is nobody else's to read? */
export function holdsKeys(text: string): boolean {
  // as it stands, and as a shell reads it, where a backslash hides nothing
  return [slashed(text), text.replace(/\\/g, "")].some((t) => SECRET.some((re) => re.test(t)));
}

/** `for c in a b; do … $c …; done` as what it does: each round written out. Plain names only; nothing else is touched. */
function writtenOut(command: string): string {
  return command.replace(/(^|[;\n&|]\s*)for\s+([A-Za-z_]\w*)\s+in((?:\s+[\w./:-]+){1,40})\s*[;\n]\s*do\s+((?:(?!\bfor\b|\bdone\b)[\s\S])*?)[;\n]\s*done(?=\s*(?:$|[;\n&|]))/g, (_m, before: string, name: string, list: string, body: string) =>
    before + list.trim().split(/\s+/).map((v) => body.replace(new RegExp(`\\$(?:\\{${name}\\}|${name}(?!\\w))`, "g"), () => v)).join("\n"),
  );
}

/** The words of a command, part by part; null when it holds anything this reader doesn't follow. */
export function partsOf(command: string): string[][] | null {
  // sending what it says nowhere is no writing
  const c = writtenOut(command.replace(/\r\n/g, "\n"))
    .replace(/(?:^|\s)(?:[12]|&)?>{1,2}\s*\/dev\/null(?=\s|$|[;&|])/g, " ")
    .replace(/\s2>&1(?=\s|$|[;&|])/g, " ");
  const parts: string[][] = [[]];
  let word: string | null = null;
  const endWord = () => {
    if (word !== null) parts[parts.length - 1].push(word);
    word = null;
  };
  const endPart = () => {
    endWord();
    if (parts[parts.length - 1].length) parts.push([]);
  };
  for (let i = 0; i < c.length; i++) {
    const ch = c[i];
    if (ch === "'") {
      const end = c.indexOf("'", i + 1);
      if (end < 0) return null;
      word = (word ?? "") + c.slice(i + 1, end);
      i = end;
    } else if (ch === '"') {
      const end = c.indexOf('"', i + 1);
      const inner = c.slice(i + 1, end);
      // "$?" is how the last one ended; anything else a shell fills in can't be read here
      if (end < 0 || /[`]|\$(?!\?)|\\$/.test(inner)) return null;
      word = (word ?? "") + inner;
      i = end;
    } else if (ch === "\\") {
      if (!/[\w.-]/.test(c[i + 1] ?? "")) return null; // it takes the meaning from a quote or a separator
      word = (word ?? "") + ch;
    } else if (ch === "\n" || ch === ";") endPart();
    else if (ch === "&" || ch === "|") {
      if (c[i + 1] === ch) i++;
      else if (ch === "&" || c[i + 1] === "&") return null; // …in the background
      endPart();
    } else if (/\s/.test(ch)) endWord();
    else if (ch === "#" && word === null) {
      while (i + 1 < c.length && c[i + 1] !== "\n") i++;
    } else if (/[$`<>(){}*?[\]!]/.test(ch)) return null;
    else word = (word ?? "") + ch;
  }
  endWord();
  const out = parts.filter((p) => p.length);
  return out.length ? out : null;
}

/** Programs that only show, with the options that would make them do more (a long option may be shortened). */
const LOOKS: Record<string, RegExp | null> = {
  cd: null,
  pwd: null,
  ls: null,
  dir: null,
  cat: null,
  head: null,
  tail: null,
  wc: null,
  nl: null,
  cut: null,
  tr: null,
  echo: null,
  stat: null,
  du: null,
  basename: null,
  dirname: null,
  realpath: null,
  diff: null,
  cmp: null,
  true: null,
  grep: null,
  egrep: null,
  fgrep: null,
  rg: /^--(?:pre|host)/,
  sort: /^-[a-zA-Z]*o|^--(?:o|co|f)/,
  find: /^-(?:exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/,
};
const GIT_LOOKS = new Set(["status", "log", "show", "diff", "merge-base", "rev-parse", "ls-files", "ls-tree", "cat-file", "blame", "rev-list", "describe", "shortlog", "name-rev", "for-each-ref", "show-ref", "count-objects"]);
const GIT_MORE = /^--(?:out|ext|textc|exe|open|upl|no-in|batch)|^-O/;
/** `git diff` compares any two files or folders on the disk when one of them lies outside the project */
const OUTSIDE = /^(?:[a-z]:|[\\/~])|(?:^|[\\/])\.\.(?:[\\/]|$)/i;
const BRANCH_LISTS = /^(?:-a|-r|-v|-vv|-l|-av|-avv|-rv|--all|--remotes|--list|--show-current|--merged|--no-merged|--contains|--no-contains|--sort=.+|--format=.+)$/;

/** the words after git's own options, and the folder `-C` names; null when an option does more than that */
function gitWords(words: string[]): { rest: string[]; at: string[] } | null {
  const at: string[] = [];
  let i = 0;
  while (words[i]?.startsWith("-")) {
    if (words[i] === "--no-pager") i++;
    else if (words[i] === "-C" && words[i + 1]) {
      at.push(words[i + 1]);
      i += 2;
    } else return null; // -c names a program of its own, --git-dir another project's settings
  }
  return { rest: words.slice(i), at };
}

function gitLooks(words: string[]): boolean {
  const g = gitWords(words);
  if (!g) return false;
  const [sub, ...rest] = g.rest;
  if (rest.some((w) => GIT_MORE.test(w))) return false;
  if (sub === "diff" && rest.some((w) => OUTSIDE.test(w))) return false;
  if (GIT_LOOKS.has(sub)) return true;
  // these make something when they are given a name alone
  if (sub === "branch") return rest.every((w) => !w.startsWith("-") || BRANCH_LISTS.test(w)) && (rest.every((w) => w.startsWith("-")) || rest.some((w) => /^(?:--(?:list|merged|no-merged|contains|no-contains)|-l)$/.test(w)));
  if (sub === "stash") return rest[0] === "list" || rest[0] === "show";
  if (sub === "worktree") return rest[0] === "list";
  if (sub === "tag") return rest[0] === "-l" || rest[0] === "--list";
  return false;
}

function partLooks([name, ...rest]: string[]): boolean {
  if (name !== "cd" && name !== "ls" && name !== "echo" && rest.some((w) => WHOLE.test(slashed(w)))) return false; // all of a drive or a home folder
  if (name === "git") return gitLooks(rest);
  // sed writes and starts programs from its script: only "show these lines"
  if (name === "sed") return rest[0] === "-n" && /^\d+(?:,\d+)?p(?:;\d+(?:,\d+)?p)*$/.test(rest[1] ?? "") && rest.slice(2).every((w) => !w.startsWith("-"));
  if (name === "uniq") return rest.filter((w) => !w.startsWith("-")).length <= 1; // its second name is a file it writes
  if (!Object.hasOwn(LOOKS, name)) return false;
  const more = LOOKS[name];
  return !more || !rest.some((w) => more.test(w));
}

/** Kinds of files that hold code or writing: a search through a folder may show the lines of these. */
const KIND = /^(?:[mc]?[jt]s|[jt]sx|pyi?|rb|php|java|kts?|go|rs|c|h|cc|cpp|hpp|cs|swift|scala|lua|sql|vue|svelte|astro|html?|s?css|sass|less|mdx?|rst)$/i;
const TYPE = /^(?:ts|typescript|js|py|python|ruby|php|java|kotlin|go|rust|c|cpp|cs|csharp|swift|scala|lua|sql|vue|svelte|html|css|sass|less|md|markdown)$/i;
/** Does a file pattern name such kinds only? "*.ts", "src/** /*.{ts,tsx}", and several of them side by side */
export function plainKinds(glob: string): boolean {
  const each = glob.trim().split(/[\s,]+(?![^{]*\})/);
  return each.every((g) => {
    const kinds = /\.(?:\{([\w,]+)\}|(\w+))$/.exec(g);
    return !g.startsWith("!") && !!kinds && (kinds[1] ?? kinds[2]).split(",").every((k) => KIND.test(k));
  });
}

/** What a search is told: its options with their values, and the words that are none. null = an option this reader doesn't know. */
const SEARCH = {
  grep: { alone: "EFGPivwxclLqsbHhnoZTaIrRUzy", withValue: "ABCDdefm", colour: false },
  rg: { alone: "FivwxclqsSnNoPHIuUz.pa0L", withValue: "ABCEMTdefgjmrt", colour: true },
};
const LONG_ALONE = /^(?:recursive|dereference-recursive|line-number|no-line-number|with-filename|no-filename|(?:no-)?ignore-case|smart-case|case-sensitive|word-regexp|line-regexp|invert-match|extended-regexp|fixed-strings|basic-regexp|perl-regexp|files-with-matches|files-without-match|count|count-matches|quiet|silent|no-messages|only-matching|text|byte-offset|null|(?:no-)?heading|column|hidden|no-ignore|follow|multiline|trim|files|stats|pretty)$/;
const LONG_VALUE = /^(?:regexp|file|max-count|(?:after-|before-)?context|include|exclude|exclude-dir|exclude-from|i?glob|type|type-not|max-depth|max-columns|sortr?|threads|replace|binary-files|directories|devices)$/;
function searchWords(name: string, words: string[]): { told: [string, string][]; plain: string[] } | null {
  const by = name === "rg" ? SEARCH.rg : SEARCH.grep;
  const told: [string, string][] = [];
  const plain: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === "--") {
      plain.push(...words.slice(i + 1));
      break;
    }
    if (!w.startsWith("-") || w === "-") plain.push(w);
    else if (w.startsWith("--")) {
      const [, long, value] = /^--([\w-]+)(?:=([\s\S]*))?$/.exec(w) ?? [];
      if (!long) return null;
      if (/^colou?r$/.test(long)) {
        if (value === undefined && by.colour) i++;
      } else if (LONG_ALONE.test(long) && value === undefined) told.push([long, ""]);
      else if (LONG_VALUE.test(long)) told.push([long, value ?? words[++i] ?? ""]);
      else return null;
    } else if (!/^-\d+$/.test(w)) {
      for (let j = 1; j < w.length; j++) {
        if (by.alone.includes(w[j])) told.push([w[j], ""]);
        else if (by.withValue.includes(w[j])) {
          told.push([w[j], w.slice(j + 1) || (words[++i] ?? "")]);
          break;
        } else return null;
      }
    }
  }
  return { told, plain };
}

/** The folders and files of which a search or a comparison shows what is in them: named one by one, or "" for the one it is in. */
function shown([name, ...rest]: string[]): string[] {
  if (name === "diff") return rest.filter((w) => !w.startsWith("-"));
  if (!/^(?:[ef]?grep|rg)$/.test(name)) return [];
  const all = rest.filter((w) => !w.startsWith("-"));
  const s = searchWords(name, rest);
  if (!s) return ["", ...all];
  const has = (...names: string[]) => s.told.some(([k]) => names.includes(k));
  if (name !== "rg" && !has("r", "R", "recursive", "dereference-recursive", "d", "directories")) return [];
  // only the names of files, or how often
  if (has("l", "c", "q", "files-with-matches", "files-without-match", "count", "count-matches", "quiet", "silent", "files") || (name !== "rg" && has("L"))) return [];
  const globs = s.told.filter(([k]) => (name === "rg" ? /^(?:g|i?glob)$/ : /^include$/).test(k)).map(([, v]) => v).filter((v) => !v.startsWith("!"));
  const types = name === "rg" ? s.told.filter(([k]) => k === "t" || k === "type").map(([, v]) => v) : [];
  if (globs.length + types.length && globs.every(plainKinds) && types.every((t) => TYPE.test(t))) return [];
  const where = has("e", "f", "regexp", "file") ? s.plain : s.plain.slice(1);
  return where.length ? where : [""];
}

/** PowerShell: one of these after another, no script blocks (partsOf refuses the braces). */
const PS_LOOKS = /^(?:get-content|gc|cat|type|get-childitem|gci|ls|dir|select-string|sls|test-path|resolve-path|get-item|get-location|pwd|set-location|cd|select-object|select|sort-object|measure-object|measure|format-table|ft|format-list|fl|out-string)$/i;
const PS_PLACES = /(?:^|[:,'"\s])(?:hk[a-z]{2}|env|cert|variable|function|alias|registry|wsman|microsoft\.[\w.]+):/i;
/** what PowerShell reads otherwise than partsOf does: its other quotes, and texts that start with @ */
const PS_QUOTES = /[\u2018-\u201f@]|--%/;

const PS_LISTS = /^(?:get-childitem|gci|ls|dir)$/i;
const PS_READS = /^(?:get-content|gc|cat|type|select-string|sls)$/i;
/** Does it show what is in many files at once, whichever they are? A * in a name, or one command's list read by the next. */
function psShowsAll(parts: string[][]): boolean {
  for (const [name, ...rest] of parts) {
    if (!PS_READS.test(name)) continue;
    const search = /^(?:select-string|sls)$/i.test(name);
    const says = rest.findIndex((w) => /^-patt/i.test(w)); // "-pat" could be -Path
    const pattern = !search ? -1 : says >= 0 ? says + 1 : rest[0]?.startsWith("-") ? -1 : 0;
    if (rest.some((w, i) => i !== pattern && /[*?[]/.test(w) && !plainKinds(w))) return true;
  }
  if (!parts.some(([name]) => PS_READS.test(name))) return false;
  return parts.some(([name, ...rest]) => PS_LISTS.test(name) && (rest.some((w) => /^-ex/i.test(w)) || !rest.some((w) => /[*?]/.test(w) && plainKinds(w))));
}

const isCd = (name: string) => /^(?:cd|set-location)$/i.test(name);
const joined = (dir: string, to: string) => (/^(?:[a-z]:|[\\/~])/i.test(to) || !dir ? to : `${dir}/${to}`);

/** Does the step only read, and nothing that holds a key? `input` is the tool's own, as Claude sent it. */
export function onlyReads(tool: string, input: Record<string, unknown>): boolean {
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  if (tool === "Read" || tool === "NotebookRead") {
    const f = s(input.file_path) || s(input.notebook_path);
    return Boolean(f) && !FAR.test(f) && !holdsKeys(f);
  }
  if (tool === "Grep" || tool === "Glob" || tool === "LS") {
    const where = s(input.path);
    if (tool !== "LS" && !s(input.pattern)) return false;
    if (tool === "Grep" && where && WHOLE.test(slashed(where))) return false;
    return ![where, tool === "Glob" ? s(input.pattern) : ""].some((x) => FAR.test(x)) && ![where, s(input.pattern), s(input.glob)].some((x) => x && holdsKeys(x));
  }
  if (tool !== "Bash" && tool !== "PowerShell") return false;
  if (input.run_in_background === true || input.dangerouslyDisableSandbox === true) return false;
  const command = s(input.command);
  if (!command.trim() || command.length > 4000 || holdsKeys(command) || FAR.test(command)) return false;
  const ps = tool === "PowerShell";
  if (ps && PS_QUOTES.test(command)) return false;
  const parts = partsOf(command);
  if (!parts) return false;
  // once more word by word, as the shell puts them together; and with the folder, because what a file is called says less than
  // where it lies: "cd …/data" and then "cat registry.json"
  let dir = "";
  for (const [name, ...rest] of parts) {
    if (isCd(name)) dir = joined(dir, rest[rest.length - 1] ?? "~");
    if (rest.some((w) => holdsKeys(w) || (dir && !w.startsWith("-") && holdsKeys(joined(dir, w))))) return false;
  }
  if (ps && psShowsAll(parts)) return false;
  if (ps) return parts.every(([name, ...rest]) => PS_LOOKS.test(name) && !rest.some((w) => PS_PLACES.test(w) || WHOLE.test(slashed(w))));
  return parts.every(partLooks);
}

/**
 * What a step names, as walks from the session's own folder: every word that may be a file, the folders its git commands
 * work in, and `whole`: what it shows the inside of, all of it when that is a folder. Git runs programs that a repository's settings name, and a link may lead to keys: whoever answers
 * looks at what stands there first (lib/onlyReads.ts).
 */
export function placesOf(tool: string, input: Record<string, unknown>): { files: string[][]; git: string[][]; whole: string[][] } {
  if (tool === "Grep") {
    const s = (v: unknown) => (typeof v === "string" ? v : "");
    const plain = (s(input.glob) || s(input.type)) && (!s(input.glob) || plainKinds(s(input.glob))) && (!s(input.type) || TYPE.test(s(input.type)));
    return { files: [], git: [], whole: input.output_mode === "content" && !plain ? [[s(input.path)]] : [] };
  }
  const parts = tool === "Bash" || tool === "PowerShell" ? partsOf(typeof input.command === "string" ? input.command : "") : null;
  const files: string[][] = [];
  const git: string[][] = [];
  const whole: string[][] = [];
  let dir: string[] = [];
  for (const [name, ...rest] of parts ?? []) {
    files.push(...rest.filter((w) => !w.startsWith("-")).map((w) => [...dir, w]));
    if (tool === "Bash") whole.push(...shown([name, ...rest]).map((w) => [...dir, w]));
    if (isCd(name)) dir = [...dir, rest[rest.length - 1] ?? "~"];
    else if (name === "git") git.push([...dir, ...(gitWords(rest)?.at ?? [])]);
  }
  const once = (l: string[][]) => [...new Map(l.map((x) => [x.join("\n"), x])).values()];
  return { files: once(files), git: once(git), whole: once(whole) };
}
