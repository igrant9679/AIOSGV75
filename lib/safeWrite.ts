import { promises as fsp } from "fs";

const RETRY = new Set(["EPERM", "EBUSY", "EACCES"]);

/**
 * Replace a file whole: write a temporary copy, then rename it over the file. On Windows the rename is refused
 * (EPERM / EBUSY / EACCES) for a moment while anything else has the file open: a virus scan of the file just
 * written, a backup copying it, OneDrive (rule 24). So retry with a growing wait, and as a last resort write the
 * file in place. Never throws for a busy file; other errors (disk full, missing folder) still throw.
 */
export async function replaceFile(file: string, content: string, tries = 8): Promise<void> {
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
  await fsp.writeFile(tmp, content, "utf8");
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      await fsp.rename(tmp, file);
      return;
    } catch (e) {
      if (!RETRY.has((e as NodeJS.ErrnoException).code ?? "")) {
        await fsp.unlink(tmp).catch(() => {});
        throw e;
      }
      await new Promise((r) => setTimeout(r, 100 * (attempt + 1)));
    }
  }
  try {
    await fsp.writeFile(file, content, "utf8");
  } finally {
    await fsp.unlink(tmp).catch(() => {});
  }
}
