/**
 * Autopilot (rule 155): keeps a coding session going on its own until its goal is met, by sending the nudges the
 * owner would ("What's next?", "Make it better", "Keep going", "fix the failing check") and collecting what needs
 * testing. Pure: what to do next from the run's state, the last turn and its checks. lib/autopilot.ts does it.
 */

export const DONE_MARK = "AUTOPILOT: DONE";
export const TURNS_DEFAULT = 30;
export const TURNS_MAX = 90;
export const HOURS_DEFAULT = 4;
export const HOURS_MAX = 24;
/** checks failing this many turns in a row: stop, it is going round in circles */
export const CHECK_FAILS_MAX = 3;
/** turns that errored in a row (not a plan limit) */
export const ERRORS_MAX = 2;
/** after a turn ends, wait this long for its checks to start (they start just after the turn is settled) */
export const CHECK_GRACE_MS = 25_000;
/** a check that hasn't finished this long after the turn doesn't hold the run up */
export const CHECK_WAIT_MAX_MS = 20 * 60_000;
export const TESTS_MAX = 200;

export type RunState = "running" | "held" | "done" | "stopped" | "needs-you";
export type TestStatus = "open" | "passed" | "failed" | "needs-you";

export interface TestItem {
  id: string;
  text: string;
  turn: number;
  at: number;
  status: TestStatus;
  /** what the tester (or the owner) saw */
  note?: string;
  /** who set the status: "owner", "tester" */
  by?: string;
  /** a failure was passed to the session to fix */
  sentAt?: number;
}

export interface RunFacts {
  goal: string;
  done?: string;
  turns: number;
  maxTurns: number;
  maxHours: number;
  startedAt: number;
  checkFails: number;
  errors: number;
}

export interface LastTurn {
  status: "queued" | "sent" | "running" | "done" | "error" | "stopped";
  reply?: string;
  error?: string;
  finishedAt?: number;
}

export interface CheckFacts {
  /** a check for this folder started after the turn is still running */
  running: boolean;
  /** checks that started after the turn and failed */
  failed: { name: string; message: string }[];
  /** the folder has checks and this machine runs them after a turn by itself */
  expected: boolean;
}

export type Decision =
  | { action: "wait"; why: string }
  | { action: "nudge"; prompt: string; why: string; checkFails: number; errors: number }
  | { action: "stop"; state: Exclude<RunState, "running" | "held">; why: string; checkFails?: number };

const NUDGES = [
  "What's next? Do the most valuable thing still missing for the goal.",
  "How could this be improved? Pick the best improvement and make it.",
  "Make it better: look for bugs, rough edges and missing cases in what you built, and fix them.",
  "Keep going.",
  "Review what you've done so far against the goal as a careful reviewer would. Fix what you find.",
];

