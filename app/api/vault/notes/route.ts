import fs from "fs/promises";
import path from "path";
import { vaultInfo, vaultAvailable } from "@/lib/vault";
import { collectVaultFilesInfo } from "@/lib/vaultSearch";
import { notePaths } from "@/lib/passageRules";

export const dynamic = "force-dynamic";

const MAX_NOTE_BYTES = 200_000;

/**
 * Content library over the vault's "Agentic OS/" tree.
 *   GET            → list the notes, newest first: { notes: [{ path, folder, name, mtime, size }], total }
 *   GET ?path=rel  → read one note: { path, content } (path is relative to "Agentic OS/", or as a search hit names it,
 *                    with or without ".md")
 */
export async function GET(request: Request) {
  if (!(await vaultAvailable())) return Response.json({ error: "vault not available" }, { status: 503 });
  const { base } = vaultInfo();
  const rel = new URL(request.url).searchParams.get("path");

  if (rel) {
    for (const at of notePaths(rel)) {
      const abs = path.normalize(path.join(base, at));
      if (!abs.startsWith(path.normalize(base + path.sep))) {
        return Response.json({ error: "path escapes vault" }, { status: 400 });
      }
      const content = await fs.readFile(abs, "utf8").catch(() => null);
      if (content !== null) return Response.json({ path: at, content: content.slice(0, MAX_NOTE_BYTES) });
    }
    return Response.json({ error: "not found: no such note under Agentic OS/ (search hits name a note's path)" }, { status: 404 });
  }

  const { files, total } = await collectVaultFilesInfo(base);
  const notes = await Promise.all(
    files.map(async (abs) => {
      try {
        const st = await fs.stat(abs);
        const relPath = path.relative(base, abs).replace(/\\/g, "/");
        const parts = relPath.split("/");
        return {
          path: relPath,
          folder: parts.length > 1 ? parts[0] : "(root)",
          name: parts[parts.length - 1].replace(/\.md$/, ""),
          mtime: st.mtimeMs,
          size: st.size,
        };
      } catch {
        return null;
      }
    })
  );
  const clean = notes.filter(Boolean) as NonNullable<(typeof notes)[number]>[];
  clean.sort((a, b) => b.mtime - a.mtime);
  // total > notes.length = the vault has more notes than the list holds; it keeps the newest
  return Response.json({ notes: clean, total });
}
