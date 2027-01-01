/**
 * Too many Claude sessions for a machine (rule 98). Pure: scripts/test-claude-load.mjs.
 *
 * 2026-12-06: Idris-2 (16 GB) ran 18 Claude processes at 100% CPU; an update that builds in 10 minutes took over
 * 20, and Daedalus there answered slowly. Most of those sessions had been idle for hours: every open Claude
 * session keeps a process (and its MCP servers) alive whether anyone uses it or not.
 */

export const IDLE_MS = 2 * 60 * 60_000;

/** How many Claude processes a machine carries comfortably: half a process per GB of memory, at least 6. */
export function claudeLimit(memTotalGb: number | undefined): number {
  return Math.max(6, Math.round((memTotalGb ?? 16) * 0.5));
}

export interface LiveSessionLite {
  /** the session id (rule 118: what a close names) */
  id?: string;
  name?: string;
  status: string;
  updatedAt: number;
  kind?: string;
}

export interface ClaudeLoad {
  level: "ok" | "info" | "warn";
  detail: string;
  fix?: string;
  /** the idle sessions, oldest first (rule 118: what "Close the idle sessions" closes) */
  idle?: IdleClaude[];
}

/** An open Claude session nobody has used for IDLE_MS, as a machine reports it in its heartbeat (rule 118). */
export interface IdleClaude {
  id: string;
  name: string;
  /** last activity */
  since: number;
}

const BUSY_RE = /busy|running|working|wait|permission|input|approval|blocked/i;

/** not working, and not waiting on the owner */
export const isIdleStatus = (status: string): boolean => !BUSY_RE.test(status);
/** Idle: not working, not waiting on the owner, and no activity for IDLE_MS. Judged again on the machine before a close. */
export function isIdleSession(s: { status: string; updatedAt: number }, now: number): boolean {
  return isIdleStatus(s.status) && now - (s.updatedAt || 0) > IDLE_MS;
}

/** The idle ones, oldest first, as the heartbeat carries them (12 at most). */
export function idleOf(live: LiveSessionLite[], now: number): IdleClaude[] {
  return live
    .filter((s) => s.id && isIdleSession(s, now))
    .sort((a, b) => a.updatedAt - b.updatedAt)
    .slice(0, 12)
    .map((s) => ({ id: String(s.id), name: (s.name || "an unnamed session").replace(/\s+/g, " ").trim().slice(0, 60), since: s.updatedAt }));
}

export const SESSION_ID_RE = /^[\w-]{8,80}$/;

/** What another machine says about its idle sessions: trusted for showing, and for naming them back to it. */
export function cleanIdle(raw: unknown): IdleClaude[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: IdleClaude[] = [];
  for (const r of raw.slice(0, 12) as Record<string, unknown>[]) {
    if (!r || typeof r.id !== "string" || !SESSION_ID_RE.test(r.id) || typeof r.since !== "number") continue;
    out.push({ id: r.id, name: typeof r.name === "string" ? r.name.replace(/\s+/g, " ").trim().slice(0, 60) || "an unnamed session" : "an unnamed session", since: r.since });
  }
  return out;
}

/**
 * The verdict: over the limit is worth knowing (info); over it while the machine is also strained (CPU >= 90% or
 * memory past the warning line) is a warning. Idle sessions (no activity for 2 hours) are named, oldest first,
 * because closing them is the fix.
 */
