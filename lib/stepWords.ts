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
  // a long path says nothing on a phone: its last part does
  return clip(s.replace(/(?:[A-Za-z]:|~)?(?:[\\/][^\\/\s"';&|]+){3,}/g, (p) => p.split(/[\\/]/).pop()!), 80);
}

/** A tool that comes from an add-on: "mcp__Claude_Browser__read_page" → its add-on and what it is asked for. */
function addOn(name: string): { from: string; what: string } | null {
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  return m ? { from: m[1], what: m[2] } : null;
}

const BROWSER = /browser|chrome|playwright|puppeteer/i;
const SCREEN = /^windows-mcp$|computer-use/i;

export function stepWords(name: string, input: unknown): string {
  const i = obj(input);
  const said = typeof i.description === "string" ? clip(first(flat(i.description))) : "";
  const command = i.command ?? i.cmd ?? (typeof input === "string" ? input : undefined);
  const plain = name.replace(/^functions\./, "");
  if (/^(Bash|PowerShell|shell|shell_command|exec_command|local_shell|terminal|run_command)$/i.test(plain)) {
    if (said) return said;
    const c = bareCommand(command);
    return c ? `Running ${c}` : "Running a command";
  }
  const file = fileOf(i.file_path ?? i.notebook_path ?? i.path);
  switch (plain) {
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
    case "apply_patch":
    case "patch":
      return file ? `Changing ${file}` : "Changing files";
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
  const d = obj(input).description;
  if (addOn(name)) {
    const says = stepWords(name, input);
    const what = /^(?:ask_)?daedalus_?(.*)$/i.exec(addOn(name)!.what)?.[1].replace(/[_-]+/g, " ").trim();
    return says === "Asking Daedalus" && what ? `${says}: ${what}` : says;
  }
  return /^(Bash|PowerShell)$/.test(name) && typeof d === "string" && d.trim() ? `${name}: ${clip(first(flat(d)), 160)}` : exact;
}
