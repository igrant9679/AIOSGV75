/**
 * Rule 154: watches the owner can add in one tap (client-safe, no imports). Each address was checked to load and to give
 * the fast reader real text (2026-12-10); z.ai's own pricing page is drawn by script, so its plan documentation stands in.
 * The Claude Code pair matters most: rule 78's risk (unattended `claude -p` stops using the sign-in) would show there first.
 */
export interface WatchSuggestion {
  key: string;
  name: string;
  url: string;
  /** minutes between reads */
  every: number;
  focus?: string;
  notifyWhen: string;
  why: string;
}

export const WATCH_SUGGESTIONS: WatchSuggestion[] = [
  {
    key: "claude-code-changelog",
    name: "Claude Code changelog",
    url: "https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md",
    every: 360,
    notifyWhen:
      "A new version changes how unattended runs (claude -p, headless, --bare) sign in or are billed, changes the subscription sign-in or OAuth, removes or renames a command-line flag, or changes plan mode, auto mode, --disallowedTools or --strict-mcp-config. Ignore new features that change none of these.",
    why: "Every agent, schedule and reply runs on unattended Claude Code. If an update stops it using your sign-in, they all stop.",
  },
  {
    key: "claude-code-headless",
    name: "Claude Code: unattended mode docs",
    url: "https://code.claude.com/docs/en/headless",
    every: 720,
    focus: "Start faster with bare mode",
    notifyWhen: "Bare mode becomes the default for -p, or the page changes what an unattended run signs in with or which settings it reads.",
    why: "The documentation says bare mode will become the default for unattended runs one day. This tells you when.",
  },
  {
    key: "claude-pricing",
    name: "Claude plans and prices",
    url: "https://claude.com/pricing",
    every: 1440,
    notifyWhen: "A price, a usage limit or what a plan includes changes for Pro, Max or Team, including Claude Code.",
    why: "Your fleet runs on Claude subscriptions.",
  },
  {
    key: "chatgpt-pricing",
    name: "ChatGPT plans and prices",
    url: "https://chatgpt.com/pricing",
    every: 1440,
    notifyWhen: "A price, a limit or what Plus or Pro includes changes, Codex especially.",
    why: "Codex runs on your ChatGPT plans.",
  },
  {
    key: "zai-coding-plan",
    name: "Z.ai GLM Coding Plan",
    url: "https://docs.z.ai/devpack/overview",
    every: 1440,
    notifyWhen: "The Coding Plan's prices, credits or limits change, models are added or removed, or the API address changes.",
    why: "GLM is in your fleet on the Coding Plan.",
  },
  {
    key: "ollama-releases",
    name: "Ollama releases",
    url: "https://github.com/ollama/ollama/releases",
    every: 720,
    notifyWhen: "A new release, especially one that changes model loading, memory use or windows on Windows, or that a model needs (as Qwen 4 needed 0.40.21).",
    why: "Local models run on Ollama; Fleet → Setup can update it.",
  },
  {
    key: "nextjs-releases",
    name: "Next.js releases",
    url: "https://github.com/vercel/next.js/releases",
    every: 1440,
    notifyWhen: "A new stable release (ignore canary), especially breaking changes, security fixes, or changes to proxy, build output or route handlers.",
    why: "Daedalus is built on Next.js 16.",
  },
];
