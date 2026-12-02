import { searchFleet } from "@/lib/sessionSearch";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET ?q=words → hits in the FULL threads (messages, replies, tool calls and their output) of every session on every
 * machine: each machine searches its own transcripts through its word index (every session, all words anywhere) and
 * sends back short, redacted snippets; a machine that can't be asked is searched in its shared conversation notes. Use
 * it for exact details the notes leave out: an error message, a command, a number, a file name, a URL.
 */
export async function GET(req: Request) {
  const q = (new URL(req.url).searchParams.get("q") ?? "").slice(0, 200);
  try {
    return Response.json(await searchFleet(q));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
