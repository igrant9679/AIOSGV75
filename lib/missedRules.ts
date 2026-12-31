/**
 * Rule 310: the steps a session of Daedalus's own asked for and nobody answered in time (rule 86), as ONE card for each
 * session. Eight such cards of one evening stood on one machine, seven of them one session's, and each answer sent that
 * session a message of its own. No imports; tested by scripts/test-missed.mjs.
 */

/** One missed step, as the fleet's snapshot lists it. */
export interface MissedStep {
  id: string;
  host: string;
  machine?: string;
  /** what it wanted to do, on one line */
  what?: string;
  /** …and all of it, when the line leaves something out */
  full?: string;
  folder?: string;
  /** the session's key, and its name when known */
  key?: string;
  session?: string;
  at?: number;
  /** it only looks at something, and its machine asks for that too: a setting would have answered it (rule 311) */
  looks?: boolean;
}

export interface MissedCard {
  id: string;
  title: string;
  detail: string;
  machine?: string;
  at?: number;
  /** it can't be approved after this */
  stands?: number;
  key?: string;
  /** what a snooze goes along with: this session's missed steps, whichever they are */
  about: string;
  /** more than one: each step, the oldest first */
  steps?: { id: string; what: string; full?: string; at?: number }[];
  /** the one step in full, when its title leaves something out */
  full?: string;
  /** every step's own id on the Board: one that was told before makes the card no news */
  same: string[];
  approve: string;
  dismiss: string;
  /** what its buttons send: { host, id } or { host, ids } */
  target: { host: string; id?: string; ids?: string[] };
}

/** a missed approval can be given for this long (lib/permissions.ts) */
export const MISSED_KEEP_MS = 48 * 3600e3;
/** one answer settles this many at most */
export const MISSED_AT_ONCE = 40;

/** The list of requests kept to `keep`: what nobody waits for goes first, the oldest before the newer ones. A machine that answers by a
 *  setting writes one for every step, and those used to push out the ones the owner still had to see. */
export function trimmed<T>(all: T[], keep: number, wanted: (r: T, i: number) => boolean): T[] {
  let over = all.length - keep;
  if (over <= 0) return all;
  const rest = all.filter((r, i) => over <= 0 || wanted(r, i) || over-- <= 0);
  return rest.slice(-keep);
}

const minutes = (at: number | undefined, now: number) => Math.max(1, Math.round((now - (at ?? now)) / 60_000));
const span = (mins: number): string => (mins < 90 ? `${mins} min` : `${Math.round(mins / 60)} h`);
export const READS_HINT = "Reading alone can be allowed there without asking: Fleet → Session alerts → Bypass permissions.";
const NO_WORDS = "A step that needed your yes";

/** The cards: one for each session, the newest first; a session that missed one step has the card it always had. */
export function missedCards(rows: MissedStep[], now: number): MissedCard[] {
  const by = new Map<string, MissedStep[]>();
  for (const r of rows) {
    const k = `${r.host}|${r.key || r.id}`;
    by.set(k, [...(by.get(k) ?? []), r]);
  }
  const out: MissedCard[] = [];
  for (const all of by.values()) {
    const list = [...all].sort((a, b) => (a.at ?? 0) - (b.at ?? 0)).slice(-MISSED_AT_ONCE);
    const first = list[0];
    const last = list[list.length - 1];
    const old = span(minutes(first.at, now));
    const young = span(minutes(last.at, now));
    const when = old === young ? `${old} ago` : `between ${old} and ${young} ago`;
    const many = list.length > 1;
    const hint = list.every((r) => r.looks) ? ` ${READS_HINT}` : "";
    const name = last.session?.replace(/\s+/g, " ").trim();
    const where = `${last.folder ? ` in ${last.folder}` : ""}${!many && name ? `, by “${name}”` : ""}`;
    out.push({
      id: `missed:${first.host}:${first.id}`,
      title: many ? `${list.length} steps of ${name ? `“${name}”` : last.folder ? `a session in ${last.folder}` : "one session"}` : first.what || NO_WORDS,
      detail: many
        ? `Asked ${when}${where}. Nobody answered in time, so they were refused. Approve them and the session is told once to carry on.${hint}`
        : `Asked ${when}${where}. Nobody answered in time, so it was refused. Approve it and the session is told to carry on.${hint}`,
      machine: last.machine,
      at: last.at,
      ...(last.at ? { stands: last.at + MISSED_KEEP_MS } : {}),
      key: last.key,
      about: `missed:${first.host}:${last.key || first.id}`,
      ...(many ? { steps: list.map((r) => ({ id: r.id, what: r.what || NO_WORDS, ...(r.full ? { full: r.full } : {}), at: r.at })) } : last.full ? { full: last.full } : {}),
      same: list.map((r) => `missed:${r.host}:${r.id}`),
      approve: many ? `Approve all ${list.length} and carry on` : "Approve and carry on",
      dismiss: many ? "Dismiss all" : "Dismiss",
      target: many ? { host: first.host, ids: list.map((r) => r.id) } : { host: first.host, id: first.id },
    });
  }
  return out.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
}

