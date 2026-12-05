import crypto from "crypto";
import fs from "fs";
import fsp from "fs/promises";
import path from "path";

/**
 * Pictures and files attached to a message (rule 81): a screenshot pasted into the box, a document dropped on it.
 * The browser uploads each one to the machine it is talking to (POST /api/hub/attach), which keeps it under
 * data/attachments/<id>/ and answers with the id. Sending the message names the ids:
 *   - a job on this machine gets the files' paths, and is told to read them (Claude also gets the folder with
 *     --add-dir, so reading needs no approval; Codex gets pictures with -i);
 *   - a job for another machine carries the files with the request over the LAN link only (they ride on the
 *     request, are written there under data/attachments/job-<id>/, and are never kept in a job store or the vault).
 * Only kinds an agent can read as a file are taken; nothing is executed. Folders older than 14 days are removed.
 */
const DIR = path.join(process.cwd(), "data", "attachments");
export const MAX_ATTACH_BYTES = 8 * 1024 * 1024;
export const MAX_ATTACH_FILES = 6;
const KEEP_MS = 14 * 24 * 3600_000;
const ID_RE = /^[a-f0-9]{16}$/;
const OK_EXT = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "pdf", "txt", "md", "csv", "tsv", "json", "log", "xml", "yaml", "yml", "html", "css", "js", "jsx", "ts", "tsx", "py", "sql", "sh", "ps1", "diff", "patch", "svg", "toml", "ini",
]);
export const isPicture = (name: string) => /\.(png|jpe?g|gif|webp)$/i.test(name);

export interface Attachment {
  id: string;
  name: string;
  size: number;
}

/** A file name that is safe on any machine: the base name, plain characters, a known extension. */
export function safeName(raw: unknown): string | null {
  const base = String(raw ?? "").split(/[\\/]/).pop() ?? "";
  const clean = base.replace(/[^\w.\- ()]/g, "_").replace(/\s+/g, " ").trim().slice(-80);
  const ext = clean.includes(".") ? clean.split(".").pop()!.toLowerCase() : "";
  if (!clean || clean.startsWith(".") || !OK_EXT.has(ext)) return null;
  return clean;
}

async function sweep(): Promise<void> {
  const names = await fsp.readdir(DIR).catch(() => [] as string[]);
  const now = Date.now();
  for (const n of names) {
    const p = path.join(DIR, n);
    const st = await fsp.stat(p).catch(() => null);
    if (st?.isDirectory() && now - st.mtimeMs > KEEP_MS) await fsp.rm(p, { recursive: true, force: true }).catch(() => {});
  }
}

/** Keep one uploaded file; returns its id. */
export async function saveUpload(nameIn: unknown, b64: unknown): Promise<Attachment> {
  const name = safeName(nameIn);
  if (!name) throw new Error("That kind of file can't be attached. Pictures (png, jpg, gif, webp), PDFs and text or code files can.");
  if (typeof b64 !== "string" || !b64) throw new Error("The file arrived empty.");
  if (b64.length > MAX_ATTACH_BYTES * 1.4) throw new Error("That file is over 8 MB.");
  const buf = Buffer.from(b64, "base64");
  if (!buf.length || buf.length > MAX_ATTACH_BYTES) throw new Error(buf.length ? "That file is over 8 MB." : "The file arrived empty.");
  const id = crypto.randomBytes(8).toString("hex");
  const dir = path.join(DIR, id);
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, name), buf);
  void sweep();
  return { id, name, size: buf.length };
}

function fileOf(id: string): { dir: string; name: string } | null {
  if (!ID_RE.test(id)) return null;
  const dir = path.join(DIR, id);
  try {
    const name = fs.readdirSync(dir).find((n) => safeName(n) === n);
    return name ? { dir, name } : null;
  } catch {
    return null;
  }
}

const ids = (list: unknown): string[] => (Array.isArray(list) ? [...new Set(list.filter((x): x is string => typeof x === "string" && ID_RE.test(x)))].slice(0, MAX_ATTACH_FILES) : []);

/** The uploaded files' paths on this machine (for a job that runs here). Unknown ids are an error: the message refers to them. */
export function uploadPaths(list: unknown): string[] {
  return ids(list).map((id) => {
    const f = fileOf(id);
    if (!f) throw new Error("An attached file isn't on this machine any more. Attach it again.");
    return path.join(f.dir, f.name);
  });
}

export interface PackedFile {
  name: string;
  b64: string;
}

/** The uploaded files themselves, to ride on a request to another machine. */
export async function packUploads(list: unknown): Promise<PackedFile[]> {
  const out: PackedFile[] = [];
  for (const p of uploadPaths(list)) out.push({ name: path.basename(p), b64: (await fsp.readFile(p)).toString("base64") });
  return out;
}

/** Files that arrived with a request: checked, written under this job's own folder, paths returned. */
export async function receiveFiles(jobId: string, files: unknown): Promise<string[]> {
  if (!Array.isArray(files) || !files.length) return [];
  if (!/^[\w-]{4,60}$/.test(jobId)) throw new Error("bad job id");
  const dir = path.join(DIR, `job-${jobId}`);
  const out: string[] = [];
  let total = 0;
  for (const f of files.slice(0, MAX_ATTACH_FILES) as PackedFile[]) {
    const name = safeName(f?.name);
    if (!name || typeof f.b64 !== "string") throw new Error("An attached file is of a kind this machine doesn't take.");
    const buf = Buffer.from(f.b64, "base64");
    total += buf.length;
    if (!buf.length || buf.length > MAX_ATTACH_BYTES || total > MAX_ATTACH_BYTES * 3) throw new Error("The attached files are too large.");
    await fsp.mkdir(dir, { recursive: true });
    const p = path.join(dir, out.some((x) => path.basename(x) === name) ? `${out.length}-${name}` : name);
    await fsp.writeFile(p, buf);
    out.push(p);
  }
  void sweep();
  return out;
}

/** What the agent is told about the files, added after the owner's message. */
export function attachmentNote(paths: string[]): string {
  if (!paths.length) return "";
  return `\n\nAttached with this message (${paths.length} file${paths.length > 1 ? "s" : ""} on this machine; open each with your file-reading tool before answering):\n${paths.map((p) => `- ${p}`).join("\n")}`;
}
