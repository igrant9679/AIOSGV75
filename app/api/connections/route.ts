import { connectionsView, deleteSubscription, nameAccount, saveSubscription, testConnection } from "@/lib/connections";

export const dynamic = "force-dynamic";

/**
 * Connections (lib/connections.ts, rule 51): sign-ins per machine, models, services and subscriptions.
 * GET                                         → { signins[], models[], services[], machines[], subscriptions[] } (never a key's value)
 * POST { action: "sub-save", subscription }   add or change what a plan costs and when it renews
 * POST { action: "sub-delete", id }
 * POST { action: "account-name", key, name }  your own name for a login ("tool:fingerprint"); empty = clear
 * POST { action: "test", id }                 try one service now (vault | github | telegram | levelup | workhome) → { ok, detail, ms }
 */
/**
 * GET → the Connections page. GET ?keys=1 → { keys }: only the shared-keys table, as THIS machine sees it (other
 * machines ask the primary for it; fingerprints compared on the server, never returned).
 */
export async function GET(req: Request) {
  try {
    if (new URL(req.url).searchParams.get("keys") === "1") return Response.json({ keys: await (await import("@/lib/keyHome")).keysView() });
    return Response.json(await connectionsView());
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
export async function POST(req: Request) {
  let b: { action?: string; id?: string; subscription?: unknown; key?: string; name?: string };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    if (b.action === "sub-save") return Response.json({ subscriptions: await saveSubscription(b.subscription) });
    if (b.action === "sub-delete" && b.id) return Response.json({ subscriptions: await deleteSubscription(b.id) });
    if (b.action === "test" && b.id) return Response.json({ test: await testConnection(b.id) });
    if (b.action === "account-name" && b.key) return Response.json({ names: await nameAccount(b.key, b.name ?? "") });
    return Response.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
