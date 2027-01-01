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
  return m && /\.|^localhost/i.test(m[1]) ? clip(m[1].replace(/^www\./i, ""), 60) : "";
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
  let s = flat(raw.trim().replace(/;?\s*\n+/g, "; "));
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
 * reading: a line that also changes something (`… | Remove-Item`, `> beds.md`).
 */
type Word = { t: string; at: number; q: boolean };
const TEXT_HERE = "\u0001"; // stands where a command had a text written out in it: @'…'@
/** Cut where one command ends and the next begins; `pipes`: where one hands on to the next. What a here-document holds is left out. */
function cut(text: string, pipes = false): string[] {
  const all: string[] = [];
  let now = "";
  let quote = "";
  let depth = 0;
  const end = () => {
    if (now.trim()) all.push(now.trim());
    now = "";
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1] ?? "";
    if (quote) {
      now += c;
      if (c === quote) quote = "";
      else if (quote === '"' && ((c === "`" && next) || (c === "\\" && next === '"' && /[^\s;|&)]/.test(text[i + 2] ?? "")))) {
        now += next;
        i++;
      }
      continue;
    }
    if (c === "@" && (next === "'" || next === '"')) {
      const to = text.indexOf(`\n${next}@`, i);
      now += TEXT_HERE;
      i = to < 0 ? text.length : to + 2;
      continue;
    }
    const here = c === "<" && next === "<" ? /^<<-?\s*["']?(\w+)["']?/.exec(text.slice(i, i + 60)) : null;
    if (here) {
      const line = text.indexOf("\n", i);
      const last = line < 0 ? null : new RegExp(`\\n\\s*${here[1]}(?=\\r?\\n|$)`).exec(text.slice(line));
      now += `<<${here[1]}${text.slice(i + here[0].length, line < 0 ? text.length : line)}`;
      i = last ? line + last.index + last[0].length - 1 : text.length;
      continue;
    }
    if (c === "#" && !now.trim()) {
      const line = text.indexOf("\n", i);
      i = line < 0 ? text.length : line;
      continue;
    }
    if (c === "'" || c === '"') quote = c;
    if ((c === "\\" && /[;'"&|\r\n]/.test(next)) || (c === "`" && /[\r\n]/.test(next))) {
      now += /[\r\n]/.test(next) ? " " : c + next;
      i += next === "\r" && text[i + 2] === "\n" ? 2 : 1;
      continue;
    }
    if (/[({[]/.test(c)) depth++;
    if (/[)}\]]/.test(c)) depth = Math.max(0, depth - 1);
    if (depth === 0) {
      if (pipes ? c === "|" : c === ";" || (c === "\n" && !/[|&,]\s*$/.test(now)) || (c === "&" && next === "&") || (c === "|" && next === "|")) {
        if (c === next && /[&|]/.test(c)) i++;
        end();
        continue;
      }
    }
    now += c;
  }
  end();
  return all;
}
/** The words of one command, without their quotes, and where each begins. What stands in brackets, "$(git log -1)", is one word. */
function wordsOf(s: string): Word[] {
  const all: Word[] = [];
  let word: Word | null = null;
  let quote = "";
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (!quote && c === "(") depth++;
    if (!quote && c === ")") depth = Math.max(0, depth - 1);
    if (!quote && !depth && /\s/.test(c)) {
      word = null;
      continue;
    }
    if (!word) all.push((word = { t: "", at: i, q: c === "'" || c === '"' }));
    if (quote ? c === quote : c === "'" || c === '"') quote = quote ? "" : c;
    else word.t += c;
  }
  return all;
}
/** A program's own name: "C:\tools\node.exe" → "node". */
const programOf = (t: string): string => (t.split(/[\\/]/).pop() ?? "").replace(/\.(?:exe|cmd|bat)$/i, "").toLowerCase();

