import { bigOnes, FULL_AT, SHORT_MS, tellSession, type TestServer } from "./testServerRules";

/**
 * Rule 332: a session on Autopilot is told, once per test server, that its server holds much of a machine that is short of
 * memory. It started it and knows whether it needs it; nobody is rung for it. What it doesn't put right in three quarters
 * of an hour becomes the owner's card (memoryCard, lib/testServerRules.ts). Runs after each load sample; marks `told`.
 */
export async function tellPilots(load: { at: number; memUsed: number; commitUsed?: number; commitLimitGb?: number; memTotalGb: number; shortSince?: number }, servers: (TestServer & { folder: string })[]): Promise<void> {
  const pressure = load.commitUsed ?? load.memUsed;
  if (!load.shortSince || (pressure < FULL_AT && load.at - load.shortSince < SHORT_MS)) return;
  const due = bigOnes(servers, load.commitLimitGb ?? load.memTotalGb).filter((s) => !s.told);
  if (!due.length) return;
  const { tellPilot } = await import("./autopilot");
  for (const s of due) if (await tellPilot({ id: s.by, folder: s.folder, text: tellSession(s, pressure, load.at), note: `Told that this PC is short of memory and its test server of “${s.project}” holds ${s.gb} GB.` })) s.told = load.at;
}
