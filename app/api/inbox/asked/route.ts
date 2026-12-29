import { askedView } from "@/lib/asked";
import { SESSION_KEY_RE } from "@/lib/sessionTools";

export const dynamic = "force-dynamic";

const ID = /^needs:(ev-[\w-]{1,80})$/;

/**
 * One session's question by itself (rule 258): what an alert's tap shows before anything else.
 * GET ?id=needs:<event>&session=<key>  → { state: "waiting" | "answered" | "dismissed" | "closed" | "wentOn" | "old" | "unknown", newer?, item? (the Board's card, with its buttons), title, machine, key, asked, said? { text, at } (the whole message it ended with), answer?, after? (what it said then), busy?, note? }
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const id = ID.exec(q.get("id") ?? "")?.[1];
  const session = q.get("session") ?? "";
  if (!id || !SESSION_KEY_RE.test(session)) return Response.json({ error: "id and session required" }, { status: 400 });
  try {
    return Response.json(await askedView(id, session));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
