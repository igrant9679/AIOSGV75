import crypto from "crypto";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { enteredIds, readsLate, takesMidTurn } from "./midTurnRules";
import { readStored, replaceFile } from "./safeWrite";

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
 *
 * Rule 293: a session on a new enough Claude Code reads words at its next step while it works, in a window or in a run of
 * Daedalus's own. Its panel says its version when it asks (<session>.steps is that mark) and says what its session has read;
 * until then a message it took is kept as <message>.given, so one that went down with its window is sent again.
 */

const DIR = path.join(process.cwd(), "data", "session-inbox");
/** A session whose panel asked this recently is open and listening. */
export const LISTEN_MS = 40_000;
export const SESSION_ID_RE = /^[\w-]{8,80}$/;

/** how long after an unattended run ends its own asking may still look fresh */
const HEADLESS_TAIL_MS = LISTEN_MS + 10_000;
/** a message no window took for this long is run the ordinary way instead */
export const UNCLAIMED_MS = 60_000;

/**
 * Is that session being run (or was it just run) UNATTENDED by Daedalus itself? The panel loads inside those
 * `claude -p` processes too and asks for the session's inbox while the turn lasts, so the session looked "open
 * with someone listening" for 40 seconds after every unattended turn, and a reply sent in that time was "sent
 * into the open session": a window that doesn't exist. It was never delivered and nothing said so (found
 * 2026-12-05 by the first test of "Ask it to fix this"). Such asking is not listening. Pure: tested.
 */
export function drivenUnattended(
  sessionId: string,
  jobs: { host: string; mode: string; status: string; live?: boolean; liveKey?: string; resultKey?: string; finishedAt?: number }[],
  host: string,
  now: number,
): boolean {
  const key = `claude:${sessionId}`;
  return jobs.some(
    (j) =>
      j.host === host &&
      !j.live &&
      (j.mode === "new" || j.mode === "reply") &&
      (j.liveKey === key || j.resultKey === key) &&
      (j.status === "running" || (typeof j.finishedAt === "number" && now - j.finishedAt < HEADLESS_TAIL_MS)),
  );
}

async function unattendedNow(sessionId: string): Promise<boolean> {
  try {
    const { listJobs } = await import("./sessionActions");
    return drivenUnattended(sessionId, await listJobs(), os.hostname(), Date.now());
  } catch {
    return false;
  }
}

/** when its panel last left that mark, 0 = never */
const markedAt = async (sessionId: string, mark: "steps" | "listen"): Promise<number> => (await fsp.stat(path.join(DIR, `${sessionId}.${mark}`)).catch(() => null))?.mtimeMs ?? 0;
/** Rule 373: between two turns: do the owner's words reach this session only when its next turn is over? `turn`: when its last one began. */
export async function answersLate(key: string, turn: number): Promise<boolean> {
  const id = key.startsWith("claude:") ? key.slice("claude:".length) : "";
  const known = SESSION_ID_RE.test(id);
  const [steps, listen] = known ? await Promise.all([markedAt(id, "steps"), markedAt(id, "listen")]) : [0, 0];
  return readsLate({ claude: key.startsWith("claude:"), steps, listen, turn: known ? turn : 0, now: Date.now(), fresh: LISTEN_MS });
}
/** Its window is open, and can't take words while it works (an older panel, or an older Claude Code). */
export async function oldWindow(sessionId: string): Promise<boolean> {
  return SESSION_ID_RE.test(sessionId) && Date.now() - (await markedAt(sessionId, "listen")) < LISTEN_MS && !(await takesNow(sessionId));
}

/** Can this session be told something while it works, right now? Its own panel asked just now, on a Claude Code that can. */
export async function takesNow(sessionId?: string): Promise<boolean> {
  if (!sessionId || !SESSION_ID_RE.test(sessionId)) return false;
  try {
    return Date.now() - (await fsp.stat(path.join(DIR, `${sessionId}.steps`))).mtimeMs < LISTEN_MS;
  } catch {
    return false;
  }
}

/** Is this session open right now with the panel listening? */
export async function listening(sessionId?: string): Promise<boolean> {
  if (!sessionId || !SESSION_ID_RE.test(sessionId)) return false;
  if (await unattendedNow(sessionId)) return false;
  try {
    return Date.now() - (await fsp.stat(path.join(DIR, `${sessionId}.listen`))).mtimeMs < LISTEN_MS;
  } catch {
    return false;
  }
}

const PROJECTS = path.join(os.homedir(), ".claude", "projects");

/**
 * Has this session (on this machine) gone on since it asked something at `since`? (rule 242, `movedOn` in
 * lib/liveReplyRules.ts.) Read from the end of its transcript; one that can't be found or read is not known to have.
 */
