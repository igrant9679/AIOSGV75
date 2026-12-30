import { askedView } from "@/lib/asked";
import { actionsFor } from "@/lib/needsYouRules";
import { actorOf } from "@/lib/people";
import { SESSION_KEY_RE } from "@/lib/sessionTools";

export const dynamic = "force-dynamic";

const ID = /^(needs|next):(ev-[\w-]{1,80})$/;

/**
 * One session's question by itself (rule 258): what an alert's tap shows before anything else.
 * GET ?id=needs:<event>&session=<key>   (next:<event> for a finished session's offer of a next step, rule 262)
 *   → { state: "waiting" | "offered" | "answered" | "dismissed" | "closed" | "wentOn" | "old" | "unknown", newer?, item? (the Board's card, with its buttons), title, machine, key, asked, said? { text, at } (the whole message it ended with), answer?, after? (what it said then), busy?, note? }
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const m = ID.exec(q.get("id") ?? "");
  const session = q.get("session") ?? "";
  if (!m || !SESSION_KEY_RE.test(session)) return Response.json({ error: "id and session required" }, { status: 400 });
  try {
    const [view, me] = await Promise.all([askedView(m[2], session, m[1] === "next"), actorOf(req)]);
    // words that put something live are the owner's to say (rule 263)
    return Response.json(view.item ? { ...view, item: { ...view.item, actions: actionsFor(view.item.actions, me.role, m[1] === "next" ? view.item.detail : undefined) } } : view);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
