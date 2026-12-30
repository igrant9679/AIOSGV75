import os from "os";
import { listJobs, newJobId, startJob } from "@/lib/sessionActions";
import { readConfig } from "@/lib/cluster";
import { PeerUnavailable, peerFetch } from "@/lib/peer";
import { logRemote } from "@/lib/remoteLog";
import { installSkill, packSkill, SKILL_NAME_RE, type SkillPackage } from "@/lib/skillCopy";
import { readRemoteSessions } from "@/lib/sessionShare";
import { cleanBots, hermesBots } from "@/lib/hermesBots";
import { hermesModels } from "@/lib/hermesModelRules";
import { allSetups, collectSetup, PANEL_ID, publishSetup, SETUP_ACTIONS, type SetupAction } from "@/lib/machineSetup";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

async function view() {
  const [setups, remote, jobs] = await Promise.all([allSetups(), readRemoteSessions().catch(() => []), listJobs()]);
  const setupJobs = jobs.filter((j) => j.mode === "setup" && !j.requestedBy).slice(0, 20);
  return {
    machines: setups.map((s, i) => {
      const shared = i === 0 ? undefined : remote.find((r) => r.host.toLowerCase() === s.host.toLowerCase());
      return {
        ...s,
        self: i === 0,
        // what that machine lets the others change (Fleet → Sharing there): setup changes need "edit"
        acceptsReplies: i === 0 ? "edit" : (shared?.acceptsReplies ?? "off"),
        // rule 202: the model Hermes and each of its Bots run, from the summary every machine already shares (names only)
        hermes: hermesModels(i === 0 ? hermesBots() : cleanBots(shared?.hermesBots)),
        hermesAt: i === 0 ? Date.now() : shared?.publishedAt,
      };
    }),
    jobs: setupJobs.map((j) => ({ id: j.id, host: j.host, hostLabel: j.hostLabel, action: j.setupAction, target: j.setupTarget, status: j.status, reply: j.reply, error: j.error, createdAt: j.createdAt, finishedAt: j.finishedAt })),
  };
}

/**
 * Copy a skill: packed where it is (this machine, or another one over the LAN), then installed
 * where it goes (here directly, or as a setup job that needs "Answers + file edits" there).
 */
async function copySkill(b: { from?: string; to?: string; name?: string; replace?: boolean }): Promise<{ job?: { id: string; status: string; reply?: string }; reply?: string; error?: string }> {
  const HOST = /^[\w.-]{1,80}$/;
  if (!b.from || !b.to || !HOST.test(b.from) || !HOST.test(b.to)) return { error: "bad machine" };
  if (!b.name || !SKILL_NAME_RE.test(b.name)) return { error: "bad skill name" };
  if (b.from.toLowerCase() === b.to.toLowerCase()) return { error: "Pick a different machine to copy to." };
  const me = os.hostname().toLowerCase();
  const cfg = await readConfig().catch(() => null);
  const myLabel = cfg?.label || os.hostname();
  let pkg: SkillPackage;
  if (b.from.toLowerCase() === me) {
    pkg = packSkill(b.name, myLabel);
  } else {
    const id = newJobId();
    const entry = { id, dir: "out" as const, host: b.from, from: os.hostname(), fromLabel: myLabel, kind: "skill" as const, via: "lan" as const, what: `fetch skill ${b.name}` };
    try {
      pkg = await peerFetch<SkillPackage>(b.from, `/peer/skill?name=${encodeURIComponent(b.name)}&job=${id}`, { timeoutMs: 60_000 });
      await logRemote({ ...entry, outcome: "accepted" });
    } catch (e) {
      await logRemote({ ...entry, outcome: "refused", reason: (e as Error).message });
      if (e instanceof PeerUnavailable) return { error: "That machine can't be reached over the LAN right now. A skill is fetched directly, not through the vault." };
      return { error: (e as Error).message };
    }
  }
  if (b.to.toLowerCase() === me) return { reply: await installSkill(pkg, { replace: b.replace === true }) };
  const job = await startJob({ mode: "setup", host: b.to, setupAction: "skill-install", setupTarget: b.name, skillPackage: pkg, replace: b.replace === true });
  if (job.status === "error") return { error: job.error };
  return { job: { id: job.id, status: job.status, reply: job.reply } };
}

/**
 * GET → every machine's AI-tool setup (this one read now, the others from the vault) and recent changes. Each machine's
 * `hermes` lists the model its Hermes runs ({ bot: "default" }) and each Bot's: { bot, title?, model?, provider? };
 * provider "auto" = none picked (signed out, or never signed in); no provider = that machine runs an older version.
 */
