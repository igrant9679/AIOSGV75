import { parentsOf, type Prog } from "./cpuLookRules";

/**
 * Rule 332: whose memory it is. Pure: scripts/test-test-servers.mjs.
 *
 * 2026-12-31: WINAI5 had 87% of its memory in use, and Health said "biggest: start-server.js 8.0 GB". That was the test server of a
 * project (what `npm run dev` starts), left running by a coding session. Such a server grows for as long as it runs, and when
 * the memory is full Windows ends programs, coding sessions among them. Nobody could see whose it was, and ending it meant
 * finding it by hand on that machine. Starting it again costs seconds and loses nothing.
 */

/** A project's test server, as the machine that runs it reports it. */
export interface TestServer {
  pid: number;
  /** when it started, ms: with the pid it means this one program, also after the number was given to another */
  born: number;
  /** the folder's name */
  project: string;
  /** "next dev" */
  tool: string;
  /** what it and everything it started hold, GB */
  gb: number;
  /** the coding session that started it, when that is still open */
  session?: string;
  /** that session's id */
  by?: string;
  /** when a session on Autopilot was told that it is in the way */
  told?: number;
}

const TOOLS: [RegExp, string][] = [
  [/[\\/]next[\\/]dist[\\/](?:bin[\\/]next"?\s+dev\b|server[\\/]lib[\\/]start-server)/i, "next dev"],
  [/[\\/]vite[\\/]bin[\\/]vite\.js"?(?:\s+(?:dev|serve|-)|\s*$)/i, "vite"],
  [/[\\/]webpack(?:-cli|-dev-server)?[\\/]bin[\\/][\w.-]+"?\s+serve\b|[\\/]webpack-dev-server[\\/]bin[\\/]/i, "webpack serve"],
  [/[\\/]react-scripts[\\/](?:bin[\\/]react-scripts\.js"?\s+start\b|scripts[\\/]start\.js)/i, "react-scripts start"],
  [/[\\/]nuxi?[\\/]bin[\\/][\w.-]+"?\s+dev\b/i, "nuxt dev"],
  [/[\\/]astro[\\/][\w.\\/-]+"?\s+dev\b/i, "astro dev"],
  [/[\\/]storybook[\\/][\w.\\/-]+"?\s+dev\b/i, "storybook"],
  [/[\\/]tsx[\\/]dist[\\/]cli\.\w+"?\s+watch\b/i, "tsx watch"],
  [/[\\/]nodemon[\\/]bin[\\/]/i, "nodemon"],
  [/[\\/]wrangler[\\/][\w.\\/-]+"?\s+dev\b/i, "wrangler dev"],
];
/** What a command line serves for testing; null for everything else ("next start" and "next build" among them). */
export const servesTests = (cmd: string | undefined): string | null => (cmd ? (TOOLS.find(([re]) => re.test(cmd))?.[1] ?? null) : null);

const RUNS = /^(node|bun|deno)(\.exe)?$/i;
const ASKS = /\s(?:-e|-p|-pe|--eval|--print)\s/;
/** …and only as a program of its own: a shell that was given a whole script has the same words in its command line. */
const serves = (p: Prog): string | null => (RUNS.test(p.name) && !ASKS.test((p.cmd ?? "").slice(0, 120)) ? servesTests(p.cmd) : null);

/** The project folder a command line runs in: the one that holds its node_modules. */
export function projectFolder(cmd: string | undefined): string | null {
  const s = cmd ?? "";
  const at = s.search(/[\\/]node_modules[\\/]/i);
  if (at < 1) return null;
  // a path with a drive ("C:\…") or from the root, back to where it starts
  const before = s.slice(0, at);
  const start = Math.max(before.lastIndexOf('"') + 1, before.search(/[A-Za-z]:[\\/][^:"]*$/));
  const folder = before.slice(Math.max(0, start)).trim();
  return folder || null;
}

/** "web" or "app" in a folder of several says little: the folder above it says which project. */
const PLAIN = /^(apps?|web|webapp|www|site|client|server|front(end)?|back(end)?|api|ui|src|packages?|projects?)$/i;
export function projectName(folder: string): string {
  const parts = folder.split(/[\\/]+/).filter((p) => p && !/^[A-Za-z]:$/.test(p));
  let i = parts.length - 1;
  while (i > 0 && PLAIN.test(parts[i])) i--;
  return (parts[i] && !PLAIN.test(parts[i]) ? parts[i] : (parts[parts.length - 1] ?? "a project")).slice(0, 60);
}

const same = (a: string, b: string) => a.replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase() === b.replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase();
/** Is this folder that one, or in it? */
export function inFolder(folder: string, of: string): boolean {
  const n = (x: string) => `${x.replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase()}/`;
  return n(folder).startsWith(n(of));
}

/**
 * The test servers that run here, the biggest first, each with everything it started. Never Daedalus: not its own folder, not
 * what its server started, and not what it was started by. `folder` stays on the machine.
 */
export function testServers<T extends Prog & { bytes: number }>(list: T[], o: { sessions: { pid: number; id?: string; name: string }[]; own: string; server?: number }): (TestServer & { folder: string; pids: number[] })[] {
  const by = new Map(list.map((p) => [p.pid, p]));
  const names = new Map(o.sessions.map((s) => [s.pid, s]));
  const roots = new Map<number, TestServer & { folder: string; pids: number[]; bytes: number }>();
  for (const p of list) {
    const line = [p, ...parentsOf(p, by)];
    const at = line.findIndex((x) => names.has(x.pid));
    const mine = at < 0 ? line : line.slice(0, at); // a session that a test server's page started is not part of it
    if (o.server && mine.some((x) => x.pid === o.server)) continue;
    // the outermost one: what the command started and what that started itself are one server
    const root = [...mine].reverse().find((x) => x.born && serves(x));
    if (!root) continue;
    const folder = projectFolder(root.cmd);
    if (!folder || same(folder, o.own)) continue;
    const s = at < 0 ? undefined : names.get(line[at].pid);
    const g = roots.get(root.pid) ?? { pid: root.pid, born: root.born!, project: projectName(folder), tool: serves(root)!, gb: 0, folder, pids: [], bytes: 0, ...(s ? { session: s.name, ...(s.id ? { by: s.id } : {}) } : {}) };
    g.bytes += p.bytes;
    g.pids.push(p.pid);
    roots.set(root.pid, g);
  }
  return [...roots.values()].map(({ bytes, ...g }) => ({ ...g, gb: Math.round((bytes / 1024 ** 3) * 10) / 10 })).sort((a, b) => b.gb - a.gb);
}

/** Rule 372: a project's tests at work. They hold gigabytes while they run and give them back by themselves. */
export interface TestRun {
  /** the folder's name; python's tests don't say where they run */
  project?: string;
  tool: string;
  count: number;
  gb: number;
  /** when the oldest of them started, ms */
  born?: number;
}
/**
 * What starts a test run or is its worker: the tool's own file, never its name somewhere in a path. Playwright's MCP server and its
 * Python driver, a folder called playwright-garden and the editor's test panel carry the names too, and run for as long as their program.
 * npm and npx start a tool on Windows through its entry in .bin: node_modules\.bin\\..\vitest\vitest.mjs.
 */
const TESTS: [RegExp, string][] = [
  [/[\\/]node_modules[\\/]+(?:\.bin[\\/]+\.\.[\\/]+)?(?:vitest|tinypool)[\\/]/i, "vitest"],
  [/[\\/]node_modules[\\/]+(?:\.bin[\\/]+\.\.[\\/]+)?jest(?:-cli)?[\\/]/i, "jest"],
  [/[\\/]node_modules[\\/]+(?:\.bin[\\/]+\.\.[\\/]+)?(?:@playwright[\\/]test|playwright)[\\/](?:cli\.js"?\s+test\b|lib[\\/][\w.\\/-]*process\.js)/i, "Playwright"],
  [/\s-m\s+pytest\b|[\\/]pytest(?:\.exe|-script\.py|\.py|[\\/]__main__\.py)?"?(?:\s|$)/i, "pytest"],
];
const testTool = (cmd: string | undefined): string | null => (cmd ? (TESTS.find(([re]) => re.test(cmd))?.[1] ?? null) : null);
/** Jest's workers run in a package that bundlers use as well: only what a jest started is a test. */
const JEST_WORKER = /[\\/]node_modules[\\/]jest-worker[\\/]/i;
const RUNS_TESTS = /^(node|bun|deno|pythonw?|python3)(\.exe)?$/i;
/** Words of code after the program's name are no test run; pytest's own -p names a plugin. */
const asksHere = (p: Prog): boolean => (/^python/i.test(p.name) ? /\s-c\s/ : ASKS).test((p.cmd ?? "").slice(0, 120));
/** The tests that run here, those of one project and tool together, the biggest first, from 1 GB. */
export function testRuns<T extends Prog & { bytes: number }>(list: T[]): TestRun[] {
  const by = new Map<string, TestRun & { bytes: number }>();
  const pids = new Map(list.map((p) => [p.pid, p]));
  const toolOf = (p: T): string | null => testTool(p.cmd) ?? (JEST_WORKER.test(p.cmd ?? "") && parentsOf(p, pids).some((x) => testTool(x.cmd) === "jest") ? "jest" : null);
  for (const p of list) {
    const tool = RUNS_TESTS.test(p.name) && !asksHere(p) ? toolOf(p) : null;
    if (!tool) continue;
    const folder = projectFolder(p.cmd);
    const project = folder ? projectName(folder) : undefined;
    const key = `${tool}|${folder?.toLowerCase() ?? ""}`;
    const g = by.get(key) ?? { ...(project ? { project } : {}), tool, count: 0, gb: 0, bytes: 0 };
    g.count++;
    g.bytes += p.bytes;
    if (p.born) g.born = Math.min(g.born ?? p.born, p.born);
    by.set(key, g);
  }
  return [...by.values()].map(({ bytes, ...g }) => ({ ...g, gb: Math.round((bytes / 1024 ** 3) * 10) / 10 })).filter((g) => g.gb >= 1).sort((a, b) => b.gb - a.gb);
}
/** Past this, a test run is no longer one somebody waits for. */
const LONG_RUN = 2 * 3600e3;
/** What the memory check says about them: nothing to do, or that they were left behind. */
export function testsSay(runs: TestRun[] | undefined, now: number): string {
  const t = runs?.[0];
  if (!t) return "";
  const up = t.born ? now - t.born : 0;
  const what = `${t.project ? `Tests of “${t.project}”` : "Tests"}`;
  const size = `${t.tool}${t.count > 1 ? ` ×${t.count}` : ""}, ${gb(t.gb)}`;
  return up > LONG_RUN
    ? ` ${what} (${size}) have been running for ${upFor(t.born!, now)}: if nobody waits for them any more, they were left behind and can be ended.`
    : ` ${what} are running (${size}${t.born ? `, for ${upFor(t.born, now)}` : ""}): they give the memory back when they end.`;
}

/** How a list of programs names one. */
export const serverLabel = (s: Pick<TestServer, "project">): string => `test server of “${s.project}”`;

/** Short of memory: from here on… */
export const SHORT_AT = 85;
/** …until it is clearly over, so that a machine at the line doesn't come and go. */
export const SHORT_OVER = 81;
export const FULL_AT = 93;
export function shortSince(prev: number | undefined, pressure: number | undefined, now: number): number | undefined {
  if (typeof pressure !== "number" || pressure < (prev ? SHORT_OVER : SHORT_AT)) return undefined;
  return prev ?? now;
}

/** A test server big enough that ending it helps: 2 GB, or a tenth of what the machine has. */
export const isBig = (s: Pick<TestServer, "gb">, limitGb: number | undefined): boolean => s.gb >= Math.max(2, Math.min(8, (limitGb ?? 20) * 0.1));
export function bigOnes<T extends Pick<TestServer, "gb">>(list: T[] | undefined, limitGb: number | undefined): T[] {
  return (list ?? []).filter((s) => isBig(s, limitGb));
}

const word = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
/** What another machine reports: for showing, and for naming one back to it. */
export function cleanServers(raw: unknown): TestServer[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.slice(0, 6).flatMap((r: Record<string, unknown>): TestServer[] => {
    const project = word(r?.project, 60);
    if (!project || !Number.isInteger(r.pid) || (r.pid as number) <= 4 || typeof r.born !== "number" || !(r.born > 0) || typeof r.gb !== "number" || !(r.gb >= 0)) return [];
    const session = word(r.session, 80);
    const by = typeof r.by === "string" && /^[\w-]{8,80}$/.test(r.by) ? r.by : "";
    return [{ pid: r.pid as number, born: r.born, project, tool: word(r.tool, 30) || "a test server", gb: Math.min(4096, r.gb), ...(session ? { session } : {}), ...(by ? { by } : {}), ...(typeof r.told === "number" ? { told: r.told } : {}) }];
  });
}

const gb = (n: number) => `${n >= 10 ? Math.round(n) : Math.round(n * 10) / 10} GB`;
export function upFor(born: number, now: number): string {
  const m = Math.max(1, Math.round((now - born) / 60_000));
  return m < 60 ? `${m} minute${m === 1 ? "" : "s"}` : m < 48 * 60 ? `${Math.round(m / 60)} hour${Math.round(m / 60) === 1 ? "" : "s"}` : `${Math.round(m / 1440)} days`;
}

/** A session on Autopilot that was told gets this long to do it before the owner is asked. */
export const TOLD_MS = 45 * 60_000;
/** Short of memory for this long before anybody is told: a build that ends by itself is no news. */
export const SHORT_MS = 10 * 60_000;

/** What a session on Autopilot is told about its own test server. It says itself that it isn't the owner speaking. */
export function tellSession(s: TestServer, pressure: number, now: number): string {
  return `(This is from Daedalus, not from me.) This PC is short of memory: ${pressure}% is in use, and the test server you have running in “${s.project}” (${s.tool}, up for ${upFor(s.born, now)}) holds ${gb(s.gb)} of it. Such a server grows the longer it runs. If you don't need it right now, stop it; if you do, stop it and start it again. Only that one: leave every other program alone. When the memory is full, Windows ends programs, and this session could be one of them.`;
}

/**
 * The owner's card: a machine that is short of memory, and test servers that hold much of it. None while a session that was told
 * still has its time, unless the memory is nearly full.
 */
export function memoryCard(i: { label: string; pressure?: number; limitGb?: number; since?: number; servers?: TestServer[]; now: number }): { title: string; detail: string; quiet: boolean; stop: TestServer[] } | null {
  const p = i.pressure ?? 0;
  const full = p >= FULL_AT;
  if (!i.since || p < SHORT_OVER || (!full && i.now - i.since < SHORT_MS)) return null;
  const big = bigOnes(i.servers, i.limitGb).filter((s) => full || i.now - (s.told ?? 0) >= TOLD_MS);
  if (!big.length) return null;
  const one = big.length === 1;
  const sum = big.reduce((a, s) => a + s.gb, 0);
  const each = (s: TestServer) => `“${s.project}” (${s.tool}, ${gb(s.gb)}, up for ${upFor(s.born, i.now)}${s.session ? `, started by the session “${s.session}”` : ""})`;
  return {
    title: `${i.label} is ${full ? "nearly out" : "short"} of memory: ${one ? "a test server holds" : `${big.length} test servers hold`} ${gb(sum)}`,
    detail: `${p}% of its memory is in use. ${one ? "The test server is" : "The test servers are"} ${big.map(each).join(" and ")}. ${one ? "It is" : "They are"} only for trying a project out while it is worked on: stopping ${one ? "it" : "one"} loses nothing, and the session starts it again when it needs it. When the memory is full, Windows ends programs, coding sessions among them.`,
    quiet: !full,
    stop: big.slice(0, 3),
  };
}
/** The same program as that one, not another that got its number since. Windows says a start to the millisecond, each time alike. */
export const sameServer = (a: Pick<TestServer, "pid" | "born">, b: Pick<TestServer, "pid" | "born">): boolean => a.pid === b.pid && Math.abs(a.born - b.born) < 1500;
