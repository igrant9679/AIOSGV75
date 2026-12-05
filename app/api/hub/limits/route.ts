import { readLimits, saveLimits } from "@/lib/sessionLimits";

export const dynamic = "force-dynamic";

/**
 * This machine's limits for unattended coding work (rule 81).
 * GET  → { maxRunning, timeoutMin, commands, autoChecks }
 * POST { maxRunning?: 1-6, timeoutMin?: 10-240, commands?: boolean, autoChecks?: boolean }   at the machine only (a machine's guard rails)
 *   maxRunning: replies / new sessions running at once; timeoutMin: minutes before one is stopped;
 *   commands: may a job that asks for it run commands by itself (Claude's auto mode);
 *   autoChecks: run a project's checks by itself after a turn that changed its files
 */
export async function GET() {
  return Response.json(readLimits());
}

export async function POST(req: Request) {
  let b: { maxRunning?: unknown; timeoutMin?: unknown; commands?: unknown; autoChecks?: unknown };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  return Response.json(
    await saveLimits({
      ...(typeof b.maxRunning === "number" ? { maxRunning: b.maxRunning } : {}),
      ...(typeof b.timeoutMin === "number" ? { timeoutMin: b.timeoutMin } : {}),
      ...(typeof b.commands === "boolean" ? { commands: b.commands } : {}),
      ...(typeof b.autoChecks === "boolean" ? { autoChecks: b.autoChecks } : {}),
    }),
  );
}
