import { boardFor, buildBoard } from "@/lib/board";
import { briefFrom } from "@/lib/inboxRules";
import { actorOf } from "@/lib/people";
import { ownerPhones, pushPublicKey, pushView, sendPush, subscribePush, unsubscribePush } from "@/lib/push";
import { alertsToSay, cleanAlertsTo } from "@/lib/alertRouteRules";
import { effectiveNetSettings, writeNetSettings } from "@/lib/netSettings";

export const dynamic = "force-dynamic";

/**
 * The Inbox (rule 86): what waits on you, made for a phone, and the morning brief.
 * GET [?since=<ms>]  → { at, me, waiting[], failed[], finished[] (newest 12 of the last day), running, brief, push: { publicKey, devices[] }, alerts?, notes[] }
 *                      Items are the Board's own (same ids, same action buttons). `brief` covers the last 16 hours unless `since` says otherwise.
 *                      `alerts` { to: "both"|"phone"|"telegram", phones, say } is the owner's only (rule 197).
 * POST { action: "subscribe", subscription: { endpoint, keys: { p256dh, auth } }, label? }   this browser wants phone notifications
 * POST { action: "unsubscribe", endpoint | id }      stop them for a browser (a device id from GET needs the owner)
 * POST { action: "test", endpoint }                  send this browser one test notification
 * POST { action: "alerts-to", to: "both"|"phone"|"telegram" }   where the network's alerts go (the owner's; rule 197)
 */
let cache: { at: number; board: Awaited<ReturnType<typeof buildBoard>> } | null = null;
const DAY = 24 * 3600e3;

export async function GET(req: Request) {
  try {
    if (!cache || Date.now() - cache.at > 4000) cache = { at: Date.now(), board: await buildBoard() };
    const now = Date.now();
    const since = Number(new URL(req.url).searchParams.get("since")) || undefined;
    const me = await actorOf(req);
    const b = boardFor(cache.board, me.role);
    const push = await pushView().catch(() => ({ publicKey: null, devices: [] }));
    return Response.json({
      at: b.at,
      me: { name: me.name, role: me.role },
      waiting: b.items.filter((i) => i.state === "waiting").sort((x, y) => (y.at ?? 0) - (x.at ?? 0)),
      failed: b.items.filter((i) => i.state === "failed").slice(0, 20),
      finished: b.items.filter((i) => i.state === "done" && (i.at ?? 0) > now - DAY).sort((x, y) => (y.at ?? 0) - (x.at ?? 0)).slice(0, 12),
      running: b.counts.running,
      brief: { ...briefFrom(b, now, since), agents: me.role === "owner" ? await import("@/lib/agentWaiting").then((m) => m.agentDayView()).catch(() => null) : null },
      push: { publicKey: push.publicKey, devices: me.role === "owner" ? push.devices : push.devices.filter((d) => d.person === me.name) },
      alerts: me.role === "owner" ? await alertsView() : undefined,
      notes: b.notes,
    });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

async function alertsView() {
  const to = effectiveNetSettings().alertsTo;
  const phones = await ownerPhones().catch(() => 0);
  return { to, phones, say: alertsToSay(to, phones) };
}

export async function POST(req: Request) {
  let b: { action?: string; subscription?: unknown; label?: string; endpoint?: string; id?: string; to?: string };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    const me = await actorOf(req);
    if (b.action === "key") return Response.json({ publicKey: await pushPublicKey() });
    if (b.action === "subscribe") {
      // anyone but the owner is named on the device, whatever their role today: what it is told follows the people
      // list as it is when something is sent (a role taken away or a person switched off stops it at once)
      const r = await subscribePush(b.subscription, b.label, me.id === "owner" ? undefined : { id: me.id, name: me.name });
      return Response.json({ ok: true, ...r });
    }
    if (b.action === "unsubscribe") {
      // a browser may always take itself off (it knows its own address); removing another device is the owner's
      if (!b.endpoint && me.role !== "owner") return Response.json({ error: "Removing someone else's device is the owner's." }, { status: 403 });
      const which = b.endpoint || b.id;
      if (!which) return Response.json({ error: "endpoint or id required" }, { status: 400 });
      return Response.json({ ok: true, removed: await unsubscribePush(which) });
    }
    if (b.action === "test") {
      if (!b.endpoint) return Response.json({ error: "endpoint required" }, { status: 400 });
      const r = await sendPush({ title: "Daedalus", body: "Notifications work on this device.", tag: "test", url: "/inbox" }, b.endpoint);
      return r.sent ? Response.json({ ok: true }) : Response.json({ error: r.gone ? "This browser's notification address is no longer valid. Switch notifications off and on again." : "The notification service didn't accept it. Try again in a minute." }, { status: 502 });
    }
    if (b.action === "alerts-to") {
      // rule 197: where the network's alerts go is the owner's setting, like the rest of Settings → Network
      if (me.role !== "owner") return Response.json({ error: "Where alerts go is the owner's setting." }, { status: 403 });
      if (b.to !== "both" && b.to !== "phone" && b.to !== "telegram") return Response.json({ error: "to must be both, phone or telegram" }, { status: 400 });
      await writeNetSettings({ alertsTo: cleanAlertsTo(b.to) }, me.name || "owner");
      return Response.json({ ok: true, alerts: await alertsView() });
    }
    return Response.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
