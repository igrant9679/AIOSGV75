/**
 * Rule 361: a session you run directly in another program (Codex's app or terminal, Gemini CLI, ZCode) is followed like one of
 * Claude Code's. Those programs have no hook of ours: what a session is doing, when a turn is over and what it said are read from
 * the file or database the program keeps. Pure, no imports: scripts/test-direct-sessions.mjs.
 */

/** One thing in a conversation, whichever program wrote it. */
export interface DirectEntry {
  kind: "user" | "assistant" | "tool" | "note";
  ts: number;
  text?: string;
  /** tool: its id, its name, what it was given, what came back */
  id?: string;
  name?: string;
  args?: unknown;
  output?: string;
  failed?: boolean;
}

/** How the last turn ended. */
export interface DirectTurn {
  /** when it ended */
  at: number;
  /** when the message it answers was sent */
  began?: number;
  /** its last words, whole */
  text: string;
  /** the steps it took */
  calls: number;
  /** stopped by whoever sits there, or by an error (then `text` says which), before it was done */
  stopped?: true;
  /** a question it asked on the way, in a card of its program's, that nobody has answered */
  asks?: string;
}

export interface DirectSession {
  id: string;
  cwd: string;
  title?: string;
  startedAt: number;
  updatedAt: number;
  model?: string;
  userTurns: number;
  /** the first message as it was typed */
  firstPrompt: string;
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  /** a message hasn't been answered to the end yet */
  open: boolean;
  /** a step has begun and has no result yet */
  pending: boolean;
  /** …and that step is a question, standing in its window */
  asking?: { at: number; text: string; options: string[] };
  last?: DirectTurn;
  /** the program keeps a step for itself until it is over: only some quiet time shows that a turn has ended */
  unsure?: true;
  /** tokens used, and when: [time, tokens] */
  samples: [number, number][];
  entries: DirectEntry[];
}

const MIN = 60_000;
/** nobody can say whether the program still has the session: so long after its last line a turn counts as at work */
const QUIET_MS = 5 * MIN;
/** …and so long while a step (a build, a test) has no result yet */
const STEP_MS = 45 * MIN;
/** the program has it open, and a turn that never ended: after so long without a line nothing is happening there */
const HELD_MS = 3 * 60 * MIN;

/**
 * `open`: a turn has begun and not ended. `held`: the program has the session open (Codex keeps a lock on it);
 * undefined = it can't be told. `asking`: it stands at a question of its own, in its window. `unsure`: that its turn is over is a guess
 * from a pause, and these were its last words.
 */
export function directStatus(s: { open: boolean; pending: boolean; asking?: boolean; held?: boolean; unsure?: string; lastAt: number; now: number }): "running" | "waiting" | "idle" | "ended" {
  const quiet = s.now - s.lastAt;
  const atWork = s.open && quiet < (s.held ? HELD_MS : s.pending ? STEP_MS : QUIET_MS);
  if (atWork) return s.asking ? "waiting" : "running";
  if (!s.open && s.unsure !== undefined) return quiet < pauseFor(s.unsure) ? "running" : quiet < STEP_MS ? "idle" : "ended";
  return s.held ? "idle" : "ended";
}

/**
 * Gemini CLI says what it does next and then does it: "I will run the tests now." The step itself stands in its file only when it is
 * over, so after such words a pause may be a long build. Words that only promise to wait are an end.
 */
