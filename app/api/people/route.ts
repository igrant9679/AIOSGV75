import { actorOf, addPerson, localPersonId, readPeople, removePerson, setLocalPerson, updatePerson } from "@/lib/people";
import { ROLES, ROLE_WHAT, type Role } from "@/lib/peopleRules";
import { newSetupCode, readFront, removePasskeysOf } from "@/lib/webFront";

export const dynamic = "force-dynamic";

/**
 * People (rule 84): the owner's assistants, by name and role. They work on the owner's behalf, on the owner's
 * sign-ins: a person is a name on what was asked and a role that limits what their browser may change.
 *
 * GET            → { me: {id,name,role}, people[{id,name,role,off?,createdAt,passkeys}], roles{role: what it allows},
 *                    local (who uses this machine's own screen), frontUrl }
 * GET ?me=1      → { me } only (every page asks this to know who is signed in)
 * POST { action: "add", name, role: "member" | "viewer" | "owner" }   → { person }
 * POST { action: "update", id, name?, role?, off? }   `off: true` stops their sign-ins at once, their name stays on past work
 * POST { action: "remove", id }                        removes them and their passkeys
 * POST { action: "invite", id }    → { code, url }  a one-time code (15 minutes) with which THAT person registers
 *                                    their own passkey on the web front. Made at a machine only, like any setup code.
 * POST { action: "local", id }     who uses this machine's own screen ("owner" or a person's id); at the machine only.
 *                                    This names the work done at this screen; it can't restrain someone who has the PC.
 * Changes are the owner's alone.
 */
export async function GET(req: Request) {
  const me = await actorOf(req);
  if (new URL(req.url).searchParams.get("me")) return Response.json({ me });
  const front = await readFront().catch(() => null);
  const keys = new Map<string, number>();
  for (const p of front?.passkeys ?? []) if (p.person) keys.set(p.person, (keys.get(p.person) ?? 0) + 1);
  return Response.json({
    me,
    people: readPeople().map((p) => ({ ...p, passkeys: keys.get(p.id) ?? 0 })),
    roles: Object.fromEntries(ROLES.map((r) => [r, ROLE_WHAT[r]])),
    local: localPersonId(),
    frontUrl: front?.url ?? null,
  });
}

export async function POST(req: Request) {
  let b: { action?: string; id?: string; name?: string; role?: string; off?: boolean };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  const me = await actorOf(req);
  const viaFront = req.headers.get("x-mc-web-front") === "1";
  // who uses this screen is set AT the screen, whoever it is set to now: otherwise setting it to an assistant
  // would lock the owner out of setting it back (and it never restrained anyone who has the PC)
  if (b.action === "local" && !viaFront) {
    try {
      return Response.json({ local: await setLocalPerson(String(b.id ?? "") || "owner") });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 400 });
    }
  }
  if (me.role !== "owner") return Response.json({ error: "People and roles are the owner's to change." }, { status: 403 });
  const role = (ROLES as string[]).includes(String(b.role)) ? (b.role as Role) : undefined;
  const id = String(b.id ?? "");
  try {
    if (b.action === "add") return Response.json({ person: await addPerson(String(b.name ?? ""), role ?? "member") });
    if (b.action === "update") {
      const person = await updatePerson(id, { name: typeof b.name === "string" ? b.name : undefined, role, off: typeof b.off === "boolean" ? b.off : undefined });
      if (person.off) await removePasskeysOf(person.id).catch(() => 0);
      return Response.json({ person });
    }
    if (b.action === "remove") {
      await removePerson(id);
      await removePasskeysOf(id).catch(() => 0);
      if (localPersonId() === id) await setLocalPerson("owner").catch(() => {});
      return Response.json({ ok: true });
    }
    if (b.action === "invite") {
      if (viaFront) return Response.json({ error: "A sign-in code is made on one of your machines itself, not through the web front." }, { status: 403 });
      const p = readPeople().find((x) => x.id === id);
      if (!p || p.off) return Response.json({ error: "No such person (or they are switched off)." }, { status: 404 });
      const front = await readFront();
      return Response.json({ code: await newSetupCode(p.id), url: front.url ?? null, person: p });
    }
    if (b.action === "local") return Response.json({ error: "Who uses a machine's own screen is set on that machine." }, { status: 403 });
    return Response.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
