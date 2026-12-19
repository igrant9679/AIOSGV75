import { agentRoute } from "@/lib/agentHome";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Community intake (rule 156): MeYouSocial's queue and forums, read on the agents' home. The owner's alone.
 * GET → { settings, lastRead, lastError, feedMissing, threads[], forum[], items[] }
 * POST { action: "read" }                       read the queue and forums again within a minute
 * POST { action: "run-now" }                    one pass now: read, triage, draft and send under the posting policy
 * POST { action: "build", id }                  a Planned problem / Confirmed bug: Autopilot builds it, tracked in Work
 * POST { action: "dismiss", key }               a Board item ("agent:community:…")
 * POST { action: "retriage", key }              "q:<id>" or "f:<guid>"
 * POST { action: "settings", settings: { site?, everyMin?, triage?, forums?, repos? } }
 * Rule 169, posting as the site's AI team account:
 * POST { action: "posting", settings: { on?, dailyCap?, auto?: { ask?, answer?, move?, status? }, docs? } }
 * POST { action: "account-save", user, password }   at the agents' home's own screen only (an Application Password)
 * POST { action: "account-check" } | { action: "account-remove" }
 * POST { action: "draft", queue | forumPost, body, by?: "hermes", kind? }   through the guard and the policy
 * POST { action: "post-send", id, body? } | { action: "post-discard", id }   the owner's yes / no
 * POST { action: "answer-retry", id }          a forum question it passed over (post id): look again next pass, pages re-read
 * POST { action: "plan-approve", id, host? } | { action: "plan-discard", id }   a new-product plan
 */
const r = agentRoute({
  api: "/api/community",
  what: "community intake",
  get: async () => (await import("@/lib/community")).communityView(),
  post: async (b, req) => (await import("@/lib/community")).communityPost(b, (await import("@/lib/testerLogins")).fromOwnScreen(req)),
  atHomeScreenOnly: ["account-save"],
});
export const GET = r.GET;
export const POST = r.POST;
