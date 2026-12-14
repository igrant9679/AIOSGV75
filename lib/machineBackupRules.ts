/**
 * Machine backup, the pure parts (lib/machineBackup.ts copies; scripts/test-machine-backup.mjs tests this).
 *
 * The owner asked (2026-11-30) for a backup of each machine's sessions, Claude data and skills. OneDrive keeps the
 * vault, but a machine's Claude Code transcripts and memory, the Claude app's Cowork / Code sessions, settings,
 * skills and Codex sessions live only on that machine. Each part is a category: a few roots on this machine,
 * copied whole except what `skipName` refuses. Sign-in files never leave the machine; settings files that can
 * carry keys are written REDACTED (`redactJson`, `redactToml`), never copied as they are.
 */

export type CategoryId = "claudeSessions" | "claudeSetup" | "skills" | "desktop" | "codex" | "missionControl";

export interface Category {
  id: CategoryId;
  label: string;
  what: string;
  /** on unless the owner switches it off */
  defaultOn: boolean;
}

export const CATEGORIES: Category[] = [
  { id: "claudeSessions", label: "Claude Code sessions and memory", what: "every transcript and memory folder (~/.claude/projects), prompt history", defaultOn: true },
  { id: "claudeSetup", label: "Claude Code setup", what: "settings (keys blanked), CLAUDE.md, agents, commands, plugin list, scheduled tasks, MCP servers (keys blanked)", defaultOn: true },
  { id: "skills", label: "Skills", what: "~/.claude/skills, ~/.codex/skills, ~/.agents/skills", defaultOn: true },
  { id: "desktop", label: "Claude app sessions", what: "the desktop app's Code and Cowork session lists and Cowork sessions, its MCP config (keys blanked)", defaultOn: true },
  { id: "codex", label: "Codex", what: "sessions, session index, config (keys blanked), AGENTS.md, prompts, rules, memories", defaultOn: true },
  { id: "missionControl", label: "This machine's Daedalus data", what: "data/*.json except the files that hold keys; a file that looks like it holds one is skipped", defaultOn: true },
];

export interface BackupConfig {
  enabled: boolean;
  /** the folder, relative to the vault root (resolved on each machine in its own copy of the library) */
  rel: string;
  /** local hour (0-23) after which the night's backup runs */
  hour: number;
  include: Record<CategoryId, boolean>;
  /** a single file larger than this is left out (and named) */
  maxFileMB: number;
  updatedAt?: number;
}

export function cleanConfig(v: unknown, prev?: BackupConfig | null): BackupConfig {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const inc = (o.include && typeof o.include === "object" ? o.include : {}) as Record<string, unknown>;
  const include = Object.fromEntries(CATEGORIES.map((c) => [c.id, typeof inc[c.id] === "boolean" ? (inc[c.id] as boolean) : (prev?.include?.[c.id] ?? c.defaultOn)])) as Record<CategoryId, boolean>;
  const hour = Number.isFinite(Number(o.hour)) ? Math.min(23, Math.max(0, Math.round(Number(o.hour)))) : (prev?.hour ?? 2);
  const maxFileMB = Number.isFinite(Number(o.maxFileMB)) && Number(o.maxFileMB) > 0 ? Math.min(4000, Math.max(1, Math.round(Number(o.maxFileMB)))) : (prev?.maxFileMB ?? 500);
  return { enabled: typeof o.enabled === "boolean" ? o.enabled : (prev?.enabled ?? true), rel: typeof o.rel === "string" ? o.rel : (prev?.rel ?? ""), hour, include, maxFileMB, updatedAt: Date.now() };
}

/** Folders never descended into, anywhere. */
const SKIP_DIRS = new Set(["node_modules", ".git", "__pycache__", ".venv", "venv", ".cache", "cache", "Cache", "Code Cache", "GPUCache", "DawnCache", "GrShaderCache", "ShaderCache", "Shared Dictionary", "vm_bundles", "claude-code-vm", "tmp", "temp", "shell-snapshots", "session-env", "debug", "statsig"]);

/** Sign-in and secret files, by name: never copied. */
const CREDENTIAL = [
  /^\.credentials\.json$/i,
  /^credentials(\.json)?$/i,
  /^auth\.json$/i,
  /^(.*[-_.])?(access[-_]?|refresh[-_]?|auth[-_]?)?tokens?(\.(json|txt|dat))?$/i,
  /^(.*[-_.])?secrets?(\.(json|txt|ya?ml|toml))?$/i,
  /cookies?(-journal)?$/i,
  /^login data/i,
  /\.(pem|key|p12|pfx)$/i,
  /^id_(rsa|ed25519|ecdsa)/i,
  /^\.env(\..*)?$/i,
];

/** Files that are always in flux or rebuilt: never copied. */
const NOISE = [/\.lock$/i, /\.tmp$/i, /\.\d+\.\d+\.tmp$/i, /-wal$/i, /-shm$/i, /\.sqlite(-journal)?$/i, /\.db(-journal)?$/i, /^LOCK$/, /^~\$/, /^desktop\.ini$/i, /^Thumbs\.db$/i, /\.log$/i];

export function isCredentialName(name: string): boolean {
  return CREDENTIAL.some((r) => r.test(name));
}

/** Leave out this file or folder? (`dir`: it is a folder.) */
export function skipName(name: string, dir: boolean): boolean {
  if (dir) return SKIP_DIRS.has(name);
  return isCredentialName(name) || NOISE.some((r) => r.test(name));
}

