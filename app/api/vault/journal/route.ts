import { readJournal, changeJournal, todayStamp, vaultAvailable, DATE_RE, appendJournalEntry } from "@/lib/vault";
import { WORKSPACE_RE } from "@/lib/registry";
import { tellWhy } from "@/lib/tellWhy";
import { wasFrom } from "@/lib/noteMergeRules";
import { saveInfo, thisMachine } from "@/lib/noteSaves";

export const dynamic = "force-dynamic";

function wsParam(value: string | null | undefined): string | undefined {
  if (!value || value === "Default") return undefined;
  return WORKSPACE_RE.test(value) ? value : undefined;
}

export const GET = tellWhy(async (request: Request) => {
  if (!(await vaultAvailable())) return Response.json({ error: "vault not reachable" }, { status: 503 });
  const url = new URL(request.url);
  const date = url.searchParams.get("date") ?? todayStamp();
  if (!DATE_RE.test(date)) return Response.json({ error: "bad date" }, { status: 400 });
  const ws = wsParam(url.searchParams.get("workspace"));
  const { content, dates } = await readJournal(date, ws);
  return Response.json({ date, content, dates, today: todayStamp(), on: thisMachine() });
});

/** Append a timestamped entry to today's journal (used by OS verbs). */
export const POST = tellWhy(async (request: Request) => {
  const body = (await request.json()) as { entry?: string; source?: string; workspace?: string };
  const entry = (body.entry ?? "").toString().trim();
  if (!entry) return Response.json({ error: "entry required" }, { status: 400 });
  if (entry.length > 5000) return Response.json({ error: "too large" }, { status: 413 });
  if (!(await vaultAvailable())) return Response.json({ error: "vault not reachable" }, { status: 503 });

  await appendJournalEntry(entry, (body.source ?? "agent").toString().slice(0, 30), wsParam(body.workspace));
  return Response.json({ ok: true });
});

/**
 * Save a whole day: { content, was? | wasCut?, id?, tried?, from?, date?, workspace? }. `was` = the text it was made from: what others wrote
 * meanwhile stays (rule 319); `wasCut` = the same, as { head, tail, text } of what differs from `content`; `id` = this save's number,
 * `tried` = the numbers no answer came to; `from` = the machine that text came from.
 */
export const PUT = tellWhy(async (request: Request) => {
  const body = (await request.json()) as { date?: string; content?: string; was?: string; wasCut?: unknown; id?: string; tried?: unknown; from?: string; workspace?: string };
  const date = body.date ?? todayStamp();
  const content = (body.content ?? "").toString();
  if (!DATE_RE.test(date)) return Response.json({ error: "bad date" }, { status: 400 });
  if (content.length > 1_000_000) return Response.json({ error: "too large" }, { status: 413 });
  if (!(await vaultAvailable())) return Response.json({ error: "vault not reachable" }, { status: 503 });

  const was = typeof body.was === "string" ? body.was : wasFrom(body.wasCut, content);
  // without it the whole note would be replaced
  if (was === undefined && body.wasCut !== undefined) return Response.json({ error: "bad wasCut" }, { status: 400 });
  return Response.json({ ok: true, content: await changeJournal(date, content, was, wsParam(body.workspace), saveInfo(body)), on: thisMachine() });
});
/** The same, as the pages ask for it since rule 319: a machine from before it answers 405, instead of writing over the note. */
export const PATCH = PUT;
