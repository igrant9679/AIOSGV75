/**
 * What a turn that is still running has done so far (rule 292): the commits it made and what it last told the owner, read from the
 * session's own record. A turn can take hours, and its own summary comes at its end. Pure, no imports: scripts/test-turn-so-far.mjs.
 */
export interface SoFar {
  /** the newest thing it wrote between two steps that is more than a word or two */
  said?: { at: number; text: string };
  /** what it committed, oldest first, in the commit's own words */
  steps: { at: number; text: string }[];
}

export interface SoFarState {
  /** commands with a commit in them whose result isn't there yet: what the command calls it */
  open: Map<string, Commit[]>;
  steps: { at: number; text: string }[];
  /** the last commit isn't in `steps`: one that only keeps the books */
  left?: boolean;
  /** what it wrote, whole: a question for the owner can stand in it */
  said: { at: number; text: string }[];
}
interface Commit {
  subject?: string;
  amend: boolean;
}

const STEPS_KEEP = 60;
const SAID_KEEP = 40;
const SAID_MAX = 6000;
/** shorter than this is "Now the tests.": no news for the owner while something longer is there */
const NEWS_MIN = 60;
export const SHOWN_STEPS = 20;

export const freshSoFar = (): SoFarState => ({ open: new Map(), steps: [], said: [] });
/** Lines that can matter; the others needn't be read as JSON. */
export const SO_FAR_WANT = ['"type":"assistant"', '"tool_result"'];

