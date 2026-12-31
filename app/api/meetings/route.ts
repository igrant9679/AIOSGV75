import { agentRoute } from "@/lib/agentHome";

export const dynamic = "force-dynamic";

/**
 * Meeting prep (rule 144), on the agents' home. The owner's alone.
 * GET → { home, settings, calendars (no secret addresses), microsoft, upcoming, briefs, sourceErrors }
 * POST { action: "settings", settings: { leadMinutes, briefs, followups, onlyWithOthers } }
 * POST { action: "calendar-add", url, name } (a calendar's secret iCal address; at a machine's own screen only)
 * POST { action: "calendar-toggle" | "calendar-remove", id } | { action: "refresh" }
 * POST { action: "brief", key } (write it now) | { action: "notes" | "redraft", key, notes } | { action: "dismiss", key }
 * POST { action: "choice", title, choice: "always" | "never" } (a brief by itself for entries of this name, or none; rule 321)
 * POST { action: "send", key, to, subject, text } (the owner's Send: the follow-up email goes from their mailbox)
 */
const r = agentRoute({
  api: "/api/meetings",
  what: "meeting prep",
  get: async () => (await import("@/lib/meetings")).meetingsView(),
  post: async (b) => (await import("@/lib/meetings")).meetingsPost(b),
  atMachineOnly: ["calendar-add"],
});
export const GET = r.GET;
export const POST = r.POST;
