import { addGoal, changeGoals, readGoals, vaultAvailable, type GoalTask } from "@/lib/vault";
import { WORKSPACE_RE } from "@/lib/registry";
import { tellWhy } from "@/lib/tellWhy";
import { saveInfo, thisMachine } from "@/lib/noteSaves";

export const dynamic = "force-dynamic";

function wsParam(value: string | null | undefined): string | undefined {
  if (!value || value === "Default") return undefined;
  return WORKSPACE_RE.test(value) ? value : undefined;
}

export const GET = tellWhy(async (request: Request) => {
  if (!(await vaultAvailable())) return Response.json({ error: "vault not reachable" }, { status: 503 });
  const ws = wsParam(new URL(request.url).searchParams.get("workspace"));
  return Response.json({ tasks: await readGoals(ws), on: thisMachine() });
});

/** Their words as they are: one cut short here couldn't be found in the note again. A new one is put right where it is saved. */
const clean = (tasks: unknown): GoalTask[] => (Array.isArray(tasks) ? (tasks as GoalTask[]) : []).filter((t) => t && typeof t.text === "string").map((t) => ({ text: t.text, done: Boolean(t.done) }));

/** Add one goal: { text, workspace? }. What else changes in the list just then stays. */
export const POST = tellWhy(async (request: Request) => {
  const body = (await request.json()) as { text?: string; workspace?: string };
  const text = String(body.text ?? "").trim();
  if (!text) return Response.json({ error: "text required" }, { status: 400 });
  if (!(await vaultAvailable())) return Response.json({ error: "vault not reachable" }, { status: 503 });
  return Response.json({ ok: true, tasks: await addGoal(text, wsParam(body.workspace)) });
});

/**
 * Save the whole list: { tasks, was?, id?, tried?, from?, workspace? }. `was` = the list it was made from: what others added or ticked
 * meanwhile stays (rule 319); `id`, `tried` and `from` as for the journal (PUT /api/vault/journal).
 */
export const PUT = tellWhy(async (request: Request) => {
  const body = (await request.json()) as { tasks?: GoalTask[]; was?: GoalTask[]; id?: string; tried?: unknown; from?: string; workspace?: string };
  if (!Array.isArray(body.tasks)) return Response.json({ error: "tasks required" }, { status: 400 });
  if (!(await vaultAvailable())) return Response.json({ error: "vault not reachable" }, { status: 503 });

  const tasks = await changeGoals(clean(body.tasks), Array.isArray(body.was) ? clean(body.was) : undefined, wsParam(body.workspace), saveInfo(body));
  return Response.json({ ok: true, tasks, on: thisMachine() });
});
/** The same, as the pages ask for it since rule 319: a machine from before it answers 405, instead of writing over the note. */
export const PATCH = PUT;
