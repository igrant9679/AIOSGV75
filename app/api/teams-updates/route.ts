import { agentRoute } from "@/lib/agentHome";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Teams & site updates (rule 185): announcement and how-to posts to Microsoft Teams group chats and, as the AI team
 * account, new topics in the MeYouSocial forums (target "site"), drafted by Claude from each stream's repository, plus
 * questions for members (site streams); held for the owner's Yes, then posted; a register of every run; members' replies
 * read back. Kept on the agents' home (the Work home); every other machine asks it over the LAN. The owner's alone.
 * GET → { home, streams (with nextSlot, since), runs (newest first; a draft's text and its HTML; replyCount, replies),
 * flags, asked, questions, watches (each with its line), networks }; ?page=1 = as the page needs it: a finished update without its
 * text and with its first commits only (rule 286)
 * POST { action: "draft", stream, days?: 7|14|30, via?: "email" } (Draft now: what went live since the last post, or with
 * days a recap of the last 7, 14 or 30 days; via "email" = an email-only update to the people ticked on the draft, posted
 * nowhere; rule 198. It only drafts: the owner's Yes on the page sends it) | { action: "stream", stream, enabled?, schedule?: { weekday 0-6,
 * time "HH:MM", tz }, avoid?: [names never to mention], forums?: [1-20 slugs] (site), lastPostAt? }
 * POST { action: "add", stream: { id, name, app, target?: "teams"|"site", chatId (Teams), chatName, forums (site: 1-20
 * forum slugs), sources: [{ kind: "commits"|"latest"|"since"|"help", repo, branch, path?, pattern? }], schedule?, enabled?,
 * avoid?, lastPostAt?, coveredTo?, test? }, replace?: true } |
 * POST { action: "question", stream, gist } (a site stream: a question for members, drafted for the Yes) |
 * { action: "forums" } (the forums the AI team account may start topics in) | { action: "answers", id } (sum up a posted
 * question's replies) | { action: "seen", id } |
 * { action: "remove-stream", stream }
 * POST { action: "watch", stream, key (a session key, e.g. claude:<id>), env? (a managed network's id; none = this one),
 * quietMin? (10-240, default 30), machine?, title? } drafts the stream once that session has been quiet that long (rule
 * 192; one watch per stream, 3 days at most; the draft still waits for the Yes) | { action: "unwatch", id } |
 * { action: "live", env? } (the sessions open on that network now, for picking one)
 * POST { action: "edit", id, text } | { action: "decline", id, reason, skip? } (skip: true = its changes are never drafted
 * again, e.g. already posted; without it they come along in the next draft: rule 247) | { action: "retry", id } (a failed post or email)
 * POST { action: "email-to", id, to: [addresses on the stream's list] } (who a draft is emailed to) |
 * { action: "email-retry", id } (send a posted update's failed emails again)
 * POST { action: "approve", id, hash } posts that exact draft: only from where the whole text is shown (the Teams & site
 * updates page, the Inbox's card), never from Hermes's local door or the Claude connector (the owner's Yes on the text
 * they read; `hash` names that text).
 */
const r = agentRoute({
  api: "/api/teams-updates",
  what: "Teams & site updates",
  get: async (q) => (await import("@/lib/teamsUpdates")).teamsUpdatesView(Date.now(), q.get("page") === "1"),
  post: async (b, req) => {
    const { actorOf } = await import("@/lib/people");
    return (await import("@/lib/teamsUpdates")).teamsUpdatesPost(b, await actorOf(req));
  },
});
export const GET = r.GET;

export async function POST(req: Request) {
  const b = (await req.clone().json().catch(() => ({}))) as Record<string, unknown>;
  // a Yes is the owner's, where the whole text is shown (the page, the Inbox's card): not Hermes's routine door (no confirm), not the Claude connector
  if (b.action === "approve" && (req.headers.get("x-mc-origin") === "hermes" || req.headers.get("x-mc-connector") === "1"))
    return Response.json({ error: "A post is approved only by the owner pressing Yes under its text, in the Inbox or on the Teams & site updates page." }, { status: 403 });
  // a development server runs no background work (MC_NO_BACKGROUND): this is how a trial there moves a run on
  if (b.action === "tick" && process.env.MC_NO_BACKGROUND === "1") {
    await (await import("@/lib/teamsUpdates")).teamsUpdatesTick();
    return Response.json({ ok: true });
  }
  return r.POST(req);
}
