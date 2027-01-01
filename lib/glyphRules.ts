/**
 * Rule 329: the small picture a card starts with, from what the card already says it is. Only decoration: the words stay,
 * and none of these colours is one that means something (rule 260). Client-safe, no imports.
 */
export type GlyphName = "mail" | "question" | "shield" | "card" | "calendar" | "globe" | "server" | "key" | "loop" | "check" | "alert" | "chat" | "people" | "flask" | "megaphone" | "article" | "folder" | "terminal" | "list" | "eye" | "pulse" | "spark" | "robot" | "clock" | "download" | "rocket";
export type GlyphHue = "violet" | "indigo" | "blue" | "cyan" | "pink" | "slate";
export type Glyph = { icon: GlyphName; hue: GlyphHue };
const g = (icon: GlyphName, hue: GlyphHue): Glyph => ({ icon, hue });

/** the first line that fits counts, so what is special stands above what is general */
const BY_WORDS: [RegExp, Glyph][] = [
  [/permission|approval/i, g("shield", "indigo")],
  [/sign in/i, g("key", "indigo")],
  [/autopilot|kept for you/i, g("loop", "violet")],
  [/tester|self-test|to try/i, g("flask", "cyan")],
  [/failure notice|failed|incident|stuck|too many|not started/i, g("alert", "pink")],
  [/invite|meeting/i, g("calendar", "blue")],
  [/bill|renewal|price|still using/i, g("card", "cyan")],
  [/e-?mail/i, g("mail", "pink")],
  [/website|certificate|site health/i, g("globe", "blue")],
  [/members? |community|forum/i, g("people", "pink")],
  [/client update|report/i, g("article", "blue")],
  [/update/i, g("download", "cyan")],
  [/question|answer|needs you|suggested next/i, g("question", "violet")],
  [/reply|session|claude|codex|hermes|gemini/i, g("terminal", "indigo")],
];
const BY_KIND: Record<string, Glyph> = {
  work: g("list", "blue"),
  levelup: g("list", "violet"),
  job: g("terminal", "indigo"),
  run: g("rocket", "violet"),
  mission: g("rocket", "pink"),
  approval: g("shield", "indigo"),
  permission: g("shield", "indigo"),
  card: g("check", "violet"),
  session: g("terminal", "indigo"),
  fleet: g("server", "cyan"),
  agent: g("robot", "pink"),
  report: g("article", "blue"),
};

export function glyphOf(i: { kind?: string; kindLabel?: string }): Glyph {
  const words = i.kindLabel ?? "";
  for (const [re, hit] of BY_WORDS) if (re.test(words)) return hit;
  return BY_KIND[i.kind ?? ""] ?? g("spark", "violet");
}

/** the standing agents, by their id in lib/builtinAgents.ts */
const AGENTS: Record<string, Glyph> = {
  mail: g("mail", "pink"),
  watch: g("eye", "blue"),
  sites: g("pulse", "cyan"),
  meetings: g("calendar", "violet"),
  spend: g("card", "indigo"),
  community: g("chat", "pink"),
  incidents: g("alert", "violet"),
  tester: g("flask", "cyan"),
  pulse: g("article", "blue"),
  teams: g("megaphone", "indigo"),
};
export const agentGlyph = (id: string): Glyph => AGENTS[id] ?? g("robot", "violet");

/** a form of the Tools page, by what it is for; the owner's own categories get the spark */
const TOOLS: Record<string, Glyph> = {
  planning: g("list", "blue"),
  writing: g("article", "violet"),
  clients: g("people", "pink"),
  research: g("eye", "cyan"),
  content: g("megaphone", "indigo"),
};
export const toolGlyph = (category: string): Glyph => TOOLS[category.trim().toLowerCase()] ?? g("spark", "violet");

/** pages no menu lists have no icon there: what their header shows */
const PAGES: Record<string, Glyph> = {
  "/watch": AGENTS.watch,
  "/sites": AGENTS.sites,
  "/meetings": AGENTS.meetings,
  "/spend": AGENTS.spend,
  "/tester": AGENTS.tester,
  "/pulse": AGENTS.pulse,
  "/teams-updates": AGENTS.teams,
  "/selftest": g("flask", "cyan"),
  "/watcher": g("eye", "cyan"),
  "/session": g("chat", "violet"),
};
export const pageGlyph = (path: string): Glyph | null => PAGES[path] ?? null;

/** the same name always gets the same colour */
const HUES: GlyphHue[] = ["violet", "blue", "pink", "cyan", "indigo"];
export function hueOf(name: string): GlyphHue {
  let n = 7;
  for (const c of name) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return HUES[n % HUES.length];
}
