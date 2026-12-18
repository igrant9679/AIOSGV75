import { agentRoute } from "@/lib/agentHome";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Teams updates (rule 185): announcement and how-to posts to Microsoft Teams group chats, drafted by Claude from each
 * stream's repository, held for the owner's Yes, then posted; a register of every run. Kept on the agents' home (the
 * Work home); every other machine asks it over the LAN. The owner's alone.
 * GET → { home, streams (with nextSlot, since), runs (newest first; a draft's text and its HTML), flags, asked }
 * POST { action: "draft", stream } (Draft now) | { action: "stream", stream, enabled?, schedule?: { weekday 0-6,
 * time "HH:MM", tz }, avoid?: [names never to mention], lastPostAt? }
 * POST { action: "add", stream: { id, name, app, chatId, chatName, sources: [{ kind: "commits"|"latest"|"since"|"help",
 * repo, branch, path?, pattern? }], schedule?, enabled?, avoid?, lastPostAt?, coveredTo?, test? }, replace?: true } |
 * { action: "remove-stream", stream }
 * POST { action: "edit", id, text } | { action: "decline", id, reason } | { action: "retry", id } (a failed post)
 * POST { action: "approve", id, hash } posts that exact draft: only from the Teams updates page, never from Hermes's
 * local door or the Claude connector (the owner's Yes on the text they read; `hash` names that text).
 */
const r = agentRoute({
  api: "/api/teams-updates",
  what: "Teams updates",
  get: async () => (await import("@/lib/teamsUpdates")).teamsUpdatesView(),
  post: async (b, req) => {
    const { actorOf } = await import("@/lib/people");
    return (await import("@/lib/teamsUpdates")).teamsUpdatesPost(b, await actorOf(req));
  },
});
export const GET = r.GET;

export async function POST(req: Request) {
  const b = (await req.clone().json().catch(() => ({}))) as Record<string, unknown>;
  // a Yes is the owner's, on the page that shows the text: not Hermes's routine door (no confirm), not the Claude connector
  if (b.action === "approve" && (req.headers.get("x-mc-origin") === "hermes" || req.headers.get("x-mc-connector") === "1"))
    return Response.json({ error: "A Teams post is approved only by pressing Yes on the Teams updates page." }, { status: 403 });
  // a development server runs no background work (MC_NO_BACKGROUND): this is how a trial there moves a run on
  if (b.action === "tick" && process.env.MC_NO_BACKGROUND === "1") {
    await (await import("@/lib/teamsUpdates")).teamsUpdatesTick();
    return Response.json({ ok: true });
  }
  return r.POST(req);
}