/** The button when some steps are left out: it says how many it is about. `label` is the card's own. */
export function forTicked(label: string, ticked: number, all: number): string {
  if (ticked === all) return label;
  return label.replace(/\ball(?: \d+)?\b/, ticked ? String(ticked) : "").replace(/ {2,}/g, " ").trim();
}

/**
 * The steps that start with a tick: all that stand on the card when it is first shown. Not when some of them were left over
 * from the card before it: then the others joined meanwhile, and nobody has looked at them yet.
 */
export const firstTicks = (ids: string[], byHand: ReadonlyMap<string, boolean>): Set<string> => new Set(ids.some((id) => byHand.has(id)) ? [] : ids);

/**
 * Which steps are ticked: the ones of `firstTicks`, unless a hand took the tick away. One that joined while the card was open
 * (a tap on "Approve all 7" must not take an eighth along) starts without, and so does one left over from the card before
 * this one. `byHand` outlives the card: approving some gives the rest a card with another id.
 */
export function ticksOf(ids: string[], first: ReadonlySet<string>, byHand: ReadonlyMap<string, boolean>): string[] {
  return ids.filter((id) => byHand.get(id) ?? first.has(id));
}

/** The ids a request names: one, or a list (each once, at most MISSED_AT_ONCE); none = an empty list. */
export function idsIn(body: { id?: unknown; ids?: unknown }): string[] {
  const ok = (x: unknown): x is string => typeof x === "string" && /^[\w-]{1,80}$/.test(x);
  if (Array.isArray(body.ids)) return [...new Set(body.ids.filter(ok))].slice(0, MISSED_AT_ONCE);
  return ok(body.id) ? [body.id] : [];
}

/** What approving or dismissing came to, for the page: how many it was done for, and why not for the rest. */
export function missedSaid(what: "revive" | "forget", done: number, failed: string[]): { said?: string; warning?: string } {
  const some = (n: number) => `${n} ${n === 1 ? "step" : "steps"}`;
  const did = what === "forget" ? `Dismissed ${some(done)}.` : `Approved ${some(done)}. The session is told to carry on.`;
  if (!failed.length) return done > 1 ? { said: did } : {};
  return { warning: `${did} ${some(failed.length)} couldn't be: ${[...new Set(failed)].slice(0, 2).join(" ")}` };
}

/**
 * What a session is told when steps it was refused are approved afterwards: all of them in one message, each in full, because
 * the same ask is what is allowed.
 */
export function reviveWords(steps: { tool: string; ask: string; at: number }[], now: number): string {
  const mins = minutes(Math.min(...steps.map((s) => s.at)), now);
  const ago = mins < 90 ? `${mins} minutes ago` : `${Math.round(mins / 60)} hours ago`;
  if (steps.length === 1)
    return [
      `About ${ago} you asked permission for this step and nobody answered in time, so it was refused:`,
      "",
      `${steps[0].tool}: ${steps[0].ask}`,
      "",
      "I have approved it now. If the work still needs that step, do it (ask for exactly the same thing and it will be allowed) and carry on from where you stopped. If you already finished another way, say so briefly and change nothing.",
    ].join("\n");
  return [
    `Starting about ${ago} you asked permission for these ${steps.length} steps and nobody answered in time, so each was refused:`,
    "",
    ...steps.map((s, i) => `${i + 1}. ${s.tool}: ${s.ask}`),
    "",
    "I have approved all of them now. Do the ones the work still needs (ask for exactly the same thing and each is allowed once, within the next hour) and carry on from where you stopped. If you already finished another way, say so briefly and change nothing.",
  ].join("\n");
}

/** both ways of `reviveWords` say it: a turn that began with this is the one the approval was for */
const APPROVED = /^I have approved (?:it|all of them) now\./m;
/** a run may come to the approved step this long after its turn began */
const GRANT_MS = 60 * 60_000;
/**
 * May the step go through now? For an hour after the yes; and, because the message with the yes waits until the session is free
 * (up to a day), for an hour after the turn it began: `turn`, the run that asks. `grantUntil` is there until it was used once.
 */
export function grantStands(g: { grantUntil?: number; revivedAt?: number }, turn: { prompt: string; createdAt: number; startedAt?: number } | undefined, now: number): boolean {
  if (!g.grantUntil) return false;
  if (g.grantUntil > now) return true;
  if (!turn?.startedAt || !g.revivedAt || !APPROVED.test(turn.prompt)) return false;
  return Math.abs(turn.createdAt - g.revivedAt) < 10 * 60_000 && now - turn.startedAt < GRANT_MS;
}

