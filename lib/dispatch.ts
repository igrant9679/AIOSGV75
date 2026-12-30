import os from "os";
import { clusterStatus, readConfig } from "./cluster";
import { sessionsSnapshot, type SessionTool, type SubscriptionMeter } from "./sessions";
import { mergeRemoteSessions } from "./sessionShare";
import { listJobs } from "./sessionActions";
import { modeOf, readNetwork } from "./peer";
import { toolLabel, toolShort } from "./sessionTools";
import { MEM_FULL, MEM_WARN, memoryByHost } from "./machineLoad";
import { withAccountLimits } from "./accountUsage";
import { acpAgentInfos } from "./acpAgents";
import { hermesBots } from "./hermesBots";

/**
 * "Run this somewhere": rank the machines that could take a task right now.
 * A machine qualifies when it's online, accepts work from other machines
 * (always true for this one), has the project's folder (when a project is
 * picked) and its Claude / ChatGPT account isn't at its limit. Among those,
 * less-used subscriptions and fewer running sessions win; a LAN machine beats
 * an Off-LAN one, and this machine gets a small edge.
 */

export interface Candidate {
  host: string;
  label: string;
  local: boolean;
  ok: boolean;
  score: number;
  /** where it would run ("~" = the home folder) */
  folder?: string;
  reasons: string[];
  /** why it can't take the task */
  blocked?: string;
  /** the login it would run on (fingerprint) and its plan */
  account?: string;
  plan?: string;
  /** tool hermes: that machine's Bots (names, titles); undefined = an older version that doesn't say */
  bots?: { name: string; title?: string }[];
}

