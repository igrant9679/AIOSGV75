import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { autoStep, cleanAutoSettings, cleanAutoState, LOOK_MS, releaseReady, type AutoMachine, type AutoSettings, type AutoState } from "./autoUpdateRules";
import { vaultInfo } from "./vault";

/**
 * Rule 218, the part that reads and starts (when it may: lib/autoUpdateRules.ts). The switch is the network's own
 * (Cluster/auto-update.json, written by the page on any of its machines); what was started is in
 * Cluster/auto-update-state.json, written by the master only, so a backup that takes over doesn't start it a second time.
 */
const cluster = () => path.join(vaultInfo().base, "Cluster");
const SETTINGS_FILE = () => path.join(cluster(), "auto-update.json");
const STATE_FILE = () => path.join(cluster(), "auto-update-state.json");

const g = globalThis as { __mcAutoUpdate?: { looked: number; busy: boolean } };
const mem = (g.__mcAutoUpdate ??= { looked: 0, busy: false });

const readJson = (f: string): unknown => {
  try {
    return JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {
    return null; // not there, or half-synced: off
  }
};

async function writeJson(file: string, v: unknown): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(v, null, 2), "utf8");
  for (let i = 0; ; i++) {
    try {
      return await fsp.rename(tmp, file); // OneDrive may hold the file for a moment (rule 24)
    } catch (e) {
      if (i >= 6) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw e;
      }
      await new Promise((r) => setTimeout(r, 250 * (i + 1)));
    }
  }
}

export const readAutoSettings = (): AutoSettings => cleanAutoSettings(readJson(SETTINGS_FILE()));
export const readAutoState = (): AutoState | null => cleanAutoState(readJson(STATE_FILE()));

export async function setAutoUpdate(on: boolean, by: string): Promise<AutoSettings> {
  const s = cleanAutoSettings({ on, at: Date.now(), by });
  await writeJson(SETTINGS_FILE(), s);
  mem.looked = 0; // a release that is waiting is looked at on the next round
  return s;
}

/** Scheduler, every minute, the master only. */
export async function autoUpdateTick(isMaster: boolean): Promise<void> {
  if (!isMaster || mem.busy) return;
  const settings = readAutoSettings();
  if (!settings.on) return;
  mem.busy = true;
  try {
    const { originInfo } = await import("./selfUpdate");
    const now = Date.now();
    const look = Math.abs(now - mem.looked) >= LOOK_MS;
    if (look) mem.looked = now;
    const origin = await originInfo(look).catch(() => null);
    const state = readAutoState();
    if (!origin || !releaseReady(settings, origin, state, now)) return;
    const [{ callLocalApi }, { isPaused }, { readRollout }] = await Promise.all([import("./talos"), import("./fleetPause"), import("./rollout")]);
    const rollout = readRollout();
    if (autoStep(origin, [], rollout, isPaused()).do === "wait") return; // no need to ask every machine
    const v = (await callLocalApi("GET", "/api/hub/updates")) as { machines?: (AutoMachine & { self?: boolean })[] };
    const machines = Array.isArray(v?.machines) ? v.machines : [];
    const step = autoStep(origin, machines, rollout, isPaused());
    if (step.do === "wait") return;
    const by = machines.find((m) => m.self)?.label ?? "the master";
    // written before it starts: this machine may be restarted by it, and another may be master by then
    const claim: AutoState = { commit: origin.commit, at: now, by, ...(step.do === "leave" ? { left: step.why } : {}) };
    await writeJson(STATE_FILE(), claim);
    if (step.do === "leave") return;
    try {
      await callLocalApi("POST", "/api/hub/updates", { action: "update-all", auto: true });
      console.log(`[mission-control] release ${origin.commit.slice(0, 7)} is installed by itself (Fleet → Versions)`);
    } catch (e) {
      const tries = (state?.commit === origin.commit ? (state.tries ?? 1) : 0) + 1;
      await writeJson(STATE_FILE(), { ...claim, tries, error: (e as Error).message.slice(0, 300) });
      throw e;
    }
  } finally {
    mem.busy = false;
  }
}
