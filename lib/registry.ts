import fs from "fs/promises";
import path from "path";
import type { Accent } from "./accents";
import { isEmbeddingModel } from "./modelKind";
import { readStored, replaceFile } from "./safeWrite";

/**
 * User-managed registry: custom LLM connections, custom command agents, and
 * workspaces. Lives in data/registry.json (git-ignored — it holds API keys).
 */
export interface LlmConfig {
  id: string;
  name: string;
  provider: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  accent: Accent;
  systemPrompt?: string;
  /**
   * Auto may route to this model. Off unless the owner turns it on: a model
   * added by API key is billed by its provider, and Auto is meant to spend
   * subscriptions and free models first. Local endpoints (Ollama) are free and
   * always eligible; this flag is about keyed, remote ones.
   */
  autoRoute?: boolean;
}

export interface CommandAgentConfig {
  id: string;
  name: string;
  tagline: string;
  accent: Accent;
  binary: string;
  commandTemplate: string;
}

export interface Registry {
  llms: LlmConfig[];
  commandAgents: CommandAgentConfig[];
  workspaces: string[];
}

const FILE = path.join(process.cwd(), "data", "registry.json");
const EMPTY: Registry = { llms: [], commandAgents: [], workspaces: ["Default"] };

export const ACCENT_IDS = ["cyan", "magenta", "amber", "lime", "violet", "rose"] as const;
export const WORKSPACE_RE = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/;
/** Built-in chat ids that dynamic agents must not shadow. */
export const RESERVED_IDS = new Set(["claude", "openclaw", "hermes", "overview", "goals", "journal", "memory", "settings"]);

/** Local endpoints (Ollama, LM Studio, …) don't need API keys. */
export function isLocalEndpoint(url: string): boolean {
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(url);
}

export async function readRegistry(): Promise<Registry> {
  try {
    const raw = (await readStored(FILE)) as Partial<Registry>;
    const reg: Registry = {
      llms: Array.isArray(raw.llms) ? raw.llms : [],
      commandAgents: Array.isArray(raw.commandAgents) ? raw.commandAgents : [],
      workspaces: Array.isArray(raw.workspaces) ? raw.workspaces : ["Default"],
    };
    if (!reg.workspaces.includes("Default")) reg.workspaces.unshift("Default");
    return reg;
  } catch {
    return structuredClone(EMPTY);
  }
}

/** The models that can answer: a search (embedding) model stands in the same list and can't (rules 133, 368). */
export const chatLlms = (reg: Pick<Registry, "llms">): LlmConfig[] => reg.llms.filter((l) => !isEmbeddingModel(l.model));

export async function writeRegistry(reg: Registry): Promise<void> {
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  await replaceFile(FILE, JSON.stringify(reg, null, 2));
}

export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "agent"
  );
}

export function uniqueId(base: string, taken: Set<string>): string {
  let id = base;
  let n = 2;
  while (taken.has(id) || RESERVED_IDS.has(id)) id = `${base}-${n++}`;
  return id;
}

export async function findLlm(id: string): Promise<LlmConfig | undefined> {
  return (await readRegistry()).llms.find((l) => l.id === id);
}

export async function findCommandAgent(id: string): Promise<CommandAgentConfig | undefined> {
  return (await readRegistry()).commandAgents.find((a) => a.id === id);
}
