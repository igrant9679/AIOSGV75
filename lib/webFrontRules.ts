/**
 * What the hosted web front may ask this machine to do (rule 55). Pure, so it is tested without a
 * server: scripts/test-web-front.mjs. The decision is made HERE, on the machine, for every request:
 * the web front is only a sign-in and a relay, and a front that was taken over is still held to this.
 *
 * The owner's default is everything ON. What stays off is what would send a key, password or token
 * through the front, change what other machines may do to this one, or only makes sense at the
 * machine's own screen.
 */

export type FrontMode = "full" | "view" | "off";

/** Never through the front, read or write: the front's own settings, phone access, another tool's config. */
// /api/terminal is not here since rule 136: the route itself refuses the front unless the owner switched it on at the
// machine, with a fresh passkey. /api/hub/session-image is not here since rule 136 either: pictures go through with a cap.
const NEVER = ["/api/web-front", "/api/build-take", "/api/phone", "/api/hermes/config", "/api/hub/inbox"];

/** Reading is fine (names only); changing takes or reveals a key, or changes this machine's own guard rails. */
const NO_CHANGES = ["/api/environments", "/api/registry", "/api/glm", "/api/mcp", "/api/hub/agents-setup", "/api/hub/setup", "/api/hub/sharing", "/api/hub/limits", "/api/runs/checks", "/api/network-settings"];

/** ...except these actions of those endpoints, which change nothing: [path, body field, value]. */
const STILL_OK: [string, string, string][] = [
  ["/api/runs/checks", "action", "run"], // running a check the machine already defines
  ["/api/environments", "action", "collect"], // asking for the environments' summaries (adding one makes a key: at the machine only)
  ["/api/environments", "action", "report"],
];

/** One action of an otherwise allowed endpoint: [path, body field, value, why]. */
const NO_ACTIONS: [string, string, string, string][] = [
  ["/api/work", "action", "levelup-connect", "it takes a key"],
  ["/api/hub/sessions", "action", "open", "it opens a window on the machine itself"],
  ["/api/health", "action", "admin-fix", "Windows asks for approval on the machine itself"],
  ["/api/hub/permissions", "action", "bypass", "it switches off a machine's permission prompts: change it at a machine"],
  ["/api/machine-backup", "action", "restore", "it adds skills and sessions to the machine itself"],
  ["/api/tester", "action", "login-save", "a test account's password is typed on the machine itself"],
  ["/api/tester", "action", "login-remove", "test accounts are managed on the machine itself"],
];

const under = (p: string, base: string) => p === base || p.startsWith(`${base}/`);

/** The path part only, checked: "/api/…", no host, no "..". Null = not something to relay. */
export function cleanPath(raw: string): string | null {
  if (typeof raw !== "string" || raw.length > 4000 || !raw.startsWith("/api/") || raw.includes("\\") || /[\r\n]/.test(raw)) return null;
  const path = raw.split("?")[0];
  if (path.split("/").some((s) => s === ".." || s === ".")) return null;
  return raw;
}

/** Why this request is refused, or null when it may go ahead. `body` is the parsed JSON body, when there is one. */
export function frontAllows(mode: FrontMode, method: string, rawPath: string, body?: unknown): string | null {
  if (mode === "off") return "The web front is switched off on this machine.";
  const clean = cleanPath(rawPath);
  if (!clean) return "Not an address the web front can use.";
  const path = clean.split("?")[0];
  const read = method === "GET" || method === "HEAD";
  if (NEVER.some((b) => under(path, b))) return "This isn't available through the web front. Use Mission Control on one of your machines.";
  if (!read && mode === "view") return "The web front is set to view only on this machine.";
  const b0 = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const excepted = STILL_OK.some(([base, field, value]) => under(path, base) && b0[field] === value);
  if (!read && !excepted && NO_CHANGES.some((b) => under(path, b))) return "Settings that take keys or change what a machine allows are made on the machine itself, not through the web front.";
  if (!read && body && typeof body === "object") {
    for (const [base, field, value, why] of NO_ACTIONS) if (under(path, base) && (body as Record<string, unknown>)[field] === value) return `That isn't available through the web front (${why}).`;
  }
  return null;
}

/**
 * Rule 142: what the Claude connector (front/connector.mjs) may ask, checked here whatever the front sends: what waits
 * on the owner, and a request in plain words, which answers or makes a confirm card for the owner. Never a confirm.
 */
export function connectorAllows(method: string, rawPath: string, body?: unknown): string | null {
  const clean = cleanPath(rawPath);
  if (!clean) return "Not an address the Claude connector can use.";
  const path = clean.split("?")[0];
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (method === "GET" && (path === "/api/inbox" || path === "/api/board")) return null;
  if (method === "POST" && path === "/api/talos" && b.op === "command" && b.card === undefined && b.id === undefined) return null;
  return "The Claude connector can only ask Daedalus and read what is waiting; changes are confirmed by the owner in Daedalus.";
}

/** One line for the log: what a changing request was. */
export function describeRequest(method: string, rawPath: string, body?: unknown): string {
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const verb = typeof b.action === "string" ? b.action : typeof b.op === "string" ? b.op : "";
  return `${method} ${rawPath.split("?")[0]}${verb ? ` (${verb.slice(0, 40)})` : ""}`;
}

/** A setup code: 8 characters from an alphabet without look-alikes, shown once on the machine. */
export const SETUP_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function looksLikeSetupCode(s: unknown): s is string {
  return typeof s === "string" && new RegExp(`^[${SETUP_ALPHABET}]{8}$`).test(s);
}
