import { canBackupHere, readBackupConfig, runBackup, setBackupEnabled, setupBackup } from "@/lib/vaultBackup";

export const dynamic = "force-dynamic";

/**
 * Vault backup (lib/vaultBackup.ts, rule 61): a nightly copy of the vault to a PRIVATE GitHub repository, so any
 * note can be brought back. Agentic OS/Cluster (keys, tokens) is never copied; files that look like they hold a
 * key are held back and named.
 * GET                                       → { config, canHere (this machine's GitHub CLI is signed in as the owner) }
 * POST { action: "setup", repo, hour }      create the private repository if needed (owner/name) and switch it on
 * POST { action: "run" }                    make a copy now, from this machine
 * POST { action: "enabled", enabled }       switch the nightly copy on or off
 */
export async function GET() {
  const config = readBackupConfig();
  return Response.json({ config, canHere: config ? await canBackupHere(config.repo) : null });
}
export async function POST(req: Request) {
  let b: { action?: string; repo?: string; hour?: number; enabled?: boolean };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    if (b.action === "setup") return Response.json({ config: await setupBackup(String(b.repo ?? "").trim(), Number(b.hour ?? 2)) });
    if (b.action === "run") return Response.json({ result: await runBackup() });
    if (b.action === "enabled") return Response.json({ config: await setBackupEnabled(b.enabled !== false) });
    return Response.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
