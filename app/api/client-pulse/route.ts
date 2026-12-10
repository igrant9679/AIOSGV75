import { agentRoute } from "@/lib/agentHome";

export const dynamic = "force-dynamic";

/**
 * Client pulse (rule 146): weekly status drafts per client, on the agents' home (Work home). The owner's alone.
 * Private repository text: kept on that machine only.
 * GET → { home, settings, known, clients, drafts, lastWeek, asked, running }
 * POST { action: "settings", settings: { enabled, day, hour, clients, recipients: { client: "a@b.com, …" } } }
 * POST { action: "draft", client } ("all" = every client; made by the scheduler) | { action: "edit", id, subject?, text? }
 * POST { action: "remove", id } | { action: "send", id, to?, subject?, text? } (the owner's Send)
 */
const r = agentRoute({
  api: "/api/client-pulse",
  what: "client pulse",
  get: async () => (await import("@/lib/clientPulse")).clientPulseView(),
  post: async (b) => (await import("@/lib/clientPulse")).clientPulsePost(b),
});
export const GET = r.GET;
export const POST = r.POST;
