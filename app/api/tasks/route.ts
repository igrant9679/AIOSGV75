import { readTasks, writeTasks, newTaskId, BOARD_STATUSES, type BoardStatus, type BoardTask } from "@/lib/tasks";
import { vaultAvailable } from "@/lib/vault";
import { tellWhy } from "@/lib/tellWhy";

export const dynamic = "force-dynamic";

const NO_VAULT = () => Response.json({ error: "vault not available" }, { status: 503 });

export const GET = tellWhy(async () => {
  const { tasks } = await readTasks();
  return Response.json({ tasks });
});

export const POST = tellWhy(async (request: Request) => {
  if (!(await vaultAvailable())) return NO_VAULT();
  const body = (await request.json()) as { title?: string; status?: BoardStatus };
  const title = (body.title ?? "").toString().trim().slice(0, 200);
  if (!title) return Response.json({ error: "title is required" }, { status: 400 });
  const status = BOARD_STATUSES.includes(body.status as BoardStatus) ? (body.status as BoardStatus) : "pending";
  const { tasks, preamble } = await readTasks();
  const task: BoardTask = { id: newTaskId(), title, status, createdAt: Date.now(), updatedAt: Date.now() };
  tasks.unshift(task);
  await writeTasks(tasks, preamble);
  return Response.json({ ok: true, task });
});

export const PATCH = tellWhy(async (request: Request) => {
  if (!(await vaultAvailable())) return NO_VAULT();
  const body = (await request.json()) as { id?: string; status?: BoardStatus; title?: string };
  if (!body.id) return Response.json({ error: "id required" }, { status: 400 });
  const { tasks, preamble } = await readTasks();
  const task = tasks.find((t) => t.id === body.id);
  if (!task) return Response.json({ error: "not found" }, { status: 404 });
  if (body.status && BOARD_STATUSES.includes(body.status)) task.status = body.status;
  if (typeof body.title === "string" && body.title.trim()) task.title = body.title.trim().slice(0, 200);
  task.updatedAt = Date.now();
  await writeTasks(tasks, preamble);
  return Response.json({ ok: true });
});

export const DELETE = tellWhy(async (request: Request) => {
  if (!(await vaultAvailable())) return NO_VAULT();
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return Response.json({ error: "id required" }, { status: 400 });
  const { tasks, preamble } = await readTasks();
  await writeTasks(tasks.filter((t) => t.id !== id), preamble);
  return Response.json({ ok: true });
});