export async function sessionMovedOn(sessionId: string, since: number): Promise<boolean> {
  if (!SESSION_ID_RE.test(sessionId)) return false;
  const { movedOn } = await import("./liveReplyRules");
  try {
    let file = "";
    let newest = 0;
    for (const d of await fsp.readdir(PROJECTS)) {
      const f = path.join(PROJECTS, d, `${sessionId}.jsonl`);
      const st = await fsp.stat(f).catch(() => null);
      if (st && st.mtimeMs > newest) [file, newest] = [f, st.mtimeMs];
    }
    if (!file || newest <= since) return false; // nothing written since it asked
    const fh = await fsp.open(file, "r");
    try {
      const { size } = await fh.stat();
      // the last line can be a picture of several megabytes: read further back until a dated line is whole
      for (const take of [256 * 1024, 4 * 1024 * 1024, 32 * 1024 * 1024]) {
        const len = Math.min(size, take);
        const buf = Buffer.alloc(len);
        await fh.read(buf, 0, len, size - len);
        const said = movedOn(buf.toString("utf8").split("\n"), since);
        if (said !== null || len === size) return said === true;
      }
    } finally {
      await fh.close();
    }
  } catch {
    /* unreadable: deliver as before */
  }
  return false;
}

/** Leave a message for an open session; it types it into itself within a few seconds. `answers`: see SessionJob.answers; `now`: at its next step (rule 293). */
export async function enqueue(sessionId: string, text: string, jobId?: string, answers?: number, now?: boolean): Promise<string> {
  if (!SESSION_ID_RE.test(sessionId)) throw new Error("bad session");
  const id = crypto.randomBytes(6).toString("hex");
  const dir = path.join(DIR, sessionId);
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${Date.now()}-${id}.json`);
  // appears whole or not at all; a virus scan of the new file must not cost the owner their answer
  await replaceFile(file, JSON.stringify({ id, text: String(text).slice(0, 60_000), at: Date.now(), jobId, ...(answers ? { answers } : {}), ...(now ? { now: true } : {}) }));
  return id;
}

export interface Handed {
  id: string;
  text: string;
  /** to be read at its next step, not when its turn is over */
  now?: true;
}

/**
 * The panel asks: note that it is listening, and hand over (once, oldest first) whatever waits for its session. `version`: the
 * Claude Code it runs on, from a panel that also says what was read (rule 293).
 */
export async function claim(sessionId: string, version?: string | null): Promise<Handed[]> {
  if (!SESSION_ID_RE.test(sessionId)) return [];
  const can = takesMidTurn(version);
  // an unattended run asking about itself is not a window: no mark, and only words meant for a session at work are handed to it
  const unattended = await unattendedNow(sessionId);
  if (unattended && !can) return [];
  await fsp.mkdir(DIR, { recursive: true });
  if (!unattended) await fsp.writeFile(path.join(DIR, `${sessionId}.listen`), "", "utf8");
  if (can) await fsp.writeFile(path.join(DIR, `${sessionId}.steps`), "", "utf8");
  const dir = path.join(DIR, sessionId);
  const names = (await fsp.readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort();
  const out: Handed[] = [];
  for (const n of names) {
    const f = path.join(dir, n);
    try {
      if (unattended && JSON.parse(await fsp.readFile(f, "utf8")).now !== true) continue;
      const taken = `${f}.${can ? "given" : "taken"}`;
      await fsp.rename(f, taken); // whoever renames it first has it: handed over once
      const m = await readTaken(taken, f);
      if (!can) await fsp.unlink(taken).catch(() => {});
      // answered in its window in the seconds since: this answer would land on what it asks next (rule 242)
      if (typeof m.answers === "number" && (await sessionMovedOn(sessionId, m.answers))) {
        if (can) await fsp.unlink(taken).catch(() => {});
        if (typeof m.jobId === "string") await import("./sessionActions").then((a) => a.answerCameLate(m.jobId)).catch(() => {});
        continue;
      }
      if (typeof m.text === "string" && Date.now() - (Number(m.at) || 0) < 24 * 3600e3) out.push({ id: String(m.id), text: m.text, ...(can && m.now === true ? { now: true as const } : {}) });
    } catch {
      /* taken by another ask, or unreadable */
    }
  }
  // what the owner told a session on Autopilot since its turn began
  if (can) out.push(...(await import("./autopilot").then((a) => a.answersNow(sessionId)).catch(() => [])));
  return out;
}

/** The words just taken. Busy for a moment: read again; busy for longer: put back, so the next ask gets them and they aren't lost. */
async function readTaken(taken: string, back: string) {
  try {
    return await readStored(taken);
  } catch (e) {
    await fsp.rename(taken, back).catch(() => {});
    throw e;
  }
}

/** The panel says its session has read these: they are settled, and whoever sent them can say so. */
export async function entered(sessionId: string, ids: string | null): Promise<void> {
  const list = SESSION_ID_RE.test(sessionId) ? enteredIds(ids) : [];
  if (!list.length) return;
  const dir = path.join(DIR, sessionId);
  const names = await fsp.readdir(dir).catch(() => [] as string[]);
  for (const id of list) {
    if (id.startsWith("ap-")) {
      await import("./autopilot").then((a) => a.answersRead(sessionId, id)).catch(() => {});
      continue;
    }
    const n = names.find((x) => x.endsWith(`-${id}.json.given`));
    if (!n) continue;
    const m = await fsp.readFile(path.join(dir, n), "utf8").then((t) => JSON.parse(t)).catch(() => null);
    await fsp.unlink(path.join(dir, n)).catch(() => {});
    if (m?.now === true && typeof m.jobId === "string") await import("./sessionActions").then((a) => a.wordsRead(m.jobId)).catch(() => {});
  }
}

/** Are these words in the session's record since `since`? For a message whose window closed before it could say so. */
async function inRecord(sessionId: string, text: string, since: number): Promise<boolean> {
  const start = JSON.stringify(text.trim().slice(0, 80)).slice(1, -1);
  if (!start) return true;
  for (const d of await fsp.readdir(PROJECTS).catch(() => [] as string[])) {
    const f = path.join(PROJECTS, d, `${sessionId}.jsonl`);
    const st = await fsp.stat(f).catch(() => null);
    if (!st || st.mtimeMs < since) continue;
    const fh = await fsp.open(f, "r").catch(() => null);
    if (!fh) continue;
    try {
      const len = Math.min(st.size, 32 * 1024 * 1024);
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, st.size - len);
      if (buf.toString("utf8").split("\n").some((l) => l.includes(start) && (/"type":"user"/.test(l) || l.includes('"absorbed_mid_turn"')) && Date.parse(/"timestamp":"([^"]+)"/.exec(l)?.[1] ?? "") >= since - 5_000)) return true;
    } finally {
      await fh.close();
    }
  }
  return false;
}

/** Sessions that took a message and stopped asking: how often that was seen in a row (a PC that slept has asked again by the second look). */
const gone = ((globalThis as unknown as { __mcInboxGone?: Map<string, { at: number; n: number }> }).__mcInboxGone ??= new Map());
const GONE_LOOKS = 3;
const GONE_MS = 25_000;

/**
 * Messages left for a window that never took them (it closed, or it never was one): each is handed over ONCE here
 * (the same rename a window's asking uses, so two module instances can't both take it), for the job to be run
 * the ordinary way. A session that is listening right now is left alone: its window takes the message itself.
 */
export async function takeUnclaimed(olderThanMs = UNCLAIMED_MS): Promise<{ sessionId: string; jobId?: string; text: string }[]> {
  const out: { sessionId: string; jobId?: string; text: string }[] = [];
  let dirs: string[] = [];
  try {
    dirs = (await fsp.readdir(DIR, { withFileTypes: true })).filter((d) => d.isDirectory() && SESSION_ID_RE.test(d.name)).map((d) => d.name);
  } catch {
    return out;
  }
  for (const sessionId of dirs) {
    const dir = path.join(DIR, sessionId);
    const all = (await fsp.readdir(dir).catch(() => [] as string[])).sort();
    const given = all.filter((n) => n.endsWith(".json.given"));
    if (!given.length || (await listening(sessionId)) || (await takesNow(sessionId))) gone.delete(sessionId);
    else {
      const seen = gone.get(sessionId) ?? { at: Date.now(), n: 0 };
      seen.n++;
      gone.set(sessionId, seen);
      if (seen.n >= GONE_LOOKS && Date.now() - seen.at >= GONE_MS) {
        gone.delete(sessionId);
        for (const n of given) {
          const f = path.join(dir, n);
          try {
            await fsp.rename(f, `${f}.back`);
            const m = JSON.parse(await fsp.readFile(`${f}.back`, "utf8"));
            await fsp.unlink(`${f}.back`).catch(() => {});
            const at = Number(m.at) || 0;
            if (typeof m.text === "string" && Date.now() - at < 24 * 3600e3 && !(await inRecord(sessionId, m.text, at))) out.push({ sessionId, jobId: typeof m.jobId === "string" ? m.jobId : undefined, text: m.text });
          } catch {
            /* the other module instance has it */
          }
        }
      }
    }
    const names = all.filter((n) => n.endsWith(".json"));
    if (!names.length) continue;
    const old: string[] = [];
    for (const n of names) {
      const st = await fsp.stat(path.join(dir, n)).catch(() => null);
      if (st && Date.now() - st.mtimeMs > olderThanMs) old.push(n);
    }
    if (!old.length || (await listening(sessionId))) continue;
    for (const n of old) {
      const f = path.join(dir, n);
      try {
        const taken = `${f}.taken`;
        await fsp.rename(f, taken);
        const m = await readTaken(taken, f);
        await fsp.unlink(taken).catch(() => {});
        if (typeof m.text === "string") out.push({ sessionId, jobId: typeof m.jobId === "string" ? m.jobId : undefined, text: m.text });
      } catch {
        /* taken by a window after all, or by the other module instance */
      }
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
