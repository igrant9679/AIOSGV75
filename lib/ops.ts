import { readUsage } from "./usage";
import { usageLines, jobLines } from "./opsRules";
import { listStandings } from "./arena";
import { getEvalData } from "./evals";
import { listSchedules } from "./schedules";
import { scheduleStatusText } from "./bridgeRules";
import { listWatchers } from "./watchers";
import { chatLlms, readRegistry, isLocalEndpoint } from "./registry";

/**
 * Operations digest for the self-tuning review: everything the OS knows
 * about its own performance, as text an agent can reason over.
 * Available to any schedule via the {{ops_digest}} prompt variable.
 */
export async function opsDigest(): Promise<string> {
  const [usage, standings, evals, schedules, watchers, reg] = await Promise.all([
    readUsage(7),
    listStandings(),
    getEvalData(),
    listSchedules(),
    listWatchers(),
    readRegistry(),
  ]);

  const lines: string[] = ["=== OPS DIGEST (last 7 days) ==="];

  // rule 172: direct calls AND session jobs, each line with when it last failed
  const since = Date.now() - 7 * 86_400_000;
  lines.push("", "USAGE (direct agent calls on this machine: missions, schedules, chats):");
  const direct = usageLines(usage, since);
  if (direct.length === 0) lines.push("- none this week");
  lines.push(...direct);
  let jobs: Parameters<typeof jobLines>[0] = [];
  try {
    const { listJobs } = await import("./sessionActions");
    jobs = await listJobs();
  } catch {
    /* the digest still has the direct calls */
  }
  lines.push("", "SESSION JOBS (sent from or run on this machine: the Hermes front door, Work, the Hub, replies, local tasks):");
  const sessionJobs = jobLines(jobs, since);
  if (sessionJobs.length === 0) lines.push("- none this week");
  lines.push(...sessionJobs);
  lines.push("(Judge an agent on both lists and on its LAST failure: failures that stopped before it worked again are history, not a reason to drop it.)");

  lines.push("", "ARENA STANDINGS:");
  if (standings.length === 0) lines.push("- no battles judged yet");
  for (const s of standings) lines.push(`- ${s.agentId}: ${s.wins}/${s.battles} wins`);

  lines.push("", "LATEST EVAL RUN:");
  const lastRun = evals.runs.filter((r) => r.status === "done").at(-1);
  if (!lastRun) lines.push("- no eval runs yet");
  else {
    const byA = new Map<string, number[]>();
    for (const s of lastRun.scores) {
      if (s.score !== null) byA.set(s.agentId, [...(byA.get(s.agentId) ?? []), s.score]);
    }
    for (const [agent, scores] of byA) {
      lines.push(`- ${agent}: avg ${(scores.reduce((x, y) => x + y, 0) / scores.length).toFixed(1)}/10 over ${scores.length} cases`);
    }
  }

  lines.push("", "SCHEDULES:");
  if (schedules.length === 0) lines.push("- none");
  for (const s of schedules) {
    lines.push(`- "${s.title}" ${s.freq} ${s.freq !== "hourly" ? s.time : ""} [${s.enabled ? "on" : "off"}] last: ${scheduleStatusText(s.lastStatus) ?? "never ran"}`);
  }

  lines.push("", "WATCHERS:");
  if (watchers.length === 0) lines.push("- none");
  for (const w of watchers) {
    lines.push(`- "${w.name}" (${w.type}) [${w.enabled ? "on" : "off"}] last event: ${w.lastEvent ?? "none"}`);
  }

  lines.push("", "FLEET:");
  // "ready" means the same thing here as everywhere else: a key, OR a localhost
  // endpoint that needs none. Testing apiKey alone mislabelled local Ollama as
  // broken, and the Chief of Staff brief duly advised removing it from the fleet.
  const notReady = (l: { apiKey: string; baseUrl: string }) => !l.apiKey && !isLocalEndpoint(l.baseUrl);
  lines.push(
    `- claude (CLI) + LLMs: ${chatLlms(reg).map((l) => `${l.name}${notReady(l) ? " [NO KEY]" : ""}`).join(", ") || "none"}`,
  );
  lines.push(`- command agents: openclaw, hermes${reg.commandAgents.length ? ", " + reg.commandAgents.map((a) => a.name).join(", ") : ""}`);

  return lines.join("\n");
}
