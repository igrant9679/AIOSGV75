import os from "os";
import { spawn } from "child_process";
import { cleanEnv } from "./runners";

/**
 * Ask a Hermes Bot to pick (rule 161): Work's Smart assign and project runs. The picker gets data and answers with JSON;
 * nothing it says is run. On this machine it runs with Hermes's to-do tool only (`-t todo`: no web, files or commands;
 * an explicit list replaces the configured one, rule 17). When the Bot isn't here (runs are planned on the machine they
 * were started from, which may not have it), it is asked through an ordinary answer-only job on a machine that has it
 * (no web, a three-turn cap, logged like any job), and this waits for the answer.
 */

const LOCAL_LIMIT_MS = 5 * 60_000;
const REMOTE_LIMIT_MS = 7 * 60_000;

export interface PickerAnswer {
  text: string;
  error?: string;
  /** the machine that answered */
  where?: string;
}

function local(bot: string, prompt: string): Promise<PickerAnswer> {
  return new Promise((resolve) => {
    let out = "";
    let err = "";
    // shell:false: the prompt is an argument, and through cmd.exe a newline would end the command (rule 17)
    const child = spawn(process.env.HERMES_BIN || "hermes", ["-p", bot, "chat", "-q", prompt, "-Q", "-t", "todo"], { cwd: os.tmpdir(), shell: false, env: cleanEnv(), windowsHide: true });
    const timer = setTimeout(() => child.kill(), LOCAL_LIMIT_MS);
    child.stdout.on("data", (c: Buffer) => (out += c.toString("utf8")));
    child.stderr.on("data", (c: Buffer) => (err = (err + c.toString("utf8")).slice(-1500)));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ text: "", error: e.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const text = out.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim();
      if (code !== 0 && !/[{]/.test(text)) resolve({ text: "", error: (err.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim() || text || `hermes exited with code ${code}`).slice(-300) });
      else resolve({ text, where: os.hostname() });
    });
  });
}

/** The machines (other than this one) that have this Bot with a usable sign-in and take work from here, LAN first. */
async function remoteWith(bot: string): Promise<{ host: string; label: string }[]> {
  const [{ mergeRemoteSessions }, { signInUsable }] = await Promise.all([import("./sessionShare"), import("./hermesSignInRules")]);
  const { remote } = await mergeRemoteSessions([]);
  return remote
    .filter((m) => !m.stale && m.acceptsReplies !== "off" && (m.hermesBots ?? []).some((b) => b.name === bot && signInUsable(b.signIn)))
    .sort((a, b) => Number(a.via !== "lan") - Number(b.via !== "lan"))
    .map((m) => ({ host: m.host, label: m.label }));
}

/** Ask the Bot: here when it is here, else on a machine that has it. */
export async function askPicker(bot: string, prompt: string, why: string): Promise<PickerAnswer> {
  const [{ findHermesBot }, { signInUsable }] = await Promise.all([import("./hermesBots"), import("./hermesSignInRules")]);
  const here = findHermesBot(bot);
  if (here && signInUsable(here.signIn)) return local(bot, prompt);
  const there = (await remoteWith(bot))[0];
  if (!there) return { text: "", error: here ? "its Google AI Ultra sign-in has run out here, and no other machine with it can take the question" : "no machine that is on has it (with a usable sign-in)" };
  const { startJob, listJobs } = await import("./sessionActions");
  let job;
  try {
    job = await startJob({ mode: "new", host: there.host, folder: "~", tool: "hermes", bot, prompt, access: "answer", web: false, maxTurns: 3, isolated: true, origin: "run", dispatch: why.slice(0, 80) });
  } catch (e) {
    return { text: "", error: `couldn't ask ${there.label}: ${(e as Error).message.slice(0, 200)}` };
  }
  if (job.status === "error") return { text: "", error: `${there.label} refused: ${(job.error ?? "").slice(0, 200)}` };
  const until = Date.now() + REMOTE_LIMIT_MS;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 5_000));
    const j = (await listJobs()).find((x) => x.id === job.id);
    if (!j) break;
    if (j.status === "done") return { text: (j.reply ?? "").trim(), where: there.label };
    if (j.status === "error" || j.status === "expired") return { text: "", error: `${there.label}: ${(j.error ?? j.status).slice(0, 200)}` };
  }
  await startJob({ mode: "stop", jobId: job.id }).catch(() => {});
  return { text: "", error: `${there.label} didn't answer within ${Math.round(REMOTE_LIMIT_MS / 60_000)} minutes` };
}
