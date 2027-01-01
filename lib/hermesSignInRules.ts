/**
 * The Google AI Ultra sign-in of a Hermes Bot (rule 72), as Hermes's own CLI reports it. Pure and client-safe:
 * tested by scripts/test-hermes-signin.mjs.
 *
 * Google's plan sign-in lasts 7 days and is never renewed silently; when it runs out every job sent to that Bot
 * fails. `hermes -p <bot> auth status google-ai-ultra` (the Google plugin's own report) prints one of:
 *   google-ai-ultra: signed in (Google AI Ultra plan)          + "  - <account> (sub: …, storage: …, re-sign in ~6d) [active]"
 *   google-ai-ultra: session expired (Google sign-in grants expire after 7 days). Run `hermes auth add …`
 *   google-ai-ultra: logged out
 * The account lines hold the Google address and id: only the state and the time left are kept, never the text.
 */

export const ULTRA_PROVIDER = "google-ai-ultra";
/** under this many hours left, the owner is told to sign in again */
export const SOON_HOURS = 48;

export type SignInState = "ok" | "soon" | "expired" | "out" | "unknown";

export interface BotSignIn {
  state: SignInState;
  /** hours left at the moment of the check, a lower bound ("~6d" = at least 144 h); absent when Hermes gave none */
  hoursLeft?: number;
  /** when Daedalus asked Hermes */
  at: number;
  /** when this state began (for the Board: one card per lapse, not one per check) */
  since?: number;
}

/** Read Hermes's status report. Unrecognised text is "unknown", never "ok". */
export function parseUltraStatus(text: string): { state: SignInState; hoursLeft?: number } {
  const t = String(text ?? "");
  if (/session expired/i.test(t)) return { state: "expired", hoursLeft: 0 };
  if (/:\s*logged out\b/i.test(t) || /legacy pilot session/i.test(t)) return { state: "out" };
  if (!/:\s*signed in\b/i.test(t)) return { state: "unknown" };
  // several accounts: the one marked [active], else the one with the most time
  const lines = t.split(/\r?\n/).filter((l) => /^\s*-\s/.test(l));
  const pick = lines.find((l) => /\[active\]/.test(l)) ?? null;
  const hoursOf = (l: string): number | undefined => {
    if (/\[expired\]|,\s*expired\)/.test(l)) return 0;
    const d = l.match(/re-sign in ~(\d+)d/);
    if (d) return Number(d[1]) * 24;
    const h = l.match(/re-sign in ~(\d+)h/);
    if (h) return Number(h[1]);
    return undefined;
  };
  let hours: number | undefined;
  if (pick) hours = hoursOf(pick);
  else for (const l of lines) {
    const x = hoursOf(l);
    if (x !== undefined && (hours === undefined || x > hours)) hours = x;
  }
  if (hours === undefined) return { state: "ok" };
  if (hours <= 0) return { state: "expired", hoursLeft: 0 };
  return { state: hours < SOON_HOURS ? "soon" : "ok", hoursLeft: hours };
}

/** The state now, judged from a check that may be a few hours old (hoursLeft counts down from `at`). */
export function currentState(s: BotSignIn | undefined, now: number): SignInState {
  if (!s) return "unknown";
  if (s.state !== "ok" && s.state !== "soon") return s.state;
  if (typeof s.hoursLeft !== "number") return s.state;
  const left = s.hoursLeft - (now - s.at) / 3_600_000;
  // hoursLeft is a lower bound ("~1d" may be 47 h), so a countdown past zero is only "soon" until Hermes says otherwise
  return left < SOON_HOURS ? "soon" : "ok";
}

/** When one that ends soon does, as far as Hermes says (a lower bound): the owner's snooze on its card is over before that (rule 275). */
export function botEnds(s: BotSignIn | undefined, now: number): { ends?: number; endsFirst?: boolean } {
  return s && typeof s.hoursLeft === "number" && currentState(s, now) === "soon" ? { ends: s.at + s.hoursLeft * 3_600_000, endsFirst: true } : {};
}

/** "about 5 days" / "about 20 hours" / "" */
export function leftText(s: BotSignIn | undefined, now: number): string {
  if (!s || typeof s.hoursLeft !== "number" || s.state === "expired") return "";
  const left = Math.max(0, s.hoursLeft - (now - s.at) / 3_600_000);
  if (left >= 24) {
    const d = Math.floor(left / 24);
    return `at least ${d} day${d === 1 ? "" : "s"}`;
  }
  if (left >= 1) {
    const h = Math.floor(left);
    return `about ${h} hour${h === 1 ? "" : "s"}`;
  }
  return "less than an hour";
}

/**
 * The PowerShell line the owner runs AT that machine to sign in again, before or after the old sign-in ends.
 * NOT `hermes -p <bot> model`: that signs in only when the Bot is signed OUT, so while the old sign-in still works it
 * goes straight to the model list and renews nothing (2026-12-23: a renewal done that way changed nothing on two machines). And without
 * --force-consent Google may return no new grant, and Hermes then keeps the old end date.
 */
