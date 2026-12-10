import { agentRoute } from "@/lib/agentHome";

export const dynamic = "force-dynamic";

/**
 * The owner's built-in agents on the Agents page (rule 148): email, website watcher, site health, meeting prep, spend,
 * client pulse. On the agents' home; the owner's alone.
 * GET → { home, agents: [{ id, module, name, icon, role, href, on, status, setup?, waiting, canRun, runLabel? }] }
 * POST { action: "run", id }               mail: read now · sites: check all · meetings: read calendars · pulse: draft all
 * POST { action: "ask", id, question }     answered from that agent's own records (Claude, no tools, records as data)
 * GET ?ask=<mail|watch|sites|meetings|spend|pulse>&q=<question> → { agent, answer }: the same as a READ (nothing changes), for
 *   questions like "what renews this month?", "any problems on lsi-media.com?", "what did the email agent do today?"
 * Switching one on or off: POST /api/modules { id: <module>, on }.
 */
const r = agentRoute({
  api: "/api/builtin-agents",
  what: "the built-in agents",
  get: async (q) => {
    const m = await import("@/lib/builtinAgents");
    const id = q.get("ask");
    return id ? { agent: id, answer: await m.askAgent(id, q.get("q") ?? "") } : m.builtinAgentsView();
  },
  post: async (b) => (await import("@/lib/builtinAgents")).builtinAgentsPost(b),
});
export const GET = r.GET;
export const POST = r.POST;
