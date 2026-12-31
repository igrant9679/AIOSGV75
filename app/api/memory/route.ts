import { readMemory, changeMemory, appendMemory, vaultAvailable } from "@/lib/vault";
import { tellWhy } from "@/lib/tellWhy";
import { triedTexts } from "@/lib/noteMergeRules";

export const dynamic = "force-dynamic";

export const GET = tellWhy(async () => {
  if (!(await vaultAvailable())) return Response.json({ error: "vault not reachable" }, { status: 503 });
  return Response.json({ content: await readMemory() });
});

/** Save the whole note: { content, was?, tried? }. `was` = the text it was made from: what others wrote meanwhile stays (rule 319); `tried` = texts sent before that no answer came to. */
export const PUT = tellWhy(async (request: Request) => {
  const body = (await request.json()) as { content?: string; was?: string; tried?: unknown };
  const content = (body.content ?? "").toString();
  if (content.length > 500_000) return Response.json({ error: "too large" }, { status: 413 });
  if (!(await vaultAvailable())) return Response.json({ error: "vault not reachable" }, { status: 503 });
  return Response.json({ ok: true, content: await changeMemory(content, typeof body.was === "string" ? body.was : undefined, triedTexts(body.tried)) });
});

export async function POST(request: Request) {
  const body = (await request.json()) as { entry?: string; source?: string };
  const entry = (body.entry ?? "").toString().trim();
  if (!entry) return Response.json({ error: "entry required" }, { status: 400 });
  if (entry.length > 2000) return Response.json({ error: "too large" }, { status: 413 });
  if (!(await vaultAvailable())) return Response.json({ error: "vault not reachable" }, { status: 503 });
  await appendMemory(entry, (body.source ?? "agent").toString().slice(0, 30));
  return Response.json({ ok: true });
}
