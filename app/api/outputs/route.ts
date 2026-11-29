import { checkLocalFolder, outputsFolderHere, readOutputs, recentOutputs, saveOutputs, setOutputsEnabled } from "@/lib/outputs";

export const dynamic = "force-dynamic";

/**
 * Project outputs (lib/outputs.ts, rule 60): one folder in the synced SharePoint library where the fleet's
 * results are copied, by whichever machine did the work.
 * GET                                   → { config, here (the folder on this machine), check, recent[] }
 * POST { action: "save", folder }       the folder as seen on THIS machine (checked, must be in the synced library)
 * POST { action: "check", folder }      → { ok, detail }
 * POST { action: "enabled", enabled }   switch copying on or off for every machine
 * POST { action: "clear" }
 */
export async function GET() {
  const config = readOutputs();
  const here = outputsFolderHere(config);
  return Response.json({ config, here, check: here ? await checkLocalFolder(here) : null, recent: await recentOutputs() });
}
export async function POST(req: Request) {
  let b: { action?: string; folder?: string; enabled?: boolean };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    if (b.action === "check") return Response.json(await checkLocalFolder(String(b.folder ?? "")));
    if (b.action === "save") return Response.json({ config: await saveOutputs(String(b.folder ?? "")) });
    if (b.action === "enabled") return Response.json({ config: await setOutputsEnabled(b.enabled !== false) });
    if (b.action === "clear") return Response.json({ config: await saveOutputs(null) });
    return Response.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
