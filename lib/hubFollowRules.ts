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

/** an Auto request the mover still has tries for gets this long past STALL_MS to be moved before it is the owner's */
export const MOVE_GRACE_MS = 2 * 60_000;

/**
 * Rule 116: a request no machine is going to start is the owner's to decide. True for a new session or reply this
 * machine sent (not a copy it was sent), still "sent" or "queued" after STALL_MS, unless the mover can still move it
 * (Auto, tries left, inside MOVE_GRACE_MS). A "when it's free" reply waits for its session on purpose, and a moved
 * request is represented by its copy, so neither counts.
 */
export function stuckForOwner(
  j: { mode: string; status: string; createdAt?: number; whenFree?: boolean; requestedBy?: string; movedTo?: string; autoMove?: { tried?: string[] }; host?: string },
  now: number,
): boolean {
  if (j.mode !== "new" && j.mode !== "reply") return false;
  if (j.status !== "sent" && j.status !== "queued") return false;
  if (j.whenFree || j.requestedBy || j.movedTo || !j.createdAt) return false;
  const age = now - j.createdAt;
  if (age < STALL_MS) return false;
  if (j.autoMove) {
    const tried = new Set([...(j.autoMove.tried ?? []), j.host ?? ""].filter(Boolean).map((h) => h.toLowerCase())).size;
    if (tried < MAX_TRIES && age < STALL_MS + MOVE_GRACE_MS) return false;
  }
  return true;
}

// ─── rule 117: every machine's stuck requests, as another machine reports them ───

export interface StuckRequest {
  /** the job's id, on the machine that sent it */
  id: string;
  /** the machine that sent it (where the buttons act) */
  from: string;
  fromLabel: string;
  /** the machine it waits on */
  hostLabel: string;
  mode: "new" | "reply";
  title: string;
  why: string;
  prompt?: string;
  createdAt: number;
  tool?: string;
  agentLabel?: string;
}

const text = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");

/** What another machine says: trusted for nothing but showing (and naming the job back to it). */
export function cleanStuck(raw: unknown, from: string): StuckRequest[] {
  if (!Array.isArray(raw)) return [];
  const out: StuckRequest[] = [];
  for (const r of raw.slice(0, 20) as Record<string, unknown>[]) {
    if (!r || typeof r.id !== "string" || !/^sj-[\w-]{3,60}$/.test(r.id)) continue;
    if (r.mode !== "new" && r.mode !== "reply") continue;
    out.push({
      id: r.id,
      from, // the machine that answered, never what it claims
      fromLabel: text(r.fromLabel, 60) || from,
      hostLabel: text(r.hostLabel, 60) || "a machine",
      mode: r.mode,
      title: text(r.title, 140) || "A request",
      why: text(r.why, 300),
      prompt: text(r.prompt, 300) || undefined,
      createdAt: typeof r.createdAt === "number" ? r.createdAt : Date.now(),
      tool: text(r.tool, 30) || undefined,
      agentLabel: text(r.agentLabel, 60) || undefined,
    });
  }
  return out;
}
