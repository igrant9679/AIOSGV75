import { frontDoor, readDoorSetting, writeDoorSetting } from "@/lib/frontDoor";
import { actorOf } from "@/lib/people";

export const dynamic = "force-dynamic";

/**
 * The front door (rule 165): which Hermes answers the Hub.
 * GET  → { door: { ready, host?, label?, bot?, name?, why?, from? }, setting: { host?, bot? } }
 *        ready: that machine is on and its Hermes Bot has Daedalus's tools connected; why: the reason when it isn't.
 * POST { host?, bot? }   the owner's choice of machine (its computer name) and Hermes Bot (profile name); leave both
 *        out to let Daedalus pick again (the machine that hands out shared keys). The owner only.
 */
export async function GET() {
  try {
    return Response.json({ door: await frontDoor(), setting: readDoorSetting() });
  } catch (e) {
    return Response.json({ door: { ready: false, why: (e as Error).message }, setting: {} });
  }
}

export async function POST(req: Request) {
  const actor = await actorOf(req).catch(() => null);
  if (actor && actor.role !== "owner") return Response.json({ error: "Choosing the front door is the owner's to do." }, { status: 403 });
  let b: unknown;
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  const setting = await writeDoorSetting(b, actor?.name ?? "owner");
  return Response.json({ ok: true, setting, door: await frontDoor() });
}
