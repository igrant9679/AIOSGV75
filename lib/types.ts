export type PermissionMode = "default" | "acceptEdits" | "plan" | "bypassPermissions";

export interface SystemStats {
  cpu: number; // 0..100
  memUsed: number; // bytes
  memTotal: number; // bytes
  uptime: number; // seconds
  platform: string;
  hostname: string;
  claudeVersion: string | null;
  /** Claude Code is installed here but its sign-in ran out (rule 256) */
  claudeSignedOut?: boolean;
  diskUsed?: number; // bytes
  diskTotal?: number; // bytes
  dataBytes?: number; // total size of data/*.json stores
}

export interface ClaudeRunOptions {
  prompt: string;
  sessionId?: string;
  model?: string;
  permissionMode?: PermissionMode;
  cwd?: string;
}

/** Simplified view of Claude Code stream-json events we care about on the client. */
export interface ConsoleEntry {
  id: string;
  role: "user" | "assistant" | "tool" | "system" | "error";
  text: string;
  meta?: string;
  ts: number;
}

export interface RunStats {
  totalCostUsd: number;
  inputTokens: number;
  outputTokens: number;
  turns: number;
  durationMs: number;
  runs: number;
}

export interface LlmInfo {
  id: string;
  name: string;
  provider: string;
  baseUrl: string;
  model: string;
  /** "ready to use" — a stored key OR a localhost endpoint that needs none. */
  hasKey: boolean;
  /** Whether an API key is actually stored. Distinguishes a keyed remote agent
   *  from a keyless localhost one, which `hasKey` deliberately conflates. */
  keyStored: boolean;
  accent: "cyan" | "magenta" | "amber" | "lime" | "violet" | "rose";
  systemPrompt?: string;
  /** Auto may route to this keyed, remote model (off unless the owner opts in). */
  autoRoute?: boolean;
}

export interface CommandAgentInfo {
  id: string;
  name: string;
  tagline: string;
  accent: "cyan" | "magenta" | "amber" | "lime" | "violet" | "rose";
  binary: string;
  commandTemplate: string;
}

export interface RegistryInfo {
  /** the ones that can answer */
  llms: LlmInfo[];
  /** models for search by meaning: listed in Settings only (rules 133, 368) */
  search?: LlmInfo[];
  commandAgents: CommandAgentInfo[];
  workspaces: string[];
}

export interface AgentInfo {
  id: string;
  name: string;
  tagline: string;
  accent: "cyan" | "magenta" | "amber" | "lime" | "violet" | "rose";
  binary: string;
  commandTemplate: string;
  available: boolean;
  version: string | null;
  /** Diagnostic for an offline agent (e.g. the configured path names another user). */
  hint?: string;
}
