import type { Accent } from "./accents";
import type { Glyph, GlyphName, GlyphHue } from "./glyphRules";

/**
 * The reports Daedalus can make of its own records (lib/reports.ts builds them): their names, which the page and the quick search know without
 * asking (rule 357). Client-safe, types only.
 */
export interface ReportDef {
  id: string;
  title: string;
  tagline: string;
  category: "work" | "operations" | "brain" | "quality" | "output";
  accent: Accent;
  /** takes a period (7 / 30 / 90 / 180 days) */
  periods?: boolean;
}

export const REPORT_DEFS: ReportDef[] = [
  // Sessions & Work: from every machine's session record and notes (rule 66)
  { id: "session-insights", title: "Session Insights", tagline: "Every session on every machine: how much, where, and how it ended", category: "work", accent: "cyan", periods: true },
  { id: "work-done", title: "What Got Done", tagline: "Things finished and commits made, by project", category: "work", accent: "lime", periods: true },
  { id: "open-loops", title: "Open Loops", tagline: "Everything the sessions left unfinished, oldest first", category: "work", accent: "rose", periods: true },
  { id: "project-pulse", title: "Project Pulse", tagline: "One line per project: effort, progress, open items", category: "work", accent: "violet", periods: true },
  { id: "machine-activity", title: "Machine Activity", tagline: "Which machines did the work, and when in the day", category: "work", accent: "amber", periods: true },
  { id: "topic-trends", title: "Topics & Trends", tagline: "What the work is about, rising and fading", category: "work", accent: "magenta", periods: true },
  { id: "web-chats", title: "Web Chats", tagline: "ChatGPT, Claude.ai and Gemini app conversations brought in from exports", category: "work", accent: "cyan", periods: true },
  { id: "executive-brief", title: "Executive Brief", tagline: "The whole OS on one page", category: "operations", accent: "cyan" },
  { id: "fleet-performance", title: "Fleet Performance", tagline: "Runs, success & speed per agent", category: "operations", accent: "violet" },
  { id: "cost-spend", title: "Cost & Spend", tagline: "Where the dollars go, and the month-end call", category: "operations", accent: "amber" },
  { id: "reliability", title: "Reliability & Uptime", tagline: "Errors, failures, and clean days", category: "operations", accent: "rose" },
  { id: "model-mix", title: "Model Mix", tagline: "Premium vs. local workload split", category: "operations", accent: "lime" },
  { id: "automations", title: "Automations", tagline: "Schedules & watchers health", category: "operations", accent: "cyan" },
  { id: "conversation-insights", title: "Conversation Insights", tagline: "Who you talk to, when, and how much", category: "brain", accent: "cyan" },
  { id: "topic-landscape", title: "Topic Landscape", tagline: "What the brain is actually about", category: "brain", accent: "magenta" },
  { id: "brain-health", title: "Brain Health", tagline: "Vault size, links, orphans & hubs", category: "brain", accent: "violet" },
  { id: "memory-facts", title: "Memory & Facts", tagline: "The shared memory, audited", category: "brain", accent: "violet" },
  { id: "import-coverage", title: "Import Coverage", tagline: "How much of your history is distilled", category: "brain", accent: "cyan" },
  { id: "writing-rhythm", title: "Writing Rhythm", tagline: "Journal streaks and cadence", category: "brain", accent: "rose" },
  { id: "mission-ops", title: "Mission Operations", tagline: "Strategies, durations & outcomes", category: "quality", accent: "cyan" },
  { id: "arena-standings", title: "Arena Standings", tagline: "Who earns their seat", category: "quality", accent: "rose" },
  { id: "eval-scores", title: "Eval Report Card", tagline: "Scored quality, per model per case", category: "quality", accent: "violet" },
  { id: "productivity", title: "Productivity", tagline: "Tasks, goals & orchestrations shipped", category: "output", accent: "amber" },
  { id: "pipeline-flow", title: "Pipeline Flow", tagline: "Inbox → shipped conversion", category: "output", accent: "magenta" },
  { id: "content-seo", title: "Content & SEO", tagline: "Articles, scores & publishing", category: "output", accent: "lime" },
];

export const REPORT_GROUPS: { id: ReportDef["category"]; label: string; hue: GlyphHue }[] = [
  { id: "work", label: "Sessions & Work", hue: "violet" },
  { id: "operations", label: "Operations", hue: "blue" },
  { id: "brain", label: "The Brain", hue: "pink" },
  { id: "quality", label: "Quality", hue: "cyan" },
  { id: "output", label: "Output", hue: "indigo" },
];

/** all of them had one and the same picture; no colour here means good or bad (rule 260), so a group has one */
const PICTURES: Record<string, GlyphName> = {
  "session-insights": "terminal",
  "work-done": "check",
  "open-loops": "loop",
  "project-pulse": "pulse",
  "machine-activity": "server",
  "topic-trends": "spark",
  "web-chats": "globe",
  "executive-brief": "article",
  "fleet-performance": "rocket",
  "cost-spend": "card",
  reliability: "shield",
  "model-mix": "robot",
  automations: "clock",
  "conversation-insights": "chat",
  "topic-landscape": "eye",
  "brain-health": "pulse",
  "memory-facts": "list",
  "import-coverage": "download",
  "writing-rhythm": "calendar",
  "mission-ops": "rocket",
  "arena-standings": "people",
  "eval-scores": "flask",
  productivity: "check",
  "pipeline-flow": "loop",
  "content-seo": "megaphone",
};
export const reportGlyph = (d: Pick<ReportDef, "id" | "category">): Glyph => ({ icon: PICTURES[d.id] ?? "article", hue: REPORT_GROUPS.find((g) => g.id === d.category)?.hue ?? "slate" });

/** a report's own address, so Back leaves it and the quick search can open it */
export const reportHref = (id: string): string => `/reports?show=${encodeURIComponent(id)}`;
/** which report an address asks for; one that isn't in the list is none */
export function reportIn(search: string, defs: ReportDef[] = REPORT_DEFS): ReportDef | null {
  const id = new URLSearchParams(search).get("show");
  return defs.find((d) => d.id === id) ?? null;
}
