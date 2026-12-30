import { promises as fsp } from "fs";

/**
 * The events scripts/mc-hook.mjs kept because Daedalus didn't take them in time (it wasn't running, or was slow for a moment).
 * Rule 285: they used to be emptied out of the file first and stored after, so an event that couldn't be stored just then (the
 * list held open by a virus scan) was gone, and with it a question of a session. Now the file is taken aside whole (a line the
 * hook adds meanwhile starts a new one), and what `take` says to try again (`status` 503) goes back for the next minute.
 * Taking an event twice does no harm: it has the same id.
 */
export const KEEP_TRYING_MS = 6 * 3600_000;
let busy = false;

export async function drainSpoolFile(file: string, take: (event: { at?: number }) => Promise<unknown>, now = Date.now()): Promise<{ taken: number; kept: number }> {
  const none = { taken: 0, kept: 0 };
  if (busy) return none;
  busy = true;
  try {
    const aside = `${file}.taking`;
    // one left by a stop in the middle goes first
    if (!(await fsp.stat(aside).catch(() => null))) {
      if (!(await fsp.stat(file).catch(() => null))?.size) return none;
      if (!(await fsp.rename(file, aside).then(() => true, () => false))) return none; // the hook is writing: next minute
    }
    const text = await fsp.readFile(aside, "utf8").catch(() => null);
    if (text === null) return none;
    let taken = 0;
    const again: string[] = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      let event: { at?: number };
      try {
        event = JSON.parse(line);
      } catch {
        continue; // half a line
      }
      try {
        await take(event);
        taken++;
      } catch (e) {
        if ((e as { status?: unknown } | null)?.status === 503 && now - (Number(event?.at) || 0) < KEEP_TRYING_MS) again.push(line);
      }
    }
    if (again.length) await fsp.appendFile(file, `${again.join("\n")}\n`, "utf8");
    await fsp.unlink(aside);
    return { taken, kept: again.length };
  } finally {
    busy = false;
  }
}
