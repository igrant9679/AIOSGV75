import { agentRoute } from "@/lib/agentHome";

export const dynamic = "force-dynamic";

/**
 * Subscriptions & spend (rule 145), from the email agent's receipts, on the agents' home. The owner's alone.
 * GET → { home, subscriptions, flags, months, perMonth, recent, payments, mailboxes, lookBack, aiPlans }
 * POST { action: "mark", key, mark: "keep" | "cancel" | "clear" } | { action: "look-back" } (read 12 months of receipts)
 */
const r = agentRoute({
  api: "/api/spend",
  what: "the spend agent",
  get: async () => (await import("@/lib/spend")).spendView(),
  post: async (b) => (await import("@/lib/spend")).spendPost(b),
});
export const GET = r.GET;
export const POST = r.POST;
