import type { CodeDiff, CodeStatus, DiffFile, PrInfo, TreeEntry } from "@/lib/codeOps";

export type { CodeDiff, CodeStatus, DiffFile, PrInfo, TreeEntry };

/** A project folder on a machine: what the Workbench is pointed at. */
export interface Place {
  host: string;
  /** that machine's label */
  label: string;
  folder: string;
  /** the folder's own name */
  name: string;
  local: boolean;
}

export const placeKey = (p: { host: string; folder: string }) => `${p.host}|${p.folder}`;
export const baseName = (folder: string) => folder.split(/[\\/]/).filter(Boolean).pop() ?? folder;

export async function codeGet<T>(op: string, place: Place, extra: Record<string, string | undefined> = {}): Promise<T> {
  const q = new URLSearchParams({ op, folder: place.folder });
  if (!place.local) q.set("host", place.host);
  for (const [k, v] of Object.entries(extra)) if (v) q.set(k, v);
  const r = await fetch(`/api/code?${q}`);
  const b = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error((b as { error?: string }).error ?? `HTTP ${r.status}`);
  return b as T;
}

export async function codePost<T = { reply?: string }>(op: string, place: Place, body: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch("/api/code", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op, folder: place.folder, ...(place.local ? {} : { host: place.host }), ...body }) });
  const b = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error((b as { error?: string }).error ?? `HTTP ${r.status}`);
  return b as T;
}

/** The changes as plain text (for a reviewer), up to `max` characters; `left` = files that didn't fit. */
export function diffText(diff: CodeDiff, max: number): { text: string; left: number } {
  const parts: string[] = [];
  let size = 0;
  let left = 0;
  for (const f of diff.files) {
    const head = `=== ${f.path} (${f.status}${f.from ? `, was ${f.from}` : ""})`;
    const body = f.binary ? "(not a text file)" : f.hunks.map((h) => `@@ ${h.header}\n${h.lines.map((l) => `${l.t}${l.text}`).join("\n")}`).join("\n") + (f.truncated ? "\n(the rest of this file's changes were left out by Daedalus because of size)" : "");
    const piece = `${head}\n${body}`;
    if (size + piece.length > max && parts.length) {
      left++;
      continue;
    }
    parts.push(piece.slice(0, max));
    size += piece.length;
  }
  return { text: parts.join("\n\n"), left };
}

/** A note left on one line of the diff, to send back to the session. */
export interface LineNote {
  path: string;
  line: number;
  side: "+" | "-" | " ";
  code: string;
  text: string;
}

/** The message a batch of line notes becomes. */
export function notesPrompt(notes: LineNote[], overall?: string): string {
  const by = new Map<string, LineNote[]>();
  for (const n of notes) by.set(n.path, [...(by.get(n.path) ?? []), n]);
  const parts = [...by.entries()].map(([path, list]) => `${path}\n${list.map((n) => `- line ${n.line}${n.side === "-" ? " (removed line)" : ""}: ${n.text}\n    > ${n.code.trim().slice(0, 200)}`).join("\n")}`);
  return [`I reviewed your changes and left ${notes.length} note${notes.length > 1 ? "s" : ""}. Please address each one, then tell me briefly what you changed.`, overall?.trim() ? `Overall: ${overall.trim()}` : "", ...parts].filter(Boolean).join("\n\n");
}
