/**
 * The tools whose native sessions Mission Control can list, read, reply to and
 * start — on this machine and, through the machine group, on the others.
 *
 * ONE place to add a tool. Before this file the code asked "is it Claude?" in
 * about fifty places and treated every other answer as Codex, so a third tool
 * would have been labelled, resumed and billed as Codex without any error.
 * Use these helpers instead of comparing against "claude".
 *
 * Client-safe: no fs, no child_process — pages import it for labels.
 *
 * Adding a tool (Gemini CLI, Kimi CLI, …) means: an entry here, a reader for
 * its sessions (see lib/hermesSessions.ts for the pattern), and a branch in
 * execute() in lib/sessionActions.ts that runs it. Nothing else should need to
 * know the tool exists.
 */
export type SessionTool = "claude" | "codex" | "hermes" | "abacus" | "acp" | "glm" | "pi" | "gemini" | "zcode";

export interface SessionToolInfo {
  id: SessionTool;
  /** full name, e.g. in a session's header: "Claude Code" */
  label: string;
  /** short name, e.g. on a button: "Send to Claude" */
  short: string;
  /** what a run is charged to, completing "…with your ___" */
  runsOn: string;
  /** the command a person types to continue a session in a terminal */
  resume: (id: string) => string;
  /** program name, for "is it installed" checks and opening a terminal */
  cli: string;
  /** can continue an open session as a separate branch, so two writers can't collide */
  canFork: boolean;
  /** sessions can be moved to another machine (handoff) */
  canMove: boolean;
  /** a message can be sent to its sessions, and new ones started, from Daedalus; false = they are only followed (rule 361) */
  answers: boolean;
  /** live view: has a process list / hooks that say whether a session is waiting on you */
  hasLiveStatus: boolean;
}

export const SESSION_TOOLS: Record<SessionTool, SessionToolInfo> = {
  claude: {
    id: "claude",
    label: "Claude Code",
    short: "Claude",
    runsOn: "Claude subscription",
    resume: (id) => `claude --resume ${id}`,
    cli: "claude",
    canFork: true,
    canMove: true,
    answers: true,
    hasLiveStatus: true,
  },
  codex: {
    id: "codex",
    label: "Codex",
    short: "Codex",
    runsOn: "ChatGPT subscription",
    resume: (id) => `codex resume ${id}`,
    cli: "codex",
    canFork: false,
    canMove: false,
    answers: true,
    hasLiveStatus: false,
  },
  hermes: {
    id: "hermes",
    label: "Hermes",
    short: "Hermes",
    // Hermes signs in to a provider of its own (Nous Portal, or an OAuth plan picked in `hermes model`)
    runsOn: "Hermes sign-in",
    resume: (id) => `hermes --resume ${id}`,
    cli: "hermes",
    canFork: false,
    canMove: false,
    answers: true,
    hasLiveStatus: false,
  },
  // Abacus AI's command-line agent (lib/abacusSessions.ts). Paid from the plan's monthly credits.
  abacus: {
    id: "abacus",
    label: "Abacus AI",
    short: "Abacus",
    runsOn: "Abacus plan credits",
    resume: (id) => `abacusai --resume ${id}`,
    cli: "abacusai",
    canFork: false,
    canMove: false,
    answers: true,
    hasLiveStatus: false,
  },
  // Claude Code running on Z.ai's GLM Coding Plan (lib/glm.ts, rule 74): its own config folder (no Claude sign-in
  // in it, so only the Z.ai key is ever sent), Z.ai's Anthropic-compatible address, the key from this machine's
  // Settings → GLM Coding Plan. Its transcripts are Claude Code's format, kept apart from Claude's own.
  glm: {
    id: "glm",
    label: "GLM (Claude Code)",
    short: "GLM",
    runsOn: "GLM Coding Plan",
    // continuing it in a terminal needs Z.ai's settings, which a plain `claude --resume` would not have
    resume: () => "",
    cli: "claude",
    canFork: false,
    canMove: false,
    answers: true,
    hasLiveStatus: false,
  },
  // Pi (lib/piAgent.ts, rule 180): a lean coding agent run on this machine's own Qwen 4 through llama.cpp. Free.
  // Its sessions live in Daedalus's own Pi folder (data/pi-agent), so a plain `pi` in a terminal wouldn't find them.
  pi: {
    id: "pi",
    label: "Pi (Qwen 4)",
    short: "Pi",
    runsOn: "this machine's Qwen 4 (free)",
    resume: () => "",
    cli: "pi",
    canFork: false,
    canMove: false,
    answers: true,
    hasLiveStatus: false,
  },
  // Gemini CLI, run by the owner in a terminal (lib/geminiChats.ts, rule 361): its sessions are listed and read, no more.
  // Work given to Gemini from here goes through its ACP agent below.
  gemini: {
    id: "gemini",
    label: "Gemini CLI",
    short: "Gemini",
    runsOn: "Gemini CLI's Google sign-in",
    resume: (id) => `gemini --resume ${id}`,
    cli: "gemini",
    canFork: false,
    canMove: false,
    answers: false,
    hasLiveStatus: false,
  },
  // ZCode, Z.ai's own app for GLM (lib/zcodeSessions.ts, rule 361): its sessions are listed and read, no more. Work given to
  // GLM from here runs as "glm" above.
  zcode: {
    id: "zcode",
    label: "ZCode (GLM)",
    short: "ZCode",
    runsOn: "Z.ai sign-in",
    resume: () => "",
    cli: "",
    canFork: false,
    canMove: false,
    answers: false,
    hasLiveStatus: false,
  },
  // Any agent that speaks the Agent Client Protocol (Gemini CLI, Kimi CLI, Goose, Qwen Code, …),
  // configured per machine in data/acp-agents.json (lib/acpAgents.ts). The session id is
  // "<agent id>.<the agent's own session id>"; Mission Control keeps these sessions' threads itself
  // (lib/acpStore.ts) because ACP has no standard way to list them.
  acp: {
    id: "acp",
    label: "ACP agent",
    short: "Agent",
    runsOn: "agent's own sign-in",
    resume: () => "",
    cli: "",
    canFork: false,
    canMove: false,
    answers: true,
    hasLiveStatus: false,
  },
};

