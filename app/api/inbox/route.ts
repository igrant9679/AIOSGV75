import { boardFor } from "@/lib/board";
import { currentBoard, freshBoard } from "@/lib/boardCache";
import { INBOX_SHOW_MS } from "@/lib/boardCacheRules";
import { ALERT_DRAFTS, ALERT_GATHERS, ALERT_WAITS, alertsDraftsSay, alertsGatherSay, alertsWaitSay, BRIEF_HOURS, briefFrom, cleanAlertsDrafts, cleanAlertsGather, cleanAlertsWait, foldFinished } from "@/lib/inboxRules";
import { answerParts } from "@/lib/answerParts";
import { isOn, lightRun, nameRuns, type PilotView } from "@/lib/autopilotViewRules";
import { doneLines } from "@/lib/gotDone";
import { actorOf } from "@/lib/people";
import { byNeed, byNewest, untilSay } from "@/lib/snoozeRules";
import { knownPush, ownerDevices, ownerPhones, pushPublicKey, pushView, sayDevice, sendPush, sparedToday, subscribePush, testDevice, unsubscribePush } from "@/lib/push";
import { ALERTS_TO, alertsToSay, cleanAlertsTo, maybePhone } from "@/lib/alertRouteRules";
import { telegramRetire } from "@/lib/hermesPushRules";
import { moduleOn } from "@/lib/modules";
import { waitsElsewhere } from "@/lib/netWaits";
import { effectiveNetSettings, writeNetSettings } from "@/lib/netSettings";

export const dynamic = "force-dynamic";

/**
 * The Inbox (rule 86): what waits on you, made for a phone, and the morning brief.
 * GET [?since=<ms>] [&fresh=1]  → { at, checking? (the list is a few minutes old and a new one is being made: ask again in a few seconds; rule 228), me, waiting[], snoozed[] (put off by the owner, the next to come back first: each with snooze.until; rule 275), failed[], offers[] (what finished sessions offer to do next, each with a "Do it": rule 262), finished[] (newest 12 of the last day, an update as one line and without read-only looks: rule 224), running, pilots[] (sessions on Autopilot on every machine, the owner's only: rule 276), brief, push: { publicKey, devices[] }, alerts?, notes[] }
 *                      Items are the Board's own (same ids, same action buttons). `brief` covers the last 16 hours unless `since` says otherwise; brief.written { text (Markdown), at, marks? (its points that are done: rule 270) } is today's written brief, the owner's only (rule 238).
 *                      `fresh=1` waits for a list made after this call (right after an action).
 *                      `alerts` { to: "both"|"phone"|"telegram"|"hermes", phones, hermes (the machine whose Hermes the phone app is paired with), viaHome (rule 221: the owner's own network passes this one's alerts on), say, retire[] (what is left before Telegram can go) } is the owner's only (rules 197, 206).
 *                      `elsewhere[]` (rule 382, the owner's): what waits on them in the other networks they manage, in numbers: { id, name, href?, at, waiting, holds, kinds[] {label, n, holds} }.
 *     &have=<tags>      the page's own way (rules 286, 386): only the parts that changed since what it has; a card of an Autopilot run names it ({ id, host }),
 *                      the runs stand once in `pilots`, without the lines of what they got done (GET /api/autopilot?story=). Without `have`: everything, whole.
 * POST { action: "subscribe", subscription: { endpoint, keys: { p256dh, auth } }, label?, touch? }   this browser wants phone notifications (`touch`: it has a touch screen)
 * POST { action: "known", endpoint, label?, touch? }   is this browser's address on the list? → { known, id } (a wrong name is put right)
 * POST { action: "unsubscribe", endpoint | id }      stop them for a browser (a device id from GET needs the owner)
 * POST { action: "test", endpoint }                  send this browser one test notification
 * POST { action: "test-device", id }                ring one device from the list, saying which entry it is (the owner's; rule 223)
 * POST { action: "device-kind", id, kind: "phone"|"computer" }   what a device on the list is, for one that says it is a Mac (the owner's; rule 223)
 * POST { action: "alerts-to", to: "both"|"phone"|"telegram"|"hermes" }   where the network's alerts go (the owner's; rule 197)
 * POST { action: "alerts-wait", minutes: 0|5|10 }    how long a question waits before it rings, for whoever sits at its session (the owner's; rule 259)
 * POST { action: "alerts-gather", minutes: 0|10|30 } after a ring, how long whatever starts waiting is gathered into one alert (the owner's; rule 264)
 * POST { action: "alerts-drafts", minutes: 0|180 } updates that were written by themselves: each rings, or together (the owner's; rule 290)
 * POST { action: "brief-point", id: "p3", at: <brief.written.at>, done }   tick a point of today's written brief, or open it again (the owner's; rule 270)
 * POST { action: "snooze", id, until }               put a waiting, failed or offered item off until a time (ms), or bring it back (until: 0); the owner's (rule 275)
 * POST { action: "test-hermes" }                     send one test alert to the Hermes phone app (the owner's; rule 206)
 */
