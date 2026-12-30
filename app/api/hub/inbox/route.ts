import { claim, entered, SESSION_ID_RE } from "@/lib/sessionInbox";

export const dynamic = "force-dynamic";

/**
 * The inbox of a session that is open in the Claude app or a terminal (lib/sessionInbox.ts, rule 59).
 * Asked every few seconds by the panel that runs inside that session, on this machine only.
 * GET ?session=<id>[&v=<its Claude Code's version>][&entered=<id,id>] → { messages: [{ id, text, now? }] }
 *     whatever waits for that session, handed over once; asking also marks the session as open and listening.
 *     now: to be read at its next step, while it works; entered: messages its session has read by now (rule 293)
 */
export async function GET(req: Request) {
  if (req.headers.get("x-mc-web-front") === "1") return Response.json({ error: "not through the web front" }, { status: 403 });
  const q = new URL(req.url).searchParams;
  const id = q.get("session") ?? "";
  if (!SESSION_ID_RE.test(id)) return Response.json({ error: "bad session" }, { status: 400 });
  try {
    await entered(id, q.get("entered"));
    return Response.json({ messages: await claim(id, q.get("v")) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
