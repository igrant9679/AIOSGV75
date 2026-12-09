import { takeBuild } from "@/lib/buildShare";

export const dynamic = "force-dynamic";

/**
 * Rule 124: scripts/self-update.ps1 asks this mid-update, on this machine only (never through the web front:
 * lib/webFrontRules.ts NEVER), to take the new build from a bigger machine instead of building it.
 * POST { commit: <40 hex>, jobId: <the running update's job>, check?: true } → { ok, said, from?, bytes?, ms? }; with
 * check: { take } only, at once (does this machine take builds at all).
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