const DAY = 24 * 3600e3;

export async function GET(req: Request) {
  try {
    const q = new URL(req.url).searchParams;
    const page = q.get("have") !== null;
    // a page asks every ten seconds: by the minute the brief is the same, and isn't sent again (rule 386)
    const since = Number(q.get("since")) || (page ? Math.floor(Date.now() / 60_000) * 60_000 - BRIEF_HOURS * 3600e3 : undefined);
    const me = await actorOf(req);
    const [{ board, old }, push, agents, alerts, written, elsewhere] = await Promise.all([
      q.get("fresh") === "1" ? freshBoard().then((board) => ({ board, old: false })) : currentBoard(INBOX_SHOW_MS),
      pushView().catch(() => ({ publicKey: null, devices: [] })),
      me.role === "owner" ? import("@/lib/agentWaiting").then((m) => m.agentDayView(true)).catch(() => null) : null,
      me.role === "owner" ? alertsView() : undefined,
      me.role === "owner" ? import("@/lib/morning").then((m) => m.todaysBrief()).catch(() => null) : null,
      me.role === "owner" ? waitsElsewhere().catch(() => []) : [],
    ]);
    const now = Date.now();
    const b = boardFor(board, me.role);
    const did = await doneLines(b.items, me.role);
    const runs = pilotsOf(b.items);
    const list = (items: typeof b.items) => (page ? nameRuns(items, runs) : items);
    return answerParts(req, {
      at: b.at,
      ...(old && now - b.at > 60_000 ? { checking: true } : {}),
      me: { name: me.name, role: me.role },
      waiting: list(b.items.filter((i) => i.state === "waiting").sort(byNeed)),
      snoozed: list(b.items.filter((i) => i.state === "snoozed").sort((x, y) => (x.snooze?.until ?? 0) - (y.snooze?.until ?? 0))),
      failed: list(b.items.filter((i) => i.state === "failed").slice(0, 20)),
      offers: b.items.filter((i) => i.id.startsWith("next:") && (i.back ?? i.at ?? 0) > now - DAY && i.state === "done").sort(byNewest).slice(0, 12),
      finished: foldFinished(b.items.filter((i) => i.state === "done" && !i.id.startsWith("next:") && (i.at ?? 0) > now - DAY)).items.slice(0, 12),
      running: b.counts.running,
      ...(elsewhere.length ? { elsewhere } : {}),
      pilots: page ? runs.map(lightRun) : runs,
      brief: { ...briefFrom({ ...b, elsewhere }, now, since, did), agents, written },
      push: { publicKey: push.publicKey, devices: me.role === "owner" ? push.devices : push.devices.filter((d) => d.person === me.name) },
      alerts,
      notes: b.notes,
    });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

/** Rule 276: the sessions that are on Autopilot now, each once (one that keeps something for the owner is on the list above too). */
const pilotsOf = (items: { pilot?: PilotView }[]): PilotView[] => [...new Map(items.flatMap((i) => (i.pilot && isOn(i.pilot) ? [[i.pilot.id, i.pilot] as const] : []))).values()];

// the page asks every ten seconds; who has the app and which Bots answer on Telegram changes rarely
let alertsCache: { at: number; to: string; view: Awaited<ReturnType<typeof readAlerts>> } | null = null;
let reading: Promise<unknown> | null = null;
async function alertsView(fresh = false) {
  const to = effectiveNetSettings().alertsTo;
  const read = async () => (alertsCache = { at: Date.now(), to, view: await readAlerts() }).view;
  if (fresh || !alertsCache || alertsCache.to !== to || Date.now() - alertsCache.at > INBOX_SHOW_MS) return read();
  // read again behind the answer: it takes a second or two and rarely changes (rule 228)
  if (Date.now() - alertsCache.at > 20_000) reading ??= read().catch(() => {}).finally(() => (reading = null));
  return alertsCache.view;
}
async function readAlerts() {
  const { alertsTo: to, alertsWait: wait, alertsGather: gather, alertsDrafts: drafts, chatId, botToken } = effectiveNetSettings();
  const [spared, viaHome, phones, app, machines, devices] = await Promise.all([
    sparedToday().catch(() => 0),
    import("@/lib/netAlerts").then((m) => m.onlyHomeTells()).catch(() => false),
    ownerPhones().catch(() => 0),
    import("@/lib/hermesPush").then((m) => m.hermesPushMachines()).catch(() => []),
    import("@/lib/controls").then((m) => m.controlMachines()).catch(() => []),
    ownerDevices().catch(() => []),
  ]);
  const unsure = devices.find(maybePhone)?.label ?? null;
  const hermes = app[0]?.label ?? null;
  const bots = machines.filter((m) => m.online).flatMap((m) => m.bots.filter((b) => b.name === "default").map((b) => ({ label: m.label, telegram: b.set?.telegram })));
  return { to, wait, waitSay: alertsWaitSay(wait, spared), ...(viaHome ? {} : { gather, gatherSay: alertsGatherSay(gather) }), ...(moduleOn("teamsupdates") ? { drafts, draftsSay: alertsDraftsSay(drafts) } : {}), phones, hermes, viaHome, say: alertsToSay(to, phones, hermes, viaHome, unsure), retire: telegramRetire({ telegramSet: Boolean(chatId || botToken), to, phones, hermes, bots }) };
}

export async function POST(req: Request) {
  let b: { action?: string; subscription?: unknown; label?: string; endpoint?: string; id?: string; to?: string; touch?: unknown; kind?: string; minutes?: unknown; at?: unknown; done?: unknown; until?: unknown };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    const me = await actorOf(req);
    if (b.action !== "key" && b.action !== "known") alertsCache = null; // what it says may change with this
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
    if (b.action === "brief-point") {
      // rule 270: a point of today's brief is done (or not after all): the owner's brief, the owner's tick
      if (me.role !== "owner") return Response.json({ error: "The brief is the owner's." }, { status: 403 });
      if (typeof b.id !== "string" || !/^p\d{1,3}$/.test(b.id) || typeof b.at !== "number" || typeof b.done !== "boolean") return Response.json({ error: "id, at and done required" }, { status: 400 });
      const { markPoints } = await import("@/lib/morningOnce");
      const ok = await markPoints(b.at, { [b.id]: { done: b.done, by: "you", at: Date.now() } });
      return ok ? Response.json({ ok: true }) : Response.json({ error: "A newer brief stands here now." }, { status: 409 });
    }
    if (b.action === "snooze") {
      if (me.role !== "owner") return Response.json({ error: "Snoozing is the owner's." }, { status: 403 });
      const { snoozeItem } = await import("@/lib/snooze");
      const r = await snoozeItem(b.id, b.until);
      return Response.json({ ok: true, ...r, said: r.until ? `Snoozed until ${untilSay(r.until, Date.now())}.` : "Back on the list." });
    }
    if (b.action === "alerts-to") {
      // rule 197: where the network's alerts go is the owner's setting, like the rest of Settings → Network
      if (me.role !== "owner") return Response.json({ error: "Where alerts go is the owner's setting." }, { status: 403 });
      if (!ALERTS_TO.some((x) => x === b.to)) return Response.json({ error: "to must be both, phone, telegram or hermes" }, { status: 400 });
      await writeNetSettings({ alertsTo: cleanAlertsTo(b.to) }, me.name || "owner");
      return Response.json({ ok: true, alerts: await alertsView(true) });
    }
    if (b.action === "alerts-wait") {
      if (me.role !== "owner") return Response.json({ error: "When your phone rings is the owner's setting." }, { status: 403 });
      if (!ALERT_WAITS.some((x) => x === b.minutes)) return Response.json({ error: "minutes must be 0, 5 or 10" }, { status: 400 });
      await writeNetSettings({ alertsWait: cleanAlertsWait(b.minutes) }, me.name || "owner");
      return Response.json({ ok: true, alerts: await alertsView(true) });
    }
    if (b.action === "alerts-gather") {
      if (me.role !== "owner") return Response.json({ error: "When your phone rings is the owner's setting." }, { status: 403 });
      if (!ALERT_GATHERS.some((x) => x === b.minutes)) return Response.json({ error: "minutes must be 0, 10 or 30" }, { status: 400 });
      await writeNetSettings({ alertsGather: cleanAlertsGather(b.minutes) }, me.name || "owner");
      return Response.json({ ok: true, alerts: await alertsView(true) });
    }
    if (b.action === "alerts-drafts") {
      if (me.role !== "owner") return Response.json({ error: "When your phone rings is the owner's setting." }, { status: 403 });
      if (!ALERT_DRAFTS.some((x) => x === b.minutes)) return Response.json({ error: "minutes must be 0 or 180" }, { status: 400 });
      await writeNetSettings({ alertsDrafts: cleanAlertsDrafts(b.minutes) }, me.name || "owner");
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
