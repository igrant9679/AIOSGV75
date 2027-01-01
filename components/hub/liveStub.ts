import type { SessionSummary } from "@/lib/sessions";
import type { LiveSession } from "@/lib/sessionLive";

/** A session the live feed knows about but the session index hasn't caught up with yet. */
export function stubFromLive(l: LiveSession): SessionSummary {
  return {
    key: l.key,
    id: l.key.slice(l.key.indexOf(":") + 1),
    tool: l.tool,
    title: l.title,
    cwd: l.cwd,
    project: l.project,
    host: l.host,
    startedAt: l.since ?? l.lastActivity,
    updatedAt: l.lastActivity,
    userTurns: 0,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    status: l.status,
  };
}
