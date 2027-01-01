import os from "os";
import { backfillOutputs, backfillStatus, refileOutputs } from "@/lib/outputsBackfill";
import { checkLocalFolder, folderLook, outputsFolderHere, readOutputs, recentOutputs, saveOutputs, setOutputsEnabled, setOutputsLimits } from "@/lib/outputs";

export const dynamic = "force-dynamic";

/**
 * Project outputs (lib/outputs.ts, rule 60): one folder in the synced SharePoint library where the fleet's
 * results are copied, by whichever machine did the work.
 * GET                                   → { config, here (the folder on this machine), check, recent[] }
 * POST { action: "save", folder }       the folder as seen on THIS machine (checked, must be in the synced library)
 * POST { action: "check", folder }      → { ok, detail }
 * POST { action: "enabled", enabled }   switch copying on or off for every machine
 * POST { action: "limits", files, fileMB, totalMB }   how many files and how large one job may copy (1-500, 1-500 MB, 1-5000 MB)
 * POST { action: "clear" }
 * POST { action: "backfill", days }      the first run here: copy the documents this machine's sessions wrote (copies, never moves)
 * POST { action: "refile" }               re-sort what is in the folder by client (titles naming one client; repositories whose client is known)
 * POST { action: "backfill-all", days }  the same on every machine reachable over the home network → { started[], failed[] }
 */
export async function GET() {
  const config = readOutputs();
  const here = outputsFolderHere(config);
  return Response.json({ config, here, check: here ? await folderLook(here) : null, recent: await recentOutputs(), backfill: await backfillStatus() });
}
export async function POST(req: Request) {
  let b: { action?: string; folder?: string; enabled?: boolean; files?: number; fileMB?: number; totalMB?: number; days?: number };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    if (b.action === "check") return Response.json(await checkLocalFolder(String(b.folder ?? "")));
    if (b.action === "save") return Response.json({ config: await saveOutputs(String(b.folder ?? "")) });
    if (b.action === "limits") return Response.json({ config: await setOutputsLimits(b) });
    if (b.action === "enabled") return Response.json({ config: await setOutputsEnabled(b.enabled !== false) });
    const days = Math.min(365, Math.max(1, Math.round(Number(b.days) || 30)));
    if (b.action === "refile") {
      // the owner's repository → client choices live with Work (on the Work home)
      let repos: Record<string, string> = {};
      try {
        const { callLocalApi } = await import("@/lib/talos");
        const w = (await callLocalApi("GET", "/api/work")) as { levelup?: { repoAreas?: Record<string, string | null> } };
        repos = Object.fromEntries(Object.entries(w?.levelup?.repoAreas ?? {}).filter((e): e is [string, string] => typeof e[1] === "string" && !!e[1]));
      } catch {
        /* name rules only */
      }
      return Response.json(await refileOutputs(repos));
    }
    if (b.action === "backfill") {
      void backfillOutputs(days).catch(() => {});
      return Response.json({ started: true, days });
    }
    if (b.action === "backfill-all") {
      void backfillOutputs(days).catch(() => {});
      const started: string[] = [os.hostname()], failed: string[] = [];
      const { clusterStatus } = await import("@/lib/cluster");
      const { peerFetch } = await import("@/lib/peer");
      const { logRemote } = await import("@/lib/remoteLog");
      for (const n of (await clusterStatus()).nodes as { host: string; label?: string }[]) {
        if (n.host === os.hostname()) continue;
        try {
          await peerFetch(n.host, "/peer/outputs-backfill", { body: { days }, timeoutMs: 20_000, force: true });
          started.push(n.label ?? n.host);
          await logRemote({ id: `outfill-${Date.now().toString(36)}-${n.host}`, dir: "out", host: n.host, hostLabel: n.label ?? n.host, from: os.hostname(), kind: "work", via: "lan", what: `Copy the last ${days} days' documents to the outputs folder`, outcome: "sent" });
        } catch (e) {
          failed.push(`${n.label ?? n.host}: ${(e as Error).message.slice(0, 120)}`);
        }
      }
      return Response.json({ started, failed, days });
    }
    if (b.action === "clear") return Response.json({ config: await saveOutputs(null) });
    return Response.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
