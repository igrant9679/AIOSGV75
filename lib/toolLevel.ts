import fs from "fs";
import os from "os";
import path from "path";
import { SIGNIN_CONTROLS } from "./controlRules";
import type { FlowJob } from "./flowRules";
import { vaultInfo } from "./vault";
import { autoLevelDue, behindBy, cleanLevelSettings, LEVEL_CONTROLS, LEVEL_TOOLS, levelBlocks, levelNote, levelStep, planLevel, toolLine, type LevelMachine, type LevelRun, type LevelSettings, type LevelTool } from "./toolLevelRules";
import { readStoredSync } from "./safeWrite";

/**
 * Rule 236, the part that reads and sends (what goes where, and when: lib/toolLevelRules.ts). The run is one vault file,
 * so every machine's page shows it; only the machine it was started on (`host`) writes it, from its scheduler. Every
 * update is an ordinary setup job (rule 204): the target's own settings, checks and log apply.
 */
const cluster = () => path.join(vaultInfo().base, "Cluster");
const RUN_FILE = () => path.join(cluster(), "tool-level-run.json");
const SETTINGS_FILE = () => path.join(cluster(), "tool-level.json");
const readJson = (f: string): unknown => {
  try {
    return readStoredSync(f);
  } catch {
    return null; // not there, or half-synced
  }
};
const write = async (f: string, v: unknown) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  await (await import("./safeWrite")).replaceFile(f, JSON.stringify(v, null, 2));
};

export const readLevelRun = (): LevelRun | null => {
  const r = readJson(RUN_FILE()) as LevelRun | null;
  return r?.id && Array.isArray(r.tools) && typeof r.startedAt === "number" ? r : null;
};
export const readLevelSettings = (): LevelSettings => cleanLevelSettings(readJson(SETTINGS_FILE()));
export async function setLevelAuto(on: boolean, by: string): Promise<LevelSettings> {
  const s = cleanLevelSettings({ auto: on, at: Date.now(), by });
  await write(SETTINGS_FILE(), s);
  return s;
}

/** Every machine with its versions, and (for sending) how many sessions run in each tool there now. */
async function machines(withBusy: boolean): Promise<LevelMachine[]> {
  const [{ controlMachines }, { blockedTools }, { isMaster }, { readDoorHost }] = await Promise.all([
    import("./controls"),
    import("./machineSetup"),
    import("./cluster").then(async (c) => ({ isMaster: ((await c.clusterStatus().catch(() => null)) as { master?: string | null } | null)?.master?.toLowerCase() })),
    import("./frontDoor").then(async (f) => ({ readDoorHost: (await f.frontDoor().catch(() => null))?.host?.toLowerCase() })),
  ]);
  const blocked = blockedTools();
  const list = await controlMachines();
  const { peerFetch } = await import("./peer");
  const { localFlowJobs } = await import("./flowData");
  return Promise.all(
    list.map(async (m): Promise<LevelMachine> => {
      const host = m.host.toLowerCase();
      const jobs: FlowJob[] | null = !withBusy || !m.online ? null : m.self ? await localFlowJobs().catch(() => null) : await peerFetch<{ jobs?: FlowJob[] }>(m.host, "/peer/flow", { timeoutMs: 6000 }).then((r) => r.jobs ?? null, () => null);
      const busy = jobs && Object.fromEntries(LEVEL_TOOLS.map((t) => [t, jobs.filter((j) => j.host === m.host && j.status === "running" && j.tool === t && (j.mode === "new" || j.mode === "reply")).length]));
      return {
        host: m.host,
        label: m.label,
        online: m.online,
        can: m.can,
        ...(m.why ? { why: m.why } : {}),
        ...((m.controls ?? 0) >= LEVEL_CONTROLS ? { proves: true } : {}),
        ...(host === isMaster || host === readDoorHost ? { last: true } : {}),
        versions: m.clis,
        ...(blocked.get(host)?.length ? { blocked: blocked.get(host) } : {}),
        ...(busy ? { busy } : {}),
      };
    }),
  );
}

const bad = (m: string) => Object.assign(new Error(m), { status: 400 });

/** The press (or the night's own start). Says what it does. */
export async function startLevel(auto = false): Promise<string> {
  const { readConfig } = await import("./cluster");
  const list = await machines(false);
  const last = readLevelRun();
  const driver = last && (last.host === os.hostname() || list.some((m) => m.host === last.host && m.online));
  if (levelBlocks(last, !!driver, Date.now())) throw bad("It is under way already: the lines below say where it stands.");
  const run = planLevel(list, { host: os.hostname(), label: (await readConfig().catch(() => null))?.label || os.hostname(), auto }, Date.now(), last);
  if (!run) {
    const behind = behindBy(list);
    if (!behind.length) return "Nothing to do: every machine has the same version of Claude Code, Codex and Hermes.";
    const who = [...new Set(behind.flatMap((b) => b.behind.map((m) => (m.online ? `${m.label} (${m.why ?? "can't be changed from here"})` : `${m.label} (off)`))))];
    return `Nothing was sent. Behind, but not to be reached now: ${who.join(", ")}.`;
  }
  await write(RUN_FILE(), run);
  void levelTick(true).catch(() => {});
  return "Started. One machine tries each tool first; the others follow once it works there.";
}
export async function stopLevel(): Promise<string> {
  const run = readLevelRun();
  if (run?.state !== "running") return "Nothing is under way.";
  await write(RUN_FILE(), { ...run, state: "cancelled", at: Date.now() });
  return "Stopped: no other machine is sent an update. One that is updating now finishes it.";
}

