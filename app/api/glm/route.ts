import { glmFingerprint, glmKey, shareGlmKey, storeGlmKey } from "@/lib/glm";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * The GLM Coding Plan key on THIS machine (rule 74). Never through the web front (NO_CHANGES): it takes a key.
 *
 * GET  → { hasKey, fingerprint }                    never the key itself
 * POST { action: "save", key }                      store the key here (adds the "GLM Coding Plan" model if missing)
 * POST { action: "share", hosts? }                  copy this machine's key to the other machines over the LAN only;
 *                                                   each takes it only if it allows changes from the fleet, both log it
 */
export async function GET() {
  try {
    const key = await glmKey();
    return Response.json({ hasKey: !!key, fingerprint: key ? glmFingerprint(key) : null });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  let b: { action?: string; key?: unknown; hosts?: unknown };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    if (b.action === "save") return Response.json({ result: await storeGlmKey(String(b.key ?? "").trim()) });
    if (b.action === "share") {
      const hosts = Array.isArray(b.hosts) ? b.hosts.filter((h): h is string => typeof h === "string").slice(0, 32) : undefined;
      return Response.json(await shareGlmKey(hosts));
    }
    return Response.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
