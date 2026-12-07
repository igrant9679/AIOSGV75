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
  name?: string;
  status: string;
  updatedAt: number;
  kind?: string;
}

export interface ClaudeLoad {
  level: "ok" | "info" | "warn";
  detail: string;
  fix?: string;
}

/**
 * The verdict: over the limit is worth knowing (info); over it while the machine is also strained (CPU >= 90% or
 * memory past the warning line) is a warning. Idle sessions (no activity for 2 hours) are named, oldest first,
 * because closing them is the fix.
 */
export function claudeLoad(i: { processes: number; gb?: number; memTotalGb?: number; cpu?: number; pressure?: number; memWarn: number; live: LiveSessionLite[]; now: number }): ClaudeLoad {
  const limit = claudeLimit(i.memTotalGb);
  const idle = i.live.filter((s) => !/busy|running|working|wait|permission|input|approval/i.test(s.status) && i.now - (s.updatedAt || 0) > IDLE_MS).sort((a, b) => a.updatedAt - b.updatedAt);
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
    fix: idle.length ? "Close the sessions you're done with (in the Claude app, or Command → Sessions → Stop). Each one keeps a process and its MCP servers running." : "Close Claude sessions you're done with: each keeps a process and its MCP servers running.",
  };
}