export function signInCommand(bot: string): string {
  return `& "$env:LOCALAPPDATA\\hermes\\bin\\hermes.exe" -p ${bot} auth add ${ULTRA_PROVIDER} --force-consent`;
}

/**
 * What the Board, Inbox and Health say. null = nothing to say. `how`: "button" (the Board and the Inbox, whose card
 * opens the page with the button), "both" (Health: the button, and the command for when Daedalus isn't at hand), or
 * "command" (a machine on an older version, which has no button yet).
 */
export function signInText(bot: string, machine: string, s: BotSignIn | undefined, now: number, way: "button" | "both" | "command" = "both"): { title: string; body: string; level: "warn" | "fail" } | null {
  const st = currentState(s, now);
  const who = `Hermes · ${bot}`;
  const command = `in PowerShell on ${machine}, run: ${signInCommand(bot)} and approve in the browser that opens. It worked when it says "Signed in to Google AI Ultra plan".`;
  const button = `Press "Sign in again" next to ${who} on ${machine} in Settings → Models & settings and approve at Google. Daedalus then says how long it lasts.`;
  const how = way === "button" ? 'Press "Sign in again" and approve at Google: it takes a minute, and Daedalus then says how long it lasts.' : way === "command" ? command.replace(/^in/, "In") : `${button} Or ${command}`;
  if (st === "soon") return { level: "warn", title: `Google AI Ultra sign-in for ${who} on ${machine} ends soon`, body: `It has ${leftText(s, now) || "under 2 days"} left (Google's sign-in lasts 7 days and isn't renewed by itself). ${how}` };
  if (st === "expired") return { level: "fail", title: `Google AI Ultra sign-in for ${who} on ${machine} has run out`, body: `Jobs for ${who} there fail until you sign in again, and Work sends its coding jobs elsewhere meanwhile. ${how}` };
  if (st === "out") return { level: "fail", title: `${who} on ${machine} isn't signed in to Google AI Ultra`, body: `Its model is on the Google AI Ultra plan, but Hermes has no sign-in for it there, so its jobs fail. ${how}` };
  return null;
}

/** Rule 356: the same in a few words, for its row on the card of several machines. */
export function signInSays(bot: string, s: BotSignIn | undefined, now: number): { soon?: true; says: string } {
  const st = currentState(s, now);
  const state = st === "soon" ? `ends soon: ${leftText(s, now) || "under 2 days"} left` : st === "expired" ? "has run out" : "isn't signed in";
  return { ...(st === "soon" ? { soon: true as const } : {}), says: `Hermes · ${bot} ${state}` };
}

// ─── signing in from Daedalus (rule 222) ───

/** The Google page Hermes prints and waits on: where Google sends the answer, and the word that answer must repeat. */
export interface GooglePage {
  url: string;
  port: number;
  path: string;
  state: string;
}

/** Hermes gives a sign-in 10 minutes (its own default). */
export const SIGNIN_MINUTES = 10;

/**
 * Is this Google's own sign-in page, answering to a port on the machine's own address? Checked where Hermes printed it
 * and again where a browser is about to be sent to it, so nothing else can ever be opened or listened for.
 */
export function googlePage(raw: unknown): GooglePage | null {
  if (typeof raw !== "string" || raw.length > 4000) return null;
  let u: URL, back: URL;
  try {
    u = new URL(raw);
    back = new URL(u.searchParams.get("redirect_uri") ?? "");
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.host !== "accounts.google.com" || u.username || u.password) return null;
  const port = Number(back.port);
  const state = u.searchParams.get("state") ?? "";
  if (back.protocol !== "http:" || back.hostname !== "127.0.0.1" || !(port >= 1024 && port <= 65535)) return null;
  if (!/^\/[\w/-]{1,60}$/.test(back.pathname) || back.search || back.hash || !/^[\w-]{16,200}$/.test(state)) return null;
  return { url: u.href, port, path: back.pathname, state };
}

/** The page in what `hermes auth add` has printed so far. */
export function pageFrom(out: string): GooglePage | null {
  for (const m of String(out ?? "").matchAll(/https:\/\/accounts\.google\.com\/\S+/g)) {
    const p = googlePage(m[0]);
    if (p) return p;
  }
  return null;
}

/** Google's answer, reduced to the fields Hermes reads. null when it isn't an answer to this sign-in. */
export function googleAnswer(q: URLSearchParams | Record<string, unknown>, state: string): Record<string, string> | null {
  const get = (k: string) => {
    const v = q instanceof URLSearchParams ? q.get(k) : q?.[k];
    return typeof v === "string" && v.length <= 2000 ? v : undefined;
  };
  if (!state || get("state") !== state) return null;
  const code = get("code");
  const error = get("error");
  if (error) return { error: /^[\w.-]{1,60}$/.test(error) ? error : "error", state };
  return code ? { code, state } : null;
}

