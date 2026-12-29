import { ownerAlertsHere, sealedAlerts } from "@/lib/netAlerts";

export const dynamic = "force-dynamic";

/**
 * Rule 216: this network's alerts of the last day that reached nobody, for the owner's own network to pass on: about
 * machines and updates in full, of everything else only its kind (no names, clients or texts). Owner only.
 * GET            → { at, alerts: [{ id, at, kind: "fleet" | "other", title, body }] }
 * GET ?ask=1     the same, asked by the owner's network every two minutes: from then on this network's machines count
 *                an alert handed over this way as told.
 * GET ?seal=<id>.<id>&to=<device key>.<device seal>&n=<name>&c=<how many>[&last=1]  → { sealed }: those alerts whole, encrypted for
 *                that one device of the owner's (rule 257). Whoever passes it on can't read it.
 */
export async function GET(req: Request) {
  try {
    const { actorOf } = await import("@/lib/people");
    if ((await actorOf(req)).role !== "owner") return Response.json({ error: "Only the owner sees this." }, { status: 403 });
    const q = new URL(req.url).searchParams;
    if (q.has("seal")) {
      const r = await sealedAlerts({ ids: q.get("seal") ?? "", box: q.get("to") ?? "", name: q.get("n") ?? "", total: Number(q.get("c")) || 1, last: q.get("last") === "1" });
      return "error" in r ? Response.json({ error: r.error }, { status: r.status }) : Response.json(r);
    }
    return Response.json(await ownerAlertsHere(q.get("ask") === "1"));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