const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).replace(/\s+\S*$/, "").replace(/[,;:\s]+$/, "")}…` : s);

// each word can be read in one way only: where two ways were open ("--x" as "-" + "-x"), a line with thirty of them kept the server busy for ever
const GIT_COMMIT = /\bgit\b(?:\s+-[cC]\s+(?:"[^"]*"|'[^']*'|[^\s"'])+|\s+-(?![cC]\s)[\w-]+(?:=\S+)?)*\s+commit\b(?![-/.\w])/g;
/**
 * A command without the texts it hands to other programs: a script or a note written with `<<'E'` can be full of commits that nobody
 * makes (30 Dec 2026: a test's own examples stood in the list of what a session had done). What git itself is handed stays,
 * marked line by line as text, so that no command is read in it.
 */
const TEXT = "\u0001";
/**
 * Is a `<<` still the commit's own? `between` is what stands between the two. In `git commit -qm "A"; cat > f.mjs <<'E'` it is
 * another command's (2 Jan 2027: the first line of such a file stood on the Hub as something that had got done).
 */
const stillIts = (between: string): boolean => !/[;|\n]|&(?!\d)/.test(between.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, ""));
function ownWords(command: string): string {
  const out: string[] = [];
  let end: string | null = null;
  let gits = false;
  for (const l of command.split("\n")) {
    if (end !== null) {
      if (l.trim() === end) end = null;
      else if (gits) out.push(TEXT + l);
      continue;
    }
    out.push(l);
    const open = /<<-?\s*(['"]?)([A-Za-z_]\w*)\1/.exec(l);
    if (open) {
      end = open[2];
      const last = [...l.slice(0, open.index).matchAll(GIT_COMMIT)].at(-1);
      gits = !!last && stillIts(l.slice(last.index! + last[0].length, open.index));
    }
  }
  return out.join("\n");
}
/** where a command can begin: a line, or after what joins two commands; variables may be set for it */
const BEGINS = /(?:^|[\n;&|({`]|\b(?:then|do|else|time|sudo)\s)\s*(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s"'])*\s+)*$/;

/** The commits a command makes, each with its first line when the command names it. */
export function commitsOf(whole: string): Commit[] {
  const command = ownWords(whole);
  const at = [...command.matchAll(GIT_COMMIT)].map((m) => ({ start: m.index!, end: m.index! + m[0].length })).filter((m) => BEGINS.test(command.slice(Math.max(0, m.start - 400), m.start)));
  return at.flatMap((m, i) => {
    const rest = command.slice(m.end, at[i + 1]?.start ?? undefined);
    // its own switches end where the next command starts; a message may hold anything
    const own = rest.split(/\n|&&|\|\||;/)[0];
    if (/\s--dry-run\b/.test(own)) return [];
    const here = /^([^\n]*?)<<-?\s*(['"]?)(\w+)\2[^\n]*\r?\n[\s\u0001]*([^\r\n]+)/.exec(rest);
    const said =
      (here && stillIts(here[1]) ? here[4] : undefined) ?? // -F - <<'E', and -m "$(cat <<'EOF'
      /\s(?:-[a-zA-Z]*m|--message)[ =]?@(['"])\s*\r?\n\s*([^\r\n]+)/.exec(rest)?.[2] ?? // PowerShell's @'…'@
      /^(?:[^\n]*?)\s(?:-[a-zA-Z]*m|--message)[ =]?"((?:[^"\\]|\\.)+)"/.exec(rest)?.[1]?.replace(/\\(["\\$`])/g, "$1") ??
      /^(?:[^\n]*?)\s(?:-[a-zA-Z]*m|--message)[ =]?'([^']+)'/.exec(rest)?.[1];
    const subject = said ? flat(said.split(/\r?\n/)[0].replaceAll(TEXT, "")) : undefined;
    // a name the shell fills in ("$MSG") says nothing
    return [{ amend: /\s--amend\b/.test(own), ...(subject && !/^\$[\w({]/.test(subject) ? { subject } : {}) }];
  });
}

/** Git's own reply: "[main 6a08e02] Fleet: …". */
const REPLY = /^\s*\[[^\]\n]{1,80} [0-9a-f]{7,40}\] (.+)$/gm;
export const commitsSaid = (output: string): string[] => [...output.matchAll(REPLY)].map((m) => flat(m[1]));

const wordsOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (b && typeof (b as { text?: unknown }).text === "string" ? (b as { text: string }).text : "")).join("\n") : "");

/**
 * Commits that only keep the books: half a step, a merge, a chore, the write-up of what was done. Each was one more "thing
 * that got done" for the owner, and "Changes write-up: 1a2b3c is live" the newest line on the Hub.
 */
const BOOKS = /^(?:wip\b|fixup!|squash!|chore(?:\([^)]{0,40}\))?!?:|(?:changes )?write-up:|merge (?:branch|branches|pull request|remote-tracking branch|tag) ['#])/i;
function add(s: SoFarState, at: number, text: string, amend: boolean) {
  if (!text) return;
  const left = BOOKS.test(text);
  // what it amends stands in the list only when that one wasn't left out itself
  if (amend && !s.left) s.steps.pop();
  s.left = left;
  if (left) return;
  if (s.steps.some((x) => x.text === text)) return;
  s.steps.push({ at, text });
  if (s.steps.length > STEPS_KEEP) s.steps.splice(0, s.steps.length - STEPS_KEEP);
}

/** One line of a Claude Code session file. */
export function takeSoFar(s: SoFarState, line: string): void {
  const result = line.includes('"tool_result"');
  if (result ? !s.open.size : !line.includes('"type":"assistant"')) return;
  let o: { type?: string; isSidechain?: boolean; isApiErrorMessage?: boolean; timestamp?: string; message?: { content?: unknown } };
  try {
    o = JSON.parse(line);
  } catch {
    return;
  }
  const at = Date.parse(o.timestamp ?? "");
  if (!Number.isFinite(at) || o.isSidechain || o.isApiErrorMessage || !Array.isArray(o.message?.content)) return;
  for (const b of o.message.content as { type?: string; text?: string; name?: string; id?: string; input?: { command?: unknown }; tool_use_id?: string; is_error?: boolean; content?: unknown }[]) {
    if (o.type === "assistant" && b?.type === "text" && b.text?.trim()) {
      s.said.push({ at, text: b.text.trim().slice(0, SAID_MAX) });
      if (s.said.length > SAID_KEEP) s.said.shift();
    } else if (o.type === "assistant" && b?.type === "tool_use" && b.id && typeof b.input?.command === "string" && b.input.command.includes("commit")) {
      const c = commitsOf(b.input.command);
      if (c.length) s.open.set(b.id, c);
      if (s.open.size > 40) s.open.delete(s.open.keys().next().value!);
    } else if (o.type === "user" && b?.type === "tool_result" && b.tool_use_id && s.open.has(b.tool_use_id)) {
      const c = s.open.get(b.tool_use_id)!;
      s.open.delete(b.tool_use_id);
      // git's own word where it gave one; a quiet commit is taken at its command's word when nothing failed
      const told = commitsSaid(wordsOf(b.content));
      if (told.length) told.forEach((t, i) => add(s, at, t, c[i]?.amend === true));
      else if (!b.is_error) for (const x of c) if (x.subject) add(s, at, x.subject, x.amend);
    }
  }
}

/** Text for a person, without its marks: its first paragraph, or more while that is short. */
function plain(text: string): string {
  const paras = text
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .split(/\n\s*\n/)
    .map((p) =>
      flat(
        p
          .replace(/^\s*(?:#{1,6}|>|[-*•]|\d+[.)])\s+/gm, "")
          .replace(/\*\*|__|`/g, "")
          .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1"),
      ),
    )
    .filter(Boolean);
  let out = "";
  for (const p of paras) {
    if (out && out.length + p.length > 280) break;
    out = out ? `${out} ${p}` : p;
  }
  return cut(out, 300);
}

/** What was written since `since`, whole: the owner's questions are looked for in it. */
export const writtenSince = (s: SoFarState, since: number): { at: number; text: string }[] => s.said.filter((x) => x.at >= since).map((x) => ({ ...x }));

/** What the turn that began at `since` has done so far. `strip` takes out what is shown elsewhere (its lists for the owner). */
export function soFar(s: SoFarState, since: number, strip: (text: string) => string = (t) => t): SoFar {
  const said = s.said.filter((x) => x.at >= since).map((x) => ({ at: x.at, text: plain(strip(x.text)) })).filter((x) => x.text);
  const news = said.findLast((x) => x.text.length >= NEWS_MIN) ?? said.at(-1);
  return { ...(news ? { said: news } : {}), steps: s.steps.filter((x) => x.at >= since).slice(-SHOWN_STEPS).map((x) => ({ at: x.at, text: cut(x.text, 160) })) };
}
