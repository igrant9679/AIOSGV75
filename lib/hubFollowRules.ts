/**
 * Rule 115, the pure part: what the Hub does about an Agent request a machine hasn't started. Client-safe, no imports;
 * tested by scripts/test-hub-follow.mjs.
 *
 * 2026-12-07: the owner's question went to Idris-2 (92% CPU, mid-update) and sat there for 30 minutes, "sent", with
 * nothing said, before anything else was tried.
 */

/** how long a request may wait to be started before the Hub acts */
export const STALL_MS = 4 * 60_000;
/** machines tried at most, the first included */
export const MAX_TRIES = 3;

export type FollowStep = "wait" | "move" | "tell";

/**
 * "move": take it back and send it to the next machine (Auto picked this one, and fewer than MAX_TRIES were tried);
 * "tell": say once that it is still waiting (a machine the owner chose: it stays there); otherwise "wait".
 */
export function stallStep(j: { status: string; createdAt?: number }, now: number, o: { auto: boolean; tried: number; told: boolean }): FollowStep {
  if (j.status !== "sent" && j.status !== "queued") return "wait";
  if (!j.createdAt || now - j.createdAt < STALL_MS) return "wait";
  if (o.auto && o.tried < MAX_TRIES) return "move";
  return o.told ? "wait" : "tell";
}

/** Why it hasn't started, in words. */
export function stallWhy(label: string, j: { status: string; waitReason?: string; via?: string }, minutes: number): string {
  const reason = j.waitReason
    ? `: ${j.waitReason.replace(/\.$/, "")}`
    : j.status === "sent"
      ? j.via === "vault"
        ? ": it hasn't picked it up from the vault (it may be off, or OneDrive slow)"
        : ": it hasn't picked it up"
      : ": it accepted it but hasn't started (busy, updating, or at its limit of sessions)";
  return `${label} hasn't started it in ${minutes} min${reason}.`;
}

/** The next machine for a request taken back: the best-ranked one that can take it and wasn't tried. */
export function pickNext<T extends { host: string; ok: boolean }>(cands: T[], tried: string[]): T | undefined {
  const done = new Set(tried.map((h) => h.toLowerCase()));
  return cands.find((c) => c.ok && !done.has(c.host.toLowerCase()));
}