const ONLY_SHOWS = /^(?:select-object|select|sort-object|sort|where-object|where|\?|measure-object|measure|format-\w+|fl|ft|out-string|out-null|out-host|convertto-\w+|convertfrom-\w+|head|tail|wc|uniq|cat|group-object|get-unique|select-string|sls|grep|egrep|rg|findstr|cut|tr|more|less|nl|column|jq|foreach-object|foreach|%)$/;
/** What in a block would make it more than a look. */
const CHANGES = /\b(?:remove|set|new|move|copy|rename|add|clear|start|stop|invoke|out|write|export|import|expand|compress|restart|register|unregister)-(?!output|host|string|null)\w|\b(?:rm|del|mv|cp|git|npm|npx|node|python|ffmpeg)\b|(?:^|[\s{;(])&|::(?:write|delete|move|copy|create|append|open)|[^-=\d*]>/i;
const TAKES = /^-{1,2}(?:tail|head|totalcount|first|last|skip|encoding|delimiter|readcount|erroraction|ea|filter|include|exclude|depth|context|destination|itemtype|name|value|property|attributes|glob|type|iglob|max-count|max-depth|after-context|before-context)$/i;

type Part =
  | { how: "nothing" } // it only leads in: a folder, a value, a word on the screen
  | { how: "read"; files: string[] }
  | { how: "search"; what: string }
  | { how: "look"; says: string }
  | { how: "change"; says: string; text: string } // `text`: what stands beside a program that runs; a file written for it goes without saying
  | { how: "program"; python: boolean }
  | { how: "run"; text: string };

/** The names a command is given: no switches, nothing that is worked out only when it runs. */
function namesIn(words: Word[], takes: RegExp = TAKES): string[] {
  const names: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const { t, q } = words[i];
    if (!q && /^(?:\d|\*)?>/.test(t)) {
      if (/>$/.test(t)) i++;
      continue;
    }
    if (!q && /^-/.test(t)) {
      if (takes.test(t)) i++;
      continue;
    }
    if (/^<</.test(t)) continue;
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
    const m = words[i].q ? null : /^[1*]?>{1,2}(.*)$/.exec(words[i].t);
    const to = m ? m[1] || words[i + 1]?.t || "" : "";
    if (to && !/^(?:&\d|\$null|nul|\/dev\/null)$/i.test(to)) return to;
  }
  return "";
}

/** What a search looks for: `-e`, `-Pattern`, or its first word. */
function soughtIn(rest: Word[]): string {
  const at = rest.findIndex((w) => !w.q && /^(?:-e|-pattern|--regexp)$/i.test(w.t));
  return (at >= 0 ? rest[at + 1]?.t : namesIn(rest, /^-(?:[gtTABCmf]|-glob|-iglob|-type|-max-count|-max-depth|-context|path|literalpath|include|exclude|context|encoding|erroraction|ea)$/i)[0]) ?? "";
}
const SEARCHES = /^(?:select-string|sls|rg|grep|egrep|findstr)$/;

function partOf(whole: string): Part {
  // the shell's own "for … do … done" and "if … then … fi": what stands in them counts
  const inner = /^(?:while|until|if|elif)\s+(?!\()([^]*)$/.exec(whole)?.[1] ?? /^(?:do|then|else)\s+(?![({])([^]*)$/.exec(whole)?.[1];
  const piece = (inner ?? whole).replace(/^!\s+/, "");
  if (/^(?:for\s+\w+\s+in\b|(?:done|fi)\b|(?:do|then|else)$|\[\[?\s|(?:test|read|:)(?:\s|$))/.test(piece)) return { how: "nothing" };
  if (/^[\w-]+\s*\(\s*\)\s*\{/.test(piece)) return { how: "program", python: false };
  // PowerShell's "&" before a program and its brackets around the first command say nothing
  const s = piece.replace(/^[&.]\s+/, "").replace(/^\(([^()]+)\)(?:\.\w+)*(?=\s|$)/, "$1").trim();
  const stages = cut(s, true);
  const head = stages[0] ?? "";
  let words = wordsOf(head);
  const lastWords = wordsOf(stages[stages.length - 1] ?? "");
  const last = stages.length > 1 ? programOf(lastWords[0]?.t ?? "") : "";
  const python = (t: string) => /^(?:python[\d.]*|py|pypy\d*)$/.test(programOf(t));
  const saves = /^(?:set-content|out-file|add-content|tee-object|tee|export-csv)$/;
  const written = (ws: Word[]): Part => ({ how: "change", says: `Writing ${named(namesIn(ws, /^-(?:encoding|value|width|append|inputobject)$/i).slice(0, 1), "a file")}`, text: "" });

  // a text written out in the command itself: a program, or a file's new words
  if (head.startsWith(TEXT_HERE)) return saves.test(last) ? written(lastWords.slice(1)) : { how: "program", python: stages.slice(1).some((x) => python(wordsOf(x.replace(/^&\s*/, ""))[0]?.t ?? "")) };
  if (/^\(/.test(head) && saves.test(last)) return written(lastWords.slice(1)); // (Get-Content beds.md -Raw).Replace(…) | Set-Content beds.md
  if (/^(?:'[^']*'|"[^"]*")$/.test(s)) return { how: "nothing" }; // PowerShell prints a text that stands alone
  const value = /^\$(?:env:|global:|script:)?\w+\s*=\s*([^]*)$/i.exec(s);
  if (value) {
    const v = value[1].trim();
    const known = /^(?:'[^']*'|"[^"]*"|[\w.:\\/-]+|\$[\w.]+|@\([\w\s,.'":\\/-]*\)|\(?(?:Join-Path|Resolve-Path|Split-Path|Get-Date|Get-Location)\b[^;|]*)$/i.test(v);
    return known ? { how: "nothing" } : { how: "program", python: false };
  }
  if (/^(?:\$[\w.:]+$|\$ErrorActionPreference|\$ProgressPreference|\[Console\]::\w+\s*=|exit\b)/i.test(s)) return { how: "nothing" };
  if (/^if\s*\(\s*(?:-not\s*|!\s*)?\$(?:LASTEXITCODE\b|\?)/i.test(s) && !CHANGES.test(s)) return { how: "nothing" }; // only leaves when it went wrong
  if (/^(?:[$[@{(]|(?:foreach|if|while|for|switch|elseif)\s*\(|(?:function|filter|param|try|catch|else|class)\b)/i.test(s)) return { how: "program", python: false };
  // NAME=value before a command
  while (words.length && !words[0].q && /^\w+=/.test(words[0].t)) words = words.slice(1);
  if (!words.length) return { how: "nothing" };

  const program = programOf(words[0].t);
  const rest = words.slice(1);
  const into = goesInto(rest);
  const shows = stages.slice(1).every((x) => {
    const p = programOf(wordsOf(x)[0]?.t ?? "");
    return (ONLY_SHOWS.test(p) || (/^(?:sed|awk)$/.test(p) && !/\s-i/.test(x))) && !(/^(?:foreach-object|foreach|%|where-object|where|\?)$/.test(p) && CHANGES.test(x.slice(1)));
  });
  const onlyLooks = shows && !into && !/\$\(/.test(head);
  const gives = /^(?:echo|printf|write-output|write-host|cat|type|get-content|gc)$/.test(program);
  if (gives && into) return { how: "change", says: `Writing ${named([into], "a file")}`, text: "" };
  if (gives && saves.test(last)) return written(lastWords.slice(1));
  if (saves.test(program)) return written(rest);

  if (/^(?:cd|chdir|set-location|push-location|pop-location|pushd|popd|export|set|unset|source|echo|printf|write-output|write-host|start-sleep|sleep|true|clear|chcp|import-module|setlocal|get-location|pwd|get-date|break|continue|return|wait|shift|throw)$/.test(program) && shows) return { how: "nothing" };
  if (program === "add-type") return /^-a/i.test(rest[0]?.t ?? "") ? { how: "nothing" } : { how: "program", python: false };

  if (onlyLooks) {
    const sift = stages.slice(1).map(wordsOf).find((ws) => SEARCHES.test(programOf(ws[0]?.t ?? "")));
    if (sift && /^(?:get-content|gc|cat|type|get-childitem|gci|ls|dir|find)$/.test(program)) return { how: "search", what: soughtIn(sift.slice(1)) };
    if (/^(?:get-content|gc|cat|type|head|tail|less|more|nl|wc)$/.test(program)) return { how: "read", files: namesIn(rest, /^(?:head|tail)$/.test(program) ? /^-[nc]$/ : TAKES) };
    if (program === "sed" && rest[0]?.t === "-n") return { how: "read", files: namesIn(rest.slice(2)) };
    if (SEARCHES.test(program)) {
      if (rest.some((w) => w.t === "--files")) return { how: "look", says: "Looking through the files" };
      return { how: "search", what: soughtIn(rest) };
    }
    if (/^(?:get-childitem|gci|ls|dir|tree|get-item|gi|test-path|resolve-path|stat|du|get-itemproperty|get-filehash)$/.test(program) || (program === "find" && !/\s-(?:delete|exec|ok|fprint)/.test(head))) return { how: "look", says: "Looking through the files" };
    if (/^(?:get-command|gcm|where|which)$/.test(program) || (program === "command" && rest[0]?.t === "-v")) return { how: "look", says: "Looking which programs there are" };
    if (/^(?:get-psdrive|get-volume|df)$/.test(program)) return { how: "look", says: "Looking how much room there is" };
    if (program === "nvidia-smi") return { how: "look", says: "Looking at the graphics card" };
    if (/^(?:get-process|tasklist|get-nettcpconnection|netstat|ps)$/.test(program)) return { how: "look", says: "Looking at what is running" };
  }
  const does = /^(?:copy-item|cp|copy|robocopy|xcopy)$/.test(program) ? "Copying" : /^(?:move-item|mv|move|rename-item|ren)$/.test(program) ? "Moving" : /^(?:remove-item|rm|del|erase|rmdir|rd)$/.test(program) ? "Deleting" : "";
  if (does && stages.length === 1) {
    const names = namesIn(rest);
    const to = does !== "Deleting" && names.length > 1 && !rest.some((w) => /^-destination$/i.test(w.t)) ? names.slice(0, -1) : names;
    return { how: "change", says: `${does} ${named(to, "files")}`, text: s };
  }
  if (/^(?:mkdir|md)$/.test(program) || (program === "new-item" && /\bdirectory\b/i.test(head))) return { how: "look", says: "Making a folder" };
  if (program === "new-item" && stages.length === 1) return written(rest.filter((w) => !/^(?:-itemtype|file)$/i.test(w.t)));

  // what runs, by its own name: without what starts it, where its words go and what merely shows them
  const runIt = (text: string): Part => ({ how: "run", text: [into ? text.replace(/\s+[\d*]?>{1,2}\s*[\w.:\\/-]+$/, "") : text.trim(), ...(shows ? [] : stages.slice(1))].join(" | ") });
  const runs = /^(?:node|deno|bun|tsx|bash|sh|zsh|pwsh|powershell)$/.test(program);
  if ((python(words[0].t) || runs) && !/\s(?:--check\b|-n\s)/.test(head)) {
    let i = 0;
    while (i < rest.length && !rest[i].q && /^-./.test(rest[i].t) && !/^-(?:c|e|p|m|-eval|-print)$/.test(rest[i].t)) i += /^(?:-r|--import|--require|--loader|-X|-W|-ExecutionPolicy)$/i.test(rest[i].t) ? 2 : 1;
    const t = rest[i]?.t ?? "";
    if (/^-(?:c|e|p|-eval|-print)?$/.test(t)) return { how: "program", python: !runs };
    const script = t === "-m" ? rest[i + 1] : /\.\w{1,4}$/.test(t) ? rest[i] : undefined;
    if (script && plainName(fileOf(script.t))) {
      const after = rest[rest.indexOf(script) + 1];
      return runIt(`${fileOf(script.t)} ${after ? head.slice(after.at) : ""}`);
    }
  }
  const first = words[0].at;
  const from = words[1] ? head.slice(words[1].at) : "";
  return runIt(/\.(?:exe|cmd)$/i.test(words[0].t) ? `${programOf(words[0].t)} ${from}` : head.slice(first));
}

/** One command line in words; "" = nothing there that says something. */
function commandWords(v: unknown): string {
  const raw = (Array.isArray(v) ? v.join(" ") : typeof v === "string" ? v : "").trim().slice(0, 8_000);
  const inner = raw.replace(/^(?:bash|sh|zsh|(?:\S*[\\/])?powershell(?:\.exe)?|(?:\S*[\\/])?pwsh(?:\.exe)?|cmd(?:\.exe)?)\s+(?:-\w+\s+(?:bypass\s+)?|\/\w\s+)*(?:-\w*c|-command|\/[ck])\s+/i, "");
  const line = inner !== raw && /^(["'])[^]*\1$/.test(inner) ? inner.slice(1, -1) : inner;
  // "(cd shop && npm test)": a shell of its own for a few commands
  const pieces = cut(line).flatMap((p) => {
    const own = p[0] === "(" && p.endsWith(")") ? cut(p.slice(1, -1)) : [];
    return own.length > 1 ? own : [p];
  });
  const old = () => {
    const c = bareCommand(v);
    return c ? `Running ${c}` : "";
  };
  if (pieces.some((p) => /^(?:case|select)\s+(?!\()/.test(p))) return old();
  const mine = new Set([...line.matchAll(/\bfunction\s+([\w-]+)|(?:^|[;\n])\s*([\w-]+)\s*\(\s*\)\s*\{/gi)].map((m) => (m[1] ?? m[2]).toLowerCase())); // what the program itself names
  const parts = pieces.map((p): Part => (mine.has(programOf(wordsOf(p.slice(0, 80))[0]?.t ?? "")) ? { how: "program", python: false } : partOf(p)));
  const of = <K extends Part["how"]>(how: K) => parts.filter((p): p is Extract<Part, { how: K }> => p.how === how);
  const run = of("run");
  const changes = of("change");
  const program = of("program");
  if (run.length) {
    const text = parts.flatMap((p) => (p.how === "run" || p.how === "change" ? [p.text] : [])).filter(Boolean).join("; ");
    return `Running ${clip(shortPaths(flat(text.replaceAll(TEXT_HERE, "…").replace(/\s*-?\s*<<\w+/g, " (a short script)").replace(/\s*\d>(?:&\d|\$null|\/dev\/null)/gi, ""))), 80)}`;
  }
  if (program.length) return program.some((p) => p.python) ? "Running a small Python program" : "Running a small program of its own";
  if (changes.length) {
    const all = [...new Set(changes.map((c) => c.says))];
    return clip(all.length === 1 ? all[0] : `${all[0]}, then ${all[1][0].toLowerCase()}${all[1].slice(1)}${all.length > 2 ? " and more" : ""}`, 90);
  }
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
