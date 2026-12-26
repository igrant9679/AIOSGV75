import { ownerAlertsHere } from "@/lib/netAlerts";

export const dynamic = "force-dynamic";

/**
 * Rule 216: this network's alerts of the last day that reached nobody, for the owner's own network to pass on: about
 * machines and updates in full, of everything else only its kind (no names, clients or texts). Owner only.
 * GET            → { at, alerts: [{ id, at, kind: "fleet" | "other", title, body }] }
 * GET ?ask=1     the same, asked by the owner's network every two minutes: from then on this network's machines count
 *                an alert handed over this way as told.
 */
export async function GET(req: Request) {
  try {
    const { actorOf } = await import("@/lib/people");
    if ((await actorOf(req)).role !== "owner") return Response.json({ error: "Only the owner sees this." }, { status: 403 });
    return Response.json(await ownerAlertsHere(new URL(req.url).searchParams.get("ask") === "1"));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
