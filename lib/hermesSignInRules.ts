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

/** What the Board, Inbox and Health say. null = nothing to say. */
export function signInText(bot: string, machine: string, s: BotSignIn | undefined, now: number): { title: string; body: string; level: "warn" | "fail" } | null {
  const st = currentState(s, now);
  const who = `Hermes · ${bot}`;
  const how = `At ${machine}, in PowerShell, run: ${signInCommand(bot)} and approve in the browser that opens. It worked when it says "Signed in to Google AI Ultra plan".`;
  if (st === "soon") return { level: "warn", title: `Google AI Ultra sign-in for ${who} on ${machine} ends soon`, body: `It has ${leftText(s, now) || "under 2 days"} left (Google's sign-in lasts 7 days and isn't renewed by itself). ${how}` };
  if (st === "expired") return { level: "fail", title: `Google AI Ultra sign-in for ${who} on ${machine} has run out`, body: `Jobs for ${who} there fail until you sign in again, and Work sends its coding jobs elsewhere meanwhile. ${how}` };
  if (st === "out") return { level: "fail", title: `${who} on ${machine} isn't signed in to Google AI Ultra`, body: `Its model is on the Google AI Ultra plan, but Hermes has no sign-in for it there, so its jobs fail. ${how}` };
  return null;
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
