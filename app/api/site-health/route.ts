import { agentRoute } from "@/lib/agentHome";

export const dynamic = "force-dynamic";

/**
 * Site health (rule 143): daily checks of the owner's websites, on the agents' home. The owner's alone.
 * GET → { home, sites, results, progress, history }
 * POST { action: "save", site: { id?, name, url, everyHours, maxPages, external, enabled } } | { action: "remove", id }
 * POST { action: "check", id } (id "all" = every site; carried out by the scheduler)
 */
const r = agentRoute({
  api: "/api/site-health",
  what: "site health",
  get: async () => (await import("@/lib/siteHealth")).siteHealthView(),
  post: async (b) => (await import("@/lib/siteHealth")).siteHealthPost(b),
});
export const GET = r.GET;
export const POST = r.POST;
