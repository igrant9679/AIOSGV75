import { agentRoute } from "@/lib/agentHome";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Incidents (rule 191), on the agents' home. The owner's alone.
 * GET → { settings, apps[], incidents[], networks, front, accounts[], links, items[] }
 * POST { action: "report", text, app?, affected? }      an alert the owner pasted (or a hand-off from another network)
 * POST { action: "investigate", id, note? }             Autopilot fixes it on the machine with the repository, its own branch
 * POST { action: "place", id, repo? | network? }        put its app on the project map (then investigate, or hand over)
 * POST { action: "ship", id }                           push the fix's branch and open a pull request
 * POST { action: "live", id }                           the fix is live (also noticed by itself when the pull request merges)
 * POST { action: "note-draft" | "note-drafts" | "note-send" | "note-done", id }   the note to the people it hit
 *      (note-send also takes to?, and hash? = the words the owner saw: refused when the note changed since; rule 247)
 * POST { action: "note-save", id, subject?, text?, to?, account? }
 * POST { action: "mute", id, hours } | { action: "close", id } | { action: "reopen", id }
 * POST { action: "app-save", app: { id?, name, network, repo?, senders?, words?, sites?, auto?, mailbox?, markFixed? } }
 * POST { action: "app-remove", appId } | { action: "settings", settings: { signature?, watchDays?, perDay? } }
 */
const r = agentRoute({
  api: "/api/incidents",
  what: "incidents",
  get: async () => (await import("@/lib/incidents")).incidentsView(),
  post: async (b) => (await import("@/lib/incidents")).incidentsPost(b),
});
export const GET = r.GET;
export const POST = r.POST;
