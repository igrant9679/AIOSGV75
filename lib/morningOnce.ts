import { readStored, readToChange, replaceFile } from "./safeWrite";
import { hostname } from "os";
import path from "path";
import { mergeMarks, type PointMarks } from "./briefPointRules";

/**
 * Rule 215: the morning summary goes out once a day from the whole network, not once from each machine that is
 * master that day. On 25 Dec 2026 Legion7 sent it at 8:01 and WINAI5, taking over during an update, again at 11:19:
 * each kept "sent today" in its own data folder. Vault Cluster/morning.json keeps it for all of them, and (rule 238)
 * the day's written brief with it: the message, the phone's note and every machine's Inbox show the same one. The text
 * is no more private than the mission note the vault already keeps of it.
 */
type Kind = "digest" | "brief";
/** the day's check looked at the brief's points (rule 270), or couldn't: a check that fails must be seen to fail */
export interface Looked {
  at: number;
  error?: string;
}
interface Morning {
  digest?: { day?: string; by?: string; at?: number };
  brief?: { day?: string; by?: string; at?: number };
  /** `marks` (rule 270): which of its points are done, by the day's check or the owner's tap */
  written?: { day: string; by: string; at: number; text: string; marks?: PointMarks; looked?: Looked };
}

async function file(): Promise<string | null> {
  try {
    const { vaultInfo } = await import("./vault");
    return path.join(vaultInfo().base, "Cluster", "morning.json");
  } catch {
    return null;
  }
}

export async function readMorning(): Promise<Morning> {
  try {
    const f = await file();
    return f ? shaped(await readStored(f)) : {};
  } catch {
    return {};
  }
}
function shaped(j: ReturnType<typeof JSON.parse>): Morning {
  if (!j || typeof j !== "object" || Array.isArray(j)) return {};
  const w = j.written;
  return { ...j, written: w && typeof w.day === "string" && typeof w.text === "string" && typeof w.at === "number" ? w : undefined };
}

// the message, the phone's note and the schedule write within the same minute: one after the other, in one process
const g = globalThis as unknown as { __mcMorning?: Promise<unknown> };
function put(patch: Morning | ((m: Morning) => Morning)): Promise<void> {
  const run = (g.__mcMorning ?? Promise.resolve()).then(async () => {
    const f = await file();
    if (!f) throw new Error("no vault");
    const had = shaped(await readToChange(f)); // busy: it throws, or "sent today" and the written brief would be gone
    await replaceFile(f, JSON.stringify({ ...had, ...(typeof patch === "function" ? patch(had) : patch) }, null, 2));
  });
  g.__mcMorning = run.catch(() => {});
  return run;
}

/** Was today's already sent, by any machine? Can't tell (no vault) = no: the machine's own record still holds. */
export async function sentToday(kind: Kind, day: string): Promise<boolean> {
  return (await readMorning())[kind]?.day === day;
}

export async function noteSent(kind: Kind, day: string): Promise<void> {
  // no vault: its own record is kept as before
  await put({ [kind]: { day, by: hostname(), at: Date.now() } }).catch(() => {});
}

/** Rule 238: today's written brief. Throws when it can't be kept, so its schedule sends it the ordinary way. */
export async function noteWritten(day: string, text: string): Promise<void> {
  await put({ written: { day, by: hostname(), at: Date.now(), text: text.slice(0, 6_000) } });
}

/** Rule 270: points of the brief written at `at` are done, or not after all. False: another brief stands there now. */
export async function markPoints(at: number, marks: PointMarks): Promise<boolean> {
  let ok = false;
  await put((m) => {
    if (m.written?.at !== at) return {};
    ok = true;
    return { written: { ...m.written, marks: mergeMarks(m.written.marks, marks) } };
  });
  return ok;
}

/** Rule 270: when the check last looked at the brief written at `at`, and what stopped it. */
export async function noteLooked(at: number, looked: Looked): Promise<void> {
  await put((m) => (m.written?.at === at ? { written: { ...m.written, looked } } : {}));
}