/** Not used yet, and its message may still be on its way: up to a day in line, and an hour from there. */
export const grantOpen = (g: { grantUntil?: number; revivedAt?: number }, now: number): boolean => Boolean(g.grantUntil) && now - (g.revivedAt ?? 0) < 25 * GRANT_MS;

/**
 * The file a step is about, for whoever has to say yes: from the session's own folder on, and the whole path when it lies
 * outside of it, because that is why it asks. A long one loses its start.
 */
export function pathSaid(file: string, cwd: string | undefined, max = 120): string {
  const flat = (p: string) => p.replace(/\\/g, "/").replace(/^\/([a-zA-Z])\//, "$1:/").replace(/\/+$/, "");
  const f = flat(file);
  const home = flat(cwd ?? "");
  const inside = home && f.toLowerCase().startsWith(`${home.toLowerCase()}/`);
  const said = inside ? f.slice(home.length + 1) : f;
  return said.length > max ? `…${said.slice(said.length - max + 1)}` : said;
}

/** A path as one spelling: forward slashes, and Git Bash's /c/ as C:/. */
const onePath = (p: string): string => p.replace(/\\/g, "/").replace(/^\/([a-zA-Z])\//, "$1:/").replace(/^[a-z](?=:\/)/, (c) => c.toUpperCase());
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const SHELL = /^(?:Bash|PowerShell)$/;
const SEARCH = /^(?:Grep|Glob)$/;
const CHANGES = /^(?:Edit|Write|MultiEdit|NotebookEdit)$/;
/** what a search is about; how its answer is laid out (head_limit, -A, output_mode) is no other ask */
const SEARCHED = ["pattern", "path", "glob", "type"];
const only = (o: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

/**
 * What was asked, for "is this the very same ask?": only that is allowed after an approval. A line break is not a blank
 * (it ends a command), and leaving the sandbox is another ask. What changes nothing is left out: a description, a time
 * limit, how much of the same file is read.
 */
export function askText(tool: string, input: Record<string, unknown>): string {
  if (SHELL.test(tool)) return `${input.dangerouslyDisableSandbox === true ? "[outside the sandbox] " : ""}${text(input.command).replace(/\r\n/g, "\n").trim()}`;
  if (tool === "Read") return onePath(text(input.file_path));
  if (SEARCH.test(tool)) return JSON.stringify(only({ ...input, ...(input.path ? { path: onePath(text(input.path)) } : {}) }, SEARCHED));
  return JSON.stringify(Object.fromEntries(Object.entries(input).filter(([k]) => k !== "description").sort(([a], [b]) => (a < b ? -1 : 1))));
}

/** The step as the session is told it was approved: so that it asks for the same thing. Nothing is left out without a word. */
export function askTold(tool: string, input: Record<string, unknown>, max = 1500): string {
  const whole = SHELL.test(tool) ? text(input.command).trim() : tool === "Read" ? text(input.file_path) : JSON.stringify(SEARCH.test(tool) ? only(input, SEARCHED) : Object.fromEntries(Object.entries(input).filter(([k]) => k !== "description")));
  if (CHANGES.test(tool)) return `${text(input.file_path) || text(input.notebook_path)} (exactly the change you asked for then)`;
  const said = whole.length > max ? `${whole.slice(0, 600)} … (${whole.length - 600} more characters: exactly as you asked it then)` : whole;
  return input.dangerouslyDisableSandbox === true ? `${said} (outside the sandbox, as you asked)` : said;
}

/** The step in full for whoever says yes, or undefined when the one line on the card says it all. */
export function askWhole(tool: string, input: Record<string, unknown>, line: string, max = 6000): string | undefined {
  const parts: string[] = [];
  if (SHELL.test(tool)) {
    if (text(input.description)) parts.push(`What it says this is for: ${text(input.description)}`);
    if (input.dangerouslyDisableSandbox === true) parts.push("It asks to run this outside the sandbox.");
    parts.push(text(input.command).trim());
    if (parts.length === 1 && !/\n/.test(parts[0]) && line.includes(parts[0])) return undefined;
  } else {
    const flat = Object.entries(input).filter(([, v]) => v !== undefined && v !== null && v !== "");
    // these tools' line names their path, which may start at the session's folder; one that lost its start says so with "…".
    // Any other tool's line ("files: delete_file") says nothing of it: which file is the very thing to know before a yes
    const onLine = ([k, v]: [string, unknown]) => typeof v === "string" && ((/^(?:file_|notebook_)?path$/.test(k) && (tool === "Read" || SEARCH.test(tool) || CHANGES.test(tool)) && !line.includes("…")) || (!v.includes("\n") && line.includes(v)));
    if (flat.every(onLine)) return undefined;
    for (const [k, v] of flat) parts.push(`${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
  }
  const all = parts.join("\n");
  return all.length > max ? `${all.slice(0, max)}\n… (${all.length - max} more characters aren't shown here; the session has them all)` : all;
}
