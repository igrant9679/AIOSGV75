/**
 * Rule 288: what a session is doing right now, in plain words. Pure, no imports; scripts/test-step-words.mjs.
 *
 * The Inbox, the Hub and the Sessions list said "Running Bash: cd /c/Users/…; S="$(cygpath -u …": the command as it was typed. Claude
 * writes a description with nearly every command (94% of 34,000 on one computer), and for its other tools the file or the page says
 * enough. The exact call stays one hover away, and a permission request always shows the command itself, never the description:
 * what is allowed is the command (rule 284).
 */
const MOST = 110;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const flat = (s: string): string => s.replace(/\s+/g, " ").trim();
const clip = (s: string, n = MOST): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const first = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** The file's own name; its folder is on hover. */
const fileOf = (v: unknown): string => {
  const s = typeof v === "string" ? v.replace(/[\\/]+$/, "") : "";
  return clip(s.split(/[\\/]/).pop() ?? "", 60);
};
const siteOf = (v: unknown): string => {
  const m = typeof v === "string" ? /^(?:https?:\/\/)?([^/\s?#]+)/i.exec(v.trim()) : null;
  const site = m ? m[1].slice(m[1].lastIndexOf("@") + 1) : ""; // never a name and password that stand in it
  return /\.|^localhost/i.test(site) ? clip(site.replace(/^www\./i, ""), 60) : "";
};
const quoted = (v: unknown): string => (typeof v === "string" && v.trim() ? `“${clip(flat(v), 60)}”` : "");

/** A long path says nothing on a phone: its last part does. An address keeps its site: "https://github.com/a/b.git" → "github.com/…/b.git". */
function shortPaths(s: string): string {
  const sites = s.replace(/\b[a-z][a-z+.-]{1,12}:\/\/([^\s"'`;|()<>]+)/gi, (w, rest: string) => {
    const parts = rest.replace(/[?#].*$/, "").split("/").filter(Boolean);
    if (!parts.length) return w;
    const site = parts[0].slice(parts[0].lastIndexOf("@") + 1); // never a name and password that stand in it
    return [site, ...(parts.length > 2 ? ["…", parts[parts.length - 1]] : parts.slice(1))].join("/");
  });
  return sites.replace(/[^\s"'`;&|()<>,=]+/g, (w) => {
    const parts = w.split(/[\\/]/);
    return parts.length > 3 && !/^s\//.test(w) ? parts.filter(Boolean).pop() ?? w : w; // "s/…/…/" is a replacement of sed's, no path
  });
}

/** What a command does when nobody described it: without the steps into a folder and the settings that lead it in. */
function bareCommand(v: unknown): string {
  const raw = Array.isArray(v) ? v.join(" ") : typeof v === "string" ? v : "";
  let s = flat(raw.trim().slice(0, 8_000).replace(/;?\s*\n+/g, "; "));
  s = s.replace(/^(?:bash|sh|zsh|powershell(?:\.exe)?|pwsh|cmd(?:\.exe)?)\s+(?:-\w+\s+|\/\w\s+)*(?=["'\w])/i, "").replace(/^(["'])(.*)\1$/, "$2");
  for (let i = 0; i < 6; i++) {
    const t = s.replace(/^(?:cd|export|set|Set-Location)\s[^;&|]*(?:&&|;)\s*/i, "").replace(/^\w+=(?:["'$][^;&]*|[^\s;&|"']+)\s*(?:&&|;)\s*/, "").replace(/^#[^;]*;\s*/, "").replace(/^\w+=(?:"[^"]*"|'[^']*'|[^\s"']+)\s+(?=[\w./])/, "");
    if (t === s) break;
    s = t;
  }
  s = s.replace(/\s*-?\s*<<-?\s*['"]?\w+['"]?.*$/, " (a short script)"); // the script itself follows
  s = s.replace(/^\(([^()]+)\)[.\w]*/, "$1").replace(/^(?:[&.]\s+)?[({\s]+(?=[\w.])/, ""); // PowerShell's brackets around the first command say nothing
  return clip(shortPaths(s), 80);
}

/**
 * Rule 365: a command line in plain words. 651 of 1,886 steps of one computer's Codex sessions read "Running $p='C:…'; Add-Type @'; using
 * System…": Codex gives its commands no description, and on Windows they are PowerShell. What only reads, searches or looks is said as
 * that, a program written on the spot is called one, and everything else keeps its own words, without what leads it in. Never said as
 * reading: a line that also changes something (`… | Remove-Item`, `> beds.md`, `bash -c "rm -rf dist" && ls`, `R=$(npm publish); ls`).
 */
type Word = { t: string; at: number; to: number; q: boolean };
const TEXT_HERE = "\u0001"; // stands where a command had a text written out in it: @'…'@

/** A text that begins with "<<EOF", and the word that ends what follows it. */
const hereWord = (text: string, i: number): { word: string; long: number } | null => {
  const m = text[i] === "<" && text[i + 1] === "<" ? /^<<-?\s*(?:\\|["'])?([A-Za-z_][\w.-]*)["']?/.exec(text.slice(i, i + 80)) : null;
  return m ? { word: m[1], long: m[0].length } : null;
};
/** Where the texts that begin below this line's end are over: the last sign of the word that ends the last one. */
function pastHeres(text: string, line: number, words: string[]): number {
  let at = line;
  for (const w of words) {
    const end = new RegExp(`\\n[ \\t]*${w.replace(/[.-]/g, "\\$&")}[ \\t]*(?=\\r?\\n|\\)|$)`).exec(text.slice(at));
    if (!end) return text.length;
    at += end.index + end[0].length;
  }
  return at;
}
/** PowerShell: "C:\shop\" ends at its last sign; \" within a text that goes to another program doesn't. */
const ends = (text: string, i: number): boolean => text[i + 1] === '"' && /[\s;|&)]/.test(text[i + 2] ?? " ");
const noteStarts = (text: string, i: number): boolean => text[i] === "#" && (i === 0 || /[\s;&|(]/.test(text[i - 1]));
/** Where the bracket that was opened just before `from` is closed again; the text's length when it never is. */
function closes(text: string, from: number, ps = false): number {
  const open: string[] = ["("];
  let heres: string[] = [];
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    const inText = open[open.length - 1] === '"';
    if (c === "\\" && (inText ? /["\\$`]/ : /["'()\\$`;&|]/).test(text[i + 1] ?? "")) {
      if (ps && inText && ends(text, i)) continue;
      i++;
      continue;
    }
    if (c === "$" && text[i + 1] === "(") {
      open.push("(");
      i++;
      continue;
    }
    if (c === '"') {
      if (inText) open.pop();
      else open.push('"');
      continue;
    }
    if (inText) continue;
    if (c === "'") {
      const to = text.indexOf("'", i + 1);
      if (to < 0) return text.length;
      i = to;
    } else if (c === "(") open.push("(");
    else if (c === ")") {
      open.pop();
      if (!open.length) return i;
    } else if (noteStarts(text, i)) {
      const line = text.indexOf("\n", i);
      if (line < 0) return text.length;
      i = line - 1;
    } else if (c === "<" && text.startsWith("<<<", i)) i += 2;
    else if (c === "<") {
      const here = hereWord(text, i);
      if (here) {
        heres.push(here.word);
        i += here.long - 1;
      }
    } else if (c === "\n" && heres.length) {
      i = pastHeres(text, i, heres) - 1;
      heres = [];
    }
  }
  return text.length;
}
/**
 * Cut where one command ends and the next begins; `pipes`: where one hands on to the next. Notes, and what a here-document holds, are
 * left out. `open`: it never came out of a bracket or a quote, so it may have been read wrongly.
 */
function cut(text: string, pipes: boolean, ps: boolean, open?: { yes?: boolean }): string[] {
  const all: string[] = [];
  let now = "";
  let quote = "";
  let depth = 0;
  let ink = ""; // the last sign of this command that isn't a space
  let heres: string[] = [];
  const end = () => {
    if (now.trim()) all.push(now.trim());
    now = "";
    ink = "";
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1] ?? "";
    if (c === "$" && next === "(" && quote !== "'") {
      const to = closes(text, i + 2, ps);
      if (to >= text.length && open) open.yes = true;
      now += text.slice(i, to + 1);
      ink = ")";
      i = to;
      continue;
    }
    if (quote) {
      now += c;
      if (c === quote) quote = "";
      else if (quote === '"' && next && (ps ? c === "`" || (c === "\\" && next === '"' && !ends(text, i)) : c === "\\")) {
        now += next;
        i++;
      }
      continue;
    }
    if (c === "@" && (next === "'" || next === '"')) {
      const to = text.indexOf(`\n${next}@`, i);
      now += TEXT_HERE;
      ink = TEXT_HERE;
      i = to < 0 ? text.length : to + 2;
      continue;
    }
    if (c === "<" && text.startsWith("<<<", i)) {
      now += " <<< ";
      ink = "<";
      i += 2;
      continue;
    }
    const here = c === "<" ? hereWord(text, i) : null;
    if (here) {
      heres.push(here.word);
      now += `<<${here.word.replace(/\W/g, "")}`;
      ink = "x";
      i += here.long - 1;
      continue;
    }
    if (c === "<" && next === "#") {
      const to = text.indexOf("#>", i + 2);
      i = to < 0 ? text.length : to + 1;
      continue;
    }
    if (noteStarts(text, i)) {
      const line = text.indexOf("\n", i);
      i = line < 0 ? text.length : line - 1;
      continue;
    }
    if (c === "\n" && heres.length) {
      i = pastHeres(text, i, heres) - 1; // and then the line's end, as any other
      heres = [];
      if (depth === 0 && !pipes && !/[|&,]/.test(ink)) end();
      else now += " ";
      continue;
    }
    if (c === "'" || c === '"') quote = c;
    if ((c === "\\" && /[;'"&|()\r\n]/.test(next)) || (c === "`" && /[\r\n]/.test(next))) {
      now += /[\r\n]/.test(next) ? " " : c + next;
      if (/\S/.test(next)) ink = next === "&" || next === "|" ? "x" : next;
      i += next === "\r" && text[i + 2] === "\n" ? 2 : 1;
      continue;
    }
    if (/[({[]/.test(c)) depth++;
    if (/[)}\]]/.test(c)) depth = Math.max(0, depth - 1);
    if (depth === 0) {
      // one "&" lets a command run on beside the next; not in ">&2", "&> oven.log", nor PowerShell's "& $tool"
      const beside = c === "&" && next !== "&" && next !== ">" && !/[<>]/.test(text[i - 1] ?? "") && !!ink && !/[|({=,&]/.test(ink);
      if (pipes ? c === "|" && ink !== ">" : c === ";" || beside || (c === "\n" && !/[|&,]/.test(ink)) || (c === "&" && next === "&") || (c === "|" && next === "|")) {
        if ((c === next && /[&|]/.test(c)) || (pipes && next === "&")) i++; // "|&" hands on its errors too
        end();
        continue;
      }
    }
    now += c;
    if (/\S/.test(c)) ink = c;
  }
  if (open && (quote || depth)) open.yes = true;
  end();
  return all;
}
/** The words of one command, without their quotes, and where each begins and ends. What stands in brackets, "$(git log -1)", is one word. */
function wordsOf(s: string, ps: boolean): Word[] {
  const all: Word[] = [];
  let word: Word | null = null;
  let quote = "";
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const opens = quote !== "'" && s[i + 1] === "(" && (c === "$" || (!quote && /[<>]/.test(c)));
    if (!opens && !quote && c === "(" && s[i - 1] !== "\\") depth++;
    if (!quote && c === ")" && s[i - 1] !== "\\") depth = Math.max(0, depth - 1);
    if (!quote && !depth && /\s/.test(c)) {
      word = null;
      continue;
    }
    // "hens>oven.log": where its words go stands by itself
    if (!opens && !quote && !depth && word && (c === ">" || c === "<") && !/^[\d&*]?[<>]{0,2}$/.test(word.t)) word = null;
    if (!word) all.push((word = { t: "", at: i, to: i, q: c === "'" || c === '"' }));
    if (opens) {
      const to = Math.min(closes(s, i + 2, ps), s.length - 1);
      word.t += s.slice(i, to + 1);
      word.to = to + 1;
      i = to;
      continue;
    }
    if (!ps && c === "\\" && quote !== "'" && (quote ? /["\\$`]/ : /["']/).test(s[i + 1] ?? "")) word.t += s[++i]; // \" is a sign of its text
    else if (quote ? c === quote : c === "'" || c === '"') quote = quote ? "" : c;
    else word.t += c;
    word.to = i + 1;
  }
  return all;
}
/** A program's own name: "C:\tools\node.exe" → "node". */
const programOf = (t: string): string => (t.split(/[\\/]/).pop() ?? "").replace(/\.(?:exe|cmd|bat)$/i, "").toLowerCase();

const ONLY_SHOWS = /^(?:select-object|select|sort-object|sort|where-object|where|\?|measure-object|measure|format-\w+|fl|ft|out-string|out-null|out-host|convertto-\w+|convertfrom-\w+|head|tail|wc|uniq|cat|group-object|get-unique|select-string|sls|grep|egrep|rg|findstr|cut|tr|more|less|nl|column|jq|foreach-object|foreach|%)$/;
const TAKES = /^-{1,2}(?:tail|head|totalcount|first|last|skip|encoding|delimiter|readcount|erroraction|ea|filter|include|exclude|depth|context|destination|itemtype|name|value|property|attributes|glob|type|iglob|max-count|max-depth|after-context|before-context)$/i;
const SEARCHES = /^(?:select-string|sls|rg|grep|egrep|findstr)$/;
const SAVES = /^(?:set-content|out-file|add-content|tee-object|tee|export-csv)$/;
const SHELL = /^(?:bash|sh|zsh|dash|powershell|pwsh|cmd)$/;

/** Is this PowerShell? A "`" there is no command, and what stands in plain brackets is carried out. */
const POWERSHELL = /(?:^|[\s;|({=&"'])(?:get|set|new|remove|copy|move|rename|add|clear|start|stop|write|read|out|select|where|foreach|sort|measure|format|group|test|join|split|resolve|import|export|convertto|convertfrom|invoke|compare|push|pop)-[a-z]{3,}|\$(?:_|null|true|false|env:\w+)(?!\w)|(?:^|[;\n])\s*\$\w+\s*=|\|\s*[%?]\s*\{/i;

/** PowerShell's words that only tell something, and its own little words. */
const PS_TELLS = /^(?:get-\w+|gc|gci|gi|gp|ls|dir|cat|type|echo|write-(?:output|host|warning|error|verbose|information)|test-\w+|join-path|split-path|resolve-path|convert-path|ffprobe|compare-object|new-timespan|if|elseif|else|foreach|for|while|switch|default|return|continue|break|exit|throw|try|catch|finally|param|in|begin|process|end|true|false|null)$/i;
/** What may be asked of a thing without changing one. */
const PS_ASKS = /^(?:trim|trimstart|trimend|split|replace|tostring|tolower|toupper|tolowerinvariant|toupperinvariant|substring|indexof|lastindexof|contains|startswith|endswith|padleft|padright|match|matches|ismatch|join|format|concat|equals|compareto|gettype|getenumerator|round|floor|ceiling|max|min|abs|getfilename|getfilenamewithoutextension|getextension|getdirectoryname|getfullpath|getrelativepath|combine|exists|readalltext|readalllines|readallbytes|readlines|parse|tryparse|getstring|getbytes|isnullorempty|isnullorwhitespace|toshortdatestring|touniversaltime|tolocaltime|adddays|addhours|addminutes)$/i;
const PS_MEMBER = /^(?:\w*name|\w*path|\w*id|line|length|value|values|key|keys|matches|extension|directory|message|version|source|count|trim|tostring|tolower|toupper)$/i;
/**
 * Does a piece of PowerShell only tell something? Asked the safe way round: everything that stands where a command can stand has to be on
 * a list, and so does everything that is asked of a thing ("$_.Kill()"); nothing of a thing is set, and nothing goes into a file.
 */
function tellsOnly(code: string): boolean {
  let t = "";
  const inner: string[] = [];
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === "`") i++;
    else if (c === "'") {
      const to = code.indexOf("'", i + 1);
      i = to < 0 ? code.length : to;
      t += "''";
    } else if (c === '"') {
      let j = i + 1;
      for (; j < code.length && code[j] !== '"'; j++) {
        if (code[j] === "`") j++;
        else if (code[j] === "$" && code[j + 1] === "(") {
          const to = closes(code, j + 2, true);
          inner.push(code.slice(j + 2, to));
          j = to;
        }
      }
      i = j;
      t += '""';
    } else t += c;
  }
  t = [t, ...inner.map((x) => (x.includes('"') ? (tellsOnly(x) ? "" : ">") : x))].join("\n;");
  t = t.replace(/[\d*]?>{1,2}\s*(?:\$null\b|&\d)/gi, " ");
  if (/>|(?:[\w\])]\.\w+|\])\s*(?:[-+*/]|\?\?)?=(?!=)|\.\w+\s*(?:\+\+|--)/.test(t)) return false;
  for (const m of t.matchAll(/(?:\.|::)(\w+)\(/g)) if (!PS_ASKS.test(m[1])) return false;
  // after a "=" only where it gives a name its value: not in "ffprobe -show_entries stream=codec_name"
  for (const m of t.matchAll(/(?:^|[;|&{}(\n]|(?<=(?:\$[\w:.]+|[{;\n]\s*\w+)\s{0,9}[-+*/?]{0,2})=|\b(?:return|throw|exit|in|else)(?=\s))\s*([^\s;|&{}()=]+)(?=\s*(=(?!=))?)|(?:^|[;|{}(\n=,])\s*([&.])\s/g)) {
    if (m[3]) return false; // "& $tool"
    const w = m[1];
    if (m[2] && /^\w+$/.test(w)) continue; // a name in a list: @{Name='beds'}
    if (/^(?:[$['"@!+,:\-\u0001]|\d[\d.,+*/%-]*(?:[kmgt]b)?(?:(?:\.\.|,)\S*)?$|[?%]$)/i.test(w) || ONLY_SHOWS.test(w.toLowerCase()) || PS_TELLS.test(w)) continue;
    return false;
  }
  return true;
}

/** What `sed` is told: which files it reads, and whether it only shows them. */
function sedOf(rest: Word[]): { quiet: boolean; shows: boolean; files: string[] } {
  const scripts: string[] = [];
  const files: Word[] = [];
  let quiet = false;
  let shows = true;
  for (let i = 0; i < rest.length; i++) {
    const { t, q } = rest[i];
    if (q || !/^-./.test(t)) files.push(rest[i]);
    else if (/^--(?:in-place|file)/.test(t) || /^-[nErsuz]*[if]/.test(t)) shows = false;
    else {
      if (/^-[Ersuz]*n|^--(?:quiet|silent)$/.test(t)) quiet = true;
      if (/^-[nErsuz]*e$|^--expression$/.test(t)) scripts.push(rest[++i]?.t ?? "");
      else if (/^--expression=/.test(t)) scripts.push(t.slice(13));
    }
  }
  if (!scripts.length) scripts.push(files.shift()?.t ?? "");
  // its "w hens.md" writes, its "e" runs
  if (scripts.some((x) => /(?:^|[\s;{}/|,#\d$])[gpIiMm\d]*[wWe](?:\s|$)/.test(x))) shows = false;
  return { quiet, shows, files: namesIn(files) };
}
/** What `xargs` hands its words to: "xargs -n 1 grep rhubarb" → "grep". */
function handedOn(words: Word[]): Word | undefined {
  let i = 1;
  while (i < words.length && /^-/.test(words[i].t)) i += /^-[InPdLsE]$/.test(words[i].t) ? 2 : 1;
  return words[i];
}
/** Does what comes after a "|" merely show what it is given? Where it puts it, "> beds.md", is asked apart. */
function stageShows(stage: string, ps: boolean): boolean {
  const x = stage.replace(/^[%?](?=\{)/, "$& "); // "gci|%{$_.Name}"
  const words = wordsOf(x, ps);
  const p = programOf(words[0]?.t ?? "");
  const rest = words.slice(1);
  if (p === "xargs") {
    const given = handedOn(words);
    return !!given && (/^(?:ls|stat|file|basename|dirname|echo|du)$/.test(programOf(given.t)) || stageShows(x.slice(given.at), ps));
  }
  if (p === "sed") return sedOf(rest).shows;
  if (p === "awk" || p === "gawk") return !rest.some((w) => /system\s*\(|print[^;}]*>|\|\s*(?:["&]|getline)|["']\s*\|/.test(w.t) || (!w.q && /^-(?:i|f|-)/.test(w.t)));
  if (!ONLY_SHOWS.test(p)) return false;
  if (p === "sort" && rest.some((w) => !w.q && /^-[bdfghinrsuVMR]{0,4}o|^--output/.test(w.t))) return false;
  if (p === "uniq" && namesIn(rest).length > 1) return false;
  if (/^rg$/.test(p) && rest.some((w) => /^--pre(?:=|$)/.test(w.t))) return false;
  if (/^(?:foreach-object|foreach|%)$/.test(p) && !/\{/.test(x)) return rest.every((w) => PS_MEMBER.test(w.t) || /^-(?:membername|process)$/i.test(w.t));
  return /^(?:foreach-object|foreach|%|where-object|where|\?)$/.test(p) || (ps && /[{(]/.test(x)) ? tellsOnly(x) : true;
}

type Part =
  | { how: "nothing" } // it only leads in: a folder, a value, a word on the screen
  | { how: "read"; files: string[] }
  | { how: "search"; what: string }
  | { how: "look"; says: string }
  | { how: "change"; says: string; text: string } // `text`: what stands beside a program that runs; a file written for it goes without saying
  | { how: "program"; python: boolean }
  | { how: "run"; text: string; says?: string }; // `says`: what it is for, when that is known (rule 370)
const LOOKS = /^(?:nothing|read|search|look)$/;

/** The names a command is given: no switches, nothing that is worked out only when it runs. */
function namesIn(words: Word[], takes: RegExp = TAKES): string[] {
  const names: string[] = [];
  let plain = false; // after "--" a name may begin with a "-"
  for (let i = 0; i < words.length; i++) {
    const { t, q } = words[i];
    if (!q && /^[\d*&]?>/.test(t)) {
      if (/[>|]$/.test(t)) i++;
      continue;
    }
    if (!q && /^<</.test(t)) {
      if (t === "<<<") i++;
      continue;
    }
    if (!q && /^<(?!\()/.test(t)) {
      if (t.length > 1) names.push(t.slice(1));
      continue;
    }
    if (!q && !plain && /^-/.test(t)) {
      if (t === "--") plain = true;
      else if (takes.test(t)) i++;
      continue;
    }
    names.push(...(q ? [t] : t.split(",")).filter(Boolean));
  }
  return names;
}
const plainName = (t: string): boolean => !!t && !/[$*?(){}|<>@]/.test(t) && /\w/.test(t);
/** "beds.md", "beds.md and 2 more", or `other` where no name can be told. */
function named(names: string[], other: string): string {
  const all = [...new Set(names)];
  const one = all.map(fileOf).find(plainName); // "$dir/beds.md" is beds.md, whatever the folder turns out to be
  const file = one ?? "";
  return file && file !== "." ? (all.length > 1 ? `${file} and ${all.length - 1} more` : file) : other;
}
/** The file its output goes into: "> beds.md". */
function goesInto(words: Word[]): string {
  for (let i = 0; i < words.length; i++) {
    const m = words[i].q ? null : /^[1*&]?>{1,2}\|?(.*)$/.exec(words[i].t);
    const to = m ? m[1] || words[i + 1]?.t || "" : "";
    if (to && !/^(?:&\d?|\$null|nul|\/dev\/(?:null|stderr|stdout|tty))$/i.test(to)) return to;
  }
  return "";
}

/** What a search looks for: `-e`, `-Pattern`, or its first word. */
function soughtIn(program: string, rest: Word[]): string {
  if (/^(?:select-string|sls)$/.test(program)) {
    const at = rest.findIndex((w) => !w.q && /^-pattern$/i.test(w.t));
    return (at >= 0 ? rest[at + 1]?.t : namesIn(rest, /^-(?:path|literalpath|include|exclude|context|encoding|erroraction|ea)$/i)[0]) ?? "";
  }
  if (program === "findstr") {
    const words = rest.find((w) => /^\/c:/i.test(w.t));
    return words ? words.t.slice(3) : (namesIn(rest.filter((w) => !/^\/\w/.test(w.t)))[0] ?? "");
  }
  const at = rest.findIndex((w) => !w.q && /^(?:-[a-zA-Z]*e|--regexp)$/.test(w.t));
  if (at >= 0) return rest[at + 1]?.t ?? "";
  const given = rest.find((w) => /^--regexp=/.test(w.t));
  if (given) return given.t.slice(9);
  if (rest.some((w) => !w.q && /^(?:-[a-zA-Z]*f|--file(?:=.*)?)$/.test(w.t))) return ""; // it stands in a file
  return namesIn(rest, program === "rg" ? /^-(?:[a-zA-Z]*[gtTABCmjMd]|-glob|-iglob|-type|-type-not|-max-count|-max-depth|-context|-after-context|-before-context)$/ : /^-(?:[a-zA-Z]*[ABCmd]|-max-count|-context|-after-context|-before-context|-include|-exclude|-exclude-dir)$/)[0] ?? "";
}

/** Programs that only tell something, though their steps keep their own words. */
const TELLS = /^(?:cygpath|date|seq|basename|dirname|realpath|readlink|hostname|whoami|uname|id|nproc|expr|bc|jq|tr|cut|printenv|mktemp|ffprobe|ssh-agent|diff|cmp|comm|file|md5sum|sha\d+sum|cksum|(?:node|npm|python\d?|py|git|pnpm|yarn) (?:-v|--version)|npm (?:root|prefix|view|ls|config get)|git (?:-C \S+ )?(?:rev-parse|log|show|diff|status|ls-files|ls-tree|ls-remote|describe|config --get|remote get-url|remote -v|merge-base|rev-list|cat-file|symbolic-ref|name-rev|shortlog|blame|grep|branch (?:--show-current|--list|-a|-r|-v+)))(?=\s|$)/i;
function askingOnly(x: string): boolean {
  if (TELLS.test(x)) return true;
  const asks = x.replace(/\s-[a-zA-Z]*o\s*(?:\/dev\/null|nul|\$null)\b/gi, " ").replace(/\s-X\s*GET\b/g, " ");
  return /^curl(?:\.exe)?\s/i.test(x) && !/\s-[a-zA-Z]*[XdFToOK]|\s--(?:request|data|form|upload|output|remote|json|config)/.test(asks);
}
/** What stands in brackets in a command and is carried out first: $(…), `…`, <(…), in PowerShell also (…). */
function insides(s: string, ps: boolean): string[] {
  const all: string[] = [];
  let inText = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "`") {
      const to = ps ? i + 1 : s.indexOf("`", i + 1);
      if (!ps) all.push(s.slice(i + 1, to < 0 ? s.length : to));
      i = to < 0 ? s.length : to;
    } else if (c === "\\" && !ps) i++;
    else if (c === "'" && !inText) {
      const to = s.indexOf("'", i + 1);
      i = to < 0 ? s.length : to;
    } else if (c === '"') inText = !inText;
    else {
      const opens = s[i + 1] === "(" && (c === "$" || (!inText && /[<>]/.test(c))) ? 2 : ps && !inText && c === "(" ? 1 : 0;
      if (!opens) continue;
      const to = closes(s, i + opens, ps);
      const inner = s.slice(i + opens, to);
      if (!ps && inner[0] === "(") all.push(...insides(inner, ps)); // $((3 + 4)) is a sum
      else all.push(inner);
      i = to;
    }
  }
  return all.filter((x) => x.trim());
}

/**
 * Rule 370: what a command that many sessions use is for. 530 of one computer's steps in three weeks read "Running git show 9f1c2e:lib/…"
 * or "Running npx tsc --noEmit"; whoever reads the Hub knows neither. "" = its own words stay. That is so on purpose for whatever can
 * lose something or reaches others ("git reset", "git push --force", "npm publish", "gh pr merge"): there the command itself is what counts.
 */
const TESTING = "Running the tests";
const CHECKING = "Checking the code for mistakes";
const TIDYING = "Tidying the code";
const BUILDING = "Building the app";
const STARTING = "Starting the app";
const INSTALLING = "Installing what it needs";
/** A program's file that is a test, by its name: "test-beds.mjs", "beds.spec.ts", "beds_test.py". */
const TEST_FILE = /^(?:test[-_.].+|.+[-_.](?:tests?|spec))\.\w{1,4}$/i;
/** What a project calls its own scripts: "test:unit", "build", "dev"; "buildAndDeploy" is two words more. */
const scriptSays = (script: string): string => {
  const name = script.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
  return /(?:^|[:_-])(?:fix|write|update|publish|deploy|release|clean|reset|push|migrate)(?![a-z])/.test(name) ? ""
  : /^(?:tests?|e2e|unit)(?![a-z])/.test(name) ? TESTING
  : /^build(?![a-z])/.test(name) ? BUILDING
  : /^(?:dev|start|serve|preview)(?![a-z])/.test(name) ? STARTING
  : /^(?:lint|type-?check|check|tsc|types)(?![a-z])/.test(name) ? CHECKING
  : /^(?:format|fmt)(?![a-z])/.test(name) ? TIDYING
  : "";
};
/** "npm run build -- --publish always", "make build push", "msbuild /t:Publish": it does more than its name says, and that reaches others */
const sendsToo = (w: Word): boolean => (!w.q || w.t[0] === "-") && !/\.\w{1,5}$|\w[\\/]\w/.test(w.t) && /^(?:[-/]+\w*[:=])?[-/]*(?:publish|deploy|push|upload)/i.test(w.t);
/** The words that are neither a switch, nor a switch's own value, nor where its output goes. */
const plainOf = (rest: Word[], takes: RegExp): string[] => namesIn(rest, takes);
const has = (rest: Word[], what: RegExp): boolean => rest.some((w) => !w.q && what.test(w.t));

const GIT_TAKES = /^(?:-C|--git-dir|--work-tree|-n|--max-count|--format|--pretty|--since|--until|--author|-S|-G|-L|-U|--contains|--sort)$/;
/** What git only tells, in words; null = it does more than that, or it can't be told. */
function gitLooks(rest: Word[]): Part | null {
  const [sub = "", ...more] = plainOf(rest, GIT_TAKES);
  const at = rest.findIndex((w) => w.t === sub);
  const own = rest.slice(at + 1);
  // a setting given on the way ("-c core.pager=…") or a switch can have it run a program or write a file
  if (at < 0 || has(rest.slice(0, at), /^(?:-c|--config-env|--exec-path)/) || has(own, /^(?:--output|--ext-diff|--textconv|--open-files-in-pager|--upload-pack|--exec|-O)/)) return null;
  const look = (says: string): Part => ({ how: "look", says });
  const shown = sub === "show" ? more.map((x) => /^[^:]+:(.+)$/.exec(x)?.[1] ?? "").filter(Boolean) : [];
  if (shown.length) return { how: "read", files: shown }; // "git show main:garden/beds.md"
  if (/^(?:status|diff|show)$/.test(sub)) return look("Looking at what changed");
  if (/^(?:log|blame|shortlog|whatchanged|range-diff)$/.test(sub)) return look("Looking at the project's history");
  if (sub === "grep") return { how: "search", what: soughtIn("grep", own) };
  if (/^(?:ls-files|ls-tree)$/.test(sub)) return look("Looking through the files");
  if (/^(?:rev-parse|rev-list|ls-remote|describe|merge-base|cat-file|for-each-ref|name-rev|check-ignore|count-objects)$/.test(sub)) return look("Looking where the project stands");
  if (sub === "branch" && !more.length && !has(own, /^(?:-[a-zA-Z]*[dDmMcCfu]|--(?:delete|move|copy|force|set|unset|edit|track))/)) return look("Looking at its branches");
  if ((/^(?:stash|worktree)$/.test(sub) && more[0] === "list") || (sub === "remote" && /^(?:|get-url|show)$/.test(more[0] ?? "")) || (sub === "config" && has(own, /^(?:--get(?:-all|-regexp)?|--list|-l)$/))) return look("Looking where the project stands");
  return null;
}
function gitSays(rest: Word[]): string {
  const [sub = "", ...more] = plainOf(rest, GIT_TAKES);
  // a switch counts in quotes as well, and among others: "-uf", "-qf"
  const given = (what: RegExp): boolean => rest.some((w) => what.test(w.t));
  const hard = given(/^(?:-[a-zA-Z]*f[a-zA-Z]*|--force\S*|--discard-changes)$/);
  const forced = hard || given(/^(?:-[a-zA-Z]*[dD][a-zA-Z]*|--abort|--quit|--mirror|--prune|--delete|-c|--config-env\S*)$/);
  if (/^(?:add|commit)$/.test(sub)) return forced && sub === "commit" ? "" : "Saving its work as a commit";
  if (sub === "fetch" || sub === "pull") return "Getting the newest code";
  if (sub === "clone") return "Copying a repository to this computer";
  if (!hard && ((sub === "checkout" && has(rest, /^-b$/)) || (sub === "switch" && has(rest, /^(?:-c|--create)$/)))) return "Starting a branch";
  if (forced) return "";
  if (sub === "push") return more.some((x) => /^[+:]/.test(x)) ? "" : "Sending its work to the repository";
  if (sub === "switch" && !has(rest, /^(?:-C|--force-create)$/)) return "Going to another branch";
  return sub === "merge" ? "Bringing two branches together" : "";
}

/** Where a request goes, in words: a program on this computer, or a site. */
function askedOf(rest: Word[]): string {
  const url = rest.map((w) => w.t).find((t) => /^https?:\/\//i.test(t)) ?? rest.map((w) => w.t).find((t) => /^(?:localhost|127\.0\.0\.1|[\w-]+(?:\.[\w-]+)+)(?:[:/]|$)/i.test(t)) ?? "";
  if (/^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?=[:/?#]|$)/i.test(url)) return "Asking a program on this computer";
  const site = /[$`]/.test(url.slice(0, 40)) ? "" : siteOf(url);
  // ".../bot1/sendMessage?text=hi", "...?action=delete": asked for like a page, and it does something there
  if (/[/_.?&=-](?:send|delete|remove|trigger|cancel|purge|publish|(?:un)?subscribe|(?:web)?hooks?)(?=[A-Z/_.?&=-]|$)/.test(url.replace(/^https?:\/\/[^/?#]*/i, ""))) return `Sending a request to ${site || "a website"}`;
  return site ? `Reading a page on ${site}` : "Reading a web page";
}
const WEB = /^(?:curl|wget|invoke-webrequest|iwr|invoke-restmethod|irm)$/;
/** Does this request of wget's or PowerShell's change or send something? "--method=DELETE", "-Method:Put", "-CustomMethod PURGE", "-Body $b" */
function sendsOff(rest: Word[]): boolean {
  return rest.some((w, i) => {
    if (/^(?:--(?:post|body)-\S*|-(?:b|bo|bod|body|inf\w*|fo|for|form)(?::.*)?)$/i.test(w.t)) return true;
    const how = /^(?:--method(?:=(.*))?|-(?:me\w*|cu\w*)(?::(.*))?)$/i.exec(w.t);
    return Boolean(how) && !/^(?:get|head|default)$/i.test(how![1] || how![2] || rest[i + 1]?.t || "");
  });
}
/** A file fetched from the web, "Downloading hens.zip"; "" = not that, or it sends something. */
function downloads(program: string, rest: Word[]): string {
  if ((program !== "curl" && sendsOff(rest)) || has(rest, /^(?:-X|--request)$/i) || has(rest, /^(?:-d|-F|-T|--data\S*|--form\S*|--upload-file|--json|--post-\S*)$/i) || (program === "curl" && has(rest, /^-[a-zA-Z]*[XdFTK]/))) return "";
  const at = rest.findIndex((w) => !w.q && (program === "curl" ? /^(?:-[a-zA-Z]*o|--output)$/ : program === "wget" ? /^(?:-[a-zA-Z]*O|--output-document)$/ : /^-o(?:ut\w*)?$/i).test(w.t));
  const named1 = at >= 0 ? fileOf(rest[at + 1]?.t) : "";
  if (at >= 0) return /^(?:null|nul|\$null|-)$/i.test(named1) ? "" : `Downloading ${plainName(named1) ? named1 : "a file"}`;
  return (program === "curl" && has(rest, /^(?:-[a-zA-Z]*O|--remote-name)$/)) || (program === "wget" && !has(rest, /^(?:--spider|-[a-zA-Z]*O-)$/)) ? "Downloading a file" : "";
}

const GH_TAKES = /^(?:-R|--repo|-L|--limit|--json|-q|--jq|-t|--template|-b|--branch|-w|--workflow|-s|--state)$/;
/** What a command is for, from its own words; "" = they stay. */
function purpose(all: Word[]): string {
  const says = purposeOf(all);
  return [TESTING, CHECKING, TIDYING, BUILDING, STARTING].includes(says) && all.slice(1).some(sendsToo) ? "" : says;
}
function purposeOf(all: Word[]): string {
  let ws = all;
  const name = () => programOf(ws[0]?.t ?? "");
  // what only starts another program: "npx tsc", "pnpm exec vitest", "uv run pytest", "python -m pytest"
  for (let i = 0; i < 3; i++) {
    const p = name();
    const sub = ws[1]?.t ?? "";
    let from = 0;
    if (/^(?:npx|bunx|pnpx)$/.test(p)) from = 1;
    else if (/^(?:pnpm|yarn|npm)$/.test(p) ? /^(?:exec|dlx)$/.test(sub) : /^(?:uv|poetry|pipenv|bundle)$/.test(p) && /^(?:run|exec)$/.test(sub)) from = 2;
    else if (/^(?:python[\d.]*|py)$/.test(p) && sub === "-m") from = 2;
    if (!from) break;
    while (from < ws.length && /^(?:-y|--yes|--no-install|--|-q|--quiet)$/.test(ws[from].t)) from++;
    if (/^-/.test(ws[from]?.t ?? "-")) return ""; // a switch that may bring anything
    ws = ws.slice(from);
  }
  const p = name();
  const rest = ws.slice(1);
  if (p === "git") return gitSays(rest);
  const [first = "", second = "", ...others] = plainOf(rest, /^(?:gh)$/.test(p) ? GH_TAKES : /^(?:--prefix|--dir|--cwd|-C|--filter|-F|-w|--workspace)$/);
  if (/^(?:jest|vitest|pytest|mocha|ava|phpunit|rspec|ctest|tox|unittest|karma)$/.test(p) || (p === "playwright" && first === "test") || (p === "cypress" && first === "run")) return TESTING;
  if (/^(?:tsc|vue-tsc)$/.test(p)) return has(rest, /^(?:-b|--build|--outDir|--init|-w|--watch)$/) ? "" : CHECKING;
  if (/^(?:eslint|stylelint|biome|ruff|mypy|pyright|flake8|pylint|shellcheck|oxlint|svelte-check|prettier|black)$/.test(p)) {
    if (has(rest, /^--(?:fix\S*|write|unsafe-fixes)$|^-w$/) || first === "format" || (p === "black" && !has(rest, /^--(?:check|diff)$/))) return TIDYING;
    return p === "prettier" && !has(rest, /^(?:--check|-c|--list-different|-l)$/) ? "" : CHECKING;
  }
  if (/^(?:webpack|rollup|tsup|msbuild)$/.test(p)) return BUILDING;
  if (/^(?:next|vite|astro|nuxt|nuxi|expo|ng|remix)$/.test(p)) return first === "build" ? BUILDING : /^(?:dev|start|preview|serve)$/.test(first) || (p === "vite" && !first) ? STARTING : first === "lint" ? CHECKING : "";
  if (/^(?:npm|pnpm|yarn|bun)$/.test(p)) {
    if (has(rest, /^(?:-g|--global)$/)) return "";
    if (/^(?:run|run-script)$/.test(first)) return scriptSays(second);
    if (/^(?:install|i|ci|add)$/.test(first) || (p === "yarn" && !first)) return INSTALLING;
    return /^(?:test|t|start)$/.test(first) || p !== "npm" ? scriptSays(first === "t" ? "test" : first) : "";
  }
  if (/^pip[\d.]*$/.test(p)) return first === "install" ? INSTALLING : "";
  if (p === "uv") return /^(?:sync|add)$/.test(first) || (first === "pip" && second === "install") ? INSTALLING : "";
  if (/^(?:poetry|bundle|composer|pipenv)$/.test(p)) return first === "install" ? INSTALLING : "";
  if (/^(?:cargo|go|dotnet|deno|mvn|mvnw|gradle|gradlew|make)$/.test(p)) {
    if ([second, ...others].some((x) => /^(?:clean|deploy|publish|install|release)$/.test(x))) return "";
    return /^(?:test|tests)$/.test(first) ? TESTING : /^(?:build|assemble|package|all)$/.test(first) || (p === "make" && !first) ? BUILDING : /^(?:check|clippy|vet|lint)$/.test(first) ? CHECKING : /^(?:fmt|format)$/.test(first) ? TIDYING : "";
  }
  if (p === "gh") return first === "pr" && second === "create" ? "Opening a pull request" : first === "repo" && second === "clone" ? "Copying a repository to this computer" : "";
  if (p === "ffmpeg") {
    const to = [...rest].reverse().find((w) => !/^(?:-.*|\d?>.*|\/dev\/null)$/.test(w.t))?.t ?? "";
    if (/:\/\//.test(to)) return ""; // "rtmp://…": it goes out live
    const out = fileOf(to);
    return /\.(?:mp4|mov|webm|mkv|avi|gif|mp3|wav|m4a|aac|ogg|opus|flac|png|jpe?g|webp)$/i.test(out) && plainName(out) ? `Making ${out}` : "Working on a clip";
  }
  // what it starts is given something to do, "cmd /c rmdir …", "git push --force": that is what counts
  if (/^(?:start-process|saps)$/.test(p)) return rest.some((w) => /^-(?:a\w*|verb)(?::.*)?$/i.test(w.t)) || namesIn(rest, /^-(?:windowstyle|workingdirectory|redirect\w*)$/i).length > 1 ? "" : "Starting a program";
  if (/^(?:start-scheduledtask|start-service)$/.test(p)) return "Starting a program";
  if (/^(?:taskkill|pkill|killall|stop-process|spps|kill)$/.test(p)) return has(rest, /^-(?:0|l|L)$/) ? "" : "Stopping a program";
  return WEB.test(p) ? downloads(p, rest) : "";
}
/** Does GitHub's own program only tell something? */
function ghLooks(rest: Word[]): boolean {
  const [first = "", second = ""] = plainOf(rest, GH_TAKES);
  if (first === "api") return !has(rest, /^(?:-X|--method|-f|-F|--field|--raw-field|--input)/);
  return first === "search" || (/^(?:run|pr|issue|repo|release|workflow|auth)$/.test(first) && /^(?:list|ls|view|status|checks|diff|watch)$/.test(second) && !has(rest, /^(?:-t|--show-token|--web)$/));
}

const DEEPEST = 5;
/** What a command line does, command by command; null = it can't be read for certain. */
function partsOf(line: string, depth: number): Part[] | null {
  if (depth > DEEPEST) return null;
  const open: { yes?: boolean } = {};
  const ps = POWERSHELL.test(line.replace(/"(?:[^"\\`]|[\\`][^])*"|'[^']*'/g, '""')); // a text may speak of a "new-tab"
  const pieces = cut(line, false, ps, open);
  if (open.yes || pieces.some((p) => /^(?:case|select)\s+(?!\()/.test(p))) return null;
  const mine = new Set([...line.matchAll(/\bfunction\s+([\w-]+)|(?:^|[;\n])\s*([\w-]+)\s*\(\s*\)\s*\{/gi)].map((m) => (m[1] ?? m[2]).toLowerCase())); // what the program itself names
  return pieces.flatMap((p): Part[] => (mine.has(programOf(wordsOf(p.slice(0, 80), ps)[0]?.t ?? "")) ? [{ how: "program", python: false }] : pieceParts(p, ps, depth)));
}

/** One command: what it does itself, and whether what it has carried out first, "$(npm publish)", is more than a look. */
function pieceParts(whole: string, ps: boolean, depth: number): Part[] {
  const parts = ownParts(whole, ps, depth);
  if (parts.some((p) => p.how === "run" || p.how === "program")) return parts;
  const more = hidden(whole, ps, depth);
  const text = whole.replace(/^(?:do|then|else)\s+/, "");
  if (more === "run" && !ps && depth < DEEPEST) {
    // R=$(npm publish): what runs there, by its own name
    const inner = /^(?:(?:export|local)\s+)?\w+=("?)\$\(([^]*)\)\1$/.exec(text);
    const from = inner ? text.indexOf("$(") + 2 : 0;
    const does = inner && closes(text, from) === text.length - 1 - inner[1].length ? partsOf(inner[2], depth + 1) : null;
    if (does?.some((p) => p.how === "run" || p.how === "change")) return does;
  }
  return more === "run" ? [{ how: "run", text }] : more === "program" ? [{ how: "program", python: false }] : parts;
}
/** What stands in a command's brackets: "" = it only tells something, a program written there, or something that runs. */
function hidden(whole: string, ps: boolean, depth: number): "" | "program" | "run" {
  let worst: "" | "program" | "run" = "";
  for (const x of insides(whole, ps)) {
    if (ps && tellsOnly(x)) continue;
    const open: { yes?: boolean } = {};
    const inner = cut(x, false, ps, open);
    if (open.yes || depth >= DEEPEST) return "run";
    for (const one of inner) {
      const does = pieceParts(one, ps, depth + 1);
      if (does.every((p) => LOOKS.test(p.how))) continue;
      const stages = cut(one, true, ps);
      if (!stages.some((y) => goesInto(wordsOf(y, ps))) && stages.every((y, i) => (i === 0 && askingOnly(y)) || stageShows(y, ps)) && !hidden(one, ps, depth + 1)) continue;
      if (does.some((p) => p.how !== "program" && !LOOKS.test(p.how))) return "run";
      worst = "program";
    }
  }
  return worst;
}

/** What a shell is given to carry out, `bash -lc "…"`; "" = a file, or nothing that can be told. */
function givenTo(program: string, words: Word[], head: string): string {
  const text = (i: number): string => {
    const w = words[i];
    if (!w) return "";
    const raw = head.slice(w.at, w.to);
    const all = /^"(?:[^"\\]|\\[^])*"$/.test(raw) ? raw.slice(1, -1).replace(/\\(["\\$`])/g, "$1") : /^'[^']*'$/.test(raw) ? raw.slice(1, -1) : "";
    return all && (program !== "powershell" && program !== "pwsh" && program !== "cmd" ? true : i === words.length - 1 || /^[\d*&]?>/.test(words[i + 1].t)) ? all : head.slice(w.at);
  };
  for (let i = 0; i < words.length; i++) {
    const { t, q } = words[i];
    if (program === "cmd") {
      if (/^\/{1,2}[ck]$/i.test(t)) return text(i + 1);
      if (!/^\/{1,2}\w/.test(t)) return "";
    } else if (program === "powershell" || program === "pwsh") {
      if (!q && /^-(?:c|command|cwa|commandwithargs)$/i.test(t)) return text(i + 1);
      if (!q && /^-(?:f|file|e|ec|en\w*)$/i.test(t)) return "";
      if (!q && /^-(?:ex\w*|ep|w|wi\w*|v|version|inputformat|outputformat|workingdirectory|wd|settingsfile|configurationname)$/i.test(t)) i++;
      else if (q || !/^-/.test(t)) return /\.ps1$/i.test(t) || t.startsWith("<<") || t === "-" ? "" : text(i);
    } else {
      if (!q && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(t)) return text(i + 1);
      if (!q && /^-[a-zA-Z]*[oO]$/.test(t)) i++;
      else if (q || !/^[-+]/.test(t)) return "";
    }
  }
  return "";
}

function ownParts(whole: string, ps: boolean, depth: number): Part[] {
  // the shell's own "for … do … done" and "if … then … fi": what stands in them counts
  const inner = /^(?:while|until|if|elif)\s+(?!\()([^]*)$/.exec(whole)?.[1] ?? /^(?:do|then|else)\s+(?![({])([^]*)$/.exec(whole)?.[1];
  const piece = (inner ?? whole).replace(/^!\s+/, "");
  const writing = (names: string[]): Part => ({ how: "change", says: `Writing ${named(names, "a file")}`, text: "" });
  const written = (ws: Word[]): Part => writing(namesIn(ws, /^-(?:encoding|value|width|append|inputobject)$/i).slice(0, 1));
  if (/^(?:for\s+\w+\s+in\b|(?:done|fi)\b|(?:do|then|else)$|\[\[?\s|(?:test|read|:|true)(?:\s|$)|[\d*&]?>)/.test(piece)) {
    const on = cut(piece, true, ps);
    const to = on.map((x) => goesInto(wordsOf(x, ps))).filter(Boolean).pop();
    const end = on.length > 1 ? wordsOf(on[on.length - 1], ps) : [];
    if (SAVES.test(programOf(end[0]?.t ?? "")) && on.slice(1, -1).every((x) => stageShows(x, ps))) return [written(end.slice(1))];
    return [!on.slice(1).every((x) => stageShows(x, ps)) ? { how: "run", text: piece } : to ? writing([to]) : { how: "nothing" }]; // "done | xargs rm"
  }
  if (/^[\w-]+\s*\(\s*\)\s*\{/.test(piece)) return [{ how: "program", python: false }];
  // PowerShell's "&" before a program says nothing
  const s = piece.replace(/^[&.]\s+/, "").trim();
  const stages = cut(s, true, ps);
  const head = stages[0] ?? "";
  let words = wordsOf(head, ps);
  const lastWords = wordsOf(stages[stages.length - 1] ?? "", ps);
  const last = stages.length > 1 ? programOf(lastWords[0]?.t ?? "") : "";
  const python = (t: string) => /^(?:python[\d.]*|py|pypy\d*)$/.test(programOf(t));
  const saves = SAVES.test(last) && stages.slice(1, -1).every((x) => stageShows(x, ps));
  const shows = stages.slice(1).every((x) => stageShows(x, ps));
  const into = stages.map((x) => goesInto(wordsOf(x, ps))).filter(Boolean).pop() ?? "";
  const asItStands: Part[] = [{ how: "run", text: s }];
  /** What stands in a shell or in brackets of its own, and where its words go from there. */
  const wrapped = (parts: Part[] | null): Part[] => {
    if (!parts || !(shows || saves)) return asItStands;
    if (!parts.every((p) => LOOKS.test(p.how))) return parts;
    return saves ? [written(lastWords.slice(1))] : into ? [writing([into])] : parts;
  };

  // a text written out in the command itself: a program, or a file's new words
  if (head.startsWith(TEXT_HERE)) {
    if (saves) return [written(lastWords.slice(1))];
    const by = stages.slice(1).map((x) => wordsOf(x.replace(/^&\s*/, ""), ps)[0]?.t ?? "");
    if (by.some(python)) return [{ how: "program", python: true }];
    return by.length && !shows && !by.some((t) => /^(?:node|deno|bun|tsx)$/.test(programOf(t)) || SHELL.test(programOf(t))) ? asItStands : [{ how: "program", python: false }];
  }
  if (/^\(/.test(head)) {
    const to = closes(head, 1, ps);
    if (to >= head.length) return asItStands;
    const after = head.slice(to + 1);
    const asked = after.replace(/[\d*&]?>{1,2}\|?\s*\S*/g, " "); // ".Length", "-replace 'a', 'b'"
    return wrapped(asked.trim() && !tellsOnly(`$x${asked}`) ? null : partsOf(head.slice(1, to), depth + 1));
  }
  if (/^(?:'[^']*'|"[^"]*")$/.test(head)) {
    // PowerShell prints a text that stands alone; a program's address is that program
    if (saves) return [written(lastWords.slice(1))];
    if (shows && !/\.(?:exe|cmd|bat|sh|ps1)["']$/i.test(head)) return [into ? writing([into]) : { how: "nothing" }];
  }
  const value = /^\$(?:env:|global:|script:)?\w+\s*=\s*([^]*)$/i.exec(s);
  if (value) {
    const v = value[1].trim();
    const known = /^(?:'[^']*'|"[^"]*"|[\w.:\\/-]+|\$[\w.]+|@\([\w\s,.'":\\/-]*\)|\(?(?:Join-Path|Resolve-Path|Split-Path|Get-Date|Get-Location)\b[^;|]*)$/i.test(v);
    return [known ? { how: "nothing" } : { how: "program", python: false }];
  }
  if (ps && /^\$[\w.:]+$/.test(s)) return [{ how: "nothing" }]; // tells its value; a shell would carry it out
  if (/^(?:\$ErrorActionPreference|\$ProgressPreference|\[Console\]::\w+\s*=|exit\b)/i.test(s)) return [{ how: "nothing" }];
  if (/^if\s*\(\s*(?:-not\s*|!\s*)?\$(?:LASTEXITCODE\b|\?)/i.test(s) && tellsOnly(s)) return [{ how: "nothing" }]; // only leaves when it went wrong
  if (/^(?:[$[@{]|(?:foreach|if|while|for|switch|elseif)\s*\(|(?:function|filter|param|try|catch|else|class)\b)/i.test(s)) return [{ how: "program", python: false }];
  // NAME=value before a command
  while (words.length && !words[0].q && /^\w+=/.test(words[0].t)) words = words.slice(1);
  if (!words.length) return [{ how: "nothing" }];

  const program = programOf(words[0].t);
  // what only times or shields another program: "timeout 60 npm test"
  if (/^(?:g?timeout|time|nice|nohup|stdbuf|winpty|env)$/.test(program) && depth < DEEPEST) {
    if (program === "timeout" && /^\/t$/i.test(words[1]?.t ?? "")) return [{ how: "nothing" }]; // Windows' own: it waits
    let i = 1;
    while (i < words.length && !words[i].q && /^(?:-|\w+=|\d+(?:\.\d+)?[smhd]?$)/.test(words[i].t)) i += /^-[nsku]$/.test(words[i].t) && program !== "time" ? 2 : 1;
    if (i < words.length && !/^[\d*&]?[<>]/.test(words[i].t)) return ownParts([head.slice(words[i].at), ...stages.slice(1)].join(" | "), ps, depth + 1);
  }
  // cmd's "/q" and "/s" are no names
  const cmds = /^(?:del|erase|rd|copy|xcopy|robocopy|findstr)$/.test(program) ? /^\/{1,2}[a-z]{1,7}(?::\S*)?$/i : /^(?:rmdir|move|ren|dir|type|tree|more|md|mkdir)$/.test(program) ? /^\/{1,2}[a-z](?::\S*)?$/i : null;
  const all = words.slice(1);
  const rest = cmds && program !== "findstr" ? all.filter((w) => !cmds.test(w.t)) : all;

  if (SHELL.test(program)) {
    const given = givenTo(program, rest, head);
    if (given) return wrapped(partsOf(given, depth + 1));
  }
  const gives = /^(?:echo|printf|write-output|write-host|cat|type|get-content|gc)$/.test(program);
  if (gives && saves) return [written(lastWords.slice(1))];
  if (SAVES.test(program) && shows) return [written(rest)];
  const leads =
    /^(?:cygpath|basename|dirname|realpath|hostname|whoami|cd|chdir|set-location|push-location|pop-location|pushd|popd|export|set|unset|echo|printf|write-output|write-host|start-sleep|sleep|clear|chcp|setlocal|get-location|pwd|get-date|date|break|continue|return|wait|shift|throw)$/.test(program) ||
    (/^(?:source|\.)$/.test(program) && /(?:^|[\\/])(?:activate(?:\.\w+)?|\.env[\w.]*|\.(?:bash|zsh)?rc|\.(?:bash_)?profile|nvm\.sh)$/i.test(rest[0]?.t ?? "")) ||
    (/^activate(?:\.\w+)?$/.test(program) && !rest.length) ||
    (program === "import-module" && !rest.some((w) => /[\\/]|\.psm?1$/i.test(w.t))); // one of the folder's own is a program
  const findOnly = program === "find" && !/\s-(?:delete|exec|ok|fprint|fls)/.test(head);
  const looks = gives || leads || findOnly || SEARCHES.test(program) || /^(?:head|tail|less|more|nl|wc|get-childitem|gci|ls|dir|tree|get-item|gi|test-path|resolve-path|stat|du|df|get-itemproperty|get-filehash|get-command|gcm|where|which|get-psdrive|get-volume|nvidia-smi|get-process|tasklist|get-nettcpconnection|netstat|ps)$/.test(program);
  const sed = program === "sed" ? sedOf(rest) : null;
  const git = program === "git" ? gitLooks(rest) : null;
  const asks = WEB.test(program) && (program === "curl" ? askingOnly(head) : !downloads(program, rest) && !sendsOff(rest)) ? askedOf(rest) : program === "gh" && ghLooks(rest) ? "Looking at GitHub" : "";
  const sifts = /^(?:cut|tr|awk|gawk|jq|sort|uniq|column)$/.test(program) && stageShows(head, ps);
  const prints = !!sed?.shows && (sed.quiet || sed.files.length > 0);
  if (shows && into && (looks || git || asks || sifts || prints)) return [writing([into])];
  if (saves && (looks || git || asks || sifts)) return [written(lastWords.slice(1))];
  if (leads && shows) return [{ how: "nothing" }];
  if (program === "add-type") return [/^-a/i.test(rest[0]?.t ?? "") ? { how: "nothing" } : { how: "program", python: false }];

  if (shows && !into) {
    const sift = stages
      .slice(1)
      .map((x) => wordsOf(x, ps))
      .map((ws) => (programOf(ws[0]?.t ?? "") === "xargs" ? ws.slice(ws.indexOf(handedOn(ws) ?? ws[0])) : ws))
      .find((ws) => SEARCHES.test(programOf(ws[0]?.t ?? "")));
    if (sift && (findOnly || /^(?:get-content|gc|cat|type|get-childitem|gci|ls|dir)$/.test(program))) return [{ how: "search", what: soughtIn(programOf(sift[0].t), sift.slice(1)) }];
    if (/^(?:get-content|gc|cat|type|head|tail|less|more|nl|wc)$/.test(program)) {
      const files = namesIn(rest, /^(?:head|tail)$/.test(program) ? /^-[nc]$/ : TAKES);
      return [!files.length && rest.some((w) => !w.q && /^<</.test(w.t)) ? { how: "nothing" } : { how: "read", files }];
    }
    if (sed && prints) return [{ how: "read", files: sed.files }];
    if (sifts) {
      const fed = rest.flatMap((w, i) => (w.q || !/^<(?![<(])/.test(w.t) ? [] : [w.t.slice(1) || rest[i + 1]?.t || ""]));
      const names = namesIn(rest, /^-(?:d|f|c|b|k|t|F|v|s|-delimiter|-fields|-arg|-argjson|-key|-separator)$/);
      return [{ how: "read", files: program === "tr" ? fed : /^(?:awk|gawk|jq)$/.test(program) ? names.slice(1) : names }];
    }
    if (git) return [git];
    if (asks) return [{ how: "look", says: asks }];
    if (/^(?:diff|cmp|comm|compare-object)$/.test(program) && !has(rest, /^--output/)) return [{ how: "look", says: "Comparing files" }];
    if (program === "ffprobe") return [{ how: "look", says: "Looking at a clip" }];
    if (SEARCHES.test(program) && !rest.some((w) => /^--pre(?:=|$)/.test(w.t))) {
      if (rest.some((w) => w.t === "--files")) return [{ how: "look", says: "Looking through the files" }];
      return [{ how: "search", what: soughtIn(program, rest) }];
    }
    if (findOnly || /^(?:get-childitem|gci|ls|dir|tree|get-item|gi|test-path|resolve-path|stat|du|get-itemproperty|get-filehash)$/.test(program)) return [{ how: "look", says: "Looking through the files" }];
    if (/^(?:get-command|gcm|where|which)$/.test(program) || (program === "command" && rest[0]?.t === "-v")) return [{ how: "look", says: "Looking which programs there are" }];
    if (/^(?:get-psdrive|get-volume|df)$/.test(program)) return [{ how: "look", says: "Looking how much room there is" }];
    if (program === "nvidia-smi") return [{ how: "look", says: "Looking at the graphics card" }];
    if (/^(?:get-process|tasklist|get-nettcpconnection|netstat|ps)$/.test(program)) return [{ how: "look", says: "Looking at what is running" }];
  }
  const does = /^(?:copy-item|cpi|cp|copy|robocopy|xcopy)$/.test(program) ? "Copying" : /^(?:move-item|mi|mv|move|rename-item|rni|ren)$/.test(program) ? "Moving" : /^(?:remove-item|ri|rm|del|erase|rmdir|rd)$/.test(program) ? "Deleting" : "";
  if (does && stages.length === 1 && !all.some((w) => /^\/(?:mir|purge|mov|move)$/i.test(w.t))) {
    const first = rest.some((w) => !w.q && /^(?:-t|--target-directory(?:=.*)?|-destination)$/i.test(w.t)); // where to was said first
    const names = namesIn(rest, first ? /^(?:-t|--target-directory|-destination|-filter|-include|-exclude|-erroraction|-ea)$/i : TAKES);
    const to = does !== "Deleting" && names.length > 1 && !first ? names.slice(0, -1) : names;
    return [{ how: "change", says: `${does} ${named(to, "files")}`, text: s }];
  }
  if (sed && !sed.shows && stages.length === 1 && has(rest, /^(?:-[nErsuz]*i|--in-place)/)) return [{ how: "change", says: `Changing ${named(sed.files, "files")}`, text: s }];
  if (program === "touch" && stages.length === 1) return [{ how: "change", says: `Making ${named(namesIn(rest, /^-[dtr]$/), "a file")}`, text: s }];
  if (/^(?:mkdir|md)$/.test(program) || (program === "new-item" && /\bdirectory\b/i.test(head))) return shows && !into ? [{ how: "look", says: "Making a folder" }] : asItStands;
  if (program === "new-item" && stages.length === 1) return [written(rest.filter((w) => !/^(?:-itemtype|file)$/i.test(w.t)))];

  // what runs, by its own name: without what starts it, where its words go and what merely shows them
  const ownWords = shows || saves;
  const runIt = (text: string, says = ownWords ? purpose(words) : ""): Part[] => [{ how: "run", ...(says ? { says } : {}), text: [into ? text.replace(/\s+[\d*&]?>{1,2}\s*[\w.:\\/-]+$/, "") : text.trim(), ...(shows ? [] : stages.slice(1))].join(" | ") }];
  const runs = /^(?:node|deno|bun|tsx)$/.test(program) || SHELL.test(program);
  if ((python(words[0].t) || runs) && !/\s(?:--check\b|-n\s)/.test(head)) {
    let i = 0;
    while (i < rest.length && !rest[i].q && /^-./.test(rest[i].t) && !/^-(?:c|e|p|m|-eval|-print)$/.test(rest[i].t)) i += /^(?:-r|--import|--require|--loader|-X|-W|-ExecutionPolicy|-ep)$/i.test(rest[i].t) ? 2 : 1;
    const bare = (w?: Word) => w?.t.replace(/^\$\(cygpath\s+(?:-\w+\s+)*"?([^"()]*)"?\)$/, "$1") ?? ""; // "$(cygpath -w "$S/beds.py")" is beds.py
    const t = bare(rest[i]);
    if (/^--test$/.test(rest.find((w) => /^--test$/.test(w.t))?.t ?? "") && program === "node" && ownWords) return runIt(head.slice(words[0].at), TESTING);
    if (/^-(?:c|e|p|-eval|-print)?$/.test(t)) return [{ how: "program", python: !runs }];
    const script = t === "-m" ? rest[i + 1] : /\.\w{1,4}$/.test(t) ? rest[i] : undefined;
    const file = fileOf(bare(script));
    if (script && TEST_FILE.test(file) && ownWords) return runIt(file, TESTING);
    if (script && plainName(file)) {
      // what it is given, but for what only the shell knows ("$S") and where its words go
      const after = rest.slice(rest.indexOf(script) + 1);
      const given = after.filter((w, k) => (w.q || (!/^[\d*&]?[<>]/.test(w.t) && !/^[\d*&]?[<>]{1,2}$/.test(after[k - 1]?.t ?? ""))) && !/[$`]/.test(w.t));
      return runIt(`${file} ${given.map((w) => head.slice(w.at, w.to)).join(" ")}`, t === "-m" && ownWords ? purpose(words) : "");
    }
  }
  const from = words[1] ? head.slice(words[1].at) : "";
  // what it was told goes to a small program written there; to a shell, "curl … | bash", it is the command itself that counts
  const acts = /(?<![.\w])(?:exec|eval|compile)\s*\(|\b(?:subprocess|child_process|os\.(?:system|popen)|new Function)\b|(?<!std(?:out|err)\.)\b(?:write\w*|unlink|remove|rmtree|rmdir|rm|rename)(?:Sync)?\s*\(/; // it carries out or writes what it was told
  const reads = (x: string): boolean => !acts.test(x) && /^(?:node|deno|bun|python[\d.]*|py)$/.test(programOf(wordsOf(x, ps)[0]?.t ?? "")) && /^\S+\s+(?:-(?:e|c|p|pe|-eval|-print)\s|-m\s+json\.tool\b)/.test(x);
  if (asks && !shows && stages.slice(1).every((x) => reads(x) || stageShows(x, ps))) return runIt(head.slice(words[0].at), asks);
  // "Get-NetTCPConnection -LocalPort 3100 | % { Stop-Process … }"
  const stopsIt = ps && looks && stages.length > 1 && stages.slice(1).some((x) => /\bstop-process\b/i.test(x)) && stages.slice(1).every((x) => stageShows(x, ps) || tellsOnly(x.replace(/^(?:stop-process|spps)\b[^;|}]*/i, "$x").replace(/^(?:%|foreach-object|foreach)\s*/i, "").replace(/\bstop-process\b[^;|}]*/gi, "$x").replace(/^\{([^]*)\}$/, "$1")));
  if (stopsIt) return runIt(head.slice(words[0].at), "Stopping a program");
  return runIt(/\.(?:exe|cmd)$/i.test(words[0].t) ? `${programOf(words[0].t)} ${from}` : head.slice(words[0].at));
}

/** What may not hide behind "and more": something goes away, goes out to others, is moved or is stopped. */
const WEIGHS = [/^Deleting /, /^(?:Sending|Opening a pull) /, /^(?:Moving|Stopping) /];
const weighs = (says: string): number => WEIGHS.findIndex((re) => re.test(says)) + 1 || WEIGHS.length + 1;

/** One command line in words; "" = nothing there that says something. */
function commandWords(v: unknown): string {
  const list = Array.isArray(v) ? v.map(String) : null;
  // ["bash", "-lc", "npm test"]: what the shell is given is one text, without quotes around it
  const at = list && SHELL.test(programOf(list[0] ?? "")) ? list.findIndex((x, i) => i > 0 && /^(?:-[a-z]*c|-command|\/[ck])$/i.test(x)) : -1;
  const line = (list ? (at > 0 ? list.slice(at + 1) : list).join(" ") : typeof v === "string" ? v : "").trim();
  const old = () => {
    const c = bareCommand(v);
    return c ? `Running ${c}` : "";
  };
  const parts = line.length > 60_000 ? null : partsOf(line, 0);
  if (!parts) return old();
  const of = <K extends Part["how"]>(how: K) => parts.filter((p): p is Extract<Part, { how: K }> => p.how === how);
  const run = of("run");
  const changes = of("change");
  const program = of("program");
  const told = parts.flatMap((p) => (p.how === "run" ? [p.says ?? ""] : p.how === "change" ? [p.says] : p.how === "program" ? [p.python ? "Running a small Python program" : "Running a small program of its own"] : []));
  const joined = (): string => {
    const does = [...new Set(told)];
    // two of them are named, in the order they are carried out: what weighs most, and beside it something of another kind
    const [most, ...others] = [...does].sort((a, b) => weighs(a) - weighs(b));
    const two = [most, others.find((x) => weighs(x) !== weighs(most)) ?? others[0]];
    const all = [...does.filter((x) => two.includes(x)), ...does.filter((x) => !two.includes(x))];
    return clip(all.length === 1 ? all[0] : `${all[0]}, then ${all[1][0].toLowerCase()}${all[1].slice(1)}${all.length > 2 ? " and more" : ""}`, 90);
  };
  if (run.length && told.every(Boolean)) return joined(); // what each of them is for (rule 370); one that isn't known shows them all as they are
  if (run.length) {
    const text = parts.flatMap((p) => (p.how === "run" || p.how === "change" ? [p.text] : [])).filter(Boolean).join("; ");
    return `Running ${clip(shortPaths(flat(text.slice(0, 4_000).replaceAll(TEXT_HERE, "…").replace(/\s*-?\s*<<\w+/g, " (a short script)").replace(/\s*[\d*&]?[<>]{1,2}\s*(?:&\d|\$null\b|\/dev\/null\b)/gi, ""))), 80)}`;
  }
  if (program.length && changes.some((p) => weighs(p.says) <= WEIGHS.length)) return joined();
  if (program.length) return program.some((p) => p.python) ? "Running a small Python program" : "Running a small program of its own";
  if (changes.length) return joined();
  const search = of("search");
  if (search.length) return `Searching the files${quoted(search[0].what) ? ` for ${quoted(search[0].what)}` : ""}`;
  const read = of("read");
  if (read.length) return clip(`Reading ${named(read.flatMap((p) => (p.files.length ? p.files : ["*"])), "files")}`, 90);
  const look = of("look");
  return look.length ? look[look.length - 1].says : /(?:^|[\s;])(?:sleep|start-sleep)\s/i.test(line) ? "Waiting for something" : old();
}

/** Other programs' names for the same tools: Gemini CLI's and ZCode's (rule 361). */
const SAME: Record<string, string> = {
  edit: "Edit", replace: "Edit", multiedit: "Edit", write: "Write", read: "Read", read_many_files: "Read", grep: "Grep", glob: "Grep", grep_search: "Grep", search_file_content: "Grep",
  webfetch: "WebFetch", web_fetch: "WebFetch", websearch: "WebSearch", google_web_search: "WebSearch", task: "Task", skill: "Skill", activate_skill: "Skill", todowrite: "TodoWrite", write_todos: "TodoWrite",
  ask_user: "AskUserQuestion", question: "AskUserQuestion", request_user_input: "AskUserQuestion", request_user_input_async: "AskUserQuestion", exit_plan_mode: "ExitPlanMode",
  load_workspace_dependencies: "ToolSearch", codex_app__load_workspace_dependencies: "ToolSearch", tool_search: "ToolSearch",
};

/** One string as it is written in a program: "…", '…' or `…`. */
const TEXT = "\"(?:[^\"\\\\]|\\\\[^])*\"|'(?:[^'\\\\]|\\\\[^])*'|`(?:[^`\\\\]|\\\\[^])*`";
const unquote = (s: string): string => s.slice(1, -1).replace(/\\([^])/g, (_, c: string) => (c === "n" || c === "r" ? "\n" : c === "t" ? "\t" : c));
/**
 * Codex writes its steps as a small program, `tools.exec_command({cmd: "npm test"})`, under the one name "exec" (rule 361). The step
 * in it, by its own name and with what its words need; null = nothing there that we know.
 */
function inCode(code: string): { name: string; input: unknown } | null {
  const m = /\btools\.([A-Za-z_]\w*)\s*\(/.exec(code);
  const rest = code.slice(m ? m.index + m[0].length : 0, (m ? m.index : 0) + 6_000);
  const at = (key: string): string | undefined => {
    const v = new RegExp(`(?:^|[{,\\s])["']?${key}["']?\\s*:\\s*(${TEXT})`).exec(rest);
    return v ? unquote(v[1]) : undefined;
  };
  if (!m) {
    // a helper it made itself earlier on and kept under a name: load("sh"))(`npm test`)
    const v = new RegExp(`\\bload\\(\\s*["'](\\w{1,30})["']\\s*\\)\\s*\\)\\s*\\(\\s*(${TEXT})?`).exec(rest);
    if (!v) return null;
    const first = v[2] ? unquote(v[2]) : "";
    const says = (title: string) => ({ name: "js", input: { title } });
    if (/^(?:py|python)$/i.test(v[1])) return says("Running a small Python program");
    if (/^(?:write|save)$/i.test(v[1])) return { name: "Write", input: { path: /^[^\n]{1,200}\.\w{1,8}$/.test(first) ? first : undefined } };
    if (/^(?:status|stat|progress|poll)\d*$/i.test(v[1])) return says("Looking how far it is");
    if (/^(?:check|verify|qc)\d*$/i.test(v[1])) return says("Checking its work");
    if (/^(?:im|img|image|images|pic|pics|view_image)$/i.test(v[1])) return { name: "view_image", input: { path: first } };
    return /^(?:sh|cmd|run|exec|bash|ps|shell)$/i.test(v[1]) ? { name: "exec_command", input: { cmd: first } } : says(`Running its own “${v[1]}”`);
  }
  const name = m[1];
  if (name === "apply_patch") return { name, input: rest };
  if (name === "web__run") {
    const query = at("q");
    return query ? { name: "WebSearch", input: { query } } : { name: "WebFetch", input: {} };
  }
  return { name, input: { cmd: at("cmd") ?? at("command"), title: at("title"), path: at("path"), description: at("description") } };
}
/** The files a patch changes, from its own headings. */
const patched = (text: unknown): string[] => [...new Set((typeof text === "string" ? text : "").match(/\*\*\* (?:Update|Add|Delete) File: [^\n\\"`]+/g) ?? [])].map((l) => fileOf(l.slice(l.indexOf(":") + 1).trim())).filter(Boolean);

/** A tool that comes from an add-on: "mcp__Claude_Browser__read_page" → its add-on and what it is asked for. */
function addOn(name: string): { from: string; what: string } | null {
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  return m ? { from: m[1], what: m[2] } : null;
}

const BROWSER = /browser|chrome|playwright|puppeteer/i;
const SCREEN = /^windows-mcp$|computer-use/i;

export function stepWords(name: string, input: unknown): string {
  if (name === "exec" && typeof input === "string") {
    const step = inCode(input);
    return step ? stepWords(step.name, step.input) : "Running a small program of its own";
  }
  const i = obj(input);
  const said = typeof i.description === "string" ? clip(first(flat(i.description))) : "";
  const command = i.command ?? i.cmd ?? (typeof input === "string" ? input : undefined);
  const bare = name.replace(/^functions\./, "");
  const plain = Object.prototype.hasOwnProperty.call(SAME, bare) ? SAME[bare] : bare;
  if (/^(Bash|PowerShell|shell|shell_command|run_shell_command|exec_command|local_shell|terminal|run_command)$/i.test(plain)) {
    if (said) return said;
    return commandWords(command) || "Running a command";
  }
  if (/^(?:image_gen|imagegen)|^generate_image$/i.test(plain)) return "Making a picture";
  const file = fileOf(i.file_path ?? i.filePath ?? i.absolute_path ?? i.notebook_path ?? i.path);
  switch (plain) {
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
    case "apply_patch":
    case "patch": {
      const all = patched(typeof input === "string" ? input : (i.input ?? i.patch ?? i.patchText));
      if (all.length) return all.length === 1 ? `Changing ${all[0]}` : `Changing ${all[0]} and ${all.length - 1} more`;
      return file ? `Changing ${file}` : "Changing files";
    }
    case "list_directory":
    case "list":
      return "Looking through the files";
    case "view_image":
      return file ? `Looking at ${file}` : "Looking at a picture";
    case "write_stdin":
      return "Going on with a command that is running";
    case "wait":
      return "Waiting for a command to end";
    case "js":
    case "mcp__node_repl__js":
      return typeof i.title === "string" && i.title.trim() ? clip(first(flat(i.title))) : "Running a small program of its own";
    case "Write":
    case "write_file":
      return file ? `Writing ${file}` : "Writing a file";
    case "Read":
    case "read_file":
      return file ? `Reading ${file}` : "Reading a file";
    case "Grep":
    case "Glob":
    case "search_files": {
      const q = quoted(i.pattern);
      return q ? `Searching the files for ${q}` : "Searching the files";
    }
    case "WebFetch": {
      const s = siteOf(i.url);
      return s ? `Reading a page on ${s}` : "Reading a web page";
    }
    case "WebSearch":
    case "web_search": {
      const q = quoted(i.query);
      return q ? `Searching the web for ${q}` : "Searching the web";
    }
    case "Agent":
    case "Task":
      return said ? `A helper is at work: ${said}` : "A helper is at work";
    case "Skill":
      return typeof i.skill === "string" && i.skill ? `Following its “${clip(i.skill, 40)}” instructions` : "Following a skill's instructions";
    case "TodoWrite":
    case "TaskCreate":
    case "TaskUpdate":
    case "TaskList":
    case "update_plan":
      return "Going over its list of steps";
    case "AskUserQuestion":
      return "Asking you a question";
    case "ExitPlanMode":
      return "Showing you its plan";
    case "ToolSearch":
      return "Getting its tools ready";
    case "Monitor":
      return said ? `Keeping an eye on: ${said}` : "Keeping an eye on something";
    case "ScheduleWakeup":
      return "Setting when it goes on";
    case "SendUserFile":
      return "Handing you a file";
  }
  const a = addOn(plain) ?? (/^mcp__/.test(plain) ? { from: plain.slice(5), what: "" } : null);
  if (!a) return said || `Using ${clip(plain, 60)}`;
  const what = a.what.toLowerCase();
  if (a.from === "ccd_turn") return what === "wrap_up" ? "Finishing its turn" : "Going over its list of steps";
  if (BROWSER.test(a.from) || /^browser_/.test(what)) {
    const s = siteOf(i.url);
    return /navigate|preview_start|open/.test(what) && s ? `Opening ${s} in a browser` : "Working in a browser";
  }
  if (SCREEN.test(a.from)) return said || (/powershell/.test(what) ? "Running a command" : /^wait/.test(what) ? "Waiting for the screen" : "Working on this computer's screen");
  if (/^(ask_)?daedalus/.test(what)) return "Asking Daedalus";
  // an add-on known only by a number (a connector of the Claude app) is named by what it is asked for
  const from = /^[0-9a-f-]{20,}$/i.test(a.from) ? "a connected app" : /^ccd_/.test(a.from) ? "the Claude app" : clip(a.from.replace(/^plugin_/, "").replace(/[_-]+/g, " "), 40);
  const words = clip(what.replace(/[_-]+/g, " "), 50);
  return words ? `Using ${from}: ${words}` : `Using ${from}`;
}

/**
 * The line in a session's page: the tool, then its description when it has one; `exact` is what stands there without one.
 * A tool of an add-on in plain words (rule 343): "mcp__1ffeb963-…__daedalus_versions" filled the line with a number. Its exact
 * name stands under the line once it is opened.
 */
export function rowWords(name: string, input: unknown, exact: string): string {
  // Codex's own programs, and what it waits for, in words; the program itself stands under the line (rule 361)
  if ((name === "exec" && typeof input === "string") || /^(?:wait|write_stdin|js|view_image)$/.test(name)) return stepWords(name, input);
  // the small-letter names of Gemini CLI's, ZCode's and Codex's tools say less than the words do ("read_file: C:/work/garden/beds.md")
  if (!/^request_user_input/.test(name) && (Object.prototype.hasOwnProperty.call(SAME, name) || /^(?:read_file|write_file|list_directory|list|bash|run_shell_command|shell_command|exec_command|apply_patch)$/.test(name))) return stepWords(name, input);
  if (/^request_user_input/.test(name)) {
    const q = obj((obj(input).questions as unknown[] | undefined)?.[0]);
    const asks = q.question ?? q.title;
    return typeof asks === "string" && asks.trim() ? `Asking you: ${clip(flat(asks), 200)}` : "Asking you a question";
  }
  const d = obj(input).description;
  if (addOn(name)) {
    const says = stepWords(name, input);
    const what = /^(?:ask_)?daedalus_?(.*)$/i.exec(addOn(name)!.what)?.[1].replace(/[_-]+/g, " ").trim();
    return says === "Asking Daedalus" && what ? `${says}: ${what}` : says;
  }
  return /^(Bash|PowerShell)$/.test(name) && typeof d === "string" && d.trim() ? `${name}: ${clip(first(flat(d)), 160)}` : exact;
}
