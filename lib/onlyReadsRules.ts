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
 * No git. Even `git status` starts programs that a project's own settings name, and rewrites a file on the way; a reader who
 * tried to trick this found a dozen ways in through it (31 Dec 2026). Claude Code lets the plain ones pass by itself.
 *
 * `plan` answers with what has to be true of the disk for it to stay a look (which folders, files and projects it touches);
 * lib/onlyReads.ts looks there. PowerShell always asks. No imports; tested by scripts/test-only-reads.mjs.
 */

/** What a step touches, in the order it does: judged by lib/onlyReads.ts from the folder it stands in. */
export type Need =
  /** it goes there: an ordinary folder that exists. `unsure`: something after it is done also when the shell can't go there, so
   *  that has to be harmless from where it stands now, too */
  | { cd: string; unsure?: true }
  /** its names, sizes or dates are shown; `deep`: of all that lies below it */
  | { names: string; deep: boolean }
  /** which files in it say something, and how often: enough such questions tell what stands in a file */
  | { searched: string }
  /** what is in it is shown: a file; `below`: or a folder with all that lies in it; `code`: there only files of plain kinds */
  | { shows: string; below: boolean; code: boolean };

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
  /secret|credential|passw|passphrase|passcode|pincode|dotenv|pgpass|htpasswd|netrc|npmrc|pypirc|(?:private|api|access|auth|signing|service|deploy|master|encryption)[^a-z\d]?keys?(?![a-z])|service[^a-z\d]?account|(?:tokens?|keys?|pwds?)(?![a-z])|(?:db|user|root|admin|sql|ftp|ssh|mail|web|wp|site|my)[^a-z\d]?(?:pass|pw)(?![a-z])|(?:^|[^a-z])(?:cookies?|jwt|oauth|bearer|wallet|vault|creds?|log[^a-z\d]?[io]ns?|sign[^a-z\d]?[io]ns?|pass(?!\d)|pw|pins?|otp|[2m]fa|totp|mnemonic|(?:recovery|backup)[^a-z\d]?(?:codes?|phrase)|seed[^a-z\d]?(?:phrase|words)|kennwort)(?![a-z])|key(?:chain|store|ring|tab)|authorized_keys|known_hosts|tfstate|tfvars|\.vars|wp[_-]config|(?:^|[^a-z])id_(?:rsa|dsa|ecdsa|ed25519)|(?:^|[^a-z])env(?:rc|s)?(?![a-z])|firebase[^a-z]?admin|google[^a-z]?services|connection[^a-z]?strings?|(?:web|app|local|application|database|hosts)[._-](?:config|settings)|appsettings|(?:^|[^a-z])(?:auth|pairing)\.json/;
const KEY_KINDS = /\.(?:pem|pfx|p12|p8|key|keys|kdbx?|ppk|jks|asc|gpg|crt|cer|der|ovpn|rdp|agekey|jwks?|keytab|mobileprovision|sqlite3?|db|dump|bak|log|har)(?![a-z])/;
/** a code file is called after what it is about ("PasswordForm.tsx"); these hold the thing itself, also with more behind a point ("secrets.prod.ts") */
const KEY_CODE = /^(?:(?:[a-z]+[_-])?env(?:[_-][a-z]+)*|[a-z_-]*(?:secrets?|credentials?|(?:api|private|account|access)[_-]?keys?|service[_-]?account)|keys?|passwords?|(?:[a-z]+[_-])?tokens?|wp-config[\w-]*|local[_-]?(?:settings|config)|config[_-](?:local|prod(?:uction)?|private))$/;
/** …also with where it is for, or a number, behind the word ("secret-key.ts", "credentials_prod.py", "stripeKey.ts") */
const KEY_CODE_MORE = /^(?:[a-z\d]+[_-])*(?:secrets?|credentials?|passwords?|tokens?|keys?|(?:dot)?env)(?:[_-]?(?:keys?(?!s)|prod(?:uction)?|dev|local|staging|test|live|config|data|values?)|[_-]?\d+(?!\d))*$/;
/** what a command file is about is mostly in it */
const SHELL = /^(?:sh|ps1|cmd|bat)$/;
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
  const kind = kindOf(plain);
  if (CODE.test(kind) && !SHELL.test(kind)) return /^(?:local|config)\.(?:settings|config|local|prod(?:uction)?|private)\./.test(plain) || [w, plain].some((x) => x.split(".").slice(0, -1).some((part) => KEY_CODE.test(part) || KEY_CODE_MORE.test(part)));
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
/** How a search goes through a folder: it shows the lines of whatever is there, or only of plain kinds of files, or only says which files have some. */
export type Search = "all" | "code" | "which";
/** May it come past this file? Which kinds a pattern really names is the program's to say ("-t md" reads .markdown too), so a file that
 *  holds keys by its name is in the way whatever its kind. */
