import { fleetLive } from "@/lib/fleetLive";
import { answerParts } from "@/lib/answerParts";

export const dynamic = "force-dynamic";

/** What every open session on every machine is doing right now; ?have= → only the parts that changed (rule 286). */
export async function GET(req: Request) {
  try {
    return answerParts(req, { ...(await fleetLive()) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