/** For the page: where it stands, in words. */
export function levelView(now = Date.now()) {
  const run = readLevelRun();
  const recent = run && (run.state === "running" || now - run.at < 24 * 3_600_000) ? run : null;
  return {
    auto: readLevelSettings().auto,
    run: recent ? { state: recent.state, by: recent.by, auto: !!recent.auto, startedAt: recent.startedAt, at: recent.at, lines: recent.tools.map((t) => ({ tool: t.tool, held: t.state === "held", text: toolLine(t, recent.state === "cancelled") })) } : null,
  };
}

async function send(tool: LevelTool, host: string, proves: boolean): Promise<{ id?: string; error?: string }> {
  const { startJob } = await import("./sessionActions");
  // a machine from before rule 236 knows "claude" and "codex" only, and Hermes under its own action
  const setup = proves ? { setupAction: "cli-update" as const, setupTarget: `${tool}/level` } : tool === "hermes" ? { setupAction: "hermes-update" as const, setupTarget: "hermes" } : { setupAction: "cli-update" as const, setupTarget: tool };
  try {
    return { id: (await startJob({ mode: "setup", host, ...setup })).id };
  } catch (e) {
    return { error: (e as Error).message.slice(0, 300) };
  }
}

const g = globalThis as { __mcToolLevel?: { busy: boolean; at: number } };
const mem = (g.__mcToolLevel ??= { busy: false, at: 0 });

/** Every 20 seconds while a run started here is under way; the scheduler's instance, or the press itself. */
export async function levelTick(now = false): Promise<void> {
  if (mem.busy) return;
  const was = readLevelRun();
  if (!was || was.host !== os.hostname()) return;
  if (was.state === "done" && !was.told && Date.now() - was.at < 12 * 3_600_000) return tell(was);
  if (was.state !== "running" || (!now && Date.now() - mem.at < 20_000)) return;
  mem.busy = true;
  mem.at = Date.now();
  try {
    const { listJobs } = await import("./sessionActions");
    const [list, jobs] = await Promise.all([machines(true), listJobs()]);
    const { run, send: out } = levelStep(was, list, (id) => jobs.find((j) => j.id === id) ?? null, Date.now());
    if (JSON.stringify(run) === JSON.stringify(was)) return;
    // written before anything is sent: a restart in between loses a request (said after 10 minutes), never sends it twice
    if (readLevelRun()?.state !== "running") return; // stopped meanwhile
    run.at = Date.now();
    await write(RUN_FILE(), run);
    for (const s of out) {
      const r = await send(s.tool, s.host, !!list.find((m) => m.host === s.host)?.proves);
      const i = run.tools.find((t) => t.tool === s.tool)!.items.find((x) => x.host === s.host)!;
      if (r.id) i.jobId = r.id;
      else Object.assign(i, { state: "failed", note: r.error });
    }
    if (out.length) {
      if (readLevelRun()?.state === "cancelled") run.state = "cancelled";
      await write(RUN_FILE(), run);
    }
    console.log(`[mission-control] AI tools: ${run.tools.map((t) => toolLine(t)).join(" ")}`);
  } finally {
    mem.busy = false;
  }
}

/** One message when it is over; one that ran at night waits for the morning. */
async function tell(run: LevelRun): Promise<void> {
  if (run.auto && new Date().getHours() < 8) return;
  const note = levelNote(run);
  const tells = (run.tells ?? 0) + 1;
  await write(RUN_FILE(), { ...run, told: Date.now(), tells });
  if (!note) return;
  const { tellOwner } = await import("./steady");
  if (!(await tellOwner(note, "tools", { url: "/settings?part=sessions#models-settings" })).length && tells < 3) await write(RUN_FILE(), { ...run, tells });
}

/** Every minute on the master: the night's own start, when the owner switched it on. */
export async function autoLevelTick(isMaster: boolean): Promise<void> {
  if (!isMaster || !autoLevelDue(readLevelSettings(), readLevelRun(), new Date())) return;
  if ((await import("./fleetPause")).isPaused()) return;
  if (mem.at && Date.now() - mem.at < 30 * 60_000) return;
  mem.at = Date.now();
  await startLevel(true).catch(() => {});
}