export function claudeLoad(i: { processes: number; gb?: number; memTotalGb?: number; cpu?: number; pressure?: number; memWarn: number; live: LiveSessionLite[]; now: number }): ClaudeLoad {
  const limit = claudeLimit(i.memTotalGb);
  const idle = i.live.filter((s) => isIdleSession(s, i.now)).sort((a, b) => a.updatedAt - b.updatedAt);
  const ram = i.memTotalGb ? ` on ${Math.round(i.memTotalGb)} GB` : "";
  const held = i.gb ? ` holding ${Math.round(i.gb * 10) / 10} GB` : "";
  const base = `${i.processes} Claude process${i.processes === 1 ? "" : "es"}${held}${ram} (comfortable: up to ${limit})`;
  if (i.processes <= limit) return { level: "ok", detail: `${base}.` };
  const hrs = (ms: number) => (ms >= 86_400_000 ? `${Math.round(ms / 86_400_000)} d` : `${Math.max(2, Math.round(ms / 3_600_000))} h`);
  const names = idle.slice(0, 6).map((s) => `${(s.name || "an unnamed session").slice(0, 50)} (${hrs(i.now - s.updatedAt)})`);
  const idleText = idle.length ? ` ${idle.length} open session${idle.length === 1 ? " has" : "s have"} been idle for over 2 hours: ${names.join(", ")}${idle.length > 6 ? ", …" : ""}.` : "";
  const strained = (i.cpu ?? 0) >= 90 || (i.pressure ?? 0) >= i.memWarn;
  const strain = strained ? ` The machine is strained (${[(i.cpu ?? 0) >= 90 ? `CPU ${i.cpu}%` : "", (i.pressure ?? 0) >= i.memWarn ? `memory ${i.pressure}%` : ""].filter(Boolean).join(", ")}): builds, updates and answers here slow down.` : "";
  return {
    level: strained ? "warn" : "info",
    detail: `${base}.${strain}${idleText}`,
    fix: idle.length ? "Close the sessions you're done with: the Board and Inbox offer \"Close the idle sessions\" (their conversations are kept), or the Claude app, or Command → Sessions → Stop. Each one keeps a process and its MCP servers running." : "Close Claude sessions you're done with: each keeps a process and its MCP servers running.",
    ...(idle.length ? { idle: idleOf(idle, i.now) } : {}),
  };
}

/** One spell of a machine being slowed down by Claude sessions: since when, and when it was last seen so. */
export interface SlowSpell {
  since: number;
  last: number;
}
/** The processor goes over the line and under it again all the time: only after this long without is it over. */
export const SPELL_GAP = 6 * 3_600_000;
/**
 * Rule 118: the phone rings once for each spell, so the card's id names it. (With one id for good, the phone was told
 * once and then not again for 14 days, however often the machine slowed down.)
 */
export function slowSpell(prev: SlowSpell | undefined, slow: boolean, now: number): SlowSpell | undefined {
  const goesOn = prev && now - prev.last < SPELL_GAP ? prev : undefined;
  return slow ? { since: goesOn?.since ?? now, last: now } : goesOn;
}

/**
 * Rule 118: the Board's item for a machine strained by Claude sessions, or null. Only when it is over its limit, strained
 * (the warning level) and has idle sessions to close: a busy machine with nothing idle has nothing to offer.
 */
export function overloadItem(i: { label: string; processes: number; gb?: number; memTotalGb?: number; cpu?: number; pressure?: number; memWarn: number; idle: IdleClaude[]; now: number }): { title: string; detail: string; ids: string[]; button: string } | null {
  if (!i.idle.length) return null;
  const v = claudeLoad({ ...i, live: i.idle.map((s) => ({ id: s.id, name: s.name, status: "idle", updatedAt: s.since })) });
  if (v.level !== "warn" || !v.idle?.length) return null;
  const n = v.idle.length;
  return {
    title: `${i.label} is slowed down by ${i.processes} Claude sessions`,
    detail: `${v.detail} Closing the idle one${n === 1 ? "" : "s"} stops ${n === 1 ? "its process" : "their processes"} and MCP servers; the conversation${n === 1 ? " is" : "s are"} kept and can be opened again. ${i.label} checks each one first and leaves it open if it is in use again.`,
    ids: v.idle.map((s) => s.id),
    button: `Close the ${n === 1 ? "idle session" : `${n} idle sessions`}`,
  };
}

/**
 * The Claude desktop app's own processes are named Claude.exe too (its window, GPU, network, renderers: 16 of them on
 * Raider18, 2026-12-08), and rule 98 counted them as Claude Code sessions, so a machine read as overloaded with "15 Claude
 * processes" and no idle sessions. The app's: a Chromium child (--type=), or the app's own executable (the Microsoft Store
 * package WindowsApps\Claude_*, the AnthropicClaude install, Claude.app on a Mac). Without a command line, the app's file is
 * "Claude.exe" and Claude Code's is "claude.exe".
 */
export function isClaudeDesktop(name: string, cmd: string): boolean {
  if (!/^claude(\.exe)?$/i.test(name)) return false;
  if (!cmd) return name === "Claude.exe";
  if (/\s--type=/.test(cmd)) return true;
  return /[\\/](WindowsApps[\\/]Claude_[^\\/]*|AnthropicClaude)[\\/]/i.test(cmd) || /Claude\.app[\\/]Contents[\\/]MacOS[\\/]Claude\b/.test(cmd);
}