export function announcesStep(text: string): boolean {
  const end = text.trim().split("\n").pop()!.trim();
  const last = end.split(/(?<=[.!?])\s+/).pop()!;
  if (/\b(?:wait|stop|stand by|let (?:you|me know|us know)|your (?:go|ok|answer|word)|if you|when you|once you)\b/i.test(last)) return false;
  return /[:…]$/.test(end) || /^(?:(?:now|next|first|then|so|okay|ok|alright|great)\b,? )?(?:i(?:['’]ll| will|['’]m going to| am going to| now)|let me|let['’]s)\b/i.test(last);
}
const pauseFor = (said: string): number => (announcesStep(said) ? STEP_MS : UNSURE_MS);

/** One turn that ended in a session of this machine, as the watcher sees it. */
export interface EndedTurn {
  key: string;
  at: number;
  stopped?: boolean;
  /** its end is a guess from a pause: its last words */
  unsure?: string;
  /** the session has gone on since */
  open?: boolean;
}

/** a turn older than this isn't news any more */
const NEWS_MS = 24 * 60 * MIN;
/** its program's own message (Codex's notify) comes first, if there is one */
const SETTLE_MS = 5_000;
/** Gemini CLI writes a step down when it is over: a pause in the middle of a turn looks like its end */
const UNSURE_MS = 2 * MIN;

/**
 * Which ended turns are told now. `told`: the last one told of each session; `since`: when following began: what ended before is no news.
 */
export function toTell<T extends EndedTurn>(turns: T[], told: Record<string, number>, since: number, now: number): T[] {
  return turns
    .filter((t) => !t.open && t.at > since && t.at > (told[t.key] ?? 0) && now - t.at < NEWS_MS && now - t.at >= (t.unsure !== undefined && !t.stopped ? pauseFor(t.unsure) : SETTLE_MS))
    .sort((a, b) => a.at - b.at);
}

/**
 * The program's own message about this turn is there already (the Codex hook, where it is installed). It comes after the turn's end, never
 * before: what was told a little earlier is about the turn before, answered at once.
 */
export const toldByHook = (at: number, events: { ts: number; kind: string }[]): boolean => events.some((e) => e.kind !== "ended" && e.ts > at - 3_000 && e.ts < at + 60_000);

/** The other way round: the hook's message came late (Daedalus was starting), and the turn has been told already. `at`: when the hook ran. */
export const toldByWatch = (at: number, events: { ts: number; kind: string }[]): boolean => events.some((e) => e.kind !== "ended" && e.ts > at - 10_000 && e.ts < at + 3_000);

/** What is remembered: nothing of a session whose last turn is older than any news. */
export function keepTold(told: Record<string, number>, now: number): Record<string, number> {
  return Object.fromEntries(Object.entries(told).filter(([, at]) => typeof at === "number" && now - at < 2 * NEWS_MS));
}

/** Codex's own question card (request_user_input), as the one Claude Code asks with: { questions: [{ question, options: [{ label }] }] }. */
export const CODEX_ASKS = "request_user_input";
/** …and the one it asks with while it works on: { questions: [{ title }] }. The answer comes as a message. */
export const CODEX_ASKS_ON = "request_user_input_async";
/** What that card asks. */
export function asksOn(args: string): string {
  try {
    const l = (JSON.parse(args) as { questions?: { title?: unknown; question?: unknown }[] }).questions ?? [];
    return l.map((q) => (typeof q?.title === "string" ? q.title : typeof q?.question === "string" ? q.question : "").replace(/\s+/g, " ").trim()).filter(Boolean).join(" ").slice(0, 600);
  } catch {
    return "";
  }
}

/** A conversation of one of Codex's own helpers, by the first line of its file: not one the owner had. */
export function codexHelper(meta: Record<string, unknown>): boolean {
  const from = meta.source;
  return meta.thread_source === "subagent" || Boolean(from && typeof from === "object" && ("subagent" in from || "internal" in from));
}

/** The files a step changed, as its program names them: a patch's own headings, or the path an edit was given. For a session's note. */
export function filesChanged(name: string, input: unknown): string[] {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const patch = typeof input === "string" ? input : [o.input, o.patch, o.patchText].find((v) => typeof v === "string");
  if (typeof patch === "string") {
    // inside one of Codex's programs the patch is a text in quotes: a backslash stands there twice
    const heads = patch.match(/\*\*\* (?:Update|Add) File: (?:[^\n\\"`]|\\\\)+/g) ?? [];
    return [...new Set(heads.map((h) => h.slice(h.indexOf(":") + 1).replace(/\\\\/g, "/").trim()).filter((f) => /\.\w+$/.test(f)))];
  }
  if (!/^(?:edit|replace|write|write_file|multiedit)$/i.test(name)) return [];
  const file = o.file_path ?? o.filePath ?? o.path;
  return typeof file === "string" && file ? [file] : [];
}

// ─── what is followed, in words ───

export interface FollowedRow {
  /** "Codex" */
  label: string;
  sessions: number;
  machines: number;
  /** the newest one's time */
  last: number;
}

/** The programs whose sessions are listed, the most used first. A program no machine has a session of isn't named. */
export function followed(sessions: { tool: string; origin?: string; host: string; updatedAt: number; indexing?: boolean }[], label: (tool: string) => string, direct: (origin?: string) => boolean): FollowedRow[] {
  const by = new Map<string, { n: number; hosts: Set<string>; last: number }>();
  for (const s of sessions) {
    if (s.indexing || !direct(s.origin)) continue;
    const b = by.get(s.tool) ?? { n: 0, hosts: new Set<string>(), last: 0 };
    b.n++;
    b.hosts.add(s.host);
    b.last = Math.max(b.last, s.updatedAt);
    by.set(s.tool, b);
  }
  return [...by].map(([t, b]) => ({ label: label(t), sessions: b.n, machines: b.hosts.size, last: b.last })).sort((a, b) => b.sessions - a.sessions || b.last - a.last);
}

/**
 * What Codex wrote, without the marks its own app turns into cards: a line such as ::browser-complete{title="Sent the form"} says its
 * title, one that names nothing a person reads is left out. Inside a code block a line stays as it is.
 */
export function codexWrote(text: string): string {
  if (!text.includes("::")) return text;
  let fenced = false;
  const out: string[] = [];
  for (const line of text.split("\n")) {
    const l = line.trim();
    if (l.startsWith("```")) fenced = !fenced;
    const m = fenced ? null : /^::([a-z][a-z-]{1,40})\{(.*)\}$/.exec(l);
    if (!m) {
      out.push(line);
      continue;
    }
    const at = (key: string): string => {
      const v = new RegExp(`(?:^|\\s)${key}="((?:[^"\\\\]|\\\\[^])*)"`).exec(m[2]);
      return v ? v[1].replace(/\\(["\\])/g, "$1").trim() : "";
    };
    const url = at("url");
    const title = at("title");
    const says = [title, at("body"), /^https:\/\/\S+$/.test(url) ? url : ""].filter(Boolean).join(": ");
    if (says) out.push(m[1] === "browser-complete" ? `Done in the browser: ${says}` : says);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * What a person said, out of what Codex's app puts around it: the files they added and the page in its browser come first, then "## My
 * request for Codex:" and their words; an answer to one of its questions stands in a wrapper of its own. Anything else comes back as it is.
 */
export function codexSaid(text: string): string {
  const t = text.trimStart();
  const reply = /^<send_user_message_question_reply>([\s\S]*?)<\/send_user_message_question_reply>/.exec(t);
  if (reply) {
    try {
      const said = (JSON.parse(reply[1]) as { answer?: unknown }[]).map((a) => (typeof a?.answer === "string" ? a.answer.trim() : "")).filter(Boolean);
      if (said.length) return `${said.join("\n")}${t.slice(reply[0].length)}`;
    } catch {
      /* written another way by now: as it stands */
    }
    return text;
  }
  if (!/^(?:# Files mentioned by the user:|# In app browser:|<in-app-browser-context\b)/.test(t)) return text;
  const at = /^## My request(?: for Codex)?:[ \t]*\r?$/m.exec(t);
  if (!at) return text;
  // the files' names stay with the words: "see the two attached" says little without them (a pasted picture's made-up name says nothing)
  const files = [...t.slice(0, at.index).matchAll(/^## ([^\r\n]{1,200}?): (?:[A-Za-z]:[\\/]|\/)/gm)].map((m) => m[1].trim()).filter((n) => !/^codex-clipboard-/i.test(n));
  return `${t.slice(at.index + at[0].length).trim()}${files.length ? `\n\n(with ${files.join(", ")})` : ""}`;
}
