import { readMemory, changeMemory, appendMemory, vaultAvailable } from "@/lib/vault";
import { tellWhy } from "@/lib/tellWhy";
import { wasFrom } from "@/lib/noteMergeRules";
import { saveInfo, thisMachine } from "@/lib/noteSaves";

export const dynamic = "force-dynamic";

export const GET = tellWhy(async () => {
  if (!(await vaultAvailable())) return Response.json({ error: "vault not reachable" }, { status: 503 });
  return Response.json({ content: await readMemory(), on: thisMachine() });
});

/**
 * Save the whole note: { content, was? | wasCut?, id?, tried?, from? }. `was` = the text it was made from: what others wrote meanwhile stays
 * (rule 319); `wasCut`, `id`, `tried` and `from` as for the journal (PUT /api/vault/journal).
 */
export const PUT = tellWhy(async (request: Request) => {
  const body = (await request.json()) as { content?: string; was?: string; wasCut?: unknown; id?: string; tried?: unknown; from?: string };
  const content = (body.content ?? "").toString();
  if (content.length > 500_000) return Response.json({ error: "too large" }, { status: 413 });
  if (!(await vaultAvailable())) return Response.json({ error: "vault not reachable" }, { status: 503 });
  const was = typeof body.was === "string" ? body.was : wasFrom(body.wasCut, content);
  // without it the whole note would be replaced
  if (was === undefined && body.wasCut !== undefined) return Response.json({ error: "bad wasCut" }, { status: 400 });
  return Response.json({ ok: true, content: await changeMemory(content, was, saveInfo(body)), on: thisMachine() });
});
/** The same, as the pages ask for it since rule 319: a machine from before it answers 405, instead of writing over the note. */
export const PATCH = PUT;

export async function POST(request: Request) {
  const body = (await request.json()) as { entry?: string; source?: string };
  const entry = (body.entry ?? "").toString().trim();
  if (!entry) return Response.json({ error: "entry required" }, { status: 400 });
  if (entry.length > 2000) return Response.json({ error: "too large" }, { status: 413 });
  if (!(await vaultAvailable())) return Response.json({ error: "vault not reachable" }, { status: 503 });
  await appendMemory(entry, (body.source ?? "agent").toString().slice(0, 30));
  return Response.json({ ok: true });
}