export const SESSION_TOOL_IDS = Object.keys(SESSION_TOOLS) as SessionTool[];

/** A session key is "<tool>:<id>". Built from the registry, so a new tool's keys are accepted everywhere at once. */
export const SESSION_KEY_RE = new RegExp(`^(${SESSION_TOOL_IDS.join("|")}):[\\w.-]+$`);

export function toolOfKey(key: string): SessionTool | undefined {
  const tool = key.slice(0, key.indexOf(":"));
  return isSessionTool(tool) ? tool : undefined;
}

export function isSessionTool(v: unknown): v is SessionTool {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(SESSION_TOOLS, v);
}

/** For request bodies: a known tool, or the fallback — never a silent "everything else is Codex". */
export function asSessionTool(v: unknown, fallback: SessionTool = "claude"): SessionTool {
  return isSessionTool(v) && SESSION_TOOLS[v].answers ? v : fallback;
}

/** The tools Daedalus can start a session in: what a tool picker offers. The others it only follows (rule 361). */
export const START_TOOL_IDS = SESSION_TOOL_IDS.filter((t) => SESSION_TOOLS[t].answers);
/** Why a message can't go to a session that is only followed; undefined = it can. */
export const onlyFollowed = (tool: string, machine?: string): string | undefined =>
  isSessionTool(tool) && !SESSION_TOOLS[tool].answers ? `${SESSION_TOOLS[tool].label} takes no messages from outside. Go on with it in its own window${machine ? ` on ${machine}` : ""}.` : undefined;

/** Tools whose sessions are Claude Code transcripts (read, searched and noted the same way). */
export const claudeTranscript = (tool: string | undefined): boolean => tool === "claude" || tool === "glm";

export const toolLabel = (tool: string): string => (isSessionTool(tool) ? SESSION_TOOLS[tool].label : tool);
/**
 * A project-run task can also be done by something that is not a session tool:
 * this machine's local model (lib/runs.ts). It has no sessions, so it is not in
 * the registry above; anything that shows who did a run task uses workerLabel.
 */
