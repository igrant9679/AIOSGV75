import { boardFor } from "@/lib/board";
import { currentBoard } from "@/lib/boardCache";
import { INBOX_SHOW_MS } from "@/lib/boardCacheRules";
import { renewalsOf, withRenewals } from "@/lib/connectionRules";
import { connectionsView, deleteSubscription, nameAccount, saveSubscription, testConnection } from "@/lib/connections";
import { actorOf } from "@/lib/people";

export const dynamic = "force-dynamic";

/**
 * Connections (lib/connections.ts, rule 51): sign-ins per machine, models, services and subscriptions.
 * GET                                         → { signins[], renewals[]|null, models[], services[], machines[], subscriptions[] } (never a key's value)
 *                                               `renewals` (rule 346): the Inbox's own "Sign in again" cards, those put off too, and each on its
 *                                               machine in `signins` as `renew` { soon?, ends?, endsFirst?, bot? }; null = the list isn't
 *                                               made yet; `checking` = a newer one is on its way (the page asks again)
 * POST { action: "sub-save", subscription }   add or change what a plan costs and when it renews
 * POST { action: "sub-delete", id }
 * POST { action: "account-name", key, name }  your own name for a login ("tool:fingerprint"); empty = clear
 * POST { action: "test", id }                 try one service now (vault | github | telegram | levelup | workhome) → { ok, detail, ms }
 */
/**
 * GET → the Connections page. GET ?keys=1 → { keys }: only the shared-keys table, as THIS machine sees it (other
 * machines ask the primary for it; fingerprints compared on the server, never returned).
 */
export async function GET(req: Request) {
  try {
    if (new URL(req.url).searchParams.get("keys") === "1") return Response.json({ keys: await (await import("@/lib/keyHome")).keysView() });
    const [view, cards] = await Promise.all([connectionsView(), signInCards(req)]);
    return Response.json({ ...view, signins: cards ? withRenewals(view.signins, cards.all) : view.signins, renewals: cards?.mine ?? null, ...(!cards || cards.old ? { checking: true } : {}) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
/**
 * The Inbox's list as it is at hand, up to half an hour old, while a newer one is made; just after a start there is none yet and
 * the page comes without it. `all` = what is so, `mine` = what this person may see.
 */
async function signInCards(req: Request) {
  const read = async () => {
    const [{ board, old }, me] = await Promise.all([currentBoard(INBOX_SHOW_MS), actorOf(req)]);
    return { all: renewalsOf(board.items), mine: renewalsOf(boardFor(board, me.role).items), old: old && Date.now() - board.at > 60_000 };
  };
  return Promise.race([read().catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 4_000))]);
}

export async function POST(req: Request) {
  let b: { action?: string; id?: string; subscription?: unknown; key?: string; name?: string };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    if (b.action === "sub-save") return Response.json({ subscriptions: await saveSubscription(b.subscription) });
    if (b.action === "sub-delete" && b.id) return Response.json({ subscriptions: await deleteSubscription(b.id) });
    if (b.action === "test" && b.id) return Response.json({ test: await testConnection(b.id) });
    if (b.action === "account-name" && b.key) return Response.json({ names: await nameAccount(b.key, b.name ?? "") });
    return Response.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
