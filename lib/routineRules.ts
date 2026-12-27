/**
 * Rule 163: the local door (scripts/daedalus-mcp.mjs, for Hermes) may make ROUTINE changes at once, with no confirm
 * card. This file says what routine is, and what "local" is. Pure: tested by scripts/test-routine.mjs.
 *
 * Routine (the owner's decision, 13 Dec 2026): start / reply to / stop sessions, run Work tasks, run a schedule; and
 * (14 Dec 2026, rule 169) drafting a MeYouSocial post as the AI team, which the posting policy then sends or holds.
 * Everything else still asks: deleting anything, updating machines, the pause, settings, sharing, permissions, keys,
 * people, vault writes, and whatever is not listed here. A new endpoint is NOT routine until it is added below.
 */

/** POST /api/hub/sessions actions that are routine. */
export const ROUTINE_SESSION_ACTIONS = ["new", "reply", "stop", "fanout", "withdraw", "relocate", "local"] as const;
/** POST /api/work actions that are routine. */
export const ROUTINE_WORK_ACTIONS = ["start", "update", "approve", "start-all", "sync", "auto-assign", "smart-assign", "archive", "restore"] as const;

const PATH_RE = /^\/api\/[A-Za-z0-9/_\-.?=&%:,+]*$/;
const NOT_ROUTINE = "That change is not routine: it needs the owner's confirmation.";

/**
 * null = a routine change (may run at once through the local door); otherwise why not, in plain words.
 * The path must be exactly the endpoint: no query, no trailing parts.
 */
export function routineAllows(method: unknown, rawPath: unknown, body?: unknown): string | null {
  const m = String(method ?? "").toUpperCase();
  const p = String(rawPath ?? "").trim();
  if (!PATH_RE.test(p) || p.includes("..")) return "Not a Daedalus API path.";
  if (!body || typeof body !== "object" || Array.isArray(body)) return NOT_ROUTINE;
  const b = body as Record<string, unknown>;
  if (m === "POST" && p === "/api/hub/sessions") {
    if (typeof b.action !== "string" || !(ROUTINE_SESSION_ACTIONS as readonly string[]).includes(b.action)) return NOT_ROUTINE;
    // opening a terminal window on the machine's screen is not something to do unasked
    if (b.openTerminal === true) return "Opening a window on the machine's screen needs the owner's confirmation.";
    // rule 242: the Board's ready "Yes" / "No" (and a card's choices) carry the time of the question they answer
    if (b.answers !== undefined) return "That button is the owner's own answer to a session's question: they press it, on the Inbox, the Board or the session's page.";
    return null;
  }
  if (m === "POST" && p === "/api/work") {
    if (typeof b.action !== "string" || !(ROUTINE_WORK_ACTIONS as readonly string[]).includes(b.action)) return NOT_ROUTINE;
    return null;
  }
  if (m === "POST" && p === "/api/community") {
    // rule 169: a post drafted by Hermes goes through the posting policy, which sends it or keeps it for the owner's yes
    if (b.action !== "draft" || b.by !== "hermes") return NOT_ROUTINE;
    return null;
  }
  if (m === "PATCH" && p === "/api/schedules") {
    // only "run it now": on / off, rename and anything else about a schedule still asks
    const keys = Object.keys(b).filter((k) => b[k] !== undefined);
    if (b.runNow !== true || typeof b.id !== "string" || !/^[A-Za-z0-9_-]{1,60}$/.test(b.id)) return NOT_ROUTINE;
    if (keys.some((k) => k !== "id" && k !== "runNow" && k !== "host")) return NOT_ROUTINE;
    if (b.host !== undefined && (typeof b.host !== "string" || !/^[\w.-]{1,80}$/.test(b.host))) return NOT_ROUTINE;
    return null;
  }
  return NOT_ROUTINE;
}

/** Headers that mean a request was carried here by something else: the web front, the Claude connector, a person's sign-in, Talos / a card / another machine. */
const RELAYED = ["x-mc-web-front", "x-mc-connector", "x-mc-person", "x-mc-origin", "x-mc-front-auth-at", "x-mc-peer", "x-mc-peer-key", "x-mc-peer-from", "x-mc-work-proxied", "forwarded"];

/** This machine itself, as an address or a host (with or without a port). */
const LOOPBACK = /^(127\.0\.0\.1|localhost|::1|\[::1\]|::ffff:127\.0\.0\.1|\[::ffff:127\.0\.0\.1\])(:\d{1,5})?$/i;

/**
 * Whether something carried the request here (so it was not made at this machine itself).
 * x-forwarded-for / x-forwarded-host can't be judged by presence: Next sets both ITSELF on every request, from the
 * socket's address and the Host header (the first live test, 13 Dec 2026: every routine change was refused on a
 * direct call to 127.0.0.1). Only a value that is not this machine means a proxy carried the request.
 */
export function relayed(header: (name: string) => string | null | undefined): boolean {
  if (RELAYED.some((h) => Boolean(header(h)))) return true;
  const from = String(header("x-forwarded-for") ?? "").split(",").map((a) => a.trim()).filter(Boolean);
  if (from.some((a) => !LOOPBACK.test(a))) return true;
  const host = String(header("x-forwarded-host") ?? "").split(",").map((a) => a.trim()).filter(Boolean);
  return host.some((a) => !LOOPBACK.test(a));
}

/**
 * null = the request was made on this machine by a program (the local door); otherwise why it is refused.
 * Never a relayed request (web front, Claude connector, a peer, a confirm card), and never a browser page: a page
 * always sends Origin or Sec-Fetch-Site, the local door sends neither, so no website open in a browser can use it.
 */
export function localDoor(header: (name: string) => string | null | undefined): string | null {
  if (relayed(header)) return "Routine changes without a confirmation are only taken from this machine's own local door, never through the web front, the Claude connector or another machine.";
  if (header("origin") || header("sec-fetch-site")) return "Routine changes without a confirmation are not taken from a browser page.";
  const host = String(header("host") ?? "").toLowerCase();
  if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/.test(host)) return "Routine changes without a confirmation are only taken on 127.0.0.1.";
  return null;
}
