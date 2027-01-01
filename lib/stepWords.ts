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
    const c = bareCommand(command);
    return c ? `Running ${c}` : "Running a command";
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
