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
const NEVER = ["/api/web-front", "/api/build-take", "/api/phone", "/api/hermes/config", "/api/hermes/webapp", "/api/hub/inbox"];

/** Reading is fine (names only); changing takes or reveals a key, or changes this machine's own guard rails. */
const NO_CHANGES = ["/api/environments", "/api/registry", "/api/glm", "/api/mcp", "/api/hub/agents-setup", "/api/hub/setup", "/api/hub/sharing", "/api/hub/limits", "/api/runs/checks", "/api/network-settings"];

/** ...except these actions of those endpoints, which change nothing: [path, body field, value]. */
const STILL_OK: [string, string, string][] = [
  ["/api/runs/checks", "action", "run"], // running a check the machine already defines
  ["/api/environments", "action", "collect"], // asking for the environments' summaries (adding one makes a key: at the machine only)
  ["/api/environments", "action", "report"],
  ["/api/environments", "action", "alerts"], // rule 216: whether that network's alerts reach the owner (no key involved)
];

/** One action of an otherwise allowed endpoint: [path, body field, value, why]. */
const NO_ACTIONS: [string, string, string, string][] = [
  ["/api/work", "action", "levelup-connect", "it takes a key"],
  ["/api/hub/sessions", "action", "open", "it opens a window on the machine itself"],
  ["/api/health", "action", "admin-fix", "Windows asks for approval on the machine itself"],
  ["/api/hub/permissions", "action", "bypass", "it switches off a machine's permission prompts: change it at a machine"],
  ["/api/machine-backup", "action", "restore", "it adds skills and sessions to the machine itself"],
  ["/api/controls", "key", "approvals", "it decides when Hermes stops to ask before a risky command"],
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

/** Changes the Claude connector may not propose even for the owner's Yes: a person's sign-in code would come back in the
 *  card's result, which the connector reads (rule 142). Everything the web front refuses is refused here too. */
const CONNECTOR_NO_CHANGES = ["/api/people"];
const CONNECTOR_READS = ["/api/inbox", "/api/board"];
const TALOS_WHAT = ["manual", "snapshot", "cards", "guide", "card"];
const HOST_RE = /^[\w.-]{1,80}$/;
/** A vault read inside Agentic OS/Cluster (the shared network key, push keys, coordination files). */
function clusterNote(p: string): boolean {
  let rel = "";
  try {
    rel = new URLSearchParams(p.split("?")[1] ?? "").get("path") ?? "";
  } catch {
    return true;
  }
  // Windows opens the same folder under other spellings ("cluster::$INDEX_ALLOCATION", "cluster."): no note's path has
  // a colon, and spaces and dots around a folder's name are not part of it (rule 208)
  if (rel.includes(":")) return true;
  const parts = rel.replace(/\\/g, "/").toLowerCase().split("/").map((x) => x.trim());
  return parts.includes("..") || parts.some((x) => x.replace(/[. ]+$/, "") === "cluster");
}

/**
 * Rule 142 (widened 2026-12-12, rule 162): what the Claude connector (front/connector.mjs) may ask, checked here whatever
 * the front sends. It may read ANY endpoint the web front may read (through Talos's read door, here or on another
 * machine of this network), ask in plain words, and PROPOSE any change the web front may make: a confirm card that
 * waits for the owner's own Yes in Daedalus. It can never confirm a card, change Talos's settings, or propose a change
 * the web front refuses (keys, a machine's guard rails, the machine's own screen) or one in CONNECTOR_NO_CHANGES.
 */
export function connectorAllows(method: string, rawPath: string, body?: unknown): string | null {
  const clean = cleanPath(rawPath);
  if (!clean) return "Not an address the Claude connector can use.";
  const path = clean.split("?")[0];
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (method === "GET" && CONNECTOR_READS.includes(path)) return null;
  if (method === "GET" && path === "/api/talos") {
    const what = new URLSearchParams(clean.split("?")[1] ?? "").get("what") ?? "guide";
    return TALOS_WHAT.includes(what) ? null : "The Claude connector can't read that part of Talos.";
  }
  if (method !== "POST" || path !== "/api/talos") return "The Claude connector goes through Daedalus's own door (ask, read, propose).";
  if (b.host !== undefined && (typeof b.host !== "string" || !HOST_RE.test(b.host))) return "Not a machine name.";
  if (b.op === "command" && b.card === undefined && b.id === undefined) return null;
  if (b.op === "ask") return null;
  if (b.op === "get") {
    const p = cleanPath(String(b.path ?? ""));
    if (!p || /^\/api\/talos(\b|\/|\?)/.test(p)) return "Not an address the Claude connector can read.";
    if (p.split("?")[0] === "/api/vault/notes" && clusterNote(p)) return "The vault's Cluster folder holds the network's shared keys; the Claude connector can't read it.";
    return frontAllows("full", "GET", p);
  }
  if (b.op === "act") {
    const m = String(b.method ?? "POST").toUpperCase();
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(m)) return "A change is POST, PUT, PATCH or DELETE.";
    const p = cleanPath(String(b.path ?? ""));
    if (!p || /^\/api\/talos(\b|\/|\?)/.test(p)) return "Not an address the Claude connector can change.";
    if (CONNECTOR_NO_CHANGES.some((x) => under(p.split("?")[0], x))) return "People and their sign-in codes are managed in Daedalus itself, not through the Claude connector.";
    if (typeof b.summary !== "string" || !b.summary.trim()) return "Say what the change will do (summary).";
    return frontAllows("full", m, p, b.body);
  }
  return "The Claude connector can ask, read and propose; only the owner confirms, in Daedalus.";
}

/**
 * A machine on the web front with a NETWORK key (mce_…): is that right? (rule 241) A managed network's own machines all
 * use theirs, and Health warned on every one of them, always, that they had joined as somebody else's (2026-12-27: five
 * CommunityForce machines). It is wrong only when the machines of its own group, known from their shared vault, are on
 * and none of them is heard under that key.
 */
export function networkKeyNote(x: { networkKey: boolean; others: { online: boolean; viaFront: boolean }[]; settled: boolean }): { warn: boolean; note: string } {
  if (!x.networkKey) return { warn: false, note: "" };
  const on = x.others.filter((o) => o.online);
  if (x.settled && on.length && !on.some((o) => o.viaFront)) {
    const n = on.length === 1 ? "the one other machine of its group that is on is not heard under that key" : `none of the ${on.length} other machines of its group that are on is heard under that key`;
    return { warn: true, note: ` It uses a network key (mce_…), but ${n}: it probably belongs to another network. Paste the key your other machines use.` };
  }
  return { warn: false, note: " It uses its network's own key." };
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
