/**
 * Project outputs, the pure parts (rule 60): which files a finished job made are worth copying to the
 * owner's central folder, and where in it they go. Tested by scripts/test-outputs.mjs.
 */

export interface OutLimits { files: number; fileBytes: number; totalBytes: number }
export const OUT_LIMITS: OutLimits = { files: 40, fileBytes: 8 * 1024 * 1024, totalBytes: 40 * 1024 * 1024 };
/** The owner's own limits, kept within sane bounds: 1-500 files, 1-500 MB a file, 1-5000 MB a job. */
export const MB = 1024 * 1024;
export function cleanLimits(v: unknown): OutLimits {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const n = (x: unknown, lo: number, hi: number, d: number) => {
    const k = Math.round(Number(x));
    return Number.isFinite(k) && k >= lo ? Math.min(hi, k) : d;
  };
  const files = n(o.files, 1, 500, OUT_LIMITS.files);
  const fileMB = n(o.fileMB, 1, 500, OUT_LIMITS.fileBytes / MB);
  const totalMB = Math.max(fileMB, n(o.totalMB, 1, 5000, OUT_LIMITS.totalBytes / MB));
  return { files, fileBytes: fileMB * MB, totalBytes: totalMB * MB };
}

/** A folder or file name that is safe on Windows and Mac: no separators, no reserved characters, trimmed. */
export function safeName(s: string, max = 80): string {
  const t = String(s ?? "")
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[ .]+|[ .]+$/g, "")
    .slice(0, max)
    .replace(/[ .]+$/g, "");
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(t) || !t ? "Untitled" : t;
}

/** Where a job's outputs go inside the central folder: <group>/<date time> <title>. */
export function outputFolder(group: string | undefined, title: string, at: number): { group: string; name: string } {
  const d = new Date(at);
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}`;
  return { group: safeName(group || "Other", 60), name: `${stamp} ${safeName(title, 70)}` };
}

const SKIP = /(^|[\\/])(node_modules|\.git|\.next|dist|build|\.venv|venv|__pycache__|\.cache)([\\/]|$)/i;

/**
 * The files to copy: ones the job wrote, inside its own folder only (a path outside it, or into a build or
 * dependency folder, is left out), each at most once, in the order written, up to the limits. `rel` is the
 * path relative to the job's folder with forward slashes and no "..".
 */
export function pickFiles(written: string[], cwd: string, maxFiles = OUT_LIMITS.files): { abs: string; rel: string }[] {
  const norm = (s: string) => s.replace(/\\/g, "/").replace(/\/+$/, "");
  const base = norm(cwd);
  if (!base || base === "~") return [];
  const low = base.toLowerCase();
  const out: { abs: string; rel: string }[] = [];
  const seen = new Set<string>();
  for (const w of written) {
    const n = norm(String(w ?? ""));
    if (!n.toLowerCase().startsWith(`${low}/`)) continue;
    const rel = n.slice(base.length + 1);
    if (!rel || rel.split("/").some((seg) => seg === ".." || seg === "." || seg === "") || SKIP.test(rel)) continue;
    if (seen.has(rel.toLowerCase())) continue;
    seen.add(rel.toLowerCase());
    out.push({ abs: n, rel });
    if (out.length >= maxFiles) break;
  }
  return out;
}

/** A relative path from a package, made safe to write under a folder (each part cleaned, no climbing out). */
export function safeRel(rel: string): string | null {
  const parts = String(rel ?? "").replace(/\\/g, "/").split("/").filter(Boolean);
  if (!parts.length || parts.length > 12 || parts.some((p) => p === ".." || p === ".")) return null;
  return parts.map((p) => safeName(p, 120)).join("/");
}

/** Documents, not code: what the first run copies from past sessions. */
export const DOC_EXT = /\.(md|markdown|txt|rtf|docx?|odt|pdf|pptx?|key|xlsx?|csv|html?|png|jpe?g|gif|webp|svg|mp4|mov|mp3|wav)$/i;
const NOT_DOCS = /(^|[\/])(CLAUDE|AGENTS|MEMORY|GEMINI)\.md$|(^|[\/])\.(claude|codex|git|github|vscode|cursor)([\/]|$)/i;

/**
 * The documents among the files a session wrote, wherever on the machine (a session in the home folder writes
 * all over it): never under the skipped folders (the vault, the outputs folder itself, Claude's own folders),
 * never code, dependencies or the agents' own instruction files. `rel` keeps where it came from readable:
 * relative to the session's folder when inside it, else to the home folder, else the path without its drive.
 */
export function docFiles(written: string[], cwd: string, home: string, skipRoots: string[], maxFiles = OUT_LIMITS.files): { abs: string; rel: string }[] {
  const norm = (s: string) => String(s ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  const under =(p: string, root: string) => !!root && p.toLowerCase().startsWith(`${norm(root).toLowerCase()}/`);
  const base = cwd && cwd !== "~" ? norm(cwd) : "";
  const h = norm(home);
  const out: { abs: string; rel: string }[] = [];
  const seen = new Set<string>();
  for (const w of written) {
    const n = norm(w);
    if (!/^([a-z]:)?\//i.test(n) || !DOC_EXT.test(n) || NOT_DOCS.test(n) || SKIP.test(n) || skipRoots.some((r) => under(n, r))) continue;
    const rel = base && under(n, base) ? n.slice(base.length + 1) : under(n, h) ? n.slice(h.length + 1) : n.replace(/^[a-z]:\//i, "").replace(/^\//, "");
    if (!rel || rel.split("/").some((seg) => seg === ".." || seg === ".")) continue;
    if (seen.has(n.toLowerCase())) continue;
    seen.add(n.toLowerCase());
    out.push({ abs: n, rel });
    if (out.length >= maxFiles) break;
  }
  return out;
}

/**
 * The one client a piece of text names (a session's or task's title), or null when it names none or several.
 * "LSI" and "MYS" count as whole words; extra clients (added by the owner) by their name.
 */
export function clientInText(text: string, extra: string[] = []): string | null {
  const t = ` ${String(text ?? "").toLowerCase()} `;
  const hits = new Set<string>();
  if (/[^a-z0-9](lsi[ -]?media|lsi)[^a-z0-9]/.test(t)) hits.add("LSI Media");
  if (/community ?force/.test(t)) hits.add("CommunityForce");
  if (/meyou ?social|[^a-z0-9]mys[^a-z0-9]/.test(t)) hits.add("MeYouSocial");
  for (const c of extra) {
    const k = c.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (k.length >= 3 && t.replace(/[^a-z0-9]/g, "").includes(k)) hits.add(c);
  }
  return hits.size === 1 ? [...hits][0] : null;
}