export async function rankMachines(input: { project?: string; tool: SessionTool; agent?: string; /** only machines signed in to this account (its fingerprint) */ account?: string; /** tool hermes: only machines that have this Bot (profile) */ bot?: string }): Promise<Candidate[]> {
  const snap = await sessionsSnapshot();
  const [{ sessions, remote }, cfg, jobs, net, memoryOf, group] = await Promise.all([mergeRemoteSessions(snap.sessions), readConfig().catch(() => null), listJobs(), readNetwork(), memoryByHost(), clusterStatus().catch(() => null)]);
  // processor load from the heartbeats (each machine's last minute): a machine at 90%+ answers slowly
  const cpuOf = (host: string): number | undefined => {
    const n = group?.nodes.find((x) => x.host === host) as { load?: { cpu?: number; at?: number } } | undefined;
    return typeof n?.load?.cpu === "number" ? n.load.cpu : undefined;
  };
  const toolName = input.tool === "codex" ? "ChatGPT / Codex" : toolShort(input.tool);
  // ACP agents: which machines have this one switched on (by id; each machine's own list)
  const agentsOn = new Map<string, { id: string; label: string }[]>([[os.hostname(), input.tool === "acp" ? await acpAgentInfos() : []], ...remote.map((m) => [m.host, m.acpAgents ?? []] as [string, { id: string; label: string }[]])]);
  // Hermes Bots: each machine's own list (names only); undefined = an older version that doesn't say
  const wantBot = input.tool === "hermes" && input.bot && input.bot !== "default" ? input.bot : undefined;
  const botsOn = new Map<string, { name: string; title?: string }[] | undefined>([[os.hostname(), input.tool === "hermes" ? hermesBots().map((b) => ({ name: b.name, title: b.title })) : []], ...remote.map((m) => [m.host, m.hermesBots] as [string, { name: string; title?: string }[] | undefined])]);
  // a login that hit its limit on one machine is limited on all of them (lib/accountUsage.ts)
  const machines = withAccountLimits([
    { host: os.hostname(), label: cfg?.label || os.hostname(), local: true, online: true, via: "self", accepts: "edit", subs: snap.subscriptions as SubscriptionMeter[] },
    ...remote.map((m) => ({ host: m.host, label: m.label, local: false, online: !m.stale, via: m.via, accepts: m.acceptsReplies as string, subs: m.subscriptions, acpAgents: m.acpAgents })),
  ]);
  const out: Candidate[] = [];
  for (const m of machines) {
    const reasons: string[] = [];
    let blocked: string | undefined;
    if (!m.online) blocked = "offline";
    else if (m.accepts === "off") blocked = 'doesn\'t accept work from other machines (Fleet → Sharing → "Replies from my other machines")';

    let folder: string | undefined = "~";
    if (input.project) {
      const withFolder = sessions
        .filter((s) => s.host === m.host && s.project === input.project && (s.folder || s.cwd))
        .sort((a, b) => b.updatedAt - a.updatedAt)[0];
      folder = withFolder ? withFolder.folder || withFolder.cwd : undefined;
      if (!folder && !blocked) blocked = `doesn't have the ${input.project} folder`;
      else if (folder) reasons.push("has the project folder");
    }

    const meter = m.subs.find((s) => s.tool === input.tool);
    // several accounts of the same tool can be in one fleet: asked for one, only its machines qualify
    if (input.account && input.tool !== "acp" && !blocked && meter?.account !== input.account) blocked = meter?.account ? "signed in to a different account" : "not signed in to that account";
    let used = 50;
    if (input.tool === "acp") {
      const a = agentsOn.get(m.host)?.find((x) => x.id === input.agent);
      if (!a && !blocked) blocked = m.local || ("acpAgents" in m && m.acpAgents) ? `${input.agent ?? "that agent"} isn't switched on there` : "runs an older version without ACP agents";
      else if (a) reasons.push(`has ${a.label}`);
    } else if ((input.tool === "claude" || input.tool === "codex") && meter?.signIn) {
      // rules 256 and 267: its sign-in ran out, so whatever is sent there fails
      if (!blocked) blocked = `${input.tool === "codex" ? "Codex" : "Claude"} is signed out there (Settings → Models & settings → Claude & Codex: Sign in again)`;
    } else if (!meter || meter.status === "not_set_up") {
      // Claude is the one tool every machine in the group is assumed to have
      if (!blocked && input.tool === "glm") blocked = meter ? "has no GLM Coding Plan key (Settings there)" : "runs an older version that doesn't know GLM";
      else if (!blocked && input.tool === "pi") blocked = meter ? "has no Pi or no Qwen 4 on llama.cpp" : "runs an older version that doesn't know Pi";
      else if (!blocked && input.tool !== "claude") blocked = `${toolLabel(input.tool)} isn't set up there`;
    } else if (meter.status === "limited") {
      if (!blocked) blocked = `${toolName} limit reached${meter.resetsAt ? ` (resets ${new Date(meter.resetsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })})` : ""}`;
    } else if (typeof meter.usedPercent === "number") {
      used = meter.usedPercent;
      reasons.push(`${toolName} ${Math.round(used)}% used${meter.windowLabel ? ` (${meter.windowLabel})` : ""}`);
    }

    if (wantBot && !blocked) {
      const list = botsOn.get(m.host);
      const b = list?.find((x) => x.name === wantBot);
      if (!list) blocked = "runs an older version that doesn't list its Hermes Bots";
      else if (!b) blocked = `has no Hermes Bot "${wantBot}"`;
      else reasons.unshift(`has ${b.title || b.name}`);
    }

    const busy =
      sessions.filter((s) => s.host === m.host && (s.status === "running" || s.status === "waiting")).length +
      jobs.filter((j) => j.host === m.host && (j.status === "running" || j.status === "queued")).length;
    reasons.push(busy ? `${busy} session${busy > 1 ? "s" : ""} busy` : "nothing running");
    const offlan = !m.local && modeOf(net, m.host) === "offlan";
    if (!m.local) reasons.push(m.via === "lan" ? "on the LAN" : offlan ? "Off-LAN (through OneDrive)" : "through OneDrive");
    else reasons.push("this machine");

    // memory: the way a busy machine actually falls over (lib/machineLoad.ts)
    // a machine updating Daedalus restarts within minutes and builds meanwhile (2026-12-07: a Hub question went to
    // Idris-2 mid-update at 92% CPU and got no answer in 30 minutes)
    if (!blocked && jobs.some((j) => j.host === m.host && j.mode === "update" && ["sent", "queued", "running"].includes(j.status) && Date.now() - j.createdAt < 60 * 60_000)) blocked = "updating Daedalus right now";
    const cpu = cpuOf(m.host);
    const hot = typeof cpu === "number" && cpu >= 90;
    if (hot) reasons.push(`processor ${Math.round(cpu)}%`);
    const mem = memoryOf(m.host);
    if (typeof mem === "number") {
      if (mem >= MEM_FULL && !blocked) blocked = `memory nearly full (${mem}%)`;
      else reasons.push(`memory ${mem}%`);
    }
    const tight = Math.max(0, (mem ?? 0) - MEM_WARN) * 0.15;
    const score = (used / 100) * 2 + busy * 0.6 + (m.local ? -0.2 : 0) + (!m.local && m.via !== "lan" ? 0.5 : 0) + tight + (hot ? 1.5 : 0);
    out.push({ host: m.host, label: m.label, local: m.local, ok: !blocked, score, folder, reasons, blocked, account: meter?.account, plan: meter?.plan, ...(input.tool === "hermes" ? { bots: botsOn.get(m.host)?.map((b) => ({ name: b.name, title: b.title })) } : {}) });
  }
  return out.sort((a, b) => Number(b.ok) - Number(a.ok) || a.score - b.score);
}
