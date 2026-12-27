import { takeBuild } from "@/lib/buildShare";

export const dynamic = "force-dynamic";

/**
 * Rules 124 and 240: scripts/self-update.ps1 asks this mid-update, on this machine only (never through the web front:
 * lib/webFrontRules.ts NEVER), to take the new build from another machine instead of building it.
 * POST { commit: <40 hex>, jobId: <the running update's job>, check?: true } → { ok, said, from?, bytes?, ms? }; with
 * check: { take, limit, step } only, at once (does it take one, is its own build time-limited, the line to show).
 * ok:false is not an error: the update builds here as before.
 */
export async function POST(req: Request) {
  let body: { commit?: unknown; jobId?: unknown; check?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, said: "invalid JSON" }, { status: 400 });
  }
  try {
    return Response.json(await takeBuild(String(body.commit ?? ""), String(body.jobId ?? ""), body.check === true));
  } catch (e) {
    return Response.json({ ok: false, said: (e as Error).message });
  }
}
