import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { vaultInfo } from "./vault";
import { cleanSignIns, signInsFrom, type SignInMachine } from "./signInRules";

/**
 * Rule 200: machines whose Claude Code sign-in can't be used, on this network (from every machine's published Health
 * report) and on the networks this one manages (asked by the home master every 15 minutes, through the web front,
 * GET only: each network answers for itself with GET /api/hub/signins). Names, states and times only.
 */

const healthDir = () => path.join(vaultInfo().base, "Cluster", "health");
const elsewhereDir = () => path.join(vaultInfo().base, "Cluster", "environments", "signins");
const safe = (h: string) => h.replace(/[^A-Za-z0-9_-]+/g, "_");
const ELSEWHERE_EVERY_MS = 15 * 60_000;
/** A list from another network older than this is not shown (its machines may have been signed in since). */
const ELSEWHERE_MAX_AGE_MS = 2 * 3600e3;

/** This network's machines with a Claude sign-in problem. */
export async function signInsHere(): Promise<{ at: number; machines: SignInMachine[] }> {
  const now = Date.now();
  const { clusterStatus } = await import("./cluster");
  const c = await clusterStatus().catch(() => null);
  const me = os.hostname();
  const nodes = c?.config.enabled ? c.nodes.map((n) => ({ host: n.host, label: n.label || n.host, online: n.self ? true : n.online })) : [{ host: me, label: c?.config.label || me, online: true }];
  const reports: Record<string, { checkedAt?: number; checks?: { id?: string; level?: string; detail?: string }[] }> = {};
  for (const n of nodes) {
    try {
      reports[n.host] = JSON.parse(await fsp.readFile(path.join(healthDir(), `${safe(n.host)}.json`), "utf8"));
    } catch {
      /* that machine hasn't published (or no vault) */
    }
  }
  // this machine's own newest report, not the vault's copy of it (which may still be syncing)
  try {
    const { readHealthFile } = await import("./health");
    const own = (await readHealthFile()).report;
    if (own && own.host === me && (!reports[me]?.checkedAt || own.checkedAt >= (reports[me]?.checkedAt ?? 0))) reports[me] = own;
  } catch {
    /* not checked yet */
  }
  return { at: now, machines: signInsFrom(nodes, reports, now) };
}

/** The networks this one manages, each with its last list (only lists fresh enough to act on). */
export function signInsElsewhere(): { id: string; name: string; at: number; machines: SignInMachine[] }[] {
  let envs: { id: string; name: string }[] = [];
  try {
    envs = JSON.parse(fs.readFileSync(path.join(vaultInfo().base, "Cluster", "environments.json"), "utf8"))?.envs ?? [];
  } catch {
    return [];
  }
  const now = Date.now();
  const out: { id: string; name: string; at: number; machines: SignInMachine[] }[] = [];
  for (const e of envs) {
    if (!e || typeof e.id !== "string" || !/^[\w-]{1,40}$/.test(e.id)) continue;
    try {
      const j = JSON.parse(fs.readFileSync(path.join(elsewhereDir(), `${e.id}.json`), "utf8")) as { at?: number; machines?: unknown };
      if (typeof j.at !== "number" || now - j.at > ELSEWHERE_MAX_AGE_MS) continue;
      const machines = cleanSignIns(j, now);
      if (machines.length) out.push({ id: e.id, name: String(e.name ?? e.id).slice(0, 60), at: j.at, machines });
    } catch {
      /* not asked yet */
    }
  }
  return out;
}

let lastAsked = 0;
let asking = false;
/**
 * Scheduler (environmentsTick, every 20 s): on the home master, every 15 minutes, ask each managed network for its
 * list and keep it in this vault. A network on an older version answers 404 and is skipped quietly.
 */
export async function signInsTick(isMaster: boolean): Promise<void> {
  if (!isMaster || asking || Date.now() - lastAsked < ELSEWHERE_EVERY_MS) return;
  const { readEnvConfig } = await import("./environments");
  const envs = readEnvConfig().envs;
  if (!envs.length) return;
  asking = true;
  lastAsked = Date.now();
  try {
    const { envFetch } = await import("./webFront");
    await fsp.mkdir(elsewhereDir(), { recursive: true });
    for (const e of envs) {
      try {
        const r = await envFetch(e.id, "/api/hub/signins", 60_000);
        if (r.status !== 200) continue; // older version, or the network's own switch says no
        const machines = cleanSignIns(r.json, Date.now());
        const file = path.join(elsewhereDir(), `${e.id}.json`);
        await fsp.writeFile(`${file}.tmp`, JSON.stringify({ at: Date.now(), machines }));
        await fsp.rename(`${file}.tmp`, file).catch(async () => fsp.writeFile(file, JSON.stringify({ at: Date.now(), machines })));
      } catch {
        /* not connected right now: the last list ages out by itself */
      }
    }
  } finally {
    asking = false;
  }
}
