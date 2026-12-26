import { agentRoute } from "@/lib/agentHome";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * What is left for the owner to set up in Daedalus (rule 229), worked out from what is really set up, on the agents'
 * home. The owner's alone. "What do you need from me?" is answered from here.
 * GET → { home, line, now, items: [{ id, title, why, how, href, link, state: "todo"|"done"|"skipped"|"unknown", when: "now"|"later", atMachine? }] }
 * POST { action: "skip", id } ("Not for me") | { action: "unskip", id } → the same view
 */
const r = agentRoute({
  api: "/api/setup-left",
  what: "the setup list",
  get: async () => (await import("@/lib/setupLeft")).setupLeftView(),
  post: async (b) => (await import("@/lib/setupLeft")).setupLeftPost(b),
});
export const GET = r.GET;
export const POST = r.POST;
