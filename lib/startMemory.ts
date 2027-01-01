import fsp from "fs/promises";
import os from "os";
import path from "path";
import { readJson, scriptPath, writeAtomic } from "./hooks";
import { readStored, readText, replaceFile } from "./safeWrite";
import { START_PROGRAMS, cleanStates, codexSays, entryState, isStartProgram, memoryLines, placeOf, withEntry, withoutEntry, type StartProgram, type StartState } from "./startMemoryRules";

/**
 * Rule 362: Daedalus's line in the settings files of Codex, Gemini CLI and ZCode, so a new session there is told what earlier ones
 * did in its project (scripts/mc-hook.mjs "context", lib/sessionContext.ts). Put in and taken out by the owner's switch in Fleet →
 * Session notes, on every machine of the network; the owner's own entries stay as and where they are, and a file that can't be read
 * is never changed. Codex runs a new hook only once the owner has approved it there: Daedalus reads that, and never writes it.
 */
const fileOf = (id: StartProgram) => path.join(os.homedir(), ...START_PROGRAMS.find((p) => p.id === id)!.file);
const commandOf = (id: StartProgram) => `node "${scriptPath()}" context ${id}`;
const exists = (...at: string[]) => fsp.stat(path.join(...at)).then(() => true, () => false);

/** Is the program used here? (Google's Antigravity keeps its things under ~/.gemini too, and takes no hook of ours.) */
async function used(id: StartProgram): Promise<boolean> {
  const home = os.homedir();
  if (id === "codex") return exists(home, ".codex");
  if (id === "zcode") return exists(home, ".zcode", "cli");
  return (await exists(home, ".gemini", "settings.json")) || (await exists(home, ".gemini", "tmp"));
}

// ─── what is remembered here ───

interface Kept {
  /** when a session of that program last asked, and whether there was something to tell it */
  asked?: Partial<Record<StartProgram, { at: number; told: boolean }>>;
  /** the approval that stands at our place in Codex and isn't one of our line as it is now: it doesn't count */
  stale?: string;
  /** our line when it was taken out, and the approval it had: put back unchanged, it has it again */
  was?: { command: string; hash: string };
}
const KEPT = path.join(process.cwd(), "data", "start-memory.json");
async function readKept(): Promise<Kept> {
  const v = (await readStored(KEPT).catch(() => null)) as Kept | null;
  return v && typeof v === "object" ? v : {};
}
const keep = async (change: (k: Kept) => void): Promise<void> => {
  const k = await readKept();
  change(k);
  await fsp.mkdir(path.dirname(KEPT), { recursive: true });
  await replaceFile(KEPT, JSON.stringify(k, null, 2));
};

/** A session of one of the three has just asked (the hook ran, so it works there). */
export const noteAsked = (id: StartProgram, told: boolean): Promise<void> => keep((k) => (k.asked = { ...k.asked, [id]: { at: Date.now(), told } })).catch(() => {});

// ─── how it stands on this machine ───

const codexToml = () => readText(path.join(os.homedir(), ".codex", "config.toml"));

async function stateOf(id: StartProgram): Promise<StartState> {
  if (!(await used(id))) return "none";
  const json = await readJson(fileOf(id));
  if (!json) return "unreadable";
  const s = entryState(json, id, commandOf(id));
  if (id !== "codex" || s !== "ready") return s;
  const says = codexSays((await codexToml()) ?? "", fileOf(id), placeOf(json, id)!);
  return says.off ? "off" : says.hash && says.hash !== (await readKept()).stale ? "ready" : "approve";
}

type States = Partial<Record<StartProgram, StartState>>;
const g = globalThis as unknown as { __mcStartMemory?: { at: number; states: States } };
const FRESH_MS = 60_000;
/** One word a program. A file that is busy at this moment keeps the word it had. */
export async function startMemoryHere(now = Date.now()): Promise<States> {
  const had = g.__mcStartMemory;
  if (had && now - had.at < FRESH_MS) return had.states;
  const states: States = {};
  for (const p of START_PROGRAMS) states[p.id] = await stateOf(p.id).catch(() => had?.states[p.id]);
  g.__mcStartMemory = { at: now, states };
  return states;
}

/** The owner's switch. Null while it can't be read: then nothing is put in or taken out. */
async function switchedOn(): Promise<boolean | null> {
  const { readNotesSwitch } = await import("./sessionIndex");
  const s = await readNotesSwitch();
  return s && s.startContextOthers;
}

/** Is there a copy of how the file was before our first change, with something of the owner's in it? */
async function ownersCopy(file: string, id: StartProgram): Promise<boolean> {
  const copy = `${file}.mc-backup`;
  if (!(await exists(copy))) return false;
  const without = withoutEntry(await readJson(copy), id);
  return !without || Object.keys(without).length > 0;
}

/** Puts the line in, or takes it out, as the switch says. With the session hooks, every ten minutes, and at once where the switch is pressed. */
export async function keepStartMemory(): Promise<void> {
  const on = await switchedOn();
  if (on === null) return;
  for (const { id } of START_PROGRAMS) {
    if (!(await used(id))) continue;
    const file = fileOf(id);
    const json = await readJson(file);
    if (!json) continue;
    const s = entryState(json, id, commandOf(id));
    if (on ? s !== "missing" && s !== "outdated" : !placeOf(json, id)) continue;
    const next = on ? withEntry(json, id, commandOf(id)) : withoutEntry(json, id);
    if (!next) continue;
    if (id === "codex") {
      // Codex keeps an approval under the place alone: what stands at ours may be for an entry that was there before
      const { hash } = codexSays((await codexToml()) ?? "", file, placeOf(on ? next : json, id)!);
      const command = commandOf(id);
      if (on) await keep((k) => (k.stale = hash && !(s === "missing" && k.was?.hash === hash && k.was.command === command) ? hash : undefined));
      else await keep((k) => (k.was = hash && hash !== k.stale && entryState(json, id, command) === "ready" ? { command, hash } : undefined));
    }
    // a file that held nothing but ours was made by us: it goes, and a copy of it that holds no more than that
    if (!on && !Object.keys(next).length && !(await ownersCopy(file, id))) {
      await fsp.unlink(file);
      await fsp.unlink(`${file}.mc-backup`).catch(() => {});
    } else await writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`);
    g.__mcStartMemory = undefined;
  }
}

// ─── how it stands on every machine ───

export async function startMemoryView() {
  const [{ readRemoteSessions }, { readConfig }] = await Promise.all([import("./sessionShare"), import("./cluster")]);
  const [states, others, label, kept, on] = await Promise.all([
    startMemoryHere(),
    readRemoteSessions().catch(() => []),
    readConfig().then((c) => c.label || os.hostname()).catch(() => os.hostname()),
    readKept(),
    switchedOn(),
  ]);
  const machines = [{ label, states }, ...others.map((f) => ({ label: f.label || f.host, states: cleanStates(f.startMemory) }))];
  return {
    on: on === true,
    lines: memoryLines(machines, on === true),
    waiting: machines.filter((m) => m.states?.codex === "approve").map((m) => m.label),
    /** the newest time a session asked on this machine */
    asked: Object.entries(kept.asked ?? {}).filter(([id, a]) => isStartProgram(id) && a).map(([id, a]) => ({ id, at: a!.at, told: a!.told })),
  };
}
