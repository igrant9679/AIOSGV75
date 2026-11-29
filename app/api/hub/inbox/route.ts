import { claim, SESSION_ID_RE } from "@/lib/sessionInbox";

export const dynamic = "force-dynamic";

/**
 * The inbox of a session that is open in the Claude app or a terminal (lib/sessionInbox.ts, rule 59).
 * Asked every few seconds by the panel that runs inside that session, on this machine only.
 * GET ?session=<id> → { messages: [{ id, text }] }   whatever waits for that session, handed over once;
 *                                                     asking also marks the session as open and listening
 */
export async function GET(req: Request) {
  if (req.headers.get("x-mc-web-front") === "1") return Response.json({ error: "not through the web front" }, { status: 403 });
  const id = new URL(req.url).searchParams.get("session") ?? "";
  if (!SESSION_ID_RE.test(id)) return Response.json({ error: "bad session" }, { status: 400 });
  try {
    return Response.json({ messages: await claim(id) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