export function passable(path: string, how: Search): boolean {
  if (how !== "all") return !keyName(path) && (how === "code" || !hiddenName(path));
  return plainFile(path) || (DULL.test(kindOf(path)) && !keyName(path));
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
 *  hidden streams), no "a/../b", which leads elsewhere when a is a link. Nor one that another program would open differently: Claude
 *  Code's own tools leave out a space around it, and Git Bash can't go into a folder whose name is longer than 255 bytes. */
export function pathOk(p: string): boolean {
  const s = slashed(p);
  if (p !== p.trim() || p !== p.normalize("NFC") || s.split("/").some((n) => new TextEncoder().encode(n).length > 255)) return false;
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
      // $? is how the last one ended, a number nobody knows here: only where it is just said
      if (ch === '"' && /[$`!]|\\(?:["\\]|$)/.test(now.words[0] === "echo" ? inner.replace(/(^|[^\\])\$\?/g, "$10") : inner)) return null;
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
    // one kind of file to read. A shell may put the names of files for it, and those are options too, unless "--" stands before them
    else if (ch === "*" && now.words[0] === "grep" && word === "--include=" && !now.words.includes("--") && /^\*\.[a-z\d]+(?=[ \t\n;|]|$)/.test(c.slice(i, i + 40))) word += ch;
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
  return places.map((p) => (namesOnly && deep ? { searched: p } : { shows: p, below: deep, code }));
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
    return t.plain.map((p) => (has(t, "q", "brief") ? { searched: p } : { shows: p, below: true, code: false }));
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
};

// ---- a step ------------------------------------------------------------------------------------------------------

const str = (v: unknown) => (typeof v === "string" ? v : "");
const onlyKeys = (input: Record<string, unknown>, ...known: string[]) => Object.keys(input).every((k) => input[k] === undefined || input[k] === null || known.includes(k));

/** What a name alone rules out; the disk may rule out more (a link, a short name, what lies in a folder). */
function byName(n: Need): boolean {
  if ("cd" in n) return !keptFolder(n.cd);
  if ("names" in n) return !keptFolder(n.names);
  if ("searched" in n) return !keptFolder(n.searched) && !hiddenName(n.searched);
  return n.below ? !keptFolder(n.shows) && !hiddenName(n.shows) : plainFile(n.shows);
}

/** What has to be true of the disk for this step to be only a look; null when by its words it isn't one. `input` as Claude sent it. */
export function plan(tool: string, input: unknown): Need[] | null {
  if (typeof input !== "object" || input === null) return null;
  const needs = needsOf(tool, input as Record<string, unknown>);
  return needs?.every(byName) ? needs : null;
}

function needsOf(tool: string, input: Record<string, unknown>): Need[] | null {
  if (tool === "Read" || tool === "NotebookRead") {
    const f = str(input.file_path) || str(input.notebook_path);
    if (input.file_path && input.notebook_path) return null; // which one does it open?
    return onlyKeys(input, "file_path", "notebook_path", "offset", "limit", "pages", "cell_id") && pathOk(f) && plainFile(f) ? [file(f)] : null;
  }
  if (tool === "LS") return onlyKeys(input, "path", "ignore") && pathOk(str(input.path)) ? [{ names: str(input.path), deep: false }] : null;
  if (tool === "Glob") {
    const [pattern, path] = [str(input.pattern), str(input.path) || "."];
    if (!onlyKeys(input, "pattern", "path") || !/^[\w./*{},@()[\] -]{1,400}$/.test(pattern) || /^\/|[{,(]\/|\/\/|\.\./.test(pattern) || seeksKeyFiles(pattern) || !pathOk(path)) return null;
    return [{ names: path, deep: true }];
  }
  if (tool === "Grep") {
    const [pattern, path, glob, type] = [str(input.pattern), str(input.path) || ".", str(input.glob), str(input.type)];
    if (!onlyKeys(input, "pattern", "path", "glob", "type", "output_mode", "-A", "-B", "-C", "context", "-n", "-i", "-o", "head_limit", "offset", "multiline")) return null;
    if (!pattern || pattern.length > 2000 || glob.length > 400 || type.length > 40 || seeksKeys(pattern) || !pathOk(path) || (glob && !glob.startsWith("!") && seeksKeyFiles(glob))) return null;
    if (input.output_mode !== "content") return [{ searched: path }];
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
      needs.push(parts.slice(i + 1).some((p) => p.before === ";" || p.before === "||") ? { cd: ws[0], unsure: true } : { cd: ws[0] });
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
