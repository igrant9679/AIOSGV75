/**
 * Rule 127: a build left damaged by an update that didn't finish is noticed, said, and repaired by the machine itself.
 *
 * An update builds in place (rule 90). When its script dies mid-build (a 6 GB machine out of memory) or the build and
 * the rollback both fail, the old server keeps running over a half-replaced build folder: it still beats and answers
 * what it had loaded, and every request that needs code it hadn't loaded fails. Sabine-1 sat like that for eight
 * hours on 2026-12-09, every request to it answering "in the middle of updating", while the fix was on GitHub.
 *
 * The scheduler instance (rule 1) checks every minute; data/build-repair.json keeps when the damage was first seen and
 * which GitHub commit a repair last tried (`repairStep`, lib/versionRules.ts, pure, tested). After 10 minutes the
 * machine starts an ordinary update of itself (the same job a press of Update makes, so the update rules all apply);
 * two tries per GitHub commit, six hours apart, then it waits for a newer commit, because a build that fails on a
 * commit fails again. The summary carries `buildDamaged` so Fleet → Versions says so on every machine.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildDamaged, repairStep, type BuildRepair } from "./versionRules";
import { renameOver } from "./safeWrite";

const FILE = path.join(process.cwd(), "data", "build-repair.json");

export function readRepair(): BuildRepair | null {
  try {
    const r = JSON.parse(fs.readFileSync(FILE, "utf8")) as BuildRepair;
    return typeof r?.since === "number" ? r : null;
  } catch {
    return null;
  }
}

async function writeRepair(r: BuildRepair | null): Promise<void> {
  if (!r) return void (await fsp.rm(FILE, { force: true }).catch(() => {}));
  await fsp.mkdir(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(r, null, 2), "utf8");
  await renameOver(tmp, FILE);
}

/** What this machine's summary says (read fresh: the scheduler instance writes it, rule 1). */
export function damageForSummary(): { since: number; note?: string } | undefined {
  const r = readRepair();
  if (!r) return undefined;
  return { since: r.since, note: r.commit ? `repair tried on ${r.commit.slice(0, 7)} (${r.tries ?? 1}×)` : undefined };
}

let lastTick = 0;
let note = "";
/** Every minute, scheduler instance only. */
export async function buildRepairTick(): Promise<void> {
  if (Date.now() - lastTick < 60_000) return;
  lastTick = Date.now();
  const [{ buildInfo, diskBuild, readUpdateStatus, originInfo, scriptAlive }, { listJobs, startJob }, { readShareSettings }] = await Promise.all([
    import("./selfUpdate"),
    import("./sessionActions"),
    import("./sessionShare"),
  ]);
  const now = Date.now();
  const status = readUpdateStatus();
  const damaged = buildDamaged({ serving: buildInfo()?.commit, disk: diskBuild()?.commit ?? null, status, now, alive: scriptAlive(status) });
  let r = readRepair();
  if (!damaged) {
    if (r) {
      await writeRepair(null);
      console.log("[mission-control] the build on disk is whole again");
    }
    return;
  }
  if (!r) {
    r = { since: now };
    await writeRepair(r);
    console.log("[mission-control] the build on disk is incomplete and no update is at work: an update that didn't finish left it so (rule 127)");
  }
  const self = os.hostname();
  const updating = (await listJobs().catch(() => [])).some((j) => j.host === self && j.mode === "update" && ["queued", "sent", "running"].includes(j.status));
  const settings = await readShareSettings().catch(() => null);
  const origin = await originInfo().catch(() => null);
  const step = repairStep(r, { now, origin: origin?.commit, allowed: settings?.remoteUpdates !== false, updating });
  if (step.do === "leave") {
    if (step.why && step.why !== note) console.log(`[mission-control] incomplete build: ${step.why}`);
    note = step.why;
    return;
  }
  const commit = origin!.commit;
  r = { ...r, commit, tries: r.commit === commit ? (r.tries ?? 0) + 1 : 1, lastAt: now };
  await writeRepair(r);
  try {
    await startJob({ mode: "update" });
    console.log(`[mission-control] incomplete build: started a repair update to ${commit.slice(0, 7)} (try ${r.tries})`);
  } catch (e) {
    console.log(`[mission-control] incomplete build: couldn't start a repair update: ${(e as Error).message}`);
  }
}