export async function GET() {
  try {
    return Response.json(await view());
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

/**
 * { action: "change", host, change: "mcp-off" | "mcp-on" | "plugin-off" | "plugin-on", target }
 * { action: "change", host, change: "panel-on" | "panel-off", target: "daedalus" }   the panel for the Claude app, from that machine's own copy
 * { action: "change", host, change: "winsec-allow" | "winsec-sac-off", target: "windows" }   rule 76: Windows asks for approval on THAT machine's screen
 * { action: "change", host, change: "hermes-bot-new", target: <bot name> }   a new, empty Hermes Bot there (hermes profile create); its model and sign-in are chosen at that machine
 * { action: "change", host, change: "hermes-bot-model", target: "<bot>@<model>" }   that Bot's default model there (hermes -p <bot> config set model.default <model>); same provider and sign-in
 * { action: "change", host, change: "llamacpp-install" | "llamacpp-on" | "llamacpp-off" | "llamacpp-test" | "llamacpp-hermes", target: "llamacpp" }   rule 179: llama.cpp there (winget), its server on / off, one test question with a tool call, the Hermes Bot "qwen" on it
 * { action: "change", host, change: "pi-install", target: "pi" }   rule 180: Pi (npm's official package) installed or updated there
 * { action: "change", host, change: "hermes-glm", target: "hermes" }   rule 74: the Hermes Bot "glm" on the GLM Coding Plan, with that machine's own key
* { action: "change", host, change: "giveway-on" | "giveway-off", target: "daedalus" }   rule 273: coding sessions there one step below normal priority, or not
* { action: "change", host, change: "light-on" | "light-off" | "gentle-on", target: "daedalus" | "night-HH-HH-CPU" }   rules 130, 188: optional background work off / back to full / at night or while the processor is quiet
 * { action: "change", host, change: "llamacpp-model", target: <quantization, e.g. "UD-Q4_K_XL"> }   rule 179: Unsloth's Qwen 4 35B-A3B in that size, downloaded by llama.cpp there, served at 127.0.0.1:9931
 * { action: "panel-all" }   install the panel on every machine that allows changes → { started[], skipped[] }
 * { action: "copy-skill", from, to, name, replace? }   copy one of your own skills between machines
 * { action: "refresh" }   re-read this machine now (CLI versions too) and share it
 */
export async function POST(req: Request) {
  let b: { action?: string; host?: string; change?: string; target?: string; from?: string; to?: string; name?: string; replace?: boolean };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    if (b.action === "refresh") {
      await import("@/lib/windowsSecurity").then((m) => m.refreshWinSec()).catch(() => null);
      await collectSetup(true);
      await publishSetup(true);
      return Response.json(await view());
    }
    if (b.action === "change") {
      if (!b.host || !/^[\w.-]{1,80}$/.test(b.host)) return Response.json({ error: "bad host" }, { status: 400 });
      if (!SETUP_ACTIONS.includes(b.change as SetupAction) || b.change === "skill-install") return Response.json({ error: "bad change" }, { status: 400 });
      const job = await startJob({ mode: "setup", host: b.host, setupAction: b.change as SetupAction, setupTarget: b.target });
      if (job.status === "error") return Response.json({ error: job.error, ...(await view()) }, { status: 400 });
      return Response.json({ job: { id: job.id, status: job.status, reply: job.reply }, ...(await view()) });
    }
    if (b.action === "panel-all") {
      const v = await view();
      const started: string[] = [], skipped: string[] = [];
      for (const m of (v.machines ?? []) as { host: string; label: string; self?: boolean; acceptsReplies?: string; plugins?: { id: string }[] }[]) {
        if ((m.plugins ?? []).some((p) => p.id === PANEL_ID)) {
          skipped.push(`${m.label}: already installed`);
          continue;
        }
        if (!m.self && m.acceptsReplies !== "edit") {
          skipped.push(`${m.label}: it only allows answers from other machines`);
          continue;
        }
        const job = await startJob({ mode: "setup", host: m.host, setupAction: "panel-on", setupTarget: "daedalus" });
        if (job.status === "error") skipped.push(`${m.label}: ${job.error}`);
        else started.push(m.label);
      }
      return Response.json({ started, skipped, ...(await view()) });
    }
    if (b.action === "copy-skill") {
      const r = await copySkill(b);
      return Response.json({ ...r, ...(await view()) }, { status: r.error ? 400 : 200 });
    }
    return Response.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
