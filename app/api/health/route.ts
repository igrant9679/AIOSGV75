import { healthSnapshot, runHealthChecks, setHealthSettings } from "@/lib/health";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Latest health report for this machine, at once. Older than 10 min: the checks run again behind it (`checking: true`; ask again in a few seconds, rule 228). */
export async function GET() {
  try {
    return Response.json(await healthSnapshot());
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

/**
 * { action: "run" } — re-check now
 * { action: "settings", telegram: boolean } — Telegram alerts on/off
 * { action: "admin-fix" } — the firewall rule and the clock, after Windows' approval on this PC (scripts/admin-fixes.ps1)
 */
export async function POST(req: Request) {
  let body: { action?: string; telegram?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    if (body.action === "run") {
      await runHealthChecks({ fresh: true }); // Re-check: ask everything fresh
      return Response.json(await healthSnapshot());
    }
    if (body.action === "settings" && typeof body.telegram === "boolean") {
      await setHealthSettings({ telegram: body.telegram });
      await runHealthChecks(); // reflect the change (and send current failures once if just turned on)
      return Response.json(await healthSnapshot());
    }
    if (body.action === "admin-fix") {
      // Windows asks for approval on this PC; the script writes data/admin-fixes.json, the next check shows it
      (await import("@/lib/machineUpkeep")).launchAdminFixes();
      return Response.json({ ...(await healthSnapshot()), note: "Windows is asking for approval on this PC: click Yes there. Then press Re-check in a few seconds." });
    }
    return Response.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
