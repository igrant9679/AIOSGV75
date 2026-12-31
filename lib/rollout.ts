/**
 * Rule 128: the staged rollout behind Fleet → Versions → Update all (pure rules: lib/rolloutRules.ts).
 *
 * The rollout lives on the machine where Update all was pressed (data/rollout.json; on the web front, the machine
 * that answered). Its scheduler instance (rule 1) follows it every minute: the test machine's update job settled
 * "done" sends the others (`startJob` update for machines that are on, "update when back on" for the rest); a failed
 * one holds the rollout until the owner sends it on anyway or cancels it. Every update is an ordinary update job, so
 * every update rule (wait until idle, rollback, rule 124's build hand-over) still applies.
 */
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NETS_WAIT_MS, cleanUpdView, netDone, netStands, quietEnd, rolloutNote, type NetDone } from "./updateAllRules";
import { cleanUpdatesTold, noteUpdateTold, type UpdatesTold } from "./netAlertRules";
import { vaultInfo } from "./vault";
import { blocksNewRollout, planRollout, rolloutStep, type Rollout, type RolloutMachine } from "./rolloutRules";
import { mustRead, readStored, readStoredSync, readToChange, replaceFile } from "./safeWrite";
import type { NewsTold } from "./whatsNew";

const FILE = path.join(process.cwd(), "data", "rollout.json");

export function readRollout(): Rollout | null {
  try {
    const r = readStoredSync(FILE) as Rollout;
    return r?.id && r.commit ? r : null;
  } catch {
    return null;
  }
}

async function save(r: Rollout): Promise<void> {
  r.at = Date.now();
  await fsp.mkdir(path.dirname(FILE), { recursive: true });
  await replaceFile(FILE, JSON.stringify(r, null, 2));
}

async function send(m: { host: string; label: string; off?: boolean }, byLabel: string): Promise<string | undefined> {
  const [{ startJob }, { addUpdateWait }] = await Promise.all([import("./sessionActions"), import("./updateWaits")]);
  if (m.off) {
    await addUpdateWait(m.host, m.label, byLabel);
    return undefined;
  }
  return (await startJob({ mode: "update", host: m.host })).id;
}

/** Update all: start a rollout (or, with one machine or only machines that are off, just send it). */
export async function startRollout(machines: RolloutMachine[], commit: string, byLabel: string, auto = false): Promise<{ rollout?: Rollout; sent: number }> {
  const live = readRollout();
  mustRead(FILE); // before anything is sent: an update nobody follows would be left
  if (blocksNewRollout(live)) throw new Error(`${live!.test?.label ?? "A machine"} is trying ${live!.commit.slice(0, 7)} first; Update all again once it runs it.`);
  const plan = planRollout(machines);
  if (!plan) return { sent: 0 };
  // one still sending the rest: its updates carry on, and the new plan leaves those machines out (`updating`)
  if (live && live.state === "rest") {
    live.state = "done";
    live.note = `Followed by Update all of ${commit.slice(0, 7)}; the updates it sent carry on.`;
    await save(live);
  }
  if ("all" in plan) {
    const one = plan.all.length === 1 && plan.all[0].online ? plan.all[0] : null;
    if (!one) {
      for (const m of plan.all) await send({ host: m.host, label: m.label, off: !m.online }, byLabel);
      return { sent: plan.all.length };
    }
    // one machine: nothing to try it on first, but it is followed to its end so the owner hears how it went (rule 217)
    const r: Rollout = { id: `ro-${Date.now().toString(36)}`, commit, by: byLabel, ...(auto ? { auto: true } : {}), startedAt: Date.now(), state: "rest", rest: [{ host: one.host, label: one.label }], at: Date.now() };
    r.rest[0].jobId = await send(r.rest[0], byLabel);
    await save(r);
    return { rollout: r, sent: 1 };
  }
  const r: Rollout = {
    id: `ro-${Date.now().toString(36)}`,
    commit,
    by: byLabel,
    ...(auto ? { auto: true } : {}),
    startedAt: Date.now(),
    state: "testing",
    test: { host: plan.test.host, label: plan.test.label },
    rest: plan.rest.map((m) => ({ host: m.host, label: m.label, ...(m.online ? {} : { off: true }) })),
    at: Date.now(),
  };
  r.test!.jobId = await send(r.test!, byLabel);
  await save(r);
  console.log(`[mission-control] rollout of ${commit.slice(0, 7)}: ${r.test!.label} first, then ${r.rest.map((m) => m.label).join(", ")}`);
  return { rollout: r, sent: 1 };
}

