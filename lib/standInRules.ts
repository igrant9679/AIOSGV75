/**
 * Rule 261: another machine writes Daedalus's own texts while this one's Claude is signed out. Pure (no imports), so
 * scripts/test-stand-in.mjs covers it.
 *
 * Nearly everything Daedalus writes by itself (project updates, session notes, sorted mail, briefs, project pages, the
 * Hub's answers) is written on the machine that is master. On 2026-12-29 the master's Claude sign-in ran out at 16:30:
 * all of it stopped, although four other machines were signed in to the very same account. Now the words go to one of
 * those over the LAN, are written there by Claude with every tool off, and come back. Never another sign-in's
 * allowance: only a machine with the same account's fingerprint (rule 34) is asked, and it checks that itself too.
 */

/** Claude's own time limit here is five minutes; the answer must arrive before a waiting request is given up (also five). */
export const WRITE_MS = 280_000;
/** The longest text one machine sends another to write from (the Hub's records reach a few hundred thousand). */
export const WRITE_MAX = 2_000_000;
/** How many a machine writes for others at once; asked for more it says it is busy. */
export const WRITES_AT_ONCE = 2;
/** A Claude that says it is signed in but fails to is tried here again this often. */
export const TRY_AGAIN_MS = 15 * 60_000;
/** While nothing can write, work that would be lost by failing waits; a new look this often. */
export const LOOK_MS = 60_000;

/** This machine's own last writing, in data/claude-own.json: written when it fails to sign in, and when that is over. */
export interface OwnCall {
  at: number;
  ok: boolean;
  /** since when it fails */
  since?: number;
  error?: string;
}

/** What to keep after a call here. Null = nothing worth writing down (it works, and nothing says otherwise). */
export function nextOwn(prev: OwnCall | null, r: { authError?: string; ok: boolean }, now: number, saidOut: boolean): OwnCall | null {
  if (r.authError) return { at: now, ok: false, since: prev && !prev.ok && prev.since ? prev.since : now, error: r.authError };
  // a limit or a timeout says nothing about the sign-in
  if (!r.ok) return null;
  return saidOut || (prev && !prev.ok) ? { at: now, ok: true } : null;
}

/**
 * Can Claude write here? `health` is what Health last found, at `healthAt`; `own` is this machine's own last writing;
 * `signedInAt` is when Claude Code's sign-in file last changed (a new sign-in, or a renewal).
 */
export function outHere(health: "out" | "failing" | undefined, healthAt: number, own: OwnCall | null, signedInAt: number): "out" | "failing" | undefined {
  if (health && signedInAt <= healthAt && !(own?.ok && own.at > healthAt)) return health;
  if (own && !own.ok && signedInAt <= own.at) return "failing";
  return undefined;
}

/** Ask Claude here first? Not while it is known to be out; one that only fails is tried again now and then. */
export function tryHere(out: "out" | "failing" | undefined, own: OwnCall | null, now: number): boolean {
  return !out || (out === "failing" && now - (own && !own.ok ? own.at : 0) >= TRY_AGAIN_MS);
}

export interface WriterRow {
  host: string;
  label: string;
  local: boolean;
  ok: boolean;
  account?: string;
}
/** Who may write for this machine, best first: ranked already; same account, new enough to know how, never this one. */
export function writersFrom(rows: WriterRow[], account: string | undefined, controls: (host: string) => number, needs: number): { host: string; label: string }[] {
  if (!account) return []; // not known which sign-in it had: nobody else's allowance is guessed at
  return rows.filter((r) => r.ok && !r.local && r.account === account && controls(r.host) >= needs).map((r) => ({ host: r.host, label: r.label }));
}

/** One line an hour in both machines' logs, not one a text: a morning's mail and notes would push everything else out. */
export function writeLogId(from: string, host: string, now: number): string {
  const safe = (h: string) => h.toLowerCase().replace(/[^a-z0-9-]+/g, "").slice(0, 40);
  return `write-${safe(from)}-${safe(host)}-${Math.floor(now / 3_600_000)}`;
}
export const WRITE_LOG_ID = /^write-[a-z0-9-]{1,40}-[a-z0-9-]{1,40}-\d{1,9}$/;

/** What is said when nobody could write it. `isAuthExpired` (lib/signInRules.ts) knows these words. */
export const signedOutWords = (label: string): string => `Claude is signed out on ${label}, and no other machine with the same sign-in could write this. Press "Sign in again" in the Inbox.`;

/** What a machine asked to write answers. */
export interface WriteAnswer {
  ok: boolean;
  text?: string;
  error?: string;
  /** its own Claude is signed out as well, or signed in to another account */
  out?: boolean;
  busy?: boolean;
}
export function cleanAnswer(x: unknown): WriteAnswer {
  const o = (x ?? {}) as Record<string, unknown>;
  const text = typeof o.text === "string" ? o.text : "";
  if (o.ok === true && text.trim()) return { ok: true, text };
  return { ok: false, error: typeof o.error === "string" && o.error ? o.error.slice(0, 600) : "no answer came back", ...(o.out === true ? { out: true } : {}), ...(o.busy === true ? { busy: true } : {}) };
}
