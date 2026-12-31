/**
 * Rule 311: does this step only LOOK at something? Then a machine whose Bypass permissions stand on "reads" answers it by
 * itself (lib/permissionBypassRules.ts). Claude Code lets an unattended run read inside its own folder; every look outside
 * of it asks, and all the steps one machine's runs were refused in an evening were such looks.
 *
 * The other way round from a list of what is dangerous: a command is allowed only when ALL of it is understood here. Its
 * characters, how a shell splits it into words, each program, each option of that program and the value of each option have
 * to be on a list; one thing that isn't, and it waits for a person as it always did. Two readings of the same text (this
 * one's and the shell's) are what tricks are made of, so nothing is ever cut out of the text or put into it: no loops, no $…,
 * no backslashes, no file names with * outside quotes, no comments.
 *
 * `plan` answers with what has to be true of the disk for it to stay a look (which folders, files and projects it touches);
 * lib/onlyReads.ts looks there. PowerShell always asks. No imports; tested by scripts/test-only-reads.mjs.
 */

/** What a step touches, in the order it does: judged by lib/onlyReads.ts from the folder it stands in. */
export type Need =
  /** it goes there: an ordinary folder that exists */
  | { cd: string }
  /** its names, sizes or dates are shown; `deep`: of all that lies below it; `searched`: which files say something, and how often */
  | { names: string; deep: boolean; searched?: boolean }
  /** what is in it is shown: a file; `below`: or a folder with all that lies in it; `code`: there only files of plain kinds */
  | { shows: string; below: boolean; code: boolean }
  /** git runs there (after -C, one for each) */
  | { project: string[] }
  /** git shows an older state of this file of the project: it is no folder now */
  | { older: string }
  /** these are commits: `git show` prints a file's content for the number of a file, whatever else it is told */
  | { commits: string[] };

// ---- names --------------------------------------------------------------------------------------------------------

/** kinds of files that hold code */
const CODE = /^(?:[mc]?[jt]s|[jt]sx|pyi?|ipynb|rb|java|kts?|go|rs|c|h|cc|cpp|hpp|cs|swift|scala|lua|vue|svelte|astro|html?|s?css|sass|less|sh|ps1|cmd|bat|prisma|graphql|gql|proto)$/;
/** …and writing */
const WRITING = /^(?:mdx?|rst|txt|pdf|docx|pptx)$/;
const PICTURES = /^(?:png|jpe?g|gif|webp|svg|ico|bmp|avif)$/;
/** files with nothing to read in them: they don't stand in the way of a search through their folder */
const DULL = /^(?:woff2?|ttf|otf|eot|mp[34]|wav|ogg|webm|mov|wasm)$/;
/** files known by their whole name */
const KNOWN = /^(?:package(?:-lock)?\.json|tsconfig(?:\.[a-z]+)?\.json|components\.json|pnpm-lock\.yaml|yarn\.lock|cargo\.(?:toml|lock)|go\.(?:mod|sum)|pyproject\.toml|poetry\.lock|requirements(?:-[a-z]+)?\.txt|gemfile(?:\.lock)?|makefile|dockerfile|readme|license|licence|changelog|contributing|authors|notice|codeowners|procfile|\.gitignore|\.gitattributes|\.editorconfig|\.prettierignore|\.eslintignore|\.dockerignore|\.nvmrc|\.node-version|\.python-version|\.tool-versions)$/;
/** folders whose name starts with a dot and that hold nothing of a person's */
const DOT_FOLDERS = /^(?:\.github|\.husky|\.storybook|\.changeset|\.well-known)$/;

/** "accessToken" and "ACCESS-token" as access_token: so that a word is found between any two others */
const words = (s: string) => s.replace(/([a-z\d])([A-Z])/g, "$1_$2").toLowerCase();
/** what keys, passwords and sign-ins go by, anywhere in a name */
const KEYS =
  /secret|credential|passw|passphrase|pgpass|htpasswd|netrc|npmrc|pypirc|(?:private|api|access|auth|signing|service|deploy|master|encryption)[^a-z\d]?keys?(?![a-z])|service[^a-z\d]?account|(?:^|[^a-z])(?:tokens?|cookies?|jwt|oauth|bearer|wallet|vault|keys?|pwd|creds?|logins?)(?![a-z])|key(?:chain|store|ring|tab)|authorized_keys|known_hosts|tfstate|tfvars|\.vars|wp[_-]config|(?:^|[^a-z])id_(?:rsa|dsa|ecdsa|ed25519)|(?:^|[^a-z])env(?:rc|s)?(?![a-z])|firebase[^a-z]?admin|google[^a-z]?services|connection[^a-z]?strings?|(?:web|app|local|application|database|hosts)[._-](?:config|settings)|appsettings|(?:^|[^a-z])(?:auth|pairing)\.json/;
const KEY_KINDS = /\.(?:pem|pfx|p12|p8|key|keys|kdbx?|ppk|jks|asc|gpg|crt|cer|der|ovpn|rdp|agekey|jwks?|keytab|mobileprovision|sqlite3?|db|dump|bak|log|har)(?![a-z])/;
/** a code file is called after what it is about ("PasswordForm.tsx"); these hold the thing itself */
const KEY_CODE = /^(?:\.?env(?:[._-][a-z]+)*|[a-z_-]*(?:secrets?|credentials?|api[_-]?keys?)|keys?|passwords?|(?:access|auth|api|bearer)[_-]?tokens?|wp-config[\w-]*|local[._-]?(?:settings|config)|config[._-](?:local|prod(?:uction)?|private))\.[a-z]+$/;
/** folders that hold sign-ins, other programs' data or the system's own */
const KEPT_FOLDERS = /^(?:appdata|programdata|system32|cluster|hermes|openclaw|\$recycle\.bin|system volume information|\.?(?:secrets?|credentials?|keys?|passwords?|tokens?|envs?|vault|certs?|wallets?|private|ssh|aws|azure|gnupg|kube|docker))$/;
const SYSTEM = /^(?:\/(?:proc|dev|sys|etc|root|var|private|run|boot)|(?:[a-z]:|\/[a-z])?\/windows)(?:\/|$)/i;
/** names Windows keeps for devices, whatever stands behind them */
const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)(?:\.|$)/;

