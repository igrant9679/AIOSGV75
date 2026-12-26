import { addEnvironment, askCollect, askPeek, environmentsView, newEnvironmentKey, removeEnvironment, renameEnvironment, setEnvironmentAlerts, setReportEvery, writeEnvironmentsReport } from "@/lib/environments";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Environments (lib/environments.ts, rule 62): other fleets the owner manages from here, each with its own
 * machines and data, reached through the web front; their latest summaries side by side with this fleet's.
 * GET                                  → { frontUrl, everyHours, lastCollectAt, envs[] (id, name, report, row, concerns, connected), lastWritten }
 * POST { action: "add", name }         → { env, key } the key is shown ONCE: give it to that fleet's machines (Fleet → Web front)
 * POST { action: "new-key", id }       → { key } a fresh key; the old one stops working
 * POST { action: "rename", id, name } | { action: "remove", id }
 * POST { action: "collect" }           ask every environment for its summary now (done within about 20 seconds)
 * POST { action: "report" }            → { file, text } a written report across every environment, saved in the vault
 * POST { action: "peek", env, path }   → { status, json } one page of that network, read now (GET only, nothing kept)
 * POST { action: "alerts", id, on }    rule 216: whether that network's alerts reach the owner through this one (on unless switched off)
 * POST { action: "every", hours }      how often summaries are collected (1-48 hours; the master does it)
 */
export async function GET() {
  try {
    return Response.json(await environmentsView());
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
export async function POST(req: Request) {
  let b: { action?: string; name?: string; id?: string; hours?: number; env?: string; path?: string; on?: boolean };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    switch (b.action) {
      case "add":
        return Response.json(await addEnvironment(String(b.name ?? "")));
      case "new-key":
        return Response.json({ key: await newEnvironmentKey(String(b.id ?? "")) });
      case "rename":
        await renameEnvironment(String(b.id ?? ""), String(b.name ?? ""));
        return Response.json({ ok: true });
      case "remove":
        await removeEnvironment(String(b.id ?? ""));
        return Response.json({ ok: true });
      case "collect":
        await askCollect();
        return Response.json({ ok: true });
      case "report":
        return Response.json(await writeEnvironmentsReport());
      case "peek":
        // read one page of a managed network (GET only, nothing kept here), e.g. /api/cluster
        return Response.json(await askPeek(String(b.env ?? ""), String(b.path ?? "")));
      case "alerts":
        await setEnvironmentAlerts(String(b.id ?? ""), b.on !== false);
        return Response.json({ ok: true });
      case "every":
        await setReportEvery(Number(b.hours));
        return Response.json({ ok: true });
      default:
        return Response.json({ error: "unknown action" }, { status: 400 });
    }
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
