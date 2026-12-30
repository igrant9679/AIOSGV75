/**
 * Rule 273: coding sessions give way. Pure, no imports: scripts/test-cpu-look.mjs.
 *
 * Tests and builds may use a whole processor: that is what it is for. What hurt on WINAI5 and Idris-2 was everything
 * else waiting behind them (updates of 11 minutes, questions timing out, a machine that looked switched off). So a
 * coding session and all it starts run one step below normal priority: they still use whatever is free, and Daedalus,
 * remote control and the owner's own programs go first. On Windows a program started by one below normal is below
 * normal too, so lowering the session once covers every test run after it.
 */
export interface GwProg {
  pid: number;
  parent?: number;
  name: string;
  born?: number;
}
/** A session younger than this may be one quick answer: it is left alone. */
export const GIVE_WAY_AFTER = 60_000;

/** The coding tools that aren't in Claude's own list of open sessions. */
const TOOL = /^(codex|gemini|opencode)(\.exe)?$/i;

/**
 * The programs to lower: every coding session that has run for a minute, and all it started. Never Daedalus itself,
 * even when a session once started it, nor what Daedalus started (a session among those counts as a session).
 */
export function givesWay(progs: GwProg[], sessions: { pid: number; startedAt?: number }[], now: number, server?: number): number[] {
  const by = new Map(progs.map((p) => [p.pid, p]));
  const old = (at?: number) => typeof at === "number" && now - at >= GIVE_WAY_AFTER;
  const roots = new Set(sessions.filter((s) => old(s.startedAt ?? by.get(s.pid)?.born)).map((s) => s.pid));
  for (const p of progs) if (TOOL.test(p.name) && old(p.born)) roots.add(p.pid);
  roots.delete(server ?? -1);
  // what is under a quick answer stays with it
  const young = new Set(sessions.map((s) => s.pid).filter((p) => !roots.has(p)));
  const out = new Set<number>();
  for (const r of roots) if (!by.size || by.has(r)) out.add(r);
  for (const p of progs) {
    const seen = new Set<number>();
    for (let at: GwProg | undefined = p; at && !seen.has(at.pid) && seen.size < 40; ) {
      if (at.pid === server || young.has(at.pid)) break;
      if (roots.has(at.pid)) {
        out.add(p.pid);
        break;
      }
      seen.add(at.pid);
      const up: GwProg | undefined = at.parent ? by.get(at.parent) : undefined;
      // a "parent" that started later is another program with the same number
      at = up && !(up.born && at.born && up.born > at.born + 1000) ? up : undefined;
    }
  }
  out.delete(server ?? -1);
  return [...out];
}

export const giveWayReply = (on: boolean, label: string): string =>
  on
    ? `Coding sessions on ${label} give way: they and what they start run one step below normal, so everything else goes first when the processor is full.`
    : `Coding sessions on ${label} run at normal priority again, like every other program.`;
