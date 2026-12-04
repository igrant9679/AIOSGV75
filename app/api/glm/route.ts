import os from "os";
import { glmFingerprint, glmKey, shareGlmKey, storeGlmKey } from "@/lib/glm";
import { isKeyHome, keyChanged, keyHomeHost, keyHomeLabel } from "@/lib/keyHome";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * The GLM Coding Plan key on THIS machine (rule 74). Never through the web front (NO_CHANGES): it takes a key.
 *
 * GET  → { hasKey, fingerprint, home }              never the key itself; home = the primary machine (rule 75)
 * POST { action: "save", key }                      store the key here (adds the "GLM Coding Plan" model if missing);
 *                                                   on another machine it is also sent to the primary (LAN only), and
 *                                                   the primary passes it to the rest
 * POST { action: "share", hosts? }                  copy this machine's key to the other machines over the LAN only;
 *                                                   each takes it only if it allows changes from the fleet, both log it
 */
export async function GET() {
  try {
    const key = await glmKey();
    const host = keyHomeHost();
    return Response.json({ hasKey: !!key, fingerprint: key ? glmFingerprint(key) : null, home: host ? { host, label: keyHomeLabel(), isThis: isKeyHome() } : null });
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
    if (b.action === "save") {
      const key = String(b.key ?? "").trim();
      const result = await storeGlmKey(key);
      const home = keyHomeHost();
      if (!home || isKeyHome()) {
        if (result !== "same") keyChanged();
        return Response.json({ result, home: home ? "this" : null });
      }
      // not the primary: give it to the primary, which passes it on (LAN only, logged on both ends)
      const label = keyHomeLabel() || home;
      const { peerFetch } = await import("@/lib/peer");
      const { logRemote } = await import("@/lib/remoteLog");
      const entry = { id: `glmkey-${Date.now().toString(36)}-${home}`, dir: "out" as const, host: home, hostLabel: label, from: os.hostname(), kind: "setup" as const, via: "lan" as const, what: "Give the GLM Coding Plan key to the primary machine" };
      try {
        await peerFetch(home, "/peer/glm-key", { body: { key }, timeoutMs: 10_000, force: true });
        await logRemote({ ...entry, outcome: "accepted" }).catch(() => {});
        return Response.json({ result, home: "sent", homeLabel: label });
      } catch (e) {
        await logRemote({ ...entry, outcome: "refused", reason: (e as Error).message.slice(0, 200) }).catch(() => {});
        return Response.json({ result, home: "failed", homeLabel: label, homeError: (e as Error).message.slice(0, 200) });
      }
    }
    if (b.action === "share") {
      const hosts = Array.isArray(b.hosts) ? b.hosts.filter((h): h is string => typeof h === "string").slice(0, 32) : undefined;
      return Response.json(await shareGlmKey(hosts));
    }
    return Response.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
