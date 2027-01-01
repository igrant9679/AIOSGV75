import { searchConversations, conversationsAvailable, summarizeIds } from "@/lib/conversations";
import { clusterStatus, readRetired } from "@/lib/cluster";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** computer name → the name the owner gave it, also of machines that are gone */
async function machineLabels(): Promise<Record<string, string>> {
  const [status, retired] = await Promise.all([clusterStatus().catch(() => null), readRetired().catch(() => ({}))]);
  return Object.fromEntries([...Object.entries(retired).map(([h, r]) => [h, r.label || h]), ...(status?.nodes ?? []).map((n) => [n.host, n.label || n.host])]);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const [results, vaultOk, labels] = await Promise.all([
    searchConversations({
      q: url.searchParams.get("q") ?? "",
      agent: url.searchParams.get("agent") ?? undefined,
      host: url.searchParams.get("host") ?? undefined,
      date: url.searchParams.get("date") ?? undefined,
      group: url.searchParams.get("group") === "session" ? "session" : "exchange",
    }),
    conversationsAvailable(),
    machineLabels(),
  ]);
  return Response.json({ ...results, vaultOk, labels });
}

/** POST { ids, group, agent } — generate + cache one-line AI summaries. */
export async function POST(request: Request) {
  const body = (await request.json()) as { ids?: string[]; group?: "exchange" | "session"; agent?: string };
  const ids = Array.isArray(body.ids) ? body.ids.slice(0, 12) : [];
  if (!ids.length) return Response.json({ error: "ids required" }, { status: 400 });
  const summaries = await summarizeIds(ids, body.group === "session" ? "session" : "exchange", body.agent || "auto");
  return Response.json({ summaries });
}
