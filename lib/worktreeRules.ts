import path from "path";

/** Task copies' pure parts (rule 134; lib/worktrees.ts). Tested in scripts/test-worktrees.mjs. */

/** The folder beside a project that holds its task copies: <parent>/.daedalus-copies/<project>/<task>. */
export const COPIES_DIR = ".daedalus-copies";

/** A task's name as a branch and folder name: lower case, letters, digits and dashes, at most 40. */
export function copySlug(name: string): string {
  const s = String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return s || `task-${Date.now().toString(36)}`;
}

export function copyFolderFor(main: string, slug: string): string {
  return path.join(path.dirname(main), COPIES_DIR, path.basename(main), slug);
}

/** Is `folder` where a copy of `main` would be? (a remote machine's copy may not be in its summary yet) */
export function isCopyPathOf(folder: string, main: string): boolean {
  if (!folder || !main) return false;
  const f = path.resolve(folder);
  const parent = path.dirname(f);
  const want = path.join(path.dirname(path.resolve(main)), COPIES_DIR, path.basename(path.resolve(main)));
  const norm = (p: string) => p.replace(/[\/]+$/, "").toLowerCase();
  return norm(parent) === norm(want) && /^[a-z0-9][a-z0-9-]{0,39}$/.test(path.basename(f));
}
