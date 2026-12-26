import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { dropAlert, sharedDrops, type SharedDrop } from "./netLinkRules";

/**
 * Rule 220: Wi-Fi drops that several machines had in the same minutes. Each machine reads its own Windows log every
 * five minutes (lib/machineLoad.ts) and its heartbeat carries when its Wi-Fi was gone; laid side by side, they say
 * whether the PC or the router is at fault. Only machines on this machine's own network are compared.
 */
export async function sharedDropsNow(now = Date.now()): Promise<SharedDrop[]> {
  const [{ clusterStatus }, { networkOf }] = await Promise.all([import("./cluster"), import("./netAddrs")]);
  const nodes = (await clusterStatus()).nodes;
  const { readLoad } = await import("./machineLoad");
  const here = nodes.filter((n) => n.self || networkOf(n.lanAddrs ?? []) === "same");
  return sharedDrops(
    here.map((n) => ({ host: n.host, label: n.label || n.host, outages: (n.self ? readLoad(24 * 3_600_000) : n.load)?.link?.outages })),
    now,
  );
}

async function stateFile(): Promise<string | null> {
  const { vaultInfo } = await import("./vault");
  const dir = path.join(vaultInfo().base, "Cluster");
  return fs.existsSync(dir) ? path.join(dir, "wifi-drops.json") : null;
}

/** Scheduler, every five minutes: the announcer says it once a day at most, when it happened twice or more. */
export async function wifiWatchTick(): Promise<void> {
  const { clusterStatus } = await import("./cluster");
  const s = await clusterStatus();
  if (!s.config.enabled || s.selfSyncStalled) return;
  const { isAnnouncer } = await import("./masterWatchRules");
  if (!isAnnouncer(s.nodes, os.hostname(), s.master)) return;
  const now = Date.now();
  const shared = await sharedDropsNow(now);
  if (shared.length < 2) return;
  const file = await stateFile();
  if (!file) return;
  let toldAt: number | undefined;
  try {
    const at = Number(JSON.parse(await fsp.readFile(file, "utf8"))?.toldAt);
    if (Number.isFinite(at)) toldAt = at;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") return; // mid-sync: next time, rather than twice
  }
  const note = dropAlert(shared, toldAt, now);
  if (!note) return;
  const { mayJudgeOthers, tellOwner } = await import("./steady");
  if (!(await mayJudgeOthers())) return;
  const said = await tellOwner(note, "wifi-drops");
  if (said.length) await fsp.writeFile(file, JSON.stringify({ toldAt: now, by: os.hostname() }, null, 2)).catch(() => {});
  console.log(`[mission-control] ${note.title}: told ${said.join(", ") || "nobody: it is tried again"}`);
}