const slashed = (p: string) => p.replace(/\\/g, "/");
const segments = (p: string) => slashed(p).split("/").filter((s) => s && s !== "." && !/^[a-zA-Z]:$/.test(s));
const kindOf = (name: string) => (/\.([a-z\d]+)$/.exec(name.toLowerCase()) ?? [])[1] ?? "";
/** %LOCALAPPDATA%\Temp is where runs put their own things, and these are what Claude Code itself reads to them: notes and instructions */
const TEMP = /^(?:(?:[a-z]:|\/[a-z])?\/users\/[^/]+\/|~\/)(?:appdata\/local\/temp|\.claude\/(?:projects\/[^/]+\/memory|skills|agents|commands))(?=\/|$)/i;

/** Windows opens "x." and "x " as x */
const asOpened = (s: string) => s.replace(/[. ]+$/, "");
/** Does a folder on this path say that it holds keys, or is it a program's or the system's own? */
export function keptFolder(path: string): boolean {
  const p = slashed(path);
  return SYSTEM.test(p) || segments(p.replace(TEMP, "")).some((s) => DEVICE.test(s.toLowerCase()) || KEPT_FOLDERS.test(asOpened(s.toLowerCase())));
}
/** Does the name of this file, or of a folder on the way to it, say that it holds keys or belongs to nobody else? */
export function keyName(path: string): boolean {
  const all = segments(slashed(path).replace(TEMP, ""));
  const name = asOpened(all.pop() ?? "");
  const [w, plain] = [words(name), name.toLowerCase()];
  if (keptFolder(path) || KEY_KINDS.test(plain)) return true;
  if (/\.d\.[mc]?ts$/.test(plain)) return false; // only what things are called
  // a code file and its folders are called after what they are about: "app/forgot-password/PasswordForm.tsx"
  if (CODE.test(kindOf(plain))) return KEY_CODE.test(w) || KEY_CODE.test(plain);
  return KEYS.test(w) || all.some((s) => KEYS.test(words(s)));
}
/** a name that starts with a dot and isn't known: settings of some program, which may hold a sign-in */
export function hiddenName(path: string): boolean {
  const all = segments(slashed(path).replace(TEMP, ""));
  return all.some((s, i) => s.startsWith(".") && !/^\.\.?$/.test(s) && !DOT_FOLDERS.test(s.toLowerCase()) && !(i === all.length - 1 && KNOWN.test(s.toLowerCase())));
}
/** Is this a file whose content anyone who works here may read: code, writing, a picture, or one known by its name? */
export function plainFile(path: string): boolean {
  const name = segments(path).pop()?.toLowerCase() ?? "";
  const kind = kindOf(name);
  return !keyName(path) && !hiddenName(path) && (KNOWN.test(name) || CODE.test(kind) || WRITING.test(kind) || PICTURES.test(kind));
}
/** May a search through a folder come past this file? `code`: it reads only plain kinds; else it reads whatever is there. */
export function passable(path: string, code: boolean): boolean {
  const kind = kindOf(path);
  if (code) return !(CODE.test(kind) || kind === "md" || kind === "mdx" || kind === "rst") || !keyName(path);
  return plainFile(path) || (DULL.test(kind) && !keyName(path));
}

/** A search for a key is no plain look, whatever it finds. */
export function seeksKeys(text: string): boolean {
  const bare = words(text).replace(/[^a-z\d]+/g, "");
  return /secret|credential|passw|passphrase|token|bearer|apikey|accesskey|authkey|privatekey|clientkey|beginrsa|beginopenssh|akia|ghp|githubpat|mce|skant|skproj|xox[bap]/.test(bare) || /(?:^|[^a-z])(?:pwd|jwt|sk-|env)(?![a-z])/.test(words(text));
}

