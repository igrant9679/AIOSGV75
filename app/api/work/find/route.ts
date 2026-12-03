import { callLocalApi } from "@/lib/talos";
import { findTasks, type FindableTask } from "@/lib/workFindRules";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET ?q=<words from the task's title> → { tasks[] } Work tasks and LevelUp hand-offs that match, of EVERY status
 * (done, dismissed and archived included, which the fleet snapshot leaves out): status, approval, who it was
 * assigned to, its history, whether it ran, its result text, the session that did it (sessionKey), and `where`, a
 * plain-words line saying where the owner finds its output (or that it never ran). Use it for any question about a
 * particular task or hand-off: "where is the output of the task titled X", "did X run", "what did X produce".
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q") ?? "";
  if (!q.trim()) return Response.json({ error: "Give some words from the task's title: ?q=…" }, { status: 400 });
  try {
    // /api/work answers from the Work home wherever it lives
    const [work, arch] = await Promise.all([
      callLocalApi("GET", "/api/work") as Promise<{ tasks?: FindableTask[]; home?: { label?: string } }>,
      (callLocalApi("POST", "/api/work", { action: "list-archived" }) as Promise<{ archived?: FindableTask[] }>).catch(() => ({ archived: [] })),
    ]);
    const all = [...(work.tasks ?? []), ...(arch.archived ?? []).map((t) => ({ ...t, archived: true }))];
    return Response.json({ q, workHome: work.home?.label, searched: all.length, tasks: findTasks(all, q) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
