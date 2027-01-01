/**
 * Rule 362: a new session in Codex, Gemini CLI or ZCode is told at its start what earlier sessions did in its project, as rule 139
 * does for Claude Code. Each of the three runs a command of its owner's when a session starts and takes the text it answers
 * (read in their source and tried with the real programs, 1 January 2027: Codex 0.180.0, Gemini CLI 0.74.1, ZCode's engine 0.15.2).
 * Here: where that command stands in each program's own settings file, how it gets in and out without touching anything else, and
 * what is said about it. Pure, no imports: scripts/test-start-memory.mjs.
 */
export type StartProgram = "codex" | "gemini" | "zcode";
export const START_PROGRAMS: { id: StartProgram; label: string; file: string[] }[] = [
  { id: "codex", label: "Codex", file: [".codex", "hooks.json"] },
  { id: "gemini", label: "Gemini CLI", file: [".gemini", "settings.json"] },
  { id: "zcode", label: "ZCode", file: [".zcode", "cli", "config.json"] },
];
export const isStartProgram = (v: unknown): v is StartProgram => START_PROGRAMS.some((p) => p.id === v);

/**
 * none: the program isn't on that machine · missing / outdated: to be put in · ready: it asks at every new session ·
 * approve: Codex runs a new hook only once its owner has approved it there · off: switched off in the program itself ·
 * unreadable: the file isn't plain JSON, or not shaped as expected: never changed
 */
export type StartState = "none" | "missing" | "outdated" | "ready" | "approve" | "off" | "unreadable";

type Json = Record<string, unknown>;
interface Entry {
  command?: unknown;
  [k: string]: unknown;
}
interface Group {
  hooks?: Entry[];
  [k: string]: unknown;
}
const MARK = "mc-hook.mjs";
const isObject = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const ours = (h: unknown) => isObject(h) && typeof h.command === "string" && h.command.includes(MARK);
const SAYS = "Daedalus: what earlier sessions did in this project";

/** Our entry. Codex counts seconds, the other two milliseconds; only Codex can be told to leave resumed sessions alone by itself. */
function groupFor(p: StartProgram, command: string): Group {
  if (p === "codex") return { matcher: "startup|clear", hooks: [{ type: "command", command, timeout: 8, statusMessage: SAYS }] };
  if (p === "gemini") return { hooks: [{ name: "daedalus-memory", type: "command", command, timeout: 8000, description: SAYS }] };
  return { hooks: [{ type: "command", command, timeoutMs: 8000, statusMessage: SAYS }] };
}

/** The list our entry stands in: null = the file is shaped in a way we don't know, undefined = there is none yet. */
function listOf(json: unknown, p: StartProgram): Group[] | null | undefined {
  if (!isObject(json)) return null;
  let at: unknown = json.hooks;
  if (at === undefined) return undefined;
  if (!isObject(at)) return null;
  if (p === "zcode") {
    at = at.events;
    if (at === undefined) return undefined;
    if (!isObject(at)) return null;
  }
  const l = (at as Json).SessionStart;
  if (l === undefined) return undefined;
  return Array.isArray(l) && l.every((g) => isObject(g) && (g.hooks === undefined || Array.isArray(g.hooks))) ? (l as Group[]) : null;
}

/** Where our entry stands: the group and the place in it. Codex names a hook by these two. */
export function placeOf(json: unknown, p: StartProgram): { group: number; at: number } | null {
  const l = listOf(json, p) ?? [];
  for (let group = 0; group < l.length; group++) {
    const at = (l[group].hooks ?? []).findIndex(ours);
    if (at >= 0) return { group, at };
  }
  return null;
}

/** Is it in, and as it should be? (`approve` is for the caller to find out: it stands in another file.) */
export function entryState(json: unknown, p: StartProgram, command: string): "missing" | "outdated" | "ready" | "off" | "unreadable" {
  const l = listOf(json, p);
  if (l === null) return "unreadable";
  const place = placeOf(json, p);
  if (!place) return "missing";
  if (l![place.group].hooks![place.at].command !== command) return "outdated";
  const j = json as Json;
  const h = j.hooks as Json;
  if (p === "zcode" && h.enabled !== true) return "off"; // ZCode runs no hook until this says so (tried)
  if (p === "gemini") {
    const c = isObject(j.hooksConfig) ? j.hooksConfig : {};
    if (c.enabled === false || (Array.isArray(c.disabled) && c.disabled.some((d) => d === "daedalus-memory" || d === command))) return "off";
  }
  return "ready";
}

/** The file with our entry in it. One that is there already is changed where it stands: Codex knows the owner's other hooks by their places. */
export function withEntry(json: unknown, p: StartProgram, command: string): Json | null {
  if (listOf(json, p) === null) return null;
  const out = structuredClone(json) as Json;
  const fresh = groupFor(p, command);
  const place = placeOf(out, p);
  if (place) {
    const g = listOf(out, p)![place.group];
    g.hooks![place.at] = fresh.hooks![0];
    if (g.hooks!.length === 1) {
      if (fresh.matcher) g.matcher = fresh.matcher;
      else delete g.matcher;
    }
    return out;
  }
  const hooks = (out.hooks ??= {}) as Json;
  const at = (p === "zcode" ? (hooks.events ??= {}) : hooks) as Json;
  // ZCode's hooks are off until its file says otherwise. Hooks of the owner's that don't run now must not begin to because of ours
  if (p === "zcode" && hooks.enabled === undefined && !Object.values(at).some((l) => Array.isArray(l) && l.length)) hooks.enabled = true;
  const list = (at.SessionStart ??= []) as Group[];
  const left = p === "codex" ? list.findIndex(emptied) : -1;
  if (left < 0) list.push(fresh);
  else list[left] = fresh;
  return out;
}
/** the place our entry had in Codex's file, kept so that the owner's entries behind it stay where they are */
const emptied = (g: Group) => g.matcher === "startup|clear" && g.hooks?.length === 0;