/** Does a file pattern look for keys? Its stars stand for something or for nothing: ".env*" finds both. */
const seeksKeyFiles = (glob: string) => ["x", ""].some((star) => keyName(glob.replace(/[*?]+/g, star)));
/** Does a file pattern name plain kinds only? "*.ts", "src/** /*.{ts,tsx}" */
export function plainKinds(glob: string): boolean {
  const m = /^[\w./*-]*\.(?:\{([a-z\d]+(?:,[a-z\d]+)*)\}|([a-z\d]+))$/.exec(glob);
  return !!m && (m[1] ?? m[2]).split(",").every((k) => CODE.test(k) || k === "md" || k === "mdx" || k === "rst");
}
const TYPES = /^(?:ts|typescript|js|py|python|ruby|kotlin|go|rust|cpp|cs|csharp|swift|scala|lua|vue|svelte|html|css|sass|less|md|markdown)$/;

/** A path this reader follows: no other computer's (opening one tells it who is signed in here), nothing after a second colon (Windows'
 *  hidden streams), no "a/../b", which leads elsewhere when a is a link. */
export function pathOk(p: string): boolean {
  const s = slashed(p);
  if (!s || s.length > 400 || /\/\//.test(s) || /[*?<>|"\u0000-\u001f]/.test(s) || /^~(?!\/|$)/.test(s)) return false;
  if (/:/.test(s.replace(/^[a-zA-Z]:(?=\/)/, ""))) return false;
  return !/(?:^|\/)(?!\.\.?(?:\/|$))[^/]+\/(?:.*\/)?\.\.(?:\/|$)/.test(s);
}

// ---- words --------------------------------------------------------------------------------------------------------

type Before = "" | ";" | "&&" | "||" | "|";
interface Part {
  words: string[];
  before: Before;
}
/** anything but letters of any language, digits, and what is printed on a keyboard: a shell and this reader may disagree about it.
 *  One sign at a time: "^(?:a|b)*$" with a letter in both halves took for ever over a long command with one "✗" in it. */
const ODD = /[^\t\n\x20-\x7e\p{L}\p{N}]/u;
const BARE = /[\p{L}\p{N}_./:,=+@%^~-]/u;
const NOWHERE = /^(?:(?:[12]|&)?>{1,2} ?\/dev\/null|2>&1)(?=[ \t\n;|&]|$)/;

/** The words of a command, part by part, as bash reads them; null when it holds anything this reader doesn't follow. */
export function partsOf(command: string): Part[] | null {
  const c = command.replace(/\r\n/g, "\n");
  if (ODD.test(c)) return null;
  const parts: Part[] = [];
  let now: Part = { words: [], before: "" };
  let word: string | null = null;
  const endWord = () => {
    if (word !== null) now.words.push(word);
    word = null;
  };
  const endPart = (next: Before): boolean => {
    endWord();
    if (!now.words.length) return false; // "a && ; b", "| a"
    parts.push(now);
    now = { words: [], before: next };
    return true;
  };
  for (let i = 0; i < c.length; i++) {
    const ch = c[i];
    if (word === null) {
      const gone = NOWHERE.exec(c.slice(i));
      if (gone) {
        if (!now.words.length) return null; // before the program's name
        i += gone[0].length - 1;
        continue;
      }
      // find's brackets, each a word of its own
      const bracket = /^\\([()])(?=[ \t\n]|$)/.exec(c.slice(i));
      if (bracket) {
        now.words.push(bracket[1]);
        i += 1;
        continue;
      }
    }
    if (ch === "'" || ch === '"') {
      const end = c.indexOf(ch, i + 1);
      if (end < 0) return null;
      let inner = c.slice(i + 1, end);
      if (inner.includes("\n")) return null;
      if (ch === '"') {
        inner = inner.replace(/\$\?/g, "0"); // how the last one ended: a number
        if (/[$`!]|\\(?:["\\]|$)/.test(inner)) return null;
      }
      // a ~ in quotes is a letter like any other, and here it would read as the home folder
      if (word === null && inner.startsWith("~")) return null;
      word = (word ?? "") + inner;
      i = end;
    } else if (ch === "\n" || ch === ";") {
      endWord();
      if (ch === "\n" && !now.words.length) continue; // an empty line, also after "&&"
      if (!endPart(";")) return null;
    } else if (ch === "&" || ch === "|") {
      const two = c[i + 1] === ch;
      if (!two && (ch === "&" || c[i + 1] === "&")) return null; // in the background, or |&
      if (two) i++;
      if (!endPart(two ? (ch === "&" ? "&&" : "||") : "|")) return null;
    } else if (ch === " " || ch === "\t") endWord();
    else if (ch === "~") {
      // the home folder at the start of a word; HEAD~2 inside one
      if (word === null ? !/[/ \t\n;|&]/.test(c[i + 1] ?? " ") : !/[\p{L}\p{N}~^]$/u.test(word)) return null;
      word = (word ?? "") + ch;
    } else if (BARE.test(ch)) word = (word ?? "") + ch;
    else return null;
  }
  endWord();
  if (now.words.length) parts.push(now);
  else if (now.before !== "" && now.before !== ";") return null;
  return parts.length ? parts : null;
}

// ---- options -----------------------------------------------------------------------------------------------------

const NUM = /^[+-]?\d{1,9}$/;
const ANY = /^[\s\S]*$/;
const WHEN = /^(?:auto|never|always)$/;
interface Options {
  /** short options that stand alone, and those that take a value */
  flags?: string;
  values?: Record<string, RegExp>;
  /** long ones: null = alone, a RegExp = with a value */
  long?: Record<string, RegExp | null>;
  /** long ones whose value may be left out ("--color") */
  maybe?: Record<string, RegExp>;
  /** "-5" */
  count?: boolean;
}
interface Told {
  opts: [string, string][];
  plain: string[];
}
/** A program's words by its own list of options, each spelled out whole; null when one isn't on it or its value isn't what it should be. */
function told(ws: string[], o: Options): Told | null {
  const opts: [string, string][] = [];
  const plain: string[] = [];
  const own = <T,>(r: Record<string, T> | undefined, k: string): T | undefined => (r && Object.hasOwn(r, k) ? r[k] : undefined);
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i];
    if (w === "--") {
      plain.push(...ws.slice(i + 1));
      break;
    }
    if (!w.startsWith("-")) plain.push(w);
    else if (w.startsWith("--")) {
      const m = /^--([a-z][a-z-]*)(?:=([\s\S]*))?$/.exec(w);
      if (!m) return null;
      const [, name, value] = m;
      const maybe = own(o.maybe, name);
      const rule = own(o.long, name);
      if (maybe) {
        if (value !== undefined && !maybe.test(value)) return null;
        opts.push([name, value ?? ""]);
      } else if (rule === null) {
        if (value !== undefined) return null;
        opts.push([name, ""]);
      } else if (rule) {
        const v = value ?? ws[++i];
        if (v === undefined || !rule.test(v)) return null;
        opts.push([name, v]);
      } else return null;
    } else if (o.count && /^-\d{1,9}$/.test(w)) opts.push(["count", w.slice(1)]);
    else {
      if (w === "-") return null;
      for (let j = 1; j < w.length; j++) {
        const rule = own(o.values, w[j]);
        if (rule) {
          const v = w.slice(j + 1) || ws[++i];
          if (v === undefined || !rule.test(v)) return null;
          opts.push([w[j], v]);
          break;
        }
        if (!(o.flags ?? "").includes(w[j])) return null;
        opts.push([w[j], ""]);
      }
    }
  }
  return { opts, plain };
}
const has = (t: Told, ...names: string[]) => t.opts.some(([k]) => names.includes(k));
const valuesOf = (t: Told, ...names: string[]) => t.opts.filter(([k]) => names.includes(k)).map(([, v]) => v);

// ---- programs ----------------------------------------------------------------------------------------------------

const file = (p: string): Need => ({ shows: p, below: false, code: false });
/** each word a file whose content is shown; none: what comes through the pipe */
const files = (o: Options, most = 50) => (ws: string[], piped: boolean): Need[] | null => {
  const t = told(ws, o);
  if (!t || t.plain.length > most || !t.plain.every(pathOk) || (!t.plain.length && !piped)) return null;
  return t.plain.map(file);
};
/** words that are no files */
const text = (o: Options, ok: RegExp = ANY, most = 200) => (ws: string[]): Need[] | null => {
  const t = told(ws, o);
  return t && t.plain.length <= most && t.plain.every((w) => ok.test(w)) ? [] : null;
};

const GREP: Options = {
  flags: "EFGPivwxcLlqsbHhnoZzaIrTy",
  values: { e: ANY, m: NUM, A: NUM, B: NUM, C: NUM },
  long: {
    "extended-regexp": null, "fixed-strings": null, "basic-regexp": null, "perl-regexp": null, "ignore-case": null, "invert-match": null, "word-regexp": null, "line-regexp": null, count: null,
    "files-with-matches": null, "files-without-match": null, quiet: null, silent: null, "no-messages": null, "with-filename": null, "no-filename": null, "line-number": null, "only-matching": null, recursive: null,
    regexp: ANY, "max-count": NUM, "after-context": NUM, "before-context": NUM, context: NUM, include: ANY, exclude: ANY, "exclude-dir": ANY,
  },
  maybe: { color: WHEN, colour: WHEN },
  count: true,
};
const RG: Options = {
  flags: "FivwxclqsSnNHIoUuPp.",
  values: { e: ANY, m: NUM, A: NUM, B: NUM, C: NUM, M: NUM, j: NUM, d: NUM, g: ANY, t: ANY, T: ANY },
  long: {
    "fixed-strings": null, "ignore-case": null, "smart-case": null, "case-sensitive": null, "word-regexp": null, "line-regexp": null, "invert-match": null, count: null, "count-matches": null, "files-with-matches": null,
    "files-without-match": null, quiet: null, "line-number": null, "no-line-number": null, "with-filename": null, "no-filename": null, "only-matching": null, heading: null, "no-heading": null, column: null, hidden: null, "no-ignore": null,
    multiline: null, trim: null, files: null, stats: null, pcre2: null,
    regexp: ANY, "max-count": NUM, "after-context": NUM, "before-context": NUM, context: NUM, "max-depth": NUM, "max-columns": NUM, threads: NUM, glob: ANY, iglob: ANY, type: ANY, "type-not": ANY, sort: /^(?:path|modified|created|none)$/, color: /^(?:auto|never|always|ansi)$/,
  },
};

function search(name: string, ws: string[], piped: boolean): Need[] | null {
  const rg = name === "rg";
  const t = told(ws, rg ? RG : GREP);
  if (!t) return null;
  const listsFiles = rg && has(t, "files");
  const asked = valuesOf(t, "e", "regexp");
  const where = asked.length || listsFiles ? t.plain : t.plain.slice(1);
  if (!asked.length && !listsFiles) {
    if (!t.plain.length) return null;
    asked.push(t.plain[0]);
  }
  if (asked.some(seeksKeys) || !where.every(pathOk) || where.length > 50) return null;
  const deep = rg || has(t, "r", "recursive");
  if (!where.length && !deep) return piped ? [] : null;
  if (!where.length && rg && piped) return []; // rg reads the pipe
  const globs = rg ? valuesOf(t, "g", "glob", "iglob") : valuesOf(t, "include");
  if (globs.some((g) => !g.startsWith("!") && seeksKeyFiles(g))) return null;
  // names alone, or how often: nothing of what is in them
  const namesOnly = listsFiles || has(t, "l", "c", "q", "files-with-matches", "files-without-match", "count", "count-matches", "quiet", "silent") || (!rg && has(t, "L"));
  const wanted = globs.filter((g) => !g.startsWith("!"));
  const types = valuesOf(t, "t", "type");
  // both programs have rules of their own for several of these together (after an --exclude, grep reads what no --include names)
  const code = wanted.length + types.length > 0 && wanted.every(plainKinds) && types.every((x) => TYPES.test(x)) && !(wanted.length && types.length) && !has(t, "exclude", "T", "type-not");
  const places = where.length ? where : ["."];
  if (listsFiles) return places.map((p) => ({ names: p, deep: true }));
  return places.map((p) => (namesOnly && deep ? { names: p, deep: true, searched: true } : { shows: p, below: deep, code }));
}

/** find: where, then what. Only tests, and the actions that print a name. */
const FIND_ALONE = /^(?:-not|-a|-and|-o|-or|-print|-print0|-empty|-prune|-ls|-daystart|-depth|-mount|-xdev|\(|\))$/;
const FIND_VALUE: Record<string, RegExp> = {
  "-name": ANY, "-iname": ANY, "-path": ANY, "-ipath": ANY, "-wholename": ANY, "-regex": ANY, "-iregex": ANY, "-type": /^[fdl](?:,[fdl])*$/, "-maxdepth": NUM, "-mindepth": NUM, "-mtime": NUM, "-mmin": NUM, "-atime": NUM, "-ctime": NUM, "-cmin": NUM, "-amin": NUM,
  "-size": /^[+-]?\d{1,9}[cwbkMG]?$/, "-printf": ANY, "-newermt": /^[\w :./+-]{1,40}$/,
};
function find(ws: string[]): Need[] | null {
  let i = 0;
  while (i < ws.length && !ws[i].startsWith("-") && ws[i] !== "(") i++;
  const where = ws.slice(0, i);
  for (; i < ws.length; i++) {
    if (FIND_ALONE.test(ws[i])) continue;
    const rule = Object.hasOwn(FIND_VALUE, ws[i]) ? FIND_VALUE[ws[i]] : undefined;
    const v = ws[++i];
    if (!rule || v === undefined || !rule.test(v) || (/(?:name|path|regex)$/.test(ws[i - 1]) && seeksKeyFiles(v))) return null;
  }
  return where.every(pathOk) && where.length <= 20 ? (where.length ? where : ["."]).map((p) => ({ names: p, deep: true })) : null;
}

const listing = (o: Options, deepBy: (t: Told) => boolean) => (ws: string[]): Need[] | null => {
  const t = told(ws, o);
  if (!t || !t.plain.every(pathOk) || t.plain.length > 50) return null;
  return (t.plain.length ? t.plain : ["."]).map((p) => ({ names: p, deep: deepBy(t) }));
};

const LINES = /^\d+(?:,(?:\d+|\$))?p(?:;\d+(?:,(?:\d+|\$))?p)*$/;
type Reader = (ws: string[], piped: boolean) => Need[] | null;
const PROGRAMS: Record<string, Reader> = {
  pwd: text({}, ANY, 0),
  true: text({}, ANY, 0),
  echo: (ws) => (ws.length <= 200 ? [] : null),
  date: text({ flags: "u" }, /^\+[\w%: ./-]*$/, 1),
  which: text({ flags: "a" }, /^[\w.-]+$/, 10),
  basename: text({ flags: "a", values: { s: ANY } }),
  dirname: text({}),
  tr: text({ flags: "dscC" }, ANY, 2),
  cat: files({ flags: "nbsAETvet", long: { number: null } }),
  head: files({ flags: "qv", values: { n: NUM, c: NUM }, long: { lines: NUM, bytes: NUM, quiet: null, verbose: null }, count: true }),
  tail: files({ flags: "qv", values: { n: NUM, c: NUM }, long: { lines: NUM, bytes: NUM, quiet: null, verbose: null }, count: true }),
  wc: files({ flags: "lwcmL", long: { lines: null, words: null, bytes: null, chars: null } }),
  nl: files({ values: { b: /^[atn]$/, w: NUM } }),
  cut: files({ flags: "s", values: { d: /^[\s\S]$/, f: /^[\d,-]+$/, c: /^[\d,-]+$/, b: /^[\d,-]+$/ }, long: { delimiter: /^[\s\S]$/, fields: /^[\d,-]+$/, characters: /^[\d,-]+$/, complement: null } }),
  sort: files({ flags: "nrufbhVgdiMsz", values: { k: /^[\d.,nrbfhVgdiM]+$/, t: /^[\s\S]$/ }, long: { "numeric-sort": null, reverse: null, unique: null, "human-numeric-sort": null, "version-sort": null, "ignore-case": null, key: /^[\d.,nrbfhVgdiM]+$/, "field-separator": /^[\s\S]$/ } }),
  // its second name is a file it writes
  uniq: files({ flags: "cduiD", values: { f: NUM, s: NUM, w: NUM }, long: { count: null, repeated: null, unique: null, "ignore-case": null } }, 1),
  diff: (ws) => {
    const t = told(ws, { flags: "urqbBwiyaNstcE", values: { U: NUM, C: NUM, x: ANY }, long: { unified: NUM, brief: null, recursive: null, "ignore-case": null, "ignore-all-space": null, "ignore-space-change": null, "ignore-blank-lines": null, "side-by-side": null, "strip-trailing-cr": null, exclude: ANY }, maybe: { color: WHEN } });
    if (!t || t.plain.length !== 2 || !t.plain.every(pathOk)) return null;
    return t.plain.map((p) => (has(t, "q", "brief") ? { names: p, deep: true } : { shows: p, below: true, code: false }));
  },
  cmp: (ws) => {
    const t = told(ws, { flags: "sb" });
    return t && t.plain.length === 2 && t.plain.every(pathOk) ? t.plain.map(file) : null;
  },
  sed: (ws, piped) => (ws[0] === "-n" && LINES.test(ws[1] ?? "") && ws.slice(2).every((w) => !w.startsWith("-") && pathOk(w)) && (ws.length > 2 || piped) && ws.length < 50 ? ws.slice(2).map(file) : null),
  ls: listing(
    { flags: "aAlhtrRS1dFpisGgonXcumxCQk", long: { all: null, "almost-all": null, "human-readable": null, recursive: null, reverse: null, size: null, directory: null, classify: null, "full-time": null, "group-directories-first": null, "time-style": /^[\w+%: -]+$/, sort: /^[a-z]+$/ }, maybe: { color: WHEN } },
    (t) => has(t, "R", "recursive"),
  ),
  du: listing({ flags: "shackmb", values: { d: NUM }, long: { summarize: null, "human-readable": null, all: null, "apparent-size": null, "max-depth": NUM } }, () => true),
  stat: (ws) => {
    const t = told(ws, { flags: "Lt", values: { c: ANY }, long: { format: ANY, printf: ANY, dereference: null, terse: null } });
    return t && t.plain.length > 0 && t.plain.length <= 50 && t.plain.every(pathOk) ? t.plain.map((p) => ({ names: p, deep: false })) : null;
  },
  realpath: (ws) => (ws.length > 0 && ws.length <= 20 && ws.every((w) => !w.startsWith("-") && pathOk(w)) ? ws.map((p) => ({ names: p, deep: false })) : null),
  find,
  grep: (ws, piped) => search("grep", ws, piped),
  egrep: (ws, piped) => search("egrep", ws, piped),
  fgrep: (ws, piped) => search("fgrep", ws, piped),
  rg: (ws, piped) => search("rg", ws, piped),
  git: (ws) => git(ws),
};

// ---- git ---------------------------------------------------------------------------------------------------------

/** a commit, a branch, a range, or "commit:file"; braces for "stash@{1}" and "@{u}" */
const REV = /^[\w.][\w./@^~+-]*(?:@\{[\w./ -]+\})?(?:\.{2,3}[\w./@^~+-]*(?:@\{[\w./ -]+\})?)?$|^@(?:\{[\w./ -]+\})?$|^\.{2,3}[\w./@^~+-]+$/;
const DATE = String.raw`(?:since|until|after|before)=[\w :.,+-]+`;
/** %G… and signature fields start a program that checks signatures */
const FORMAT = String.raw`(?:format|pretty)=(?![\s\S]*(?:%[-+ ]?G|signature))[\s\S]*`;
const PICK = String.raw`-\d+|-n\d+|--(?:max-count|skip|min-parents|max-parents)=\d+|--(?:all|branches|remotes|tags|no-merges|merges|first-parent|reverse|left-right|cherry-pick|cherry-mark|topo-order|date-order|boundary|not|ancestry-path)|--${DATE}|--(?:author|committer|grep)=[\s\S]*|-i|--regexp-ignore-case|-E|--extended-regexp|-F|--fixed-strings`;
const SAY = String.raw`--(?:oneline|graph|abbrev-commit|no-abbrev-commit|decorate|no-decorate|decorate=(?:short|full|no|auto)|no-color|color|color=(?:auto|never|always)|date=[\w:%+ .-]+|${FORMAT}|abbrev=\d+)`;
/** what changed, without the lines themselves */
const COUNTS = String.raw`--(?:stat|stat=[\d,]+|numstat|shortstat|name-only|name-status|summary|compact-summary|no-patch|raw)|-s`;
const LINESOF = String.raw`-p|-u|--patch|-U\d+|--unified=\d+|-w|-b|--ignore-all-space|--ignore-space-change|--ignore-blank-lines|--minimal|--histogram|--patience`;
const FILTER = String.raw`--(?:diff-filter=[A-Za-z]+|find-renames|no-renames|follow|no-ext-diff|no-textconv|merge-base|cached|staged|exit-code|quiet)|-M|-z|-t|-r`;
const full = (...alts: string[]) => new RegExp(`^(?:${alts.join("|")})$`);

interface Sub {
  opts: RegExp;
  /** options whose value is the next word */
  next?: Record<string, RegExp>;
  /** most words that are no options */
  most?: number;
  /** its words are names of branches or tags, also with a * */
  names?: boolean;
  more?: (g: { opts: string[]; revs: string[]; paths: string[] | null }) => Need[] | null;
}
/** a file named in a project's history: its name is all there is to go by, and that it is no folder today */
const older = (p: string): Need[] | null => (p && !/^[a-zA-Z]:|^[/~:]|(?:^|\/)\.\.(?:\/|$)/.test(p) && pathOk(p) && plainFile(p) ? [{ older: p }] : null);
/** …after "--" git reads it as a pattern */
const asked = (p: string): Need[] | null => (/[[\]*?\\]/.test(p) ? null : older(p));
const each = (ps: string[], of: (p: string) => Need[] | null): Need[] | null => {
  const all = ps.map(of);
  return all.every((x) => x) ? (all as Need[][]).flat() : null;
};
const COUNTED = full(COUNTS);
const SHOWS_LINES = /^(?:-p|-u|--patch|-U\d+|--unified=\d+)$/;
/** lines are shown unless only counts or names were asked for: then each file has to be named */
const named = (g: { opts: string[]; revs: string[]; paths: string[] | null }, always: boolean): Need[] | null => {
  const lines = g.opts.some((o) => SHOWS_LINES.test(o)) || (always && !g.opts.some((o) => COUNTED.test(o)));
  if (!lines) return [];
  if (g.paths?.length) return g.revs.some((r) => r.includes(":")) ? null : each(g.paths, asked);
  const of = (r: string) => (r.includes(":") ? older(r.slice(r.indexOf(":") + 1)) : null);
  return always && g.revs.length ? each(g.revs, of) : null;
};
const SUBS: Record<string, Sub> = {
  status: { opts: /^(?:-s|-b|-sb|-u|-uno|-unormal|-uall|--short|--branch|--long|--porcelain|--porcelain=v[12]|--untracked-files=(?:no|normal|all)|--ignored|-z)$/ },
  log: { opts: full(PICK, SAY, COUNTS, LINESOF, FILTER, String.raw`-[SG](?![\s\S]*\n)[\s\S]+`), next: { "-n": /^\d+$/, "-S": ANY, "-G": ANY }, more: (g) => (g.opts.some((o) => /^-[SG]/.test(o) && seeksKeys(o.slice(2))) ? null : named(g, false)) },
  show: {
    opts: full(SAY, COUNTS, LINESOF, FILTER),
    more: (g) => {
      const shown = named(g, true);
      const commits = g.revs.filter((r) => !r.includes(":"));
      return shown && commits.length ? [{ commits }, ...shown] : shown;
    },
  },
  diff: { opts: full(COUNTS, LINESOF, FILTER, "--no-color"), more: (g) => named(g, true) },
  "merge-base": { opts: /^(?:--is-ancestor|--all|--fork-point|--octopus)$/, most: 5 },
  "rev-parse": { opts: /^(?:--short|--short=\d+|--abbrev-ref|--symbolic-full-name|--verify|-q|--quiet|--show-toplevel|--show-prefix|--git-dir|--is-inside-work-tree|--is-bare-repository|--absolute-git-dir)$/ },
  "rev-list": { opts: full(PICK, "--count", "--abbrev-commit", "--oneline"), next: { "-n": /^\d+$/ } },
  "ls-files": { opts: /^(?:-[stmodc]|--(?:others|modified|exclude-standard|cached|deleted|stage|error-unmatch|full-name))$/ },
  "ls-tree": { opts: /^(?:-[rdtlz]|--(?:name-only|name-status|full-name|long))$/ },
  "cat-file": { opts: /^-(?:t|s|e|p)$/, most: 1, more: (g) => (g.opts.length !== 1 ? null : g.opts[0] === "-p" ? named({ ...g, opts: [] }, true) : []) },
  blame: { opts: /^(?:-w|-s|-e|-L\d+,[+-]?\d+|--date=[\w:-]+|--porcelain|--line-porcelain|-M|-C)$/, next: { "-L": /^\d+,[+-]?\d+$/ }, most: 2, more: (g) => older(g.paths ? (g.paths.length === 1 ? g.paths[0] : "") : (g.revs[g.revs.length - 1] ?? "")) },
  describe: { opts: /^--(?:tags|always|all|long|dirty|abbrev=\d+|contains|exact-match)$/ },
  shortlog: { opts: full(PICK, "-s", "-n", "-e", "-sn", "-sne", "--summary", "--numbered", "--email") },
  "name-rev": { opts: /^--(?:name-only|tags|always)$/ },
  "for-each-ref": { names: true, opts: full(String.raw`--(?:sort=[\w:*-]+|count=\d+|${FORMAT}|merged|no-merged|contains|merged=[\w./-]+|no-merged=[\w./-]+|contains=[\w./-]+)`) },
  "show-ref": { opts: /^(?:--heads|--tags|--verify|-s|--hash|-q)$/ },
  "count-objects": { opts: /^-(?:v|H|vH)$/, most: 0 },
  // a name alone would make one
  branch: { names: true, opts: full(String.raw`-a|-r|-v|-vv|-av|-avv|-rv|--(?:all|remotes|list|show-current|merged|no-merged|contains|no-contains|no-color|sort=[\w:*-]+|${FORMAT}|merged=[\w./-]+|no-merged=[\w./-]+|contains=[\w./-]+)`), most: 1, more: (g) => (!g.revs.length || g.opts.some((o) => /^--(?:list|merged|no-merged|contains|no-contains)$/.test(o)) ? [] : null) },
  tag: { names: true, opts: full(String.raw`-l|--list|-n\d*|--(?:sort=[\w:*-]+|points-at=[\w./-]+|contains=[\w./-]+|merged=[\w./-]+)`), most: 1, more: (g) => (!g.revs.length || g.opts.some((o) => o === "-l" || o === "--list") ? [] : null) },
  stash: { opts: full(SAY), most: 1, more: (g) => (g.revs[0] === "list" ? [] : null) },
  worktree: { opts: /^--porcelain$/, most: 1, more: (g) => (g.revs[0] === "list" ? [] : null) },
};

function git(ws: string[]): Need[] | null {
  const at: string[] = [];
  let i = 0;
  for (;;) {
    if (ws[i] === "--no-pager") i++;
    else if (ws[i] === "-C" && ws[i + 1] && pathOk(ws[i + 1])) (at.push(ws[i + 1]), (i += 2));
    else break;
  }
  const sub = Object.hasOwn(SUBS, ws[i] ?? "") ? SUBS[ws[i]] : undefined;
  if (!sub || at.length > 1) return null;
  const opts: string[] = [];
  const revs: string[] = [];
  let paths: string[] | null = null;
  for (i++; i < ws.length; i++) {
    const w = ws[i];
    if (w === "--") {
      paths = ws.slice(i + 1);
      break;
    }
    const rule = sub.next && Object.hasOwn(sub.next, w) ? sub.next[w] : undefined;
    if (rule) {
      const v = ws[++i];
      if (v === undefined || !rule.test(v)) return null;
      opts.push(w + v);
    } else if (w.startsWith("-")) {
      if (!sub.opts.test(w)) return null;
      opts.push(w);
    } else revs.push(w);
  }
  // outside of the project git compares any two files of the disk
  const outside = (p: string) => /^\/|^[a-zA-Z]:|(?:^|\/)\.\.(?:\/|$)/.test(p);
  const revOk = (r: string) => {
    const [, rev, path] = /^([^:]+)(?::([^:]*))?$/.exec(r) ?? [];
    if (!rev || outside(rev) || !(REV.test(rev) || (sub.names && /^[\w./*-]+$/.test(rev)))) return false;
    return path === undefined || (!outside(path) && /^[\p{L}\p{N}_./()[\] @+-]*$/u.test(path) && !keyName(path));
  };
  if (revs.length + (paths?.length ?? 0) > 40 || revs.length > (sub.most ?? 40) || !revs.every(revOk)) return null;
  if (paths && !paths.every((p) => /^[\p{L}\p{N}_./*{},()[\] @+-]+$/u.test(p) && !outside(p) && !seeksKeyFiles(p))) return null;
  const more = sub.more ? sub.more({ opts, revs, paths }) : [];
  return more ? [{ project: at }, ...more] : null;
}

// ---- a step ------------------------------------------------------------------------------------------------------

const str = (v: unknown) => (typeof v === "string" ? v : "");
const onlyKeys = (input: Record<string, unknown>, ...known: string[]) => Object.keys(input).every((k) => input[k] === undefined || input[k] === null || known.includes(k));

/** What a name alone rules out; the disk may rule out more (a link, a short name, what lies in a folder). */
const byName = (n: Need): boolean => ("cd" in n ? !keptFolder(n.cd) : "names" in n ? !keptFolder(n.names) && !(n.searched && hiddenName(n.names)) : "shows" in n ? (n.below ? !keptFolder(n.shows) && !hiddenName(n.shows) : plainFile(n.shows)) : "project" in n ? !n.project.some(keptFolder) : true);

/** What has to be true of the disk for this step to be only a look; null when by its words it isn't one. `input` as Claude sent it. */
export function plan(tool: string, input: Record<string, unknown>): Need[] | null {
  const needs = needsOf(tool, input);
  return needs?.every(byName) ? needs : null;
}

function needsOf(tool: string, input: Record<string, unknown>): Need[] | null {
  if (tool === "Read" || tool === "NotebookRead") {
    const f = str(input.file_path) || str(input.notebook_path);
    return onlyKeys(input, "file_path", "notebook_path", "offset", "limit", "pages", "cell_id") && pathOk(f) && plainFile(f) ? [file(f)] : null;
  }
  if (tool === "LS") return onlyKeys(input, "path", "ignore") && pathOk(str(input.path)) ? [{ names: str(input.path), deep: false }] : null;
  if (tool === "Glob") {
    const [pattern, path] = [str(input.pattern), str(input.path) || "."];
    if (!onlyKeys(input, "pattern", "path") || !/^[\w./*{},@()[\] -]+$/.test(pattern) || /^\/|^[a-zA-Z]:|(?:^|\/)\.\.(?:\/|$)/.test(pattern) || seeksKeyFiles(pattern) || !pathOk(path)) return null;
    return [{ names: path, deep: true }];
  }
  if (tool === "Grep") {
    const [pattern, path, glob, type] = [str(input.pattern), str(input.path) || ".", str(input.glob), str(input.type)];
    if (!onlyKeys(input, "pattern", "path", "glob", "type", "output_mode", "-A", "-B", "-C", "context", "-n", "-i", "-o", "head_limit", "offset", "multiline")) return null;
    if (!pattern || pattern.length > 2000 || seeksKeys(pattern) || !pathOk(path) || (glob && !glob.startsWith("!") && seeksKeyFiles(glob))) return null;
    if (input.output_mode !== "content") return [{ names: path, deep: true, searched: true }];
    return [{ shows: path, below: true, code: Boolean(glob || type) && !(glob && type) && (!glob || plainKinds(glob)) && (!type || TYPES.test(type)) }];
  }
  if (tool !== "Bash" || !onlyKeys(input, "command", "description", "timeout", "run_in_background", "dangerouslyDisableSandbox")) return null;
  if (input.run_in_background || input.dangerouslyDisableSandbox) return null;
  const command = str(input.command);
  const parts = command.length <= 4000 ? partsOf(command) : null;
  if (!parts || parts.length > 40) return null;
  const needs: Need[] = [];
  let sure = true; // every part so far was a cd that is certain to be done
  for (const [i, { words: [name, ...ws], before }] of parts.entries()) {
    const next = parts[i + 1]?.before;
    if (name === "cd") {
      // it counts for what comes after only when it is certain to be done, here and not in a pipe's own shell
      if (ws.length !== 1 || ws[0].startsWith("-") || !pathOk(ws[0]) || next === "|" || next === "||" || !(before === "" || before === ";" || (before === "&&" && sure))) return null;
      needs.push({ cd: ws[0] });
      sure = true;
      continue;
    }
    sure = false;
    const read = Object.hasOwn(PROGRAMS, name) ? PROGRAMS[name] : undefined;
    const more = read?.(ws, before === "|");
    if (!more) return null;
    needs.push(...more);
  }
  return needs.length <= 120 ? needs : null;
}