async function sendRest(r: Rollout): Promise<void> {
  r.state = "rest";
  r.told = r.tells = undefined; // a held one that goes on after all ends again
  for (const m of r.rest) {
    try {
      m.jobId = await send(m, r.by);
    } catch (e) {
      // 2026-12-17: Idris-2's send failed, the rollout then counted it as finished and nothing said so. Now it is
      // named in the finished line and left as an update wait, which sends it again until it is on GitHub's commit.
      m.unsent = (e as Error).message.slice(0, 200) || "couldn't be sent";
      console.log(`[mission-control] rollout: couldn't send ${m.label} its update: ${m.unsent}`);
      const { addUpdateWait } = await import("./updateWaits");
      await addUpdateWait(m.host, m.label, r.by).catch(() => {});
    }
  }
  await save(r);
}

/** The owner's buttons on a held rollout. */
export async function continueRollout(): Promise<Rollout> {
  const r = readRollout();
  mustRead(FILE);
  if (!r || r.state !== "held") throw new Error("No rollout is held.");
  await sendRest(r);
  return r;
}
export async function cancelRollout(): Promise<void> {
  const r = readRollout();
  mustRead(FILE);
  if (!r || r.state === "done" || r.state === "cancelled") return;
  r.state = "cancelled";
  await save(r);
}

/** The rest's jobs that ended badly, by label (for the finished line). */
export async function rolloutFailures(r: Rollout, runningIt: string[] = []): Promise<string[]> {
  const { listJobs } = await import("./sessionActions");
  const jobs = await listJobs().catch(() => []);
  // a machine that runs the rollout's commit now updated, whatever its request said (it may have updated itself)
  const runs = new Set(runningIt.map((h) => h.toLowerCase()));
  return r.rest.filter((m) => !runs.has(m.host.toLowerCase())).filter((m) => m.unsent || (m.jobId && ["error", "expired"].includes(jobs.find((j) => j.id === m.jobId)?.status ?? ""))).map((m) => (m.unsent ? `${m.label} (couldn't be sent; it is sent again by itself)` : m.label));
}

// ─── rule 237: one message for every network ───

const UPDATES_TOLD = () => path.join(vaultInfo().base, "Cluster", "updates-told.json");
export const readUpdatesTold = (): Promise<UpdatesTold> => readStored(UPDATES_TOLD()).then(cleanUpdatesTold, () => ({}));

/** Will this network say something about that version itself, or has it just done so? Its other networks' messages wait. */
export async function homeComing(): Promise<(short: string) => boolean> {
  const { buildInfo } = await import("./selfUpdate");
  const mine = buildInfo()?.commit?.slice(0, 7);
  const r = readRollout();
  return (short) => mine !== short || (!!r && r.commit.startsWith(short) && r.state !== "cancelled" && (!r.told || Date.now() - r.told < 3 * 60_000));
}

/** The networks managed from here and this version: the ones that run it, and whether one is still coming. */
async function otherNetworks(short: string): Promise<{ wait: boolean; nets: NetDone[] }> {
  const none = { wait: false, nets: [] };
  try {
    const [{ readEnvConfig }, front, { envIdOfKey }] = await Promise.all([import("./environments"), import("./webFront"), import("./environmentsRules")]);
    const envs = readEnvConfig().envs.filter((e) => e.alerts !== false);
    const c = await front.readFront().catch(() => null);
    if (!envs.length || !c?.url || !c.key || c.mode === "off" || envIdOfKey(c.key)) return none;
    const up = await front.frontEnvStatus().catch(() => null);
    if (!up) return { wait: true, nets: [] }; // this machine restarted a moment ago: its line to the front isn't up yet
    const nets: NetDone[] = [];
    let wait = false;
    await Promise.all(
      envs
        .filter((e) => (up.find((x) => x.id === e.id)?.machines ?? 0) > 0)
        .map(async (e) => {
          const v = await front.envFetch(e.id, "/api/hub/updates", 45_000).then((r) => (r.status === 200 ? cleanUpdView(r.json) : null), () => null);
          const s = netStands(v, short);
          if (s === "same") nets.push(netDone(e.id, e.name, v!));
          else if (s === "updating") wait = true;
        }),
    );
    return { wait, nets };
  } catch {
    return none;
  }
}

