import { readTasks, changeTasks, newTaskId, BOARD_STATUSES, TITLE_MAX, type BoardStatus, type BoardTask } from "@/lib/tasks";
import { vaultAvailable } from "@/lib/vault";
import { tellWhy } from "@/lib/tellWhy";

export const dynamic = "force-dynamic";

const NO_VAULT = () => Response.json({ error: "vault not available" }, { status: 503 });
// rule 388: what doesn't fit is refused and stays in the box; it used to be cut at 200 characters without a word
const TOO_LONG = (n: number) => Response.json({ error: `That is ${n.toLocaleString("en-US")} characters, and a task takes ${TITLE_MAX.toLocaleString("en-US")}. Nothing was saved.` }, { status: 413 });

export const GET = tellWhy(async () => {
  const { tasks } = await readTasks();
  return Response.json({ tasks });
});

export const POST = tellWhy(async (request: Request) => {
  if (!(await vaultAvailable())) return NO_VAULT();
  const body = (await request.json()) as { title?: string; status?: BoardStatus };
  const title = (body.title ?? "").toString().trim();
  if (!title) return Response.json({ error: "title is required" }, { status: 400 });
  if (title.length > TITLE_MAX) return TOO_LONG(title.length);
  const status = BOARD_STATUSES.includes(body.status as BoardStatus) ? (body.status as BoardStatus) : "pending";
  const task: BoardTask = { id: newTaskId(), title, status, createdAt: Date.now(), updatedAt: Date.now() };
  await changeTasks(({ tasks }) => tasks.unshift(task) > 0);
  return Response.json({ ok: true, task });
});

export const PATCH = tellWhy(async (request: Request) => {
  if (!(await vaultAvailable())) return NO_VAULT();
  const body = (await request.json()) as { id?: string; status?: BoardStatus; title?: string };
  if (!body.id) return Response.json({ error: "id required" }, { status: 400 });
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (title.length > TITLE_MAX) return TOO_LONG(title.length);
  const found = await changeTasks(({ tasks }) => {
    const task = tasks.find((t) => t.id === body.id);
    if (!task) return false;
    if (body.status && BOARD_STATUSES.includes(body.status)) task.status = body.status;
    if (title) task.title = title;
    task.updatedAt = Date.now();
    return true;
  });
  return found ? Response.json({ ok: true }) : Response.json({ error: "not found" }, { status: 404 });
});

export const DELETE = tellWhy(async (request: Request) => {
  if (!(await vaultAvailable())) return NO_VAULT();
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return Response.json({ error: "id required" }, { status: 400 });
  await changeTasks((board) => {
    const left = board.tasks.filter((t) => t.id !== id);
    const gone = left.length < board.tasks.length;
    board.tasks = left;
    return gone;
  });
  return Response.json({ ok: true });
});
