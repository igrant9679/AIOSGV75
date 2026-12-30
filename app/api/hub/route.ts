import crypto from "crypto";
import { hubSnapshot, type ActivityItem } from "@/lib/activity";
import { deltaStep, newDelta, type DeltaState } from "@/lib/deltaRules";
import type { SessionSummary } from "@/lib/sessions";

export const dynamic = "force-dynamic";

const G = globalThis as unknown as { __mcHubDelta?: DeltaState };

/** the first of two entries with one id: a page keeps them by id */
const once = <X,>(all: X[], id: (x: X) => string): X[] => {
  const seen = new Set<string>();
  return all.filter((x) => !seen.has(id(x)) && seen.add(id(x)));
};

/**
 * One snapshot for the second-brain pages: activity, sessions, meters, attention.
 * GET                 → everything, with `rev`
 * GET ?since=<rev>    → `sessions` and `items` hold only what changed after that look, `delta` the ids that are gone (rule 266,
 *                       lib/deltaRules.ts). A `rev` this server can't vouch for gets everything (no `delta`).
 */
export async function GET(req: Request) {
  try {
    const snap = await hubSnapshot();
    const lists = { sessions: once(snap.sessions, (s) => s.key), items: once(snap.items, (i) => i.id) };
    const st = (G.__mcHubDelta ??= newDelta(crypto.randomBytes(6).toString("hex")));
    const d = deltaStep(st, lists, (name, x) => (name === "sessions" ? (x as SessionSummary).key : (x as ActivityItem).id), new URL(req.url).searchParams.get("since"));
    return Response.json({ ...snap, ...d.lists, rev: d.rev, ...(d.full ? {} : { delta: d.gone }) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