/** Which Bot, and where Google's page opens: on that machine's own screen, or ("/here") in the browser that asked. */
export function signInTarget(t: unknown): { bot: string; here: boolean } | null {
  const m = typeof t === "string" ? t.match(/^([a-z0-9][a-z0-9_-]{0,63})(\/here)?$/) : null;
  return m && m[1] !== "default" ? { bot: m[1], here: Boolean(m[2]) } : null;
}

/** The last words of a sign-in that failed, without addresses, links or long codes. */
export function plainTail(out: string): string {
  return String(out ?? "")
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[^\s@"'(<]+@[^\s@"')>]+/g, "your account")
    .replace(/[A-Za-z0-9_\-./+=]{28,}/g, "…")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^(hint|cause):|pm doctor|\.whl|^Open this URL|^Waiting for callback/i.test(l))
    .slice(-2)
    .join(" · ")
    .slice(0, 300);
}

/** "Fri, Jan 1" for a sign-in just made: 7 days when Hermes says "~6d" (it rounds down), else what it says. */
export function lastsUntil(s: BotSignIn, now: number): string {
  const h = s.hoursLeft ?? 0;
  return new Date(now + (h >= 144 ? 168 : h) * 3_600_000).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

/**
 * Did it take? Hermes's own report after the sign-in decides, not the page Google showed: a sign-in that leaves the old
 * end date in place says so (2026-12-23: two renewals looked done and had renewed nothing).
 */
export function signInOutcome(o: { bot: string; machine: string; code: number | null; out: string; stopped?: "again" | "time"; after?: BotSignIn; now: number }): { ok: boolean; say: string } {
  const who = `Hermes · ${o.bot} on ${o.machine}`;
  if (o.stopped === "again") return { ok: false, say: "Stopped: the sign-in was started again." };
  if (/sign-in was cancell?ed|access_denied/i.test(o.out)) return { ok: false, say: `You pressed Cancel at Google, so nothing changed for ${who}.` };
  if (o.stopped === "time" || /timed out waiting/i.test(o.out)) return { ok: false, say: `Nobody approved it within ${SIGNIN_MINUTES} minutes, so nothing changed for ${who}. Press "Sign in again" when you're ready.` };
  if (o.code !== 0 || !/signed in to/i.test(o.out)) return { ok: false, say: `The sign-in for ${who} didn't work: ${plainTail(o.out) || `Hermes stopped with code ${o.code ?? "none"}`}` };
  const a = o.after;
  if (!a || a.state === "unknown") return { ok: true, say: `${who} is signed in to Google. Hermes couldn't be asked how long it lasts; it normally is 7 days.` };
  if (a.state === "expired" || a.state === "out") return { ok: false, say: `Google said yes, but Hermes on ${o.machine} still says it isn't signed in. Press "Sign in again" once more.` };
  if (typeof a.hoursLeft === "number" && a.hoursLeft < 120) return { ok: false, say: `Google said yes, but the sign-in for ${who} still ends on ${lastsUntil(a, o.now)}, so it wasn't renewed. Press "Sign in again" once more and approve every step Google shows.` };
  return { ok: true, say: typeof a.hoursLeft === "number" ? `Signed in: ${who} is good until about ${lastsUntil(a, o.now)}.` : `${who} is signed in to Google.` };
}

/** Can a job be sent to this Bot? Only a sign-in Hermes said has run out, or never existed, stops it. */
export function signInUsable(s: BotSignIn | undefined): boolean {
  return !s || (s.state !== "expired" && s.state !== "out");
}

/** A sign-in record from another machine's summary, cleaned on arrival. */
export function cleanSignIn(v: unknown): BotSignIn | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const state = (["ok", "soon", "expired", "out", "unknown"] as const).find((x) => x === o.state);
  const at = typeof o.at === "number" && Number.isFinite(o.at) && o.at > 0 ? o.at : undefined;
  if (!state || !at) return undefined;
  const hours = typeof o.hoursLeft === "number" && Number.isFinite(o.hoursLeft) && o.hoursLeft >= 0 && o.hoursLeft < 24 * 60 ? Math.floor(o.hoursLeft) : undefined;
  const since = typeof o.since === "number" && Number.isFinite(o.since) && o.since > 0 ? o.since : undefined;
  return { state, at, ...(hours !== undefined ? { hoursLeft: hours } : {}), ...(since ? { since } : {}) };
}

/** Is a Bot on the Ultra plan, from its config's provider (or, with none named, a Gemini 4 model)? */
export function usesUltra(b: { provider?: string; model?: string }): boolean {
  if (b.provider) return b.provider === ULTRA_PROVIDER;
  return /^gemini-4/i.test(b.model ?? "");
}
