import crypto from "crypto";
import fsp from "fs/promises";
import path from "path";

/**
 * Messages for a session that is OPEN in the Claude app or a terminal (rule 59).
 *
 * A reply sent from here used to continue a session by starting a second, headless Claude on its history.
 * For a session that is open, that made two strands: the open window never saw the question or the answer.
 * The panel that ships with the app (claude-mods/daedalus) runs INSIDE every Claude session on this machine,
 * so it can do what nothing outside can: hand the message to that very session, as if it were typed there.
 * It asks here every few seconds ("anything for session X?"); that asking is also how this machine knows the
 * session is open with someone listening. A reply to such a session is put in this inbox instead of being
 * run, and the open window answers it itself.
 *
 * data/session-inbox/ on this machine only: <session>.listen (its time = the last time the panel asked) and
 * <session>/<time>-<id>.json, one file per message, removed when handed over. Separate files on purpose:
 * the route handler (asking, handing over) and the scheduler's instance (leaving a message) are different
 * module instances (rule 1), and one shared file would let either overwrite the other's change.
 */

const DIR = path.join(process.cwd(), "data", "session-inbox");
/** A session whose panel asked this recently is open and listening. */
export const LISTEN_MS = 40_000;
export const SESSION_ID_RE = /^[\w-]{8,80}$/;

/** Is this session open right now with the panel listening? */
export async function listening(sessionId?: string): Promise<boolean> {
  if (!sessionId || !SESSION_ID_RE.test(sessionId)) return false;
  try {
    return Date.now() - (await fsp.stat(path.join(DIR, `${sessionId}.listen`))).mtimeMs < LISTEN_MS;
  } catch {
    return false;
  }
}

/** Leave a message for an open session; it types it into itself within a few seconds. */
export async function enqueue(sessionId: string, text: string, jobId?: string): Promise<string> {
  if (!SESSION_ID_RE.test(sessionId)) throw new Error("bad session");
  const id = crypto.randomBytes(6).toString("hex");
  const dir = path.join(DIR, sessionId);
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${Date.now()}-${id}.json`);
  await fsp.writeFile(`${file}.tmp`, JSON.stringify({ id, text: String(text).slice(0, 60_000), at: Date.now(), jobId }), "utf8");
  await fsp.rename(`${file}.tmp`, file); // appears whole or not at all
  return id;
}

/** The panel asks: note that it is listening, and hand over (once, oldest first) whatever waits for its session. */
export async function claim(sessionId: string): Promise<{ id: string; text: string }[]> {
  if (!SESSION_ID_RE.test(sessionId)) return [];
  await fsp.mkdir(DIR, { recursive: true });
  await fsp.writeFile(path.join(DIR, `${sessionId}.listen`), "", "utf8");
  const dir = path.join(DIR, sessionId);
  let names: string[] = [];
  try {
    names = (await fsp.readdir(dir)).filter((n) => n.endsWith(".json")).sort();
  } catch {
    return [];
  }
  const out: { id: string; text: string }[] = [];
  for (const n of names) {
    const f = path.join(dir, n);
    try {
      const taken = `${f}.taken`;
      await fsp.rename(f, taken); // whoever renames it first has it: handed over once
      const m = JSON.parse(await fsp.readFile(taken, "utf8"));
      await fsp.unlink(taken).catch(() => {});
      if (typeof m.text === "string" && Date.now() - (Number(m.at) || 0) < 24 * 3600e3) out.push({ id: String(m.id), text: m.text });
    } catch {
      /* taken by another ask, or unreadable */
    }
  }
  return out;
}

/** Old listen marks and empty folders (a session that closed days ago). */
export async function sweepInbox(): Promise<void> {
  try {
    for (const n of await fsp.readdir(DIR)) {
      const f = path.join(DIR, n);
      const st = await fsp.stat(f).catch(() => null);
      if (!st || Date.now() - st.mtimeMs < 24 * 3600e3) continue;
      if (st.isDirectory()) await fsp.rm(f, { recursive: true, force: true }).catch(() => {});
      else await fsp.unlink(f).catch(() => {});
    }
  } catch {
    /* nothing there yet */
  }
}
