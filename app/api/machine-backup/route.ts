import os from "os";
import { CATEGORIES, type CategoryId } from "@/lib/machineBackupRules";
import { backedUpMachines, backupFolderHere, backupOffHere, fleetBackupStatus, readBackupConfig, readState, requestBackup, restoreFrom, saveBackupConfig, setBackupOffHere } from "@/lib/machineBackup";

export const dynamic = "force-dynamic";

/**
 * GET → the machine backup (rule 65): the setting (folder, hour, what is included), this machine's folder and last
 * backup (or the one running), whether it is taken off here, the other machines' last backups, the machines that
 * have a backup in the folder, and the categories.
 * POST { action: "settings", folder?, enabled?, hour?, include?: { claudeSessions, claudeSetup, skills, desktop, codex, missionControl }, maxFileMB? }
 *      for every machine (the folder must be inside the synced library)
 * POST { action: "run" }        back this machine up now
 * POST { action: "run-all", host? }    back up every machine that is on (each copies its own files); host: only that machine
 * POST { action: "off-here", off: boolean }   leave this machine out of the nightly backup (or back in)
 * POST { action: "restore", from: "<machine label>", what: ["skills","claudeSessions","claudeSetup","codex"] }
 *      copy files this machine doesn't have from that machine's backup (never over one it has; at the machine only)
 */
export async function GET() {
  try {
    const config = readBackupConfig();
    return Response.json({ config, here: backupFolderHere(config), state: readState(), offHere: backupOffHere(), others: await fleetBackupStatus(), machines: await backedUpMachines(), categories: CATEGORIES, host: os.hostname() });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    switch (b.action) {
      case "settings":
        return Response.json({ config: await saveBackupConfig({ folder: typeof b.folder === "string" ? b.folder : undefined, enabled: typeof b.enabled === "boolean" ? b.enabled : undefined, hour: typeof b.hour === "number" ? b.hour : undefined, include: b.include, maxFileMB: typeof b.maxFileMB === "number" ? b.maxFileMB : undefined }) });
      case "run":
        await requestBackup("asked here");
        return Response.json({ started: [os.hostname()] });
      case "run-all": {
        // host: only that one machine (it copies its own files), not this one
        const only = typeof b.host === "string" && b.host && b.host !== os.hostname() ? b.host : "";
        if (!only) await requestBackup("asked here");
        const started: string[] = only ? [] : [os.hostname()], failed: string[] = [];
        const { clusterStatus } = await import("@/lib/cluster");
        const { peerFetch } = await import("@/lib/peer");
        const { logRemote } = await import("@/lib/remoteLog");
        const nodes = ((await clusterStatus()).nodes as { host: string; label?: string; online?: boolean }[]).filter((n) => n.host !== os.hostname() && n.online !== false && (!only || n.host === only || n.label === only));
        if (only && !nodes.length) return Response.json({ error: `${only} isn't on or isn't in this fleet.` }, { status: 404 });
        await Promise.all(
          nodes.map(async (n) => {
            const id = `backup-${Date.now().toString(36)}-${n.host}`;
            try {
              await peerFetch(n.host, "/peer/machine-backup", { method: "POST", body: {}, timeoutMs: 20_000, force: true });
              started.push(n.label || n.host);
              await logRemote({ id, dir: "out", host: n.host, hostLabel: n.label || n.host, from: os.hostname(), kind: "backup", via: "lan", what: "Back up this machine now", outcome: "sent" }).catch(() => {});
            } catch (e) {
              failed.push(`${n.label || n.host}: ${(e as Error).message.slice(0, 120)}`);
            }
          }),
        );
        return Response.json({ started, failed });
      }
      case "off-here":
        await setBackupOffHere(b.off === true);
        return Response.json({ offHere: b.off === true });
      case "restore": {
        const from = String(b.from ?? "").trim();
        const what = (Array.isArray(b.what) ? b.what : []).filter((x): x is CategoryId => ["skills", "claudeSessions", "claudeSetup", "codex"].includes(String(x)));
        if (!from || !what.length) throw new Error("Which machine's backup, and what to restore?");
        void restoreFrom(from, what).catch(() => {});
        return Response.json({ started: true, from, what });
      }
      default:
        return Response.json({ error: "unknown action" }, { status: 400 });
    }
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
