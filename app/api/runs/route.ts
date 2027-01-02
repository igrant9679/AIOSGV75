import os from "os";
import { answerParts } from "@/lib/answerParts";
import { splitLive } from "@/lib/liveListRules";
import { commandRun, createRun, listRuns, readRun, type RunCommand } from "@/lib/runs";
import { resolveApproval } from "@/lib/approvals";
import { vaultAvailable } from "@/lib/vault";
import { workerRecord } from "@/lib/runLessons";
import { readRunPicker, saveRunPicker } from "@/lib/nousModels";
import { hermesBots } from "@/lib/hermesBots";
import { signInUsable } from "@/lib/hermesSignInRules";
import { sessionsSnapshot } from "@/lib/sessions";
import { mergeRemoteSessions } from "@/lib/sessionShare";

/** The Hermes Bots that could pick workers: this machine's and every machine's that is on, signed in (rule 161). Names only. */
async function pickerBots(): Promise<string[]> {
  const mine = (() => {
    try {
      return hermesBots();
    } catch {
      return [];
    }
  })();
  const { remote } = await mergeRemoteSessions((await sessionsSnapshot()).sessions).catch(() => ({ remote: [] as { stale: boolean; hermesBots?: typeof mine }[] }));
  const all = [...mine, ...remote.filter((m) => !m.stale).flatMap((m) => m.hermesBots ?? [])].filter((b) => b.name !== "default" && signInUsable(b.signIn));
  return [...new Set(all.map((b) => b.name))].sort();
}

export const dynamic = "force-dynamic";

/**
 * GET → every project run in the vault, newest first, which machine this is, and each worker's record over them;
 * `picker`: the network's default Bot that picks workers for new runs (unset = the usual rules), `pickerBots`: the Bots that could.
 * A page that looks again (`?have=`, rules 286 and 392) gets the runs as { order, live, rest }, and of all parts those that changed.
 */
export async function GET(req: Request) {
  if (!(await vaultAvailable())) return Response.json({ error: "vault not reachable" }, { status: 503 });
  const runs = await listRuns();
  const [picker, bots] = await Promise.all([readRunPicker().then((b) => b ?? null), pickerBots().catch(() => [] as string[])]);
  // rule 175: how each run picker's choices turned out, read from the runs' own attempt notes
  const { runPickRecords } = await import("@/lib/pickTrackRules");
  const about = { host: os.hostname(), record: workerRecord(runs), picker, pickerBots: bots, picks: runPickRecords(runs) };
  if (new URL(req.url).searchParams.get("have") === null) return Response.json({ ...about, runs });
  return answerParts(req, { ...about, ...splitLive(runs, (r) => r.status !== "done" && r.status !== "failed" && r.status !== "stopped") });
}

/**
 * POST { action: "create", brief, title?, host?, folder?, project?, planner?, picker?, allowEdit?, spread?, branch? }
 *        picker: a Hermes Bot that picks each task's worker and model ("" / null = the usual rules; left out = the network's default)
 *      { action: "set-picker", bot }              the network's default picker for new runs, kept in the vault (null or "" = none)
 *      { action: "approve" | "reject", id }      answers the plan's approval (any machine)
 *      { action: "pause" | "resume" | "stop", id }  asks the run's driver to do it
 *
 * Nothing here advances a run: that is the driver machine's tick (lib/runs.ts).
 */
export async function POST(request: Request) {
  let b: { accounts?: Record<string, string>; action?: string; id?: string; brief?: string; title?: string; host?: string; folder?: string; project?: string; planner?: string; picker?: string | null; bot?: string | null; allowEdit?: boolean; spread?: boolean; branch?: boolean };
  try {
    b = await request.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  if (!(await vaultAvailable())) return Response.json({ error: "vault not reachable" }, { status: 503 });
  try {
    switch (b.action) {
      case "create": {
        const run = await createRun({
          brief: String(b.brief ?? ""),
          title: typeof b.title === "string" ? b.title : undefined,
          host: typeof b.host === "string" && b.host ? b.host : undefined,
          folder: typeof b.folder === "string" && b.folder ? b.folder : undefined,
          project: typeof b.project === "string" ? b.project : undefined,
          planner: typeof b.planner === "string" ? b.planner : undefined,
          picker: b.picker === null ? null : typeof b.picker === "string" ? b.picker : undefined,
          allowEdit: b.allowEdit === true,
          spread: b.spread === true,
          branch: b.branch !== false,
          accounts: b.accounts && typeof b.accounts === "object" ? (b.accounts as Record<string, string>) : undefined,
        });
        return Response.json({ ok: true, run });
      }
      case "set-picker": {
        const bot = typeof b.bot === "string" && b.bot ? b.bot : null;
        return Response.json({ ok: true, picker: (await saveRunPicker(bot, os.hostname())) ?? null });
      }
      case "approve":
      case "reject": {
        const run = await readRun(String(b.id ?? ""));
        if (!run) return Response.json({ error: "That run isn't in the vault." }, { status: 404 });
        if (run.status !== "awaiting_approval" || !run.approvalId) return Response.json({ error: "This run isn't waiting for an approval." }, { status: 400 });
        const a = await resolveApproval(run.approvalId, b.action === "approve", `you (${os.hostname()})`);
        if (!a) return Response.json({ error: "The approval is no longer in the queue." }, { status: 404 });
        return Response.json({ ok: true, status: a.status });
      }
      case "pause":
      case "resume":
      case "stop": {
        await commandRun(String(b.id ?? ""), b.action as RunCommand, `you (${os.hostname()})`);
        return Response.json({ ok: true });
      }
      default:
        return Response.json({ error: "unknown action" }, { status: 400 });
    }
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
