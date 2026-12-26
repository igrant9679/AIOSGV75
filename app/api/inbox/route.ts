import { boardFor, buildBoard } from "@/lib/board";
import { briefFrom, foldFinished } from "@/lib/inboxRules";
import { actorOf } from "@/lib/people";
import { knownPush, ownerDevices, ownerPhones, pushPublicKey, pushView, sayDevice, sendPush, subscribePush, testDevice, unsubscribePush } from "@/lib/push";
import { ALERTS_TO, alertsToSay, cleanAlertsTo, maybePhone } from "@/lib/alertRouteRules";
import { telegramRetire } from "@/lib/hermesPushRules";
import { effectiveNetSettings, writeNetSettings } from "@/lib/netSettings";

export const dynamic = "force-dynamic";

/**
 * The Inbox (rule 86): what waits on you, made for a phone, and the morning brief.
 * GET [?since=<ms>]  → { at, me, waiting[], failed[], finished[] (newest 12 of the last day, an update as one line and without read-only looks: rule 224), running, brief, push: { publicKey, devices[] }, alerts?, notes[] }
 *                      Items are the Board's own (same ids, same action buttons). `brief` covers the last 16 hours unless `since` says otherwise.
 *                      `alerts` { to: "both"|"phone"|"telegram"|"hermes", phones, hermes (the machine whose Hermes the phone app is paired with), viaHome (rule 221: the owner's own network passes this one's alerts on), say, retire[] (what is left before Telegram can go) } is the owner's only (rules 197, 206).
 * POST { action: "subscribe", subscription: { endpoint, keys: { p256dh, auth } }, label?, touch? }   this browser wants phone notifications (`touch`: it has a touch screen)
 * POST { action: "known", endpoint, label?, touch? }   is this browser's address on the list? → { known, id } (a wrong name is put right)
 * POST { action: "unsubscribe", endpoint | id }      stop them for a browser (a device id from GET needs the owner)
 * POST { action: "test", endpoint }                  send this browser one test notification
 * POST { action: "test-device", id }                ring one device from the list, saying which entry it is (the owner's; rule 223)
 * POST { action: "device-kind", id, kind: "phone"|"computer" }   what a device on the list is, for one that says it is a Mac (the owner's; rule 223)
 * POST { action: "alerts-to", to: "both"|"phone"|"telegram"|"hermes" }   where the network's alerts go (the owner's; rule 197)
 * POST { action: "test-hermes" }                     send one test alert to the Hermes phone app (the owner's; rule 206)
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
      finished: foldFinished(b.items.filter((i) => i.state === "done" && (i.at ?? 0) > now - DAY)).items.slice(0, 12),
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

// the page asks every ten seconds; who has the app and which Bots answer on Telegram changes rarely
let alertsCache: { at: number; to: string; view: Awaited<ReturnType<typeof readAlerts>> } | null = null;
async function alertsView(fresh = false) {
  const to = effectiveNetSettings().alertsTo;
  if (fresh || !alertsCache || alertsCache.to !== to || Date.now() - alertsCache.at > 20_000) alertsCache = { at: Date.now(), to, view: await readAlerts() };
  return alertsCache.view;
}
async function readAlerts() {
  const { alertsTo: to, chatId, botToken } = effectiveNetSettings();
  const [viaHome, phones, app, machines, devices] = await Promise.all([
    import("@/lib/netAlerts").then((m) => m.onlyHomeTells()).catch(() => false),
    ownerPhones().catch(() => 0),
    import("@/lib/hermesPush").then((m) => m.hermesPushMachines()).catch(() => []),
    import("@/lib/controls").then((m) => m.controlMachines()).catch(() => []),
    ownerDevices().catch(() => []),
  ]);
  const unsure = devices.find(maybePhone)?.label ?? null;
  const hermes = app[0]?.label ?? null;
  const bots = machines.filter((m) => m.online).flatMap((m) => m.bots.filter((b) => b.name === "default").map((b) => ({ label: m.label, telegram: b.set?.telegram })));
  return { to, phones, hermes, viaHome, say: alertsToSay(to, phones, hermes, viaHome, unsure), retire: telegramRetire({ telegramSet: Boolean(chatId || botToken), to, phones, hermes, bots }) };
}

export async function POST(req: Request) {
  let b: { action?: string; subscription?: unknown; label?: string; endpoint?: string; id?: string; to?: string; touch?: unknown; kind?: string };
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
      const r = await subscribePush(b.subscription, b.label, me.id === "owner" ? undefined : { id: me.id, name: me.name }, b.touch);
      return Response.json({ ok: true, ...r });
    }
    if (b.action === "known") return Response.json({ ok: true, ...(await knownPush(b.endpoint, b.label, me.id === "owner" ? undefined : me.id, b.touch)) });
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
    if (b.action === "test-device" || b.action === "device-kind") {
      if (me.role !== "owner") return Response.json({ error: "The list of devices is the owner's." }, { status: 403 });
      const id = typeof b.id === "string" ? b.id : "";
      if (!/^[0-9a-f]{12}$/.test(id)) return Response.json({ error: "id required" }, { status: 400 });
      if (b.action === "device-kind") {
        if (b.kind !== "phone" && b.kind !== "computer") return Response.json({ error: "kind must be phone or computer" }, { status: 400 });
        const r = await sayDevice(id, b.kind);
        return Response.json({ ok: true, ...r, alerts: await alertsView(true) });
      }
      const r = await testDevice(id);
      return r.sent ? Response.json({ ok: true, label: r.label, said: `Sent to ${r.label}. See which of your devices rings.` }) : Response.json({ error: r.gone ? `${r.label} no longer takes notifications, so it was taken off the list. Switch them on again on that device.` : "The notification service didn't accept it. Try again in a minute." }, { status: 502 });
    }
    if (b.action === "alerts-to") {
      // rule 197: where the network's alerts go is the owner's setting, like the rest of Settings → Network
      if (me.role !== "owner") return Response.json({ error: "Where alerts go is the owner's setting." }, { status: 403 });
      if (!ALERTS_TO.some((x) => x === b.to)) return Response.json({ error: "to must be both, phone, telegram or hermes" }, { status: 400 });
      await writeNetSettings({ alertsTo: cleanAlertsTo(b.to) }, me.name || "owner");
      return Response.json({ ok: true, alerts: await alertsView(true) });
    }
    if (b.action === "test-hermes") {
      if (me.role !== "owner") return Response.json({ error: "The Hermes app is the owner's." }, { status: 403 });
      const { checkHermesPush, readHermesPush, sendHermes } = await import("@/lib/hermesPush");
      // paired a moment ago: ask this machine's Hermes now instead of waiting for the next look
      if (!readHermesPush()?.ready) await checkHermesPush().catch(() => null);
      alertsCache = null;
      const r = await sendHermes({ title: "Daedalus", body: "Alerts reach the Hermes app.", url: "/inbox" });
      return r.ok ? Response.json({ ok: true, said: `Sent ${r.detail}. If nothing shows, allow notifications for Hermes on the phone.` }) : Response.json({ error: r.tried ? `${r.detail[0].toUpperCase()}${r.detail.slice(1)}.` : "No machine's Hermes has a phone paired yet. In the Hermes app, add the Hermes that answers the Hub, then try again." }, { status: 502 });
    }
    return Response.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
