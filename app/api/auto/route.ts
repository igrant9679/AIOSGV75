import { slowJson } from "@/lib/slowJson";
import { runAgentText } from "@/lib/runners";
import { routablePool } from "@/lib/router";
import { keepAnswer } from "@/lib/hubHistory";
import { actorOf } from "@/lib/people";

export const dynamic = "force-dynamic";

/** Who Auto would actually pick from right now — drives the "N models in pool" badge. */
export async function GET() {
  const p = await routablePool();
  const brief = (c: { id: string; name: string; health: number | null }) => ({
    id: c.id,
    name: c.name,
    health: c.health,
  });
  return Response.json({
    ready: p.pool.length,
    total: p.candidates.length,
    degraded: p.degraded,
    members: p.pool.map((c) => ({ ...brief(c), band: c.band })),
    dropped: p.dropped.map(brief),
    // models added by API key that Auto leaves alone until the owner opts them in
    excluded: p.excluded,
  });
}

interface Turn {
  role: "user" | "assistant";
  content: string;
}

/**
 * The Auto agent's chat endpoint: routes each message to the best real agent
 * (see lib/router.ts) and returns the answer with the routing decision.
 * Non-streaming — the router already spans engines with different transports.
 */
export async function POST(request: Request) {
  // agent: answer with this agent instead of routing (the Hub's engine picker); "auto" or missing = route
  const body = (await request.json()) as { prompt?: string; history?: Turn[]; agent?: string; /** the question's place in the Hub's history: the answer goes there too (rule 385) */ hid?: string };
  const agent = typeof body.agent === "string" && /^[\w.-]{1,60}$/.test(body.agent) ? body.agent : "auto";
  const prompt = (body.prompt ?? "").toString().trim();
  if (!prompt) return Response.json({ error: "prompt is required" }, { status: 400 });

  const history = (body.history ?? [])
    .filter((t) => (t.role === "user" || t.role === "assistant") && typeof t.content === "string")
    .slice(-8);

  const transcript =
    history.length > 0
      ? `Previous conversation:\n${history.map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.content.slice(0, 1500)}`).join("\n")}\n\nUser's new message: ${prompt}\n\nReply to the new message as the assistant.`
      : prompt;

  // an agent can take minutes: answer at once and keep the line open, or the web front gives up (rule 106)
  const answer = async () => {
    const r = await runAgentText(agent, transcript);
    return {
      text: r.text,
      ms: r.ms,
      error: r.error,
      routedTo: r.routedTo ?? (agent !== "auto" ? agent : undefined),
      reason: r.routeReason,
    };
  };
  const who = async () => {
    const a = await actorOf(request);
    return { by: a.role === "owner" ? undefined : a.id };
  };
  return slowJson(() =>
    keepAnswer("chat", body.hid, who, answer, (r) => ({
      answer: r.error ? `That didn't work: ${r.error}` : (r.text ?? "No response."),
      ...(r.routedTo ? { via: `answered by ${r.routedTo}${r.reason ? ` (${r.reason})` : ""}` } : {}),
    })),
  );
}