const clean = (s: string | undefined, max: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** The standing instructions every Autopilot message ends with. */
export function rulesFooter(f: Pick<RunFacts, "goal" | "done" | "turns" | "maxTurns">): string {
  return [
    `--- Autopilot (Daedalus), turn ${f.turns + 1} of at most ${f.maxTurns} ---`,
    `Goal: ${clean(f.goal, 1500)}`,
    f.done?.trim() ? `Done means: ${clean(f.done, 800)}` : "",
    "Work on your own: nobody is watching each turn. Make reasonable choices yourself and note them. Only stop to ask me when you truly can't go on without me (a sign-in, a payment, a secret, or a decision only I can make), and then say exactly what you need.",
    "Commit your work to the current branch as you go with clear messages. Don't push, deploy, publish or merge.",
    "End your reply with a line `TESTS:` followed by the new things a person or a tester should check because of this turn, one per line starting with `- ` (or `TESTS: none`).",
    `When the goal is fully met and checked, end with the line ${DONE_MARK}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export function firstPrompt(f: Pick<RunFacts, "goal" | "done" | "maxTurns">): string {
  return `${f.goal.trim().slice(0, 4000)}\n\nWork towards this over several turns: plan briefly, then start on the most important part.\n\n${rulesFooter({ ...f, turns: 0 })}`;
}

/** The goal is met: the reply says so on a line of its own (not just quoting the instruction). */
export function saysDone(reply: string | undefined): boolean {
  if (!reply) return false;
  return reply
    .split(/\r?\n/)
    .slice(-8)
    .some((l) => /^\W*AUTOPILOT:\s*DONE\W*$/i.test(l.trim()));
}

/** The turn failed because the plan hit its limit (stop: the next nudge would fail too). */
export const limitHit = (error: string | undefined): boolean => /usage limit|rate.?limit|limit reached|hit (?:your|its|the) limit|quota|resets? (?:at|in)|out of (?:credits|extra usage)|5-hour limit|weekly limit/i.test(error ?? "");

/**
 * The new things to test a reply lists after `TESTS:` (also "Tests to run:", "To test:", "Things to test:").
 * Bullets or numbers, until a blank line, the done mark or another heading. "none" lists nothing.
 */
export function harvestTests(reply: string | undefined): string[] {
  if (!reply) return [];
  const lines = reply.split(/\r?\n/);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const head = /^\s*(?:#+\s*)?(?:\*\*)?(?:tests to run|things to test|what to test|to check by hand|to test|tests)(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.*)$/i.exec(lines[i]);
    if (!head) continue;
    const rest = head[1].replace(/\*+$/, "").trim();
    if (/^none\b/i.test(rest)) continue;
    if (rest && !/^[-*•]/.test(rest)) out.push(rest);
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j].trim();
      if (!l) {
        if (out.length && j + 1 < lines.length && /^\s*(?:[-*•]|\d+[.)])\s+/.test(lines[j + 1])) continue;
        break;
      }
      if (/^\W*AUTOPILOT:\s*DONE/i.test(l)) break;
      const item = /^(?:[-*•]|\d+[.)])\s+(?:\[[ x]\]\s*)?(.+)$/i.exec(l);
      if (!item) break;
      out.push(item[1]);
    }
  }
  const seen = new Set<string>();
  return out
    .map((t) => t.replace(/`/g, "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim().slice(0, 300))
    .filter((t) => t.length >= 4 && !/^none\b/i.test(t))
    .filter((t) => {
      const k = testKey(t);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 15);
}

export const testKey = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** New items added to the list (same wording as an open one is not added twice). */
export function mergeTests(list: TestItem[], found: string[], turn: number, now: number, idOf: (i: number) => string): TestItem[] {
  const have = new Set(list.map((t) => testKey(t.text)));
  const add: TestItem[] = [];
  found.forEach((text, i) => {
    const k = testKey(text);
    if (have.has(k)) return;
    have.add(k);
    add.push({ id: idOf(i), text, turn, at: now, status: "open" });
  });
  return [...list, ...add].slice(-TESTS_MAX);
}

/** The nudge after a good turn: the session's own offer when it made one, else the next of the owner's usual ones. */
export function nudgeText(turns: number, suggest?: { prompt: string } | null): string {
  if (suggest?.prompt) return `Yes: ${suggest.prompt.replace(/[.?!]*$/, "")}. Then carry on towards the goal.`;
  return NUDGES[turns % NUDGES.length];
}

export function fixText(failed: CheckFacts["failed"]): string {
  const lines = failed.slice(0, 4).map((f) => `- ${f.message.replace(/after this session's last turn/, "after your last turn")}`);
  return `The project's checks failed after your last turn:\n${lines.join("\n")}\n\nFind the cause and fix it before anything else. The checks run again by themselves when you are done.`;
}

/**
 * What to do now. `asked`: the last reply leaves the owner something only they can do (needsYouRules.asksOwner);
 * `suggest`: the reply offered a next step (suggestsNext). `paused`: the fleet is paused.
 */
export function decide(f: RunFacts, last: LastTurn | null, checks: CheckFacts, now: number, extra: { paused?: boolean; asked?: string | null; suggest?: { prompt: string } | null } = {}): Decision {
  if (extra.paused) return { action: "wait", why: "The fleet is paused." };
  if (!last) return { action: "nudge", prompt: firstPrompt(f), why: "first turn", checkFails: 0, errors: 0 };
  if (last.status === "queued" || last.status === "sent" || last.status === "running") return { action: "wait", why: last.status === "running" ? "The session is working." : "Waiting for the session to be free." };
  const finished = last.finishedAt ?? now;
  if (last.status === "error" || last.status === "stopped") {
    if (last.status === "stopped") return { action: "stop", state: "stopped", why: "Its turn was stopped." };
    if (limitHit(last.error)) return { action: "stop", state: "stopped", why: `The plan hit its limit: ${clean(last.error, 200)}` };
    const errors = f.errors + 1;
    if (errors >= ERRORS_MAX) return { action: "stop", state: "stopped", why: `Its turns failed ${errors} times in a row: ${clean(last.error, 200)}` };
    return { action: "nudge", prompt: `${nudgeText(f.turns)}\n\n${rulesFooter(f)}`, why: "the last turn failed; trying once more", checkFails: f.checkFails, errors };
  }
  // done: give its checks time to start and finish
  if (checks.expected && !checks.running && !checks.failed.length && now - finished < CHECK_GRACE_MS) return { action: "wait", why: "Waiting for the checks to start." };
  if (checks.running && now - finished < CHECK_WAIT_MAX_MS) return { action: "wait", why: "The checks are running." };
  if (checks.failed.length) {
    const checkFails = f.checkFails + 1;
    if (checkFails >= CHECK_FAILS_MAX) return { action: "stop", state: "needs-you", why: `The checks failed after ${checkFails} turns in a row: ${clean(checks.failed[0].message, 240)}`, checkFails };
    if (overCap(f, now)) return { action: "stop", state: "needs-you", why: `${capText(f, now)} The checks are failing: ${clean(checks.failed[0].message, 200)}`, checkFails };
    return { action: "nudge", prompt: `${fixText(checks.failed)}\n\n${rulesFooter(f)}`, why: "checks failed", checkFails, errors: 0 };
  }
  if (saysDone(last.reply)) return { action: "stop", state: "done", why: "The session says the goal is met." };
  if (extra.asked) return { action: "stop", state: "needs-you", why: clean(extra.asked, 300) };
  if (overCap(f, now)) return { action: "stop", state: "stopped", why: capText(f, now) };
  return { action: "nudge", prompt: `${nudgeText(f.turns, extra.suggest)}\n\n${rulesFooter(f)}`, why: extra.suggest?.prompt ? "its own suggestion" : "keep going", checkFails: 0, errors: 0 };
}

const overCap = (f: RunFacts, now: number) => f.turns >= f.maxTurns || now - f.startedAt >= f.maxHours * 3_600_000;
const capText = (f: RunFacts, now: number) => (f.turns >= f.maxTurns ? `Reached its ${f.maxTurns}-turn limit.` : `Reached its ${f.maxHours}-hour limit after ${f.turns} turns (${Math.round((now - f.startedAt) / 60_000)} minutes).`);

/** Caps as given, made safe. */
export function cleanCaps(maxTurns: unknown, maxHours: unknown): { maxTurns: number; maxHours: number } {
  const t = typeof maxTurns === "number" && Number.isFinite(maxTurns) ? Math.round(maxTurns) : TURNS_DEFAULT;
  const h = typeof maxHours === "number" && Number.isFinite(maxHours) ? maxHours : HOURS_DEFAULT;
  return { maxTurns: Math.min(TURNS_MAX, Math.max(1, t)), maxHours: Math.min(HOURS_MAX, Math.max(0.25, Math.round(h * 4) / 4)) };
}
