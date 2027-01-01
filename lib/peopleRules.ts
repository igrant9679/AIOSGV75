/**
 * People (rule 84), the pure part: who may do what. Client-safe and tested (scripts/test-people.mjs).
 *
 * The owner's assistants work in Daedalus on the owner's behalf, on the owner's sign-ins, so a person here is
 * not an account with its own AI plan: it is a NAME on what was asked (jobs, commits, the log) and a ROLE that
 * limits what that browser may change.
 *   owner   everything
 *   member  the work: sessions, projects, the Workbench, Work, the Board, tools; not the fleet's settings
 *   viewer  reading only
 */
export type Role = "owner" | "member" | "viewer";
export interface Person {
  id: string;
  name: string;
  role: Role;
  createdAt: number;
  /** switched off: their sign-ins stop working, their name stays on past work */
  off?: boolean;
}
export interface Actor {
  id: string;
  name: string;
  role: Role;
}

export const OWNER: Actor = { id: "owner", name: "Owner", role: "owner" };
export const PERSON_ID_RE = /^[a-z0-9][a-z0-9-]{1,30}$/;
export const ROLES: Role[] = ["owner", "member", "viewer"];
export const ROLE_LABEL: Record<Role, string> = { owner: "Owner", member: "Member", viewer: "Viewer" };
export const ROLE_WHAT: Record<Role, string> = {
  owner: "Everything, including settings, keys, updates and people.",
  member: "The work: sessions, new projects, the Workbench (branches, commits, pull requests), Work and the Board. Not settings, keys, updates, sharing, Windows Security or people.",
  viewer: "Reading only: nothing can be started or changed.",
};

/**
 * The pages a member or viewer is shown: the work. Everything else is the owner's and leaves their menu.
 * This is tidiness, not protection: what they may CHANGE is `roleAllows`, enforced on the machine.
 */
export const WORK_PAGES = ["/projects", "/workbench", "/inbox", "/work", "/sessions", "/session", "/city", "/flow", "/tools", "/github", "/guide"];
/** Where a member or viewer starts. */
export const WORK_HOME = "/projects";
export function pageShown(role: Role | undefined, href: string): boolean {
  if (!role || role === "owner") return true;
  const p = href.split(/[?#]/)[0];
  return WORK_PAGES.some((w) => p === w || p.startsWith(`${w}/`));
}

/** An id from a name: "Dana Lee" → "dana-lee". */
export function personId(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30);
}

export function cleanPerson(p: unknown): Person | null {
  const x = p as Partial<Person> | null;
  if (!x || typeof x.id !== "string" || !PERSON_ID_RE.test(x.id) || x.id === "owner") return null;
  const name = typeof x.name === "string" ? x.name.replace(/[\r\n<>]/g, " ").trim().slice(0, 60) : "";
  if (!name) return null;
  return { id: x.id, name, role: x.role === "viewer" ? "viewer" : x.role === "owner" ? "owner" : "member", createdAt: typeof x.createdAt === "number" ? x.createdAt : Date.now(), ...(x.off === true ? { off: true } : {}) };
}

/** Changes only the owner makes: settings, keys, what machines allow, updates, people, the whole-fleet controls. */
const OWNER_ONLY = [
  "/api/autopilot",
  "/api/people",
  "/api/registry",
  "/api/controls",
  "/api/glm",
  "/api/mcp",
  "/api/network-settings",
  "/api/web-front",
  "/api/phone",
  "/api/environments",
  "/api/cluster",
  "/api/modules",
  "/api/look",
  "/api/vault-backup",
  "/api/machine-backup",
  "/api/outputs",
  "/api/health",
  "/api/window-watch",
  "/api/daemons",
  "/api/services",
  "/api/billing",
  "/api/schedules",
  "/api/watchers",
  "/api/fleet-agents",
  "/api/runs/checks",
  "/api/hub/agents-setup",
  "/api/hub/setup",
  "/api/hub/sharing",
  "/api/hub/updates",
  "/api/hub/pause",
  "/api/hub/limits",
  "/api/hub/network",
  "/api/hermes/config",
  "/api/talos",
  "/api/terminal",
];
/** ...except these actions of those endpoints, which a member's work needs: [path, body field, value]. */
const MEMBER_OK: [string, string, string][] = [
  ["/api/runs/checks", "action", "run"],
  ["/api/terminal", "op", "preview-start"],
  ["/api/terminal", "op", "preview-stop"],
];
/** One action of an otherwise allowed endpoint that stays the owner's: [path, body field, value]. */
const OWNER_ACTIONS: [string, string, string][] = [
  ["/api/projects", "action", "root"],
  ["/api/projects", "action", "remove"],
  ["/api/projects", "action", "restore"],
  ["/api/projects", "action", "purge"],
  ["/api/work", "action", "levelup-connect"],
  ["/api/work", "action", "move-home"],
  ["/api/hub/sessions", "action", "open"],
  ["/api/hub/sessions", "action", "again"],
];
/** POSTs that only read or ask, which a viewer may make. */
const VIEWER_OK = ["/api/vault/search", "/api/help/ask", "/api/hub/search"];

const under = (p: string, base: string) => p === base || p.startsWith(`${base}/`);

/** Why this person can't make this request, or null when they can. `body` is the parsed JSON body, when there is one. */
export function roleAllows(actor: Actor, method: string, rawPath: string, body?: unknown): string | null {
  if (actor.role === "owner") return null;
  const path = rawPath.split("?")[0];
  const read = method === "GET" || method === "HEAD";
  if (read) return null;
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (actor.role === "viewer") return VIEWER_OK.some((v) => under(path, v)) ? null : `${actor.name} can look but not change anything here (viewer).`;
  if (OWNER_ACTIONS.some(([base, f, v]) => under(path, base) && b[f] === v)) return `Only the owner can do that (${actor.name} is a member).`;
  if (OWNER_ONLY.some((o) => under(path, o)) && !MEMBER_OK.some(([base, f, v]) => under(path, base) && b[f] === v)) return `Settings, keys, updates and whole-fleet controls are the owner's (${actor.name} is a member).`;
  if (under(path, "/api/hub/sessions") && b.action === "new" && b.folder === "~") return "A member starts sessions in a project, not in the machine's home folder.";
  return null;
}

/** Workbench changes: a viewer makes none; pushing the main line is the owner's. */
export function mayChangeCode(actor: Actor, op: string, body: { allowBase?: unknown }): string | null {
  if (actor.role === "owner") return null;
  if (actor.role === "viewer") return `${actor.name} can look but not change anything here (viewer).`;
  if (op === "autopilot-start" || op === "autopilot-stop" || op === "autopilot-tell") return "Autopilot is started and stopped by the owner (rule 155).";
  if (op === "push" && body.allowBase === true) return "Pushing the main line directly is the owner's call. Push a branch and open a pull request.";
  return null;
}