export type WorkerTool = SessionTool | "local";
export const workerLabel = (tool: string): string => (tool === "local" ? "Local model" : toolLabel(tool));
export const toolShort = (tool: string): string => (isSessionTool(tool) ? SESSION_TOOLS[tool].short : tool);
export const toolRunsOn = (tool: string): string => (isSessionTool(tool) ? SESSION_TOOLS[tool].runsOn : "sign-in");
/** `bot`: a Hermes session that belongs to a Bot (profile) resumes with `-p <bot>` (its store is the profile's own). */
export const resumeCommand = (tool: string, id: string, bot?: string): string => {
  if (!isSessionTool(tool)) return "";
  const cmd = SESSION_TOOLS[tool].resume(id);
  return tool === "hermes" && bot && bot !== "default" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(bot) ? cmd.replace(/^hermes /, `hermes -p ${bot} `) : cmd;
};

/**
 * Hermes toolsets a run from Mission Control may use. Hermes's non-interactive
 * modes cannot stop and ask, so what a run is ALLOWED to do is decided by which
 * toolsets are switched on (an explicit list replaces the configured one).
 * Neither level can run commands, drive a browser or the desktop, schedule
 * jobs or spawn sub-agents.
 *
 * "answer" also leaves out `skills`: that toolset includes skill_manage, which
 * writes skill files — a change on disk, which Answer only promises not to make.
 * Verified on a real run: asked to create a file, an answer-level session
 * replied that it had no tool that could and listed only web / memory / todo /
 * vision / session_search tools.
 */
export const HERMES_TOOLSETS: Record<"answer" | "edit", string> = {
  answer: "web,vision,todo,memory,session_search",
  edit: "web,vision,todo,memory,session_search,skills,file",
};

/**
 * The toolsets for one run. `web: false` leaves the web toolset out: Hermes's
 * web search goes through Nous's Tool Gateway, so a task that doesn't need the
 * internet shouldn't be able to spend on it, and a free model given no web tool
 * can't wander off searching. Undefined keeps the default (web on).
 */
export function hermesToolsets(access: "answer" | "edit", web?: boolean, isolated?: boolean, door?: boolean): string {
  const sets = HERMES_TOOLSETS[access].split(",");
  // rule 165: a front-door job (the Hub's message to Hermes) also gets Daedalus's own tools, the MCP server the
  // owner connected with Hermes's CLI. An explicit -t list replaces the configured one, so without this name the run
  // has no Daedalus tools at all (checked on Hermes 1.0.3). Never for a project run's worker.
  if (door && !isolated) sets.push(HERMES_DOOR_TOOLSET);
  return sets.filter((s) => !(web === false && s === "web") && !(isolated && ISOLATED_OUT.includes(s))).join(",");
}

/** Hermes's toolset name for an MCP server called "daedalus" (lib/frontDoorRules.ts DOOR_TOOLSET is the same word). */
export const HERMES_DOOR_TOOLSET = "mcp-daedalus";

/**
 * Left out for a project run's worker (`isolated`). With session_search a free model "remembered"
 * a function it had added in an earlier run - on a branch that was never merged - and put it in
 * its answer; the reviewer, reading the real file, rejected it. A run worker should know the
 * project from its brief and the folder, not from other sessions; and it should not save what it
 * did to Hermes's memory either, where the next session would take it for the truth.
 */
const ISOLATED_OUT = ["memory", "session_search"];

/** An ACP agent's id in data/acp-agents.json: lowercase letters, digits and dashes (no dot: it separates the agent from the session id). */
export const ACP_AGENT_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** "gemini.0b1c…" → { agent: "gemini", sessionId: "0b1c…" }. The id part of an `acp:` session key. */
export function splitAcpId(id: string): { agent: string; sessionId: string } | null {
  const i = id.indexOf(".");
  if (i <= 0) return null;
  const agent = id.slice(0, i);
  const sessionId = id.slice(i + 1);
  return ACP_AGENT_RE.test(agent) && /^[\w.-]{1,160}$/.test(sessionId) ? { agent, sessionId } : null;
}
