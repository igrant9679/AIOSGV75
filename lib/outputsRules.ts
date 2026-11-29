/**
 * Project outputs, the pure parts (rule 60): which files a finished job made are worth copying to the
 * owner's central folder, and where in it they go. Tested by scripts/test-outputs.mjs.
 */

export const OUT_LIMITS = { files: 40, fileBytes: 8 * 1024 * 1024, totalBytes: 40 * 1024 * 1024 };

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
export function pickFiles(written: string[], cwd: string): { abs: string; rel: string }[] {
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
    if (out.length >= OUT_LIMITS.files) break;
  }
  return out;
}

/** A relative path from a package, made safe to write under a folder (each part cleaned, no climbing out). */
export function safeRel(rel: string): string | null {
  const parts = String(rel ?? "").replace(/\\/g, "/").split("/").filter(Boolean);
  if (!parts.length || parts.length > 12 || parts.some((p) => p === ".." || p === ".")) return null;
  return parts.map((p) => safeName(p, 120)).join("/");
}
