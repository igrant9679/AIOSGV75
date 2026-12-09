import fsp from "node:fs/promises";
import path from "node:path";
import { buildInfo, diskBuild, readUpdateStatus } from "@/lib/selfUpdate";

export const dynamic = "force-dynamic";

/**
 * Which build this machine's server is serving, which one is on disk, and whether an update is at work here.
 * Every open page asks this every few seconds (components/VersionWatch.tsx, rule 90), so it reads three small
 * files and nothing else. For versions across the fleet use /api/hub/updates.
 *
 * GET → { running: { commit, short, builtAt, startedAt } | null, disk: { commit, short, builtAt } | null,
 *         update: { state: running | done | failed, step, at } | null }
 * GET ?log=1 → { log }: the last 150 lines of data/update.log (colour codes removed, secrets redacted). Every update
 *         failure says "its log is data/update.log on that machine", and nothing could read it from anywhere else
 *         (2026-12-09: why Idris-2 built for itself instead of taking the build). Another machine reads it through
 *         the peer read door: POST /api/talos {op:"get", path:"/api/build?log=1", host}.
 */
export async function GET(req: Request) {
  if (new URL(req.url).searchParams.get("log") === "1") return Response.json({ log: await updateLogTail() });
  try {
    const r = buildInfo() as ({ commit: string; short: string; builtAt: number; startedAt?: number } | null);
    const d = diskBuild();
    const u = readUpdateStatus();
    const last = u?.steps?.length ? String(u.steps[u.steps.length - 1]) : "";
    return Response.json({
      running: r ? { commit: r.commit, short: r.short, builtAt: r.builtAt, startedAt: r.startedAt } : null,
      disk: d ? { commit: d.commit, short: d.short, builtAt: d.builtAt } : null,
      update: u ? { state: u.state, step: last.replace(/^\d\d:\d\d:\d\d\s+/, "").slice(0, 80), at: u.at } : null,
    });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

async function updateLogTail(): Promise<string> {
  try {
    const file = path.join(process.cwd(), "data", "update.log");
    const h = await fsp.open(file, "r");
    try {
      const { size } = await h.stat();
      const len = Math.min(size, 256 * 1024);
      const buf = Buffer.alloc(len);
      await h.read(buf, 0, len, size - len);
      const { redactSecrets } = await import("@/lib/sessionDigest");
      // eslint-disable-next-line no-control-regex
      const lines = buf.toString("utf8").replace(/\x1b\[[0-9;]*m/g, "").split(/\r?\n/).slice(-150);
      return redactSecrets(lines.join("\n"));
    } finally {
      await h.close();
    }
  } catch (e) {
    return `No update log here (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}).`;
  }
}