/** Rule 217: tell the owner that the update is finished, or stuck and waiting for them. Said once. */
async function tellEnd(r: Rollout): Promise<void> {
  if (r.told) return;
  const [{ listJobs }, { readRemoteSessions }, { buildInfo }] = await Promise.all([import("./sessionActions"), import("./sessionShare"), import("./selfUpdate")]);
  const [jobs, files] = await Promise.all([listJobs().catch(() => []), readRemoteSessions().catch(() => [])]);
  // a machine that runs the rollout's commit counts as updated, whatever its request said
  const runs = files.filter((f) => f.build?.commit === r.commit).map((f) => f.host);
  if (buildInfo()?.commit === r.commit) runs.push(os.hostname());
  const failed = r.state === "done" ? await rolloutFailures(r, runs) : [];
  const done = r.rest.filter((m) => runs.includes(m.host) || (m.jobId && jobs.find((j) => j.id === m.jobId)?.status === "done")).length;
  // off when it was sent, or waiting since an earlier Update all
  const { listUpdateWaits } = await import("./updateWaits");
  const waits = (await listUpdateWaits().catch(() => [])).filter((w) => !w.jobId && !r.rest.some((m) => m.host === w.host && m.unsent)).map((w) => w.label);
  if (quietEnd(r, failed, r.auto ? await (await import("./selfUpdate")).releasedBy(r.commit) : null)) {
    r.told = Date.now();
    r.quiet = true;
    return save(r);
  }
  // rule 237: the other networks install the same release minutes apart, so a good end waits a little for them
  const others = r.state === "done" && !failed.length ? await otherNetworks(r.commit.slice(0, 7)) : { wait: false, nets: [] };
  if (others.wait && !r.tells && Date.now() - r.at < NETS_WAIT_MS) return;
  const news = r.state === "done" ? await untoldNews(r.commit, buildInfo()?.commit) : null;
  // self-healing asks again (rule 173); one whose request couldn't be sent waits on its own list and goes sooner
  const again = Boolean(failed.length) && !r.rest.some((m) => m.unsent) && (await Promise.all([import("./selfHeal"), import("./selfHealRules")]).then(([a, b]) => b.healAllowed(a.readHealSettings(), "behind"), () => false));
  const note = rolloutNote(r, { updated: done + (r.test ? 1 : 0), failed, off: [...new Set([...r.rest.filter((m) => m.off).map((m) => m.label), ...waits])], news: news?.line, nets: others.nets, again });
  if (!note) return;
  // written first, so a slow send isn't started twice; nobody reached = tried again, three times at most
  r.told = Date.now();
  r.tells = (r.tells ?? 0) + 1;
  await save(r);
  const { tellOwner } = await import("./steady");
  if ((await tellOwner(note, "update")).length) {
    await news?.told();
    if (r.state === "done" && !failed.length) await (await import("./safeWrite")).replaceFile(UPDATES_TOLD(), JSON.stringify(noteUpdateTold(await readUpdatesTold(), r.commit.slice(0, 7), others.nets.map((n) => n.id), Date.now()))).catch(() => {});
  } else if (r.tells < 3) {
    r.told = undefined;
    await save(r);
  }
}

const NEWS_TOLD = () => path.join(vaultInfo().base, "Cluster", "whats-new-told.json");
/**
 * Rule 230: what this version brought that the owner hasn't heard of yet. Only from a machine that runs it (an older
 * one doesn't know), and only in the owner's own network: a managed one gets the same release minutes apart.
 */
async function untoldNews(commit: string, running: string | undefined): Promise<{ line: string; told: () => Promise<void> } | null> {
  try {
    if (running !== commit || (await (await import("./netAlerts")).homeAskedAt()) !== null) return null;
    const { newLine, newSince, nowTold } = await import("./whatsNew");
    const last = ((await readToChange(NEWS_TOLD())) as NewsTold | undefined) ?? null; // busy: no news this time, not all of it again
    const line = newLine(newSince(last));
    if (!line) return null;
    return { line, told: async () => (await import("./safeWrite")).replaceFile(NEWS_TOLD(), JSON.stringify(nowTold(Date.now()))).catch(() => {}) };
  } catch {
    return null; // the update itself is told either way
  }
}

let lastTick = 0;
/** Every minute, scheduler instance only. */
export async function rolloutTick(): Promise<void> {
  if (Date.now() - lastTick < 60_000) return;
  lastTick = Date.now();
  const r = readRollout();
  // the machine that ran the rollout restarts last, so its phone link may not be up yet the first time
  if (r && (r.state === "done" || r.state === "held") && !r.told && Date.now() - r.at < 3_600_000) return tellEnd(r);
  if (!r || (r.state !== "testing" && r.state !== "rest")) return;
  const { listJobs } = await import("./sessionActions");
  const jobs = await listJobs().catch(() => []);
  const seen = (id?: string) => {
    const j = id ? jobs.find((x) => x.id === id) : undefined;
    return j ? { status: j.status, error: j.error } : null;
  };
  const step = rolloutStep(r, { testJob: seen(r.test?.jobId), restJobs: r.rest.map((m) => (m.off ? null : seen(m.jobId))), now: Date.now() });
  if (step.do === "send-rest") {
    console.log(`[mission-control] rollout of ${r.commit.slice(0, 7)}: ${r.test?.label} updated, sending the other ${r.rest.length}`);
    await sendRest(r);
  } else if (step.do === "hold") {
    r.state = "held";
    r.note = step.why;
    await save(r);
    console.log(`[mission-control] rollout of ${r.commit.slice(0, 7)} held: ${step.why}`);
    await tellEnd(r);
  } else if (step.do === "done") {
    r.state = "done";
    await save(r);
    await tellEnd(r);
  }
}