/** Daedalus's own data files that hold keys or are only caches: never backed up (others are scanned too). */
export const MC_DATA_SKIP = new Set(["registry.json", "web-front.json", "levelup.json", "phone-access.json", "embeddings-cache.json", "abacus-account.json", "vault-backup.json", "tester-logins.json", "community-account.json"]);

const SECRET_KEY = /key|token|secret|password|passwd|auth|credential|bearer|cookie|session[_-]?id/i;
const REDACTED = "<redacted by the machine backup>";

/**
 * A JSON settings file with every value that may be a key blanked: values under env / headers objects, any field
 * whose name says key / token / secret / password, and any string that `looksSecret` says is one. Structure and
 * everything else stays, so the file still shows how the machine was set up.
 */
export function redactJson(v: unknown, looksSecret: (s: string) => boolean, parentKey = ""): unknown {
  if (Array.isArray(v)) return v.map((x) => redactJson(x, looksSecret, parentKey));
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    const blankAll = /^(env|headers)$/i.test(parentKey);
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (typeof x === "string" && (blankAll || SECRET_KEY.test(k) || looksSecret(x))) out[k] = x ? REDACTED : x;
      else out[k] = redactJson(x, looksSecret, k);
    }
    return out;
  }
  if (typeof v === "string" && looksSecret(v)) return REDACTED;
  return v;
}

/** ~/.claude.json holds the account, every project's history and MCP servers (with keys): keep only what rebuilds a machine. */
export function claudeJsonForBackup(j: unknown, looksSecret: (s: string) => boolean): unknown {
  const o = (j && typeof j === "object" ? j : {}) as Record<string, unknown>;
  const projects = (o.projects && typeof o.projects === "object" ? o.projects : {}) as Record<string, Record<string, unknown>>;
  return redactJson(
    {
      note: "From ~/.claude.json: MCP servers (user and per project) with keys blanked. The account and sign-in are not kept.",
      mcpServers: o.mcpServers ?? {},
      projectMcpServers: Object.fromEntries(Object.entries(projects).filter(([, p]) => p && p.mcpServers && Object.keys(p.mcpServers as object).length).map(([k, p]) => [k, p.mcpServers])),
    },
    looksSecret,
  );
}

/** TOML (Codex's config): a line whose name says key / token / secret, or whose value looks like one, is blanked. */
export function redactToml(text: string, looksSecret: (s: string) => boolean): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const m = /^(\s*)([A-Za-z0-9_.\-"]+)(\s*=\s*)(.+)$/.exec(line);
      if (!m) return line;
      return SECRET_KEY.test(m[2]) || looksSecret(m[4]) ? `${m[1]}${m[2]}${m[3]}"${REDACTED}"` : line;
    })
    .join("\n");
}

/** Copy this file again? Only when it is new or changed (size, or a modified time more than 2 s apart). */
export function needsCopy(src: { size: number; mtimeMs: number }, dest: { size: number; mtimeMs: number } | null): boolean {
  if (!dest) return true;
  return src.size !== dest.size || Math.abs(src.mtimeMs - dest.mtimeMs) > 2000;
}

/** Is the night's backup due? Enabled, not taken off here, past the hour, not yet run today (local day), not running. */
export function backupDue(o: { enabled: boolean; off: boolean; hour: number; now: Date; lastDay?: string; running: boolean }): boolean {
  if (!o.enabled || o.off || o.running) return false;
  if (o.now.getHours() < o.hour) return false;
  return o.lastDay !== localDay(o.now);
}

export function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** A machine's folder name in the backup: its label, safe for every file system. */
export function machineFolder(label: string): string {
  return label.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "").slice(0, 60) || "machine";
}

/**
 * SharePoint refuses a path over 400 characters (library and site included), and OneDrive then shows every
 * machine syncing the library a "path is too long" error: the Claude app's Cowork folders nest a 200-character
 * project name inside three ids (Raider18, 2026-12-01). A file's path inside its machine's folder is kept to
 * MAX_REL characters by shortening its longest names to their first 12 characters, "~" and a hash of the full
 * name (a file keeps its extension), the same way every time; long-paths.json in the machine's folder maps each
 * shortened path back, and Restore uses it.
 */
export const MAX_REL = 180;

function hash8(s: string): string {
  let h = 0x811c9dc5; // FNV-1a, 32 bits
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

function shortName(name: string, isFile: boolean): string {
  const dot = isFile ? name.lastIndexOf(".") : -1;
  const ext = dot > 0 && name.length - dot <= 10 ? name.slice(dot) : "";
  const base = ext ? name.slice(0, dot) : name;
  return `${base.slice(0, 12)}~${hash8(name)}${ext}`;
}

/** `rel` ("claude-app/local-agent-mode-sessions/…/file.jsonl") shortened to at most `max` characters where it can be. */
export function shortRel(rel: string, max = MAX_REL): string {
  if (rel.length <= max) return rel;
  const segs = rel.split("/");
  const done = new Set<number>();
  for (;;) {
    const total = segs.join("/").length;
    if (total <= max) break;
    let at = -1;
    segs.forEach((s, i) => {
      if (!done.has(i) && s.length > 24 && (at < 0 || s.length > segs[at].length)) at = i;
    });
    if (at < 0) break; // nothing left worth shortening
    segs[at] = shortName(segs[at], at === segs.length - 1);
    done.add(at);
  }
  return segs.join("/");
}
