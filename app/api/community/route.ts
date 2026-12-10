import { agentRoute } from "@/lib/agentHome";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Community intake (rule 156): MeYouSocial's queue and forums, read on the agents' home. The owner's alone.
 * GET → { settings, lastRead, lastError, feedMissing, threads[], forum[], items[] }
 * POST { action: "read" }                       read the queue and forums again within a minute
 * POST { action: "build", id }                  a Planned problem / Confirmed bug: Autopilot builds it, tracked in Work
 * POST { action: "dismiss", key }               a Board item ("agent:community:…")
 * POST { action: "retriage", key }              "q:<id>" or "f:<guid>"
 * POST { action: "settings", settings: { site?, everyMin?, triage?, forums?, repos? } }
 */
const r = agentRoute({
  api: "/api/community",
  what: "community intake",
  get: async () => (await import("@/lib/community")).communityView(),
  post: async (b) => (await import("@/lib/community")).communityPost(b),
});
export const GET = r.GET;
export const POST = r.POST;
