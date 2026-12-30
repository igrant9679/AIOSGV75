import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { vaultInfo } from "./vault";
import { CLAUDE_SIGNIN_CONTROLS, CODEX_SIGNIN_CONTROLS } from "./controlRules";
import { signedInSince } from "./claudeSignInRules";
import { CODEX_SIGNED_IN_RE, cleanCodexMachines, codexLoginOf, codexProblems, type CodexLogin, type CodexMachine } from "./codexSignInRules";
import { SETTLED, cleanSignIns, loginOf, signInsFrom, type ClaudeLogin, type SignInMachine } from "./signInRules";

/**
 * Rule 200: machines whose Claude Code sign-in can't be used, on this network (from every machine's published Health
 * report) and on the networks this one manages (asked by the home master every 15 minutes, through the web front,
 * GET only: each network answers for itself with GET /api/hub/signins). Names, states and times only.
 * Rule 256: also which of them can be signed in from Daedalus (`button`), and every machine's Claude sign-in for Settings.
 * Rule 267: the same for Codex, as a list of its own (`codex`): an older version reads `machines` as Claude's.
 */

const healthDir = () => path.join(vaultInfo().base, "Cluster", "health");
const elsewhereDir = () => path.join(vaultInfo().base, "Cluster", "environments", "signins");
const safe = (h: string) => h.replace(/[^A-Za-z0-9_-]+/g, "_");
const ELSEWHERE_EVERY_MS = 15 * 60_000;
/** …and this often while one of its machines is on the list, so the card goes soon after the owner signed it in. */
const ELSEWHERE_SOON_MS = 3 * 60_000;
/** A list from another network older than this is not shown (its machines may have been signed in since). */
const ELSEWHERE_MAX_AGE_MS = 2 * 3600e3;

/** Every machine of this network with its newest Health report, and whether Claude can be signed in there from here. */
async function reportsHere() {
  const { clusterStatus } = await import("./cluster");
  const [c, remote] = await Promise.all([
    clusterStatus().catch(() => null),
    import("./sessionShare").then((m) => m.mergeRemoteSessions([])).then((r) => r.remote).catch(() => []),
  ]);
  const me = os.hostname();
  // the same three things a sign-in started from here asks for: it knows how, and lets this network change its setup
  const button = (host: string, from = CLAUDE_SIGNIN_CONTROLS) => host === me || remote.some((m) => m.host === host && (m.controls ?? 0) >= from && m.acceptsReplies === "edit");
  const nodes = c?.config.enabled ? c.nodes.map((n) => ({ host: n.host, label: n.label || n.host, online: n.self ? true : n.online, button: button(n.host), codexButton: button(n.host, CODEX_SIGNIN_CONTROLS) })) : [{ host: me, label: c?.config.label || me, online: true, button: true, codexButton: true }];
  const reports: Record<string, { checkedAt?: number; checks?: { id?: string; level?: string; detail?: string; cli?: string; codex?: unknown }[] }> = {};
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
  // signed in from here since that report was made: it says otherwise until the machine's next one arrives
  const jobs = await import("./sessionActions").then((m) => m.listJobs()).catch(() => []);
  const codex: typeof reports = {};
  for (const n of nodes) {
    codex[n.host] = reports[n.host];
    const at = reports[n.host] && signedInSince(jobs, n.host, reports[n.host].checkedAt ?? 0, "codex-signin", CODEX_SIGNED_IN_RE);
    if (at) codex[n.host] = { checkedAt: at, checks: [{ id: "codex-login", level: "ok", detail: SETTLED, codex: { state: "ok", tried: at } }] };
  }
  for (const n of nodes) {
    const r = reports[n.host];
    const at = r && signedInSince(jobs, n.host, r.checkedAt ?? 0);
    if (!at) continue;
    const cli = r.checks?.find((c) => c.id === "claude-login")?.cli; // its Claude Code is still the one that report named
    reports[n.host] = { checkedAt: at, checks: [{ id: "claude-login", level: "ok", detail: SETTLED, ...(cli ? { cli } : {}) }] };
  }
  return { nodes, reports, codex };
}

/** This network's machines with a Claude sign-in problem, and those with a Codex one. */
export async function signInsHere(): Promise<{ at: number; machines: SignInMachine[]; codex: CodexMachine[] }> {
  const now = Date.now();
  const { nodes, reports, codex } = await reportsHere();
  return { at: now, machines: signInsFrom(nodes, reports, now), codex: codexProblems(nodes.map((n) => ({ ...n, button: n.codexButton })), codex, now) };
}

/** Rules 256 and 267: every machine's Claude and Codex sign-in, as its own Health last said it (lower-case host → state). */
export async function toolLogins(): Promise<Map<string, { claude: ClaudeLogin; codex: CodexLogin }>> {
  const { nodes, reports, codex } = await reportsHere();
  return new Map(nodes.map((n) => [n.host.toLowerCase(), { claude: loginOf(reports[n.host]), codex: codexLoginOf(codex[n.host]) }]));
}

/** The networks this one manages, each with its last list (only lists fresh enough to act on). */
export function signInsElsewhere(): { id: string; name: string; at: number; machines: SignInMachine[]; codex: CodexMachine[] }[] {
  let envs: { id: string; name: string }[] = [];
  try {
    envs = JSON.parse(fs.readFileSync(path.join(vaultInfo().base, "Cluster", "environments.json"), "utf8"))?.envs ?? [];
  } catch {
    return [];
  }
  const now = Date.now();
  const out: { id: string; name: string; at: number; machines: SignInMachine[]; codex: CodexMachine[] }[] = [];
  for (const e of envs) {
    if (!e || typeof e.id !== "string" || !/^[\w-]{1,40}$/.test(e.id)) continue;
    try {
      const j = JSON.parse(fs.readFileSync(path.join(elsewhereDir(), `${e.id}.json`), "utf8")) as { at?: number; machines?: unknown; codex?: unknown };
      if (typeof j.at !== "number" || now - j.at > ELSEWHERE_MAX_AGE_MS) continue;
      const machines = cleanSignIns(j, now);
      const codex = cleanCodexMachines(j.codex, now);
      if (machines.length || codex.length) out.push({ id: e.id, name: String(e.name ?? e.id).slice(0, 60), at: j.at, machines, codex });
    } catch {
      /* not asked yet */
    }
  }
  return out;
}

let lastAsked = 0;
let asking = false;
/**
 * Scheduler (environmentsTick, every 20 s): on the home master, every 15 minutes (every 3 while a machine of one is on
 * the list), ask each managed network for its
 * list and keep it in this vault. A network on an older version answers 404 and is skipped quietly.
 */
export async function signInsTick(isMaster: boolean): Promise<void> {
  if (!isMaster || asking || Date.now() - lastAsked < ELSEWHERE_SOON_MS) return;
  // "ends soon" is days away: only one that can't be used now is worth asking about this often
  if (Date.now() - lastAsked < ELSEWHERE_EVERY_MS && !signInsElsewhere().some((n) => n.codex.length || n.machines.some((m) => m.problem !== "soon"))) return;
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
        const at = Date.now();
        const list = JSON.stringify({ at, machines: cleanSignIns(r.json, at), codex: cleanCodexMachines((r.json as { codex?: unknown } | null)?.codex, at) });
        const file = path.join(elsewhereDir(), `${e.id}.json`);
        await fsp.writeFile(`${file}.tmp`, list);
        await fsp.rename(`${file}.tmp`, file).catch(async () => fsp.writeFile(file, list));
      } catch {
        /* not connected right now: the last list ages out by itself */
      }
    }
  } finally {
    asking = false;
  }
}
