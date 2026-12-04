/** Known OpenAI-compatible providers for the "Add LLM" form. */
export interface ProviderPreset {
  id: string;
  name: string;
  baseUrl: string;
  exampleModel: string;
  keyHint: string;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    // RouteLLM: one endpoint for 170+ models, paid from the Abacus plan's monthly credits (not unlimited)
    id: "abacus",
    name: "Abacus.AI (RouteLLM)",
    baseUrl: "https://routellm.abacus.ai/v1",
    exampleModel: "route-llm",
    keyHint: "routellm-apis.abacus.ai → Sign In & Get API Key (uses your plan's credits)",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    exampleModel: "openrouter/auto",
    keyHint: "openrouter.ai/keys",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    exampleModel: "deepseek-chat",
    keyHint: "platform.deepseek.com",
  },
  {
    id: "kimi",
    name: "Kimi (Moonshot)",
    baseUrl: "https://api.moonshot.ai/v1",
    exampleModel: "kimi-k2-0905-preview",
    keyHint: "platform.moonshot.ai",
  },
  {
    id: "kimi-coding",
    name: "Kimi for Coding (subscription)",
    baseUrl: "https://api.kimi.com/coding/v1",
    exampleModel: "kimi-for-coding",
    keyHint: "the Kimi Code console — NOT platform.moonshot.ai",
  },
  {
    id: "glm-coding",
    name: "GLM Coding Plan (subscription)",
    // NOT /api/paas/v4 — z.ai's two OpenAI endpoints are not interchangeable and
    // the general one bills per token. This is the flat-rate Coding Plan path.
    baseUrl: "https://api.z.ai/api/coding/paas/v4",
    exampleModel: "glm-5.4",
    keyHint: "the GLM Coding Plan console — NOT the general z.ai API console. The same key also runs GLM sessions (GLM (Claude Code)) on this machine",
  },
  {
    id: "glm",
    name: "GLM (Z.ai) — pay per token",
    baseUrl: "https://api.z.ai/api/paas/v4",
    exampleModel: "glm-4.6",
    keyHint: "z.ai / bigmodel.cn (metered — use the Coding Plan preset for a subscription)",
  },
  {
    id: "grok",
    name: "Grok (xAI)",
    baseUrl: "https://api.x.ai/v1",
    exampleModel: "grok-4",
    keyHint: "console.x.ai",
  },
  {
    id: "gemini",
    name: "Gemini (Google)",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    exampleModel: "gemini-2.5-flash",
    keyHint: "aistudio.google.com",
  },
  {
    id: "sakana",
    name: "Sakana Fugu",
    baseUrl: "https://api.sakana.ai/v1",
    exampleModel: "fugu-ultra",
    keyHint: "console.sakana.ai",
  },
  {
    id: "custom",
    name: "Custom (any OpenAI-compatible API)",
    baseUrl: "",
    exampleModel: "",
    keyHint: "your provider's dashboard",
  },
];
