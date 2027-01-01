import path from "path";
import { codexOpen } from "./codexFile";
import { keepTold, toldByHook, toTell, type EndedTurn } from "./directRules";
import { asksOwner } from "./needsYouRules";
import { launchSurface } from "./launchSurface";
import { readStored, replaceFile } from "./safeWrite";
import { directStates, sessionsSnapshot, type DirectState } from "./sessions";

/**
 * Rule 361: when a turn ends in a session the owner runs directly in Codex, Gemini CLI or ZCode, it is told like one of Claude Code's:
 * it asks something (Board, Inbox, phone), offers a next step, or is done. Claude Code tells Daedalus itself (its hooks); these
 * programs don't, or only when their settings are changed, which are the owner's. So this machine reads it from what they keep.
 * Each turn once, and nothing that ended before following began.
 */
const FILE = path.join(process.cwd(), "data", "direct-turns.json");
interface Told {
  since: number;
  told: Record<string, number>;
  /** a question standing in its program's own window that was told */
  asked?: Record<string, number>;
}

let busy = false;
let begun = false;
/** a run without a window lets go of its session within moments of its end */
const LETS_GO_MS = 20_000;
export async function directTurnsTick(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    // what Codex's hook left while Daedalus was away comes first: it is about the same turns
    if (!begun) await import("./sessionEvents").then((m) => m.drainSpool());
    begun = true;
    const now = Date.now();
    await sessionsSnapshot(); // reads what has changed since the last look
    const { open } = await codexOpen();
    // a session that began as a run of a script's (or Daedalus's) and that a window has now is somebody's too
    const taken = (s: DirectState) => s.tool === "codex" && !s.open && Boolean(s.last) && now - s.last!.at > LETS_GO_MS && open.has(s.id.toLowerCase());
    const direct = (await directStates()).filter((s) => launchSurface(s.origin) !== "background" || taken(s));
    let was: Told;
    try {
      was = (await readStored(FILE)) as Told;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") return; // busy: at the next look
      await replaceFile(FILE, JSON.stringify({ since: now, told: {} } satisfies Told));
      return;
    }
    const since = typeof was.since === "number" ? was.since : now;
    const told = was.told ?? {};
    const asked = was.asked ?? {};
    const byKey = new Map(direct.map((s) => [s.key, s]));
    const ended: EndedTurn[] = direct.filter((s) => s.last).map((s) => ({ key: s.key, at: s.last!.at, stopped: s.last!.stopped, unsure: s.unsure ? (asksOwner(s.last!.text) ? "" : s.last!.text) : undefined, open: s.open }));
    const fresh = toTell(ended, told, since, now);
    const standing = direct.filter((s) => s.open && s.asking && s.asking.at > Math.max(since, asked[s.key] ?? 0) && now - s.asking.at < 6 * 3600_000);
    if (!fresh.length && !standing.length) return;
    const { ingestHook, ownEvents } = await import("./sessionEvents");
    const events = await ownEvents(300);
    for (const t of fresh) {
      const s = byKey.get(t.key) as DirectState;
      told[t.key] = t.at;
      if (toldByHook(t.at, events.filter((e) => e.key === t.key))) continue;
      const turn = s.last!;
      await ingestHook({
        source: s.tool,
        at: t.at,
        payload: {
          type: !turn.stopped ? "agent-turn-complete" : turn.text ? "turn-failed" : "turn-stopped",
          watched: true,
          asks: turn.asks,
          // an end that is only a guess: what comes later of the same turn takes its place
          ...(s.unsure && turn.began ? { "turn-began": turn.began } : {}),
          "thread-id": s.id,
          cwd: s.cwd,
          "last-assistant-message": turn.text,
          "turn-ms": turn.began ? Math.max(0, turn.at - turn.began) : undefined,
          "tool-calls": turn.calls,
        },
      });
    }
    if (standing.length) {
      for (const s of standing) {
        asked[s.key] = s.asking!.at;
        if (s.tool === "codex" && !open.has(s.id.toLowerCase())) continue; // nobody can answer it: its program is closed
        await ingestHook({ source: s.tool, at: s.asking!.at, payload: { type: "turn-asks", "thread-id": s.id, cwd: s.cwd, "last-assistant-message": s.asking!.text + (s.asking!.options.length ? ` (${s.asking!.options.join(" / ")})` : "") } });
      }
    }
    await replaceFile(FILE, JSON.stringify({ since, told: keepTold(told, now), asked: keepTold(asked, now) } satisfies Told));
  } finally {
    busy = false;
  }
}