/**
 * The file without it; what only held our entry goes too. Codex knows a hook, and its owner's approval of it, by its place: when one of
 * the owner's stands behind ours, our place stays as an empty one (Codex reads it as nothing; tried), or theirs would be asked for again.
 */
export function withoutEntry(json: unknown, p: StartProgram): Json | null {
  if (listOf(json, p) === null) return null;
  const out = structuredClone(json) as Json;
  if (!placeOf(out, p)) return out;
  const hooks = out.hooks as Json;
  const at = (p === "zcode" ? hooks.events : hooks) as Json;
  const all = at.SessionStart as Group[];
  const had = all.map((g) => (g.hooks ?? []).some(ours));
  const left = all.map((g, i) => (had[i] ? { ...g, hooks: g.hooks!.filter((h) => !ours(h)) } : g)).filter((g, i) => !had[i] || g.hooks!.length || (p === "codex" && i < all.length - 1));
  while (left.length && emptied(left[left.length - 1])) left.pop();
  if (left.length) at.SessionStart = left;
  else delete at.SessionStart;
  if (p === "zcode" && !Object.keys(at).length) {
    delete hooks.events;
    if (hooks.enabled === true) delete hooks.enabled; // on, with nothing to run
  }
  if (!Object.keys(hooks).length) delete out.hooks;
  return out;
}

/**
 * What Codex wrote down about it. Codex keeps the owner's approval in its config.toml under the hook's address
 * (`<file>:session_start:<group>:<place>`), with the fingerprint of what was approved. Read only: that approval is a safety check of
 * Codex's, and the owner's alone. A project can have a hooks.json of its own, so the whole address has to fit.
 */
export function codexSays(toml: string, file: string, place: { group: number; at: number }): { off: boolean; hash: string | null } {
  const plain = (x: string) => x.replace(/\\{2}/g, "\\").replace(/\//g, "\\").toLowerCase();
  const name = `${plain(file)}:session_start:${place.group}:${place.at}`;
  let [inOurs, off] = [false, false];
  let hash: string | null = null;
  for (const line of toml.split(/\r?\n/)) {
    const l = plain(line);
    const here = l.includes(`"${name}"`) || l.includes(`'${name}'`);
    if (/^\s*\[/.test(line)) inOurs = here;
    if (!here && !inOurs) continue;
    if (/\benabled\s*=\s*false\b/.test(line)) off = true;
    hash = /\btrusted_hash\s*=\s*["'](sha256:[0-9a-f]+)/.exec(line)?.[1] ?? hash;
  }
  return { off, hash };
}

/** What another machine shares: one word a program. Nothing else is taken over. */
export function cleanStates(v: unknown): Partial<Record<StartProgram, StartState>> | undefined {
  if (!isObject(v)) return undefined;
  const ok = ["none", "missing", "outdated", "ready", "approve", "off", "unreadable"];
  const out: Partial<Record<StartProgram, StartState>> = {};
  for (const p of START_PROGRAMS) if (ok.includes(v[p.id] as string)) out[p.id] = v[p.id] as StartState;
  return out;
}

const names = (l: string[]) => (l.length < 2 ? (l[0] ?? "") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);

/** One line a program: on which machines it is told, and what stands in the way on the others. Nothing for a program nobody has. */
export function memoryLines(machines: { label: string; states?: Partial<Record<StartProgram, StartState>> }[], on: boolean): { id: StartProgram; label: string; says: string; yours: boolean }[] {
  const out: { id: StartProgram; label: string; says: string; yours: boolean }[] = [];
  for (const p of START_PROGRAMS) {
    const at = (...s: StartState[]) => machines.filter((m) => m.states?.[p.id] && s.includes(m.states[p.id]!)).map((m) => m.label);
    const there = machines.filter((m) => m.states?.[p.id] && m.states[p.id] !== "none").map((m) => m.label);
    if (!there.length) continue;
    if (!on) {
      out.push({ id: p.id, label: p.label, says: `on ${names(there)}`, yours: false });
      continue;
    }
    const parts: string[] = [];
    const [ready, approve, coming, off, odd] = [at("ready"), at("approve"), at("missing", "outdated"), at("off"), at("unreadable")];
    if (ready.length) parts.push(`told on ${names(ready)}`);
    if (approve.length) parts.push(`waits for your approval on ${names(approve)}`);
    if (coming.length) parts.push(`within ten minutes on ${names(coming)}`);
    if (off.length) parts.push(`hooks are switched off in ${p.label} itself on ${names(off)}`);
    if (odd.length) parts.push(`its settings file on ${names(odd)} couldn't be read, so nothing was changed there`);
    out.push({ id: p.id, label: p.label, says: parts.join("; "), yours: approve.length > 0 });
  }
  return out;
}
