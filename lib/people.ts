import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { vaultAvailable, vaultInfo } from "./vault";
import { OWNER, PERSON_ID_RE, cleanPerson, personId, type Actor, type Person, type Role } from "./peopleRules";

export { mayChangeCode, roleAllows, OWNER } from "./peopleRules";
export type { Actor, Person, Role } from "./peopleRules";

/**
 * People (rule 84): the owner's assistants, by name and role. The list is one vault file
 * (Agentic OS/Cluster/people.json), so every machine agrees; it holds names and roles only.
 *
 * Who is asking? Through the web front, the person whose passkey signed in: the front sends their id with each
 * request (header x-mc-person, set by lib/webFront.ts from the front's signed session, and only believed on a
 * request that came through the front). At a machine itself, the person that machine is set to
 * (data/person.json, "Who uses this machine"; the owner unless changed there). A person who is unknown or
 * switched off is treated as a viewer.
 */
const file = () => path.join(vaultInfo().base, "Cluster", "people.json");
const LOCAL_FILE = path.join(process.cwd(), "data", "person.json");

export function readPeople(): Person[] {
  try {
    const j = JSON.parse(fs.readFileSync(file(), "utf8")) as { people?: unknown[] };
    return (Array.isArray(j.people) ? j.people : []).map(cleanPerson).filter((p): p is Person => Boolean(p)).slice(0, 200);
  } catch {
    return [];
  }
}

async function writePeople(people: Person[]): Promise<void> {
  if (!(await vaultAvailable())) throw new Error("The vault isn't available on this machine.");
  const f = file();
  await fsp.mkdir(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify({ v: 1, people }, null, 1), "utf8");
  for (let i = 0; ; i++) {
    try {
      await fsp.rename(tmp, f);
      return;
    } catch (e) {
      // OneDrive may hold the file for a moment (rule 24)
      if (i >= 6) throw e;
      await new Promise((r) => setTimeout(r, 150 * (i + 1)));
    }
  }
}

export async function addPerson(name: string, role: Role): Promise<Person> {
  const clean = String(name ?? "").replace(/[\r\n<>]/g, " ").trim().slice(0, 60);
  if (clean.length < 2) throw new Error("Give the person a name.");
  const people = readPeople();
  let id = personId(clean);
  if (!PERSON_ID_RE.test(id)) throw new Error("That name needs at least two letters or digits.");
  for (let n = 2; id === "owner" || people.some((p) => p.id === id); n++) id = `${personId(clean).slice(0, 27)}-${n}`;
  const p: Person = { id, name: clean, role: role === "viewer" ? "viewer" : role === "owner" ? "owner" : "member", createdAt: Date.now() };
  await writePeople([...people, p]);
  return p;
}

export async function updatePerson(id: string, patch: { name?: string; role?: Role; off?: boolean }): Promise<Person> {
  const people = readPeople();
  const p = people.find((x) => x.id === id);
  if (!p) throw new Error("No such person.");
  const next = cleanPerson({ ...p, ...(typeof patch.name === "string" ? { name: patch.name } : {}), ...(patch.role ? { role: patch.role } : {}), off: patch.off === undefined ? p.off : patch.off });
  if (!next) throw new Error("That name can't be used.");
  await writePeople(people.map((x) => (x.id === id ? next : x)));
  return next;
}

export async function removePerson(id: string): Promise<void> {
  const people = readPeople();
  if (!people.some((p) => p.id === id)) throw new Error("No such person.");
  await writePeople(people.filter((p) => p.id !== id));
}

/** The person this machine's own screen is used by ("owner" unless set here). */
export function localPersonId(): string {
  try {
    const j = JSON.parse(fs.readFileSync(LOCAL_FILE, "utf8")) as { id?: string };
    return typeof j.id === "string" && (j.id === "owner" || PERSON_ID_RE.test(j.id)) ? j.id : "owner";
  } catch {
    return "owner";
  }
}
export async function setLocalPerson(id: string): Promise<string> {
  if (id !== "owner" && !readPeople().some((p) => p.id === id && !p.off)) throw new Error("No such person.");
  await fsp.mkdir(path.dirname(LOCAL_FILE), { recursive: true });
  await fsp.writeFile(LOCAL_FILE, JSON.stringify({ id }));
  return id;
}

function actorById(id: string): Actor {
  if (id === "owner") return OWNER;
  const p = readPeople().find((x) => x.id === id);
  if (!p) return { id: "unknown", name: "Someone not on the People list", role: "viewer" };
  if (p.off) return { id: p.id, name: p.name, role: "viewer" };
  return { id: p.id, name: p.name, role: p.role };
}

/** Who is making this request. */
export async function actorOf(req: Request): Promise<Actor> {
  const viaFront = req.headers.get("x-mc-web-front") === "1";
  const named = req.headers.get("x-mc-person");
  if (viaFront && named && (named === "owner" || PERSON_ID_RE.test(named))) return actorById(named);
  if (viaFront) return OWNER; // an older front names nobody: everyone who could sign in there was the owner
  return actorById(localPersonId());
}
