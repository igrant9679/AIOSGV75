import { agentRoute } from "@/lib/agentHome";

export const dynamic = "force-dynamic";

/**
 * The owner's built-in agents on the Agents page (rule 148): email, website watcher, site health, meeting prep, spend,
 * client pulse. On the agents' home; the owner's alone.
 * GET → { home, agents: [{ id, module, name, icon, role, href, on, status, setup?, waiting, canRun, runLabel? }] }
 * POST { action: "run", id }               mail: read now · sites: check all · meetings: read calendars · pulse: draft all
 * POST { action: "ask", id, question }     answered from that agent's own records (Claude, no tools, records as data)
 * Switching one on or off: POST /api/modules { id: <module>, on }.
 */
const r = agentRoute({
  api: "/api/builtin-agents",
  what: "the built-in agents",
  get: async () => (await import("@/lib/builtinAgents")).builtinAgentsView(),
  post: async (b) => (await import("@/lib/builtinAgents")).builtinAgentsPost(b),
});
export const GET = r.GET;
export const POST = r.POST;
