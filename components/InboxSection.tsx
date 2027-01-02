"use client";

import { counted } from "@/lib/countWords";
import Link from "next/link";
import CardLink from "./hub/CardLink";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ACCENTS } from "@/lib/accents";
import { askByAsk, isBlocked, isSparing, isStuck, putRuns, type PilotView } from "@/lib/autopilotViewRules";
import { SOON_MS } from "@/lib/deadlineRules";
import type { BoardItem } from "@/lib/board";
import { askedIn, roundIn, type Brief } from "@/lib/inboxRules";
import { firstPoints, plainWords } from "@/lib/morningRules";
import { briefParts, briefState, type PointMarks } from "@/lib/briefPointRules";
import BriefPoints from "./BriefPoints";
import { keptRound, startRound, type Round } from "@/lib/oneByOneRules";
import { byNeed, holdSay } from "@/lib/snoozeRules";
import { glyphOf } from "@/lib/glyphRules";
import { sessionHref } from "@/lib/sessionAddress";
import { waitFilters, waitGroup, type WaitGroup } from "@/lib/waitGroups";
import Markdown from "./Markdown";
import Anchor from "./ui/Anchor";
import Glyph from "./ui/Glyph";
import Nothing from "./ui/Nothing";
import { ago } from "./hub/common";
import { NotifySent } from "./hub/NotifySent";
import OtherNetworks from "./hub/OtherNetworks";
import type { NetWaits } from "@/lib/netWaitsRules";
import { qrPath } from "@/lib/qr";
import { Btn, Card, FoldCard, FullWords, post } from "./InboxParts";
import { DraftCard } from "./hub/DraftCard";
import { recount } from "./useWaiting";
import { SignInsCard } from "./hub/SignInsCard";
import { withGroups } from "@/lib/signInGroupRules";
import { OneByOne } from "./hub/OneByOne";
import { LOOK_AGAIN, PilotsOn } from "./hub/Pilot";
import { SnoozeButton, SnoozedList, type SnoozeMsg } from "./hub/SnoozeButton";
import { AskedCard, Waiting } from "./hub/WaitingCard";
import { useMe } from "./hub/PeoplePanel";
import { useSettled } from "./hub/promptsOnPage";
import { useParts } from "./hub/useParts";
import { parseRef } from "@/lib/draftRules";
import { alertsElsewhere, deviceBypassed, deviceSays, deviceState, isPhoneLabel, type AlertsTo } from "@/lib/alertRouteRules";
import { deviceLabel, deviceTouch, takeInboxAlertsAway } from "./deviceSelf";
import { SetupLeftLine } from "./SetupLeft";
import RemoveButton from "./ui/RemoveButton";
import type { RetireStep } from "@/lib/hermesPushRules";

/**
 * The Inbox (rule 86): what waits on you, made for a phone held in one hand. One column, big buttons, the
 * Board's own items and actions (nothing here can do what the Board can't). The morning brief comes under the number that
 * waits; at the end, notifications for this device. On a wide screen what is only read stands beside the list (rule 260).
 */
interface View {
  at: number;
  /** an older list, shown while a new one is made (rule 228) */
  checking?: boolean;
  me: { name: string; role: "owner" | "member" | "viewer" };
  waiting: BoardItem[];
  /** put off until later (rule 275); an older machine has none */
  snoozed?: BoardItem[];
  failed: BoardItem[];
  /** what finished sessions offer to do next (rule 262); an older machine has them among `finished` */
  offers?: BoardItem[];
  finished: BoardItem[];
  running: number;
  /** what waits in the other networks the owner manages, in numbers (rule 382) */
  elsewhere?: NetWaits[];
  /** sessions on Autopilot, on every machine (rule 276); an older machine has none */
  pilots?: PilotView[];
  brief: Brief;
  push: { publicKey: string | null; devices: { id: string; label: string; person?: string; at: number; /** says it is a Mac, may be an iPad or iPhone (rule 223) */ unsure?: boolean }[] };
  /** rule 197, the owner's only */
  alerts?: { to: AlertsTo; /** rule 259; an older machine doesn't say it */ wait?: number; waitSay?: string; /** rule 264 */ gather?: number; gatherSay?: string; /** rule 290 */ drafts?: number; draftsSay?: string; phones: number; hermes?: string | null; viaHome?: boolean; say: string; retire?: RetireStep[] };
  notes: string[];
  error?: string;
}

// ─── notifications on this device ───
const keyBytes = (b64u: string) => Uint8Array.from(atob(b64u.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const b64u = (buf: ArrayBuffer | null) => (buf ? btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : "");
/** A device that is a phone or tablet, by the label it signed up with (deviceLabel). */
const isPhone = isPhoneLabel;

/**
 * Rule 119: no phone gets notifications yet (the only one signed up was a Windows browser), and a phone needs the web
 * front, a passkey of its own and this page. One scan does all three: a one-time setup code (15 minutes, the same as
 * Fleet → Web front's) in the link's fragment, which the front's sign-in page fills in and then brings the phone here.
 * Shown on a machine only: the setup code is made there, and the web front refuses /api/web-front.
 */
function AddPhone() {
  const [link, setLink] = useState<{ url: string; until: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!link) return;
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [link]);
  const make = async () => {
    setBusy(true);
    setErr(null);
    const r = (await post("/api/web-front", { action: "setup-code" })) as { code?: string; url?: string | null; error?: string };
    setBusy(false);
    if (!r.code || !r.url) return setErr(r.error ?? "This machine isn't connected to the web front (Fleet → Web front).");
    setLink({ url: `${String(r.url).replace(/\/+$/, "")}/_front/login#setup=${encodeURIComponent(r.code)}&next=/inbox`, until: Date.now() + 15 * 60_000 });
    setNow(Date.now());
  };
  const expired = link && now > link.until;
  const qr = link && !expired ? qrPath(link.url) : null;
  return (
    <div className="machine-only mt-3 border-t border-line pt-3">
      <p className="text-[12px] font-medium text-ink">Add your phone</p>
      <p className="mt-1 text-[12px] leading-relaxed text-ink-dim">
        {qr
          ? "Point your phone's camera at this code and open the link. It signs the phone in to the web front with a passkey of its own (the code works once, for 15 minutes) and opens this Inbox there: then choose Switch on. On an iPhone, first tap Share → Add to Home Screen, open Daedalus from the home screen, sign in with the passkey and switch on there."
          : "No phone gets your notifications yet. Show a code here and scan it with your phone: it signs the phone in to the web front and brings it to this Inbox, where you switch notifications on."}
      </p>
      {qr && (
        <div className="mt-3 inline-block rounded-lg bg-white p-2">
          <svg viewBox={`0 0 ${qr.size} ${qr.size}`} width={220} height={220} role="img" aria-label="Code to scan with your phone" shapeRendering="crispEdges">
            <rect width={qr.size} height={qr.size} fill="#fff" />
            <path d={qr.d} fill="#000" />
          </svg>
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Btn small disabled={busy} onClick={() => void make()}>
          {busy ? "Making a code…" : qr ? "New code" : expired ? "The code ran out: show a new one" : "Show a code for my phone"}
        </Btn>
        {qr && link && <span className="text-[11px] text-ink-faint">Works for {Math.max(1, Math.round((link.until - now) / 60_000))} more min, once.</span>}
      </div>
      {err && <p className="mt-2 text-[12px]" style={{ color: ACCENTS.rose.base }}>{err}</p>}
    </div>
  );
}

/** Rule 197: where the network's alerts go. The owner's; the sentence under it says what the choice does now. */
const ALERT_CHOICES: { to: AlertsTo; label: string }[] = [
  { to: "phone", label: "Phone" },
  { to: "hermes", label: "Hermes app" },
  { to: "telegram", label: "Telegram" },
  { to: "both", label: "Both" },
];
function AlertsToChoice({ alerts, reload }: { alerts: NonNullable<View["alerts"]>; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const testApp = async () => {
    setBusy(true);
    setErr(null);
    setSaid("Sending… Hermes takes about ten seconds to start.");
    const r = await post("/api/inbox", { action: "test-hermes" });
    setSaid(r.error ? null : (r.said ?? "Sent."));
    if (r.error) setErr(r.error);
    setBusy(false);
    reload();
  };
  const pick = async (to: AlertsTo) => {
    if (to === alerts.to || busy) return;
    setBusy(true);
    setErr(null);
    const r = await post("/api/inbox", { action: "alerts-to", to });
    if (r.error) setErr(r.error);
    setBusy(false);
    reload();
  };
  return (
    <div className="mt-3 border-t border-line pt-2">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[12px] font-medium text-ink">Alerts go to</p>
        <span className="studio-seg" role="group" aria-label="Alerts go to">
          {ALERT_CHOICES.map((c) => (
            <button key={c.to} type="button" aria-pressed={alerts.to === c.to} disabled={busy} onClick={() => void pick(c.to)}>
              {c.label}
            </button>
          ))}
        </span>
      </div>
      <p className="mt-1 text-[12px] leading-relaxed text-ink-dim">{alerts.say}</p>
      <MinutesChoice action="alerts-wait" ask="While you are at a session, its question rings" choices={WAIT_CHOICES} now={alerts.wait} say={alerts.waitSay} reload={reload} />
      <MinutesChoice action="alerts-gather" ask="Alerts close together ring" choices={GATHER_CHOICES} now={alerts.gather} say={alerts.gatherSay} reload={reload} />
      <MinutesChoice action="alerts-drafts" ask="Updates written by themselves ring" choices={DRAFT_CHOICES} now={alerts.drafts} say={alerts.draftsSay} reload={reload} />
      {(alerts.hermes || alerts.to === "hermes") && (
        <div className="mt-2">
          <Btn small disabled={busy} onClick={() => void testApp()}>Send a test to the Hermes app</Btn>
        </div>
      )}
      {said && <p className="mt-1 text-[12px] text-ink-dim">{said}</p>}
      {err && <p className="mt-1 text-[12px]" style={{ color: ACCENTS.rose.base }}>{err}</p>}
    </div>
  );
}

/** Rule 259: does a question wait a little for whoever sits at its session, and what that kept quiet today. */
const WAIT_CHOICES = [
  { minutes: 0, label: "At once" },
  { minutes: 5, label: "After 5 min" },
  { minutes: 10, label: "After 10 min" },
];
/** Rule 264: is what starts waiting soon after a ring gathered into one. */
const GATHER_CHOICES = [
  { minutes: 0, label: "Each one" },
  { minutes: 10, label: "Once in 10 min" },
  { minutes: 30, label: "Once in 30 min" },
];
/** Rule 290: do updates that were written by themselves ring one by one, or together. */
const DRAFT_CHOICES = [
  { minutes: 0, label: "Each one" },
  { minutes: 180, label: "Once in 3 hours" },
];
/** One of a few numbers of minutes, saved at once. An older machine doesn't say `now`: then there is nothing to choose. */
function MinutesChoice({ action, ask, choices, now, say, reload }: { action: string; ask: string; choices: { minutes: number; label: string }[]; now?: number; say?: string; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (now === undefined) return null;
  const pick = async (minutes: number) => {
    if (minutes === now || busy) return;
    setBusy(true);
    setErr(null);
    const r = await post("/api/inbox", { action, minutes });
    if (r.error) setErr(r.error);
    setBusy(false);
    reload();
  };
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[12px] font-medium text-ink">{ask}</p>
        <span className="studio-seg" role="group" aria-label={ask}>
          {choices.map((c) => (
            <button key={c.minutes} type="button" aria-pressed={now === c.minutes} disabled={busy} onClick={() => void pick(c.minutes)}>
              {c.label}
            </button>
          ))}
        </span>
      </div>
      <p className="mt-1 text-[12px] leading-relaxed text-ink-dim">{say}</p>
      {err && <p className="mt-1 text-[12px]" style={{ color: ACCENTS.rose.base }}>{err}</p>}
    </div>
  );
}

/** What is left before the Telegram bot can go (rule 206). Daedalus does none of it by itself. */
function RetireTelegram({ steps }: { steps: RetireStep[] }) {
  const left = steps.filter((s) => s.state !== "done").length;
  return (
    <details className="mt-3 border-t border-line pt-2">
      <summary className="cursor-pointer text-[12px] font-medium text-ink">{`Doing without Telegram: ${left === 0 ? "ready" : `${left} of ${steps.length} left`}`}</summary>
      <ul className="mt-2 flex flex-col gap-2">
        {steps.map((s) => (
          <li key={s.id} className="flex items-start gap-2 text-[12px] leading-relaxed text-ink-dim">
            <span className="mt-[3px] shrink-0 text-[10px] font-medium uppercase" style={{ color: s.state === "done" ? ACCENTS.lime.base : s.state === "todo" ? ACCENTS.amber.base : ACCENTS.cyan.base, minWidth: "2.9rem" }}>
              {s.state === "done" ? "Done" : s.state === "todo" ? "To do" : "Check"}
            </span>
            <span className="min-w-0">
              {s.text}
              {s.href && (
                <>
                  {" "}
                  <Link href={s.href} className="underline">{s.link ?? "Open"}</Link>
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function Notifications({ view, reload }: { view: View; reload: () => void }) {
  const [state, setState] = useState<"checking" | "unsupported" | "ios-install" | "off" | "on" | "lost" | "elsewhere" | "blocked">("checking");
  const [endpoint, setEndpoint] = useState<string | null>(null);
  /** this device's own line in the list */
  const [mineId, setMineId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [listMsg, setListMsg] = useState<{ text: string; bad?: boolean } | null>(null);

  const networkKey = view.push.publicKey;
  const check = useCallback(async () => {
    const ios = /^(iPhone|iPad)/.test(deviceLabel());
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return setState(ios ? "ios-install" : "unsupported");
    if (Notification.permission === "denied") return setState("blocked");
    const reg = await navigator.serviceWorker.getRegistration("/inbox-sw.js");
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    setEndpoint(sub?.endpoint ?? null);
    const mine = Boolean(sub) && Notification.permission === "granted";
    // the browser's word isn't enough: Daedalus may have dropped this device, or it may follow another network
    const r = sub && mine ? await post("/api/inbox", { action: "known", endpoint: sub.endpoint, label: deviceLabel(), touch: deviceTouch() }) : null;
    setMineId(r?.known ? (r.id ?? null) : null);
    setState(deviceState({ mine, known: typeof r?.known === "boolean" ? r.known : null, sameNetwork: !sub || b64u(sub.options.applicationServerKey) === networkKey }));
  }, [networkKey]);
  useEffect(() => {
    void check().catch(() => setState("unsupported"));
  }, [check]);

  const on = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const k = await post("/api/inbox", { action: "key" });
      if (!k.publicKey) throw new Error(k.error ?? "This machine couldn't make a notification key.");
      const reg = await navigator.serviceWorker.register("/inbox-sw.js");
      await navigator.serviceWorker.ready;
      if ((await Notification.requestPermission()) !== "granted") {
        setState(Notification.permission === "denied" ? "blocked" : "off");
        throw new Error("Notifications weren't allowed for this site.");
      }
      let sub = await reg.pushManager.getSubscription();
      // a subscription made for another network's key can't be reused: one browser follows one network
      // nor can one Daedalus dropped: the push service may have ended it, so a fresh one is made
      if (sub && (state === "lost" || b64u(sub.options.applicationServerKey) !== k.publicKey)) {
        await sub.unsubscribe();
        sub = null;
      }
      sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(k.publicKey) });
      const r = await post("/api/inbox", { action: "subscribe", subscription: sub.toJSON(), label: deviceLabel(), touch: deviceTouch() });
      if (r.error) throw new Error(r.error);
      setMineId(r.id ?? null);
      setEndpoint(sub.endpoint);
      setState("on");
      const computer = !isPhone(deviceLabel()) && !view.push.devices.some((d) => isPhone(d.label));
      setMsg({ text: computer && view.me.role === "owner" ? "On for this computer, while its browser runs. Your phone and iPad are signed up on their own: open Daedalus on them, Inbox, Switch on." : view.me.role === "viewer" ? "On. This device gets the morning brief." : "On. This device is told when something starts waiting on you, and gets the morning brief." });
      reload();
    } catch (e) {
      setMsg({ text: (e as Error).message, bad: true });
    }
    setBusy(false);
  };
  const off = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/inbox-sw.js");
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        await post("/api/inbox", { action: "unsubscribe", endpoint: sub.endpoint });
        await sub.unsubscribe();
      }
      setEndpoint(null);
      setState("off");
      reload();
    } catch (e) {
      setMsg({ text: (e as Error).message, bad: true });
    }
    setBusy(false);
  };
  const test = async () => {
    if (!endpoint) return;
    setBusy(true);
    const r = await post("/api/inbox", { action: "test", endpoint });
    setMsg(r.error ? { text: r.error, bad: true } : { text: "Sent. It should appear in a few seconds." });
    setBusy(false);
  };
  const owner = view.me.role === "owner";
  // a viewer can't answer, so nothing "waits on" them: they get the brief only; nobody but the owner gets the owner's alerts
  const viewer = view.me.role === "viewer";
  // rule 221: the owner's own network passes this one's alerts on, so the switches here would only take a phone away from it
  const viaHome = owner && Boolean(view.alerts?.viaHome) && state !== "on";
  const bypassed = owner && state === "on" && view.alerts ? deviceBypassed(view.alerts.to, view.alerts.hermes) : null;
  const sendHere = async () => {
    setBusy(true);
    const r = await post("/api/inbox", { action: "alerts-to", to: "phone" });
    setMsg(r.error ? { text: r.error, bad: true } : { text: "Your alerts now come to this device." });
    setBusy(false);
    reload();
  };
  const [told, setTold] = useState<string[]>([]);
  const onList = async (body: object, said?: string, id?: string) => {
    setBusy(true);
    setListMsg(null);
    const r = await post("/api/inbox", body);
    setListMsg(r.error ? { text: r.error, bad: true } : { text: said ?? r.said ?? "Done." });
    if (id && !r.error) setTold((t) => [...t, id]);
    setBusy(false);
    reload();
  };
  const devices = view.push.devices;
  const says = deviceSays({
    state,
    others: devices.filter((d) => d.id !== mineId && !(owner && d.person)).length,
    phone: isPhone(deviceLabel()),
    viewer,
    viaHome,
    elsewhere: owner && view.alerts ? alertsElsewhere(view.alerts.to, view.alerts.hermes) : null,
    unsure: owner && devices.some((d) => d.unsure && !d.person && !told.includes(d.id)),
  });
  return (
    <FoldCard id="notifications" title="Notifications on this device" says={says}>
      <p className="text-[12px] leading-relaxed text-ink-dim">
        {viaHome && view.alerts?.say}
        {!viaHome && state === "on" &&
          (viewer
            ? "On. Each morning you get the brief: what happened overnight and what waits."
            : bypassed
              ? bypassed
              : owner
              ? "On. You are told when something starts waiting on you, and each morning what happened overnight. Quiet hours and the brief's time are the ones set for Talos (Fleet)."
              : "On. You are told when something starts waiting in your Inbox, and each morning what happened overnight.")}
        {!viaHome && state === "off" && (viewer ? "Off. Switch them on to get the morning brief." : "Off. Switch them on to be told when something starts waiting on you, and to get the morning brief.")}
        {!viaHome && state === "lost" && "This device allows notifications, but Daedalus doesn't have it on its list, so nothing reaches it. Switch them on again."}
        {!viaHome && state === "elsewhere" && "This device gets another of your networks' notifications. Switching on here moves it to this network."}
        {!viaHome && state === "checking" && "Checking…"}
        {!viaHome && state === "blocked" && "This browser has notifications blocked for this site. Allow them in the browser's site settings, then come back."}
        {!viaHome && state === "unsupported" && "This browser can't receive notifications from a web page."}
        {!viaHome && state === "ios-install" && "On an iPhone or iPad: tap Share, then Add to Home Screen, open Daedalus from the home screen, and switch notifications on there."}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {!viaHome && (state === "off" || state === "lost" || state === "elsewhere") && (
          <Btn kind={state === "elsewhere" ? undefined : "primary"} disabled={busy} onClick={() => void on()}>
            {busy ? "Switching on…" : state === "elsewhere" ? "Move it to this network" : "Switch on"}
          </Btn>
        )}
        {bypassed && (isPhone(deviceLabel()) || (view.alerts?.phones ?? 0) > 0) && (
          <Btn kind="primary" small disabled={busy} onClick={() => void sendHere()}>
            Send my alerts here
          </Btn>
        )}
        {state === "on" && (
          <>
            <Btn small disabled={busy} onClick={() => void test()}>
              Send a test
            </Btn>
            <Btn small disabled={busy} onClick={() => void off()}>
              Switch off
            </Btn>
          </>
        )}
      </div>
      {msg && <p className="mt-2 text-[12px]" style={{ color: msg.bad ? ACCENTS.rose.base : ACCENTS.lime.base }}>{msg.text}</p>}
      {owner && !viaHome && !view.push.devices.some((d) => isPhone(d.label)) && <AddPhone />}
      {view.push.devices.length > 0 && (
        <div className="mt-3 border-t border-line pt-2">
          <p className="text-[11px] text-ink-faint">{owner ? "Devices that get notifications" : "Your devices"}</p>
          {view.push.devices.map((d) => (
            <div key={d.id} className="mt-1 text-[12px] text-ink-dim">
              <div className="flex items-center gap-3">
                <span className="min-w-0 flex-1 truncate">
                  {d.label}
                  {d.id === mineId ? " (this device)" : ""}
                  {d.person ? ` · ${d.person}` : ""} · since {ago(d.at)} ago
                </span>
                {owner && (
                  <button type="button" disabled={busy} className="min-h-[32px] cursor-pointer text-[12px] text-ink underline disabled:opacity-40" onClick={() => void onList({ action: "test-device", id: d.id })}>
                    Test
                  </button>
                )}
                {owner && (
                  <RemoveButton
                    words
                    look="min-h-[32px] text-[12px] text-ink-faint underline"
                    verb="Remove"
                    what={`${d.label} from the list`}
                    disabled={busy}
                    onRemove={() => onList({ action: "unsubscribe", id: d.id }, `${d.label} was taken off the list.`)}
                  />
                )}
              </div>
              {owner && d.unsure && !d.person && !told.includes(d.id) && (
                <div className="mb-2 mt-1 rounded-xl border border-line p-3">
                  <p className="leading-relaxed">Is this your iPad or iPhone? They say they are Macs, so Daedalus can&apos;t tell. Press Test and see what rings. Opening Daedalus on it settles it too.</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Btn small kind="primary" disabled={busy} onClick={() => void onList({ action: "device-kind", id: d.id, kind: "phone" }, "It counts as your phone now.", d.id)}>
                      Yes, my iPad or iPhone
                    </Btn>
                    <Btn small disabled={busy} onClick={() => void onList({ action: "device-kind", id: d.id, kind: "computer" }, "It stays a computer.", d.id)}>
                      No, it is a Mac
                    </Btn>
                  </div>
                </div>
              )}
            </div>
          ))}
          {listMsg && <p className="mt-2 text-[12px]" style={{ color: listMsg.bad ? ACCENTS.rose.base : ACCENTS.lime.base }}>{listMsg.text}</p>}
        </div>
      )}
      {owner && view.alerts && !viaHome && <AlertsToChoice alerts={view.alerts} reload={reload} />}
      {viaHome && view.alerts && <MinutesChoice action="alerts-wait" ask="While you are at a session, its question rings" choices={WAIT_CHOICES} now={view.alerts.wait} say={view.alerts.waitSay} reload={reload} />}
      {viaHome && view.alerts && <MinutesChoice action="alerts-drafts" ask="Updates written by themselves ring" choices={DRAFT_CHOICES} now={view.alerts.drafts} say={view.alerts.draftsSay} reload={reload} />}
      {viaHome && view.alerts && (
        <details className="mt-3 border-t border-line pt-2">
          <summary className="cursor-pointer text-[12px] font-medium text-ink">Give this network notifications of its own instead</summary>
          <p className="mt-1 text-[12px] leading-relaxed text-ink-dim">A device signed up here gets this network&apos;s alerts only, and no longer your own network&apos;s.</p>
          <div className="mt-2">
            <Btn small disabled={busy || state === "unsupported" || state === "ios-install" || state === "blocked"} onClick={() => void on()}>
              {busy ? "Switching on…" : "Sign this device up here"}
            </Btn>
          </div>
          <AddPhone />
        </details>
      )}
      {owner && !!view.alerts?.retire?.length && <RetireTelegram steps={view.alerts.retire} />}
    </FoldCard>
  );
}

/** Rule 312: the list moves up when a card is answered, and down when one arrives: for a moment it takes no tap. */
function Steady({ ids, children }: { ids: string; children: React.ReactNode }) {
  const settled = useSettled(ids);
  return <div style={{ display: "contents", pointerEvents: settled ? undefined : "none" }}>{children}</div>;
}

/** Rule 380: the two parts of a mixed list: what holds something up, and what can be read when there is time for it. */
function PartHead({ first }: { first: boolean }) {
  return (
    <h3 className={`text-[13px] font-semibold text-ink ${first ? "" : "mt-3"}`}>
      {first ? "These hold something up" : "The rest"}
      <span className="font-normal text-ink-faint">{first ? ": work stands still until you act, or their day is near" : ": nothing stands still for these"}</span>
    </h3>
  );
}

export default function InboxSection() {
  const [got, setGot] = useState<View | null>(null);
  // rule 386: a card names its Autopilot run, and the runs stand once in the answer
  const view = useMemo(() => got && { ...got, waiting: putRuns(got.waiting, got.pilots), snoozed: got.snoozed && putRuns(got.snoozed, got.pilots), failed: putRuns(got.failed, got.pilots) }, [got]);
  const look = useParts<View>("/api/inbox", "the Inbox");
  const me = useMe();
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<SnoozeMsg | null>(null);
  const [openBrief, setOpenBrief] = useState(true);
  const [only, setOnly] = useState<WaitGroup | null>(null);
  // today's written brief is long on a phone: once hidden it stays hidden on this device, the next one opens again. In one
  // column it starts as its first points when something waits, so that comes into sight (rule 260); never when the
  // brief is what was asked for (the morning message leads to #brief)
  const briefId = view?.brief.written ? String(view.brief.written.at) : null;
  const anyWaits = Boolean(view?.waiting.length);
  const read = Boolean(view);
  useEffect(() => {
    if (!read) return;
    const narrow = !window.matchMedia("(min-width: 1180px)").matches;
    let said: string | null = null;
    try {
      if (briefId) said = localStorage.getItem("mc-brief-hidden") === briefId ? "hidden" : localStorage.getItem("mc-brief-shown") === briefId ? "shown" : null;
    } catch {}
    setOpenBrief(said ? said === "shown" : !(narrow && anyWaits && window.location.hash !== "#brief"));
    // decided once for each brief: an answered card must not fold or unfold what is being read
  }, [briefId, read]); // eslint-disable-line react-hooks/exhaustive-deps
  // rule 270: its points, ticked off by the day or by a tap here; with all of today's done it is one line
  const [tapped, setTapped] = useState<{ at: number; marks: PointMarks }>({ at: 0, marks: {} });
  const [openDone, setOpenDone] = useState(false);
  useEffect(() => setOpenDone(window.location.hash === "#brief"), [briefId]);
  const written = view?.brief.written;
  const points = useMemo(() => briefParts(written?.text ?? ""), [written?.text]);
  const marks: PointMarks = { ...(written?.marks ?? {}), ...(tapped.at === written?.at ? tapped.marks : {}) };
  const today = briefState(points, marks);
  const briefOpen = today.all ? openDone : openBrief;
  const tick = async (id: string, done: boolean) => {
    if (!written) return;
    const at = written.at;
    const say = (m: PointMarks) => setTapped((t) => ({ at, marks: { ...(t.at === at ? t.marks : {}), ...m } }));
    const before = marks[id];
    setOpenDone(true); // it stays in sight after the last tick: a wrong one is tapped again
    say({ [id]: { done, by: "you", at: Date.now() } });
    try {
      const r = await fetch("/api/inbox", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "brief-point", id, at, done }) });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(j.error ?? "That didn't save. Try again.");
    } catch (e) {
      say({ [id]: before ?? { done: !done, by: "you", at: Date.now() } });
      setMsg({ text: (e as Error).message, bad: true });
    }
  };
  const toggleBrief = () => {
    if (today.all) return setOpenDone(!openDone);
    if (briefId)
      try {
        localStorage.setItem(openBrief ? "mc-brief-hidden" : "mc-brief-shown", briefId);
        localStorage.removeItem(openBrief ? "mc-brief-shown" : "mc-brief-hidden");
      } catch {}
    setOpenBrief(!openBrief);
  };
  // what an answer did is read in a moment; what went wrong stays until it is tapped or something else is answered
  useEffect(() => {
    if (!msg || msg.bad) return;
    const t = setTimeout(() => setMsg(null), 12_000);
    return () => clearTimeout(t);
  }, [msg]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** the draft an alert's tap (or a link on the Board) asked for: on top, open (rule 247) */
  const [focus, setFocus] = useState<string | null>(null);
  /** what an alert's tap opened (rule 258): on top, before the list is even read */
  const [open, setOpen] = useState<{ id: string; session?: string } | null>(null);
  /** what waits, one at a time (rule 262). Kept while the tab lives: a sign-in or an email is settled on a page of its own, and coming back goes on */
  const [round, setRoundState] = useState<Round | null>(null);
  const setRound = useCallback((r: Round | null) => {
    setRoundState(r);
    try {
      if (r) sessionStorage.setItem("mc-one", JSON.stringify(r));
      else sessionStorage.removeItem("mc-one");
    } catch {}
  }, []);
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get("draft");
    const one = askedIn(window.location.search);
    const several = roundIn(window.location.search);
    if (!ref && !one) {
      let kept: Round | null = null;
      try {
        kept = keptRound(sessionStorage.getItem("mc-one"), Date.now());
      } catch {}
      if (several) window.history.replaceState(null, "", "/inbox");
      // the morning message asks for the brief, not for the round
      if (several || (kept && window.location.hash !== "#brief")) setRound(several ? startRound(Date.now(), { first: several }) : kept);
      return;
    }
    setRound(null);
    if (ref && parseRef(ref)) setFocus(ref);
    if (one) setOpen(one);
    window.history.replaceState(null, "", "/inbox");
  }, [setRound]);

  /** settled a moment ago: gone from the page at once, until a list made after it says so itself (rule 228) */
  const [gone, setGone] = useState<string[]>([]);

  const load = useCallback(async (fresh = false) => {
    const j = await look(fresh ? "?fresh=1" : "");
    if (j.error) return setErr(j.error);
    setGot(j);
    setErr(null);
  }, [look]);
  useEffect(() => {
    let on = true;
    const tick = async () => {
      if (document.visibilityState === "visible") await load();
      if (on) timer.current = setTimeout(tick, 10_000);
    };
    void tick();
    const vis = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", vis);
    const again = () => void load(true);
    window.addEventListener(LOOK_AGAIN, again);
    return () => {
      on = false;
      if (timer.current) clearTimeout(timer.current);
      document.removeEventListener("visibilitychange", vis);
      window.removeEventListener(LOOK_AGAIN, again);
    };
  }, [load]);

  // an older list was shown first: look again as soon as the new one can be there
  useEffect(() => {
    if (!view?.checking) return;
    let on = true;
    void (async () => {
      // one after the other: on a slow line the last look may still be on its way
      while (on) {
        await new Promise((r) => setTimeout(r, 3_000));
        if (on) await load();
      }
    })();
    return () => {
      on = false;
    };
  }, [view?.checking, load]);

  // rule 259: what the notifications of this Inbox said is on the page now, so they leave this device
  const listAt = view && !view.checking ? view.at : 0;
  useEffect(() => {
    if (listAt && document.visibilityState === "visible") void takeInboxAlertsAway();
  }, [listAt]);

  /** drafts open here: they stay while they are read, though the list may move on (a newer draft takes one's place) */
  const [reading, setReading] = useState<BoardItem[]>([]);

  const done = (m: SnoozeMsg, of?: string | string[]) => {
    const ids = of === undefined ? [] : [of].flat();
    setMsg(m.text ? m : null);
    if (!m.bad && !m.stay) setReading((l) => l.filter((x) => !ids.includes(x.id)));
    if (!m.bad && !m.stay) setGone((g) => [...g, ...ids]);
    // a snooze is on the list at once: nothing has to be asked of the machines for it
    setTimeout(() => void load(!m.snoozed).then(() => (recount(), setGone((g) => g.filter((x) => !ids.includes(x))))), m.snoozed ? 0 : 700);
  };
  /** the answer just given, taken back (rule 307) */
  const undo = async (b: NonNullable<SnoozeMsg["back"]>) => {
    setMsg({ text: "Taking it back…" });
    const r = await post("/api/autopilot", { action: "back", ...b });
    done(r.error ? { text: r.error, bad: true } : { text: r.said ?? "Taken back." });
  };
  // a draft opens as a draft, whichever way it was asked for (rule 247)
  const listed = open ? (view?.waiting.find((i) => i.id === open.id) ?? view?.snoozed?.find((i) => i.id === open.id)) : undefined;
  const openDraft = listed?.draft && parseRef(listed.draft) ? listed.draft : null;
  // the list may be older than the alert: one made now decides that it no longer waits
  const [looked, setLooked] = useState(false);
  const missing = Boolean(open && !open.session && view && !listed && !looked);
  useEffect(() => {
    if (missing) void load(true).then(() => setLooked(true));
  }, [missing, load]);
  const first = open && !openDraft && (
    <AskedCard
      key={open.id}
      asked={open}
      listed={listed}
      ready={Boolean(view && looked)}
      canAct={view ? view.me.role !== "viewer" : !!me && me.role !== "viewer"}
      owner={view ? view.me.role === "owner" : me?.role === "owner"}
      onClose={() => setOpen(null)}
      onDone={(m, id) => {
        if (!m.bad) setOpen(null);
        done(m, id);
      }}
    />
  );
  if (!view)
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-3">
        {msg && <p role="status" className="text-[13px]" style={{ color: ACCENTS[msg.bad ? "rose" : "lime"].base }}>{msg.text}</p>}
        {first}
        <p className="py-10 text-center text-sm text-ink-faint">{err ?? (first ? "Reading what else waits on you…" : "Reading what waits on you…")}</p>
      </div>
    );
  const canAct = view.me.role !== "viewer";
  const b = view.brief;
  const waiting = view.waiting.filter((i) => !gone.includes(i.id));
  const shown = [...waiting, ...reading.filter((r) => !view.waiting.some((i) => i.id === r.id))].sort(byNeed);
  const snoozed = (view.snoozed ?? []).filter((i) => !gone.includes(i.id));
  const asked = view.me.role === "owner" ? (focus ?? openDraft) : null;
  const askedItem = asked ? view.waiting.find((i) => i.draft === asked) : undefined;
  const failed = view.failed.filter((i) => !gone.includes(i.id));
  // many at once: by the kind of answer they want. A kind that has been dealt with lets go of the list by itself
  const filters = waitFilters(waiting);
  // one that can't go on without the owner, or rests for days, is a card above, with the same buttons
  const piloted = (view.pilots ?? []).filter((p) => !((isBlocked(p) || isSparing(p) || isStuck(p)) && waiting.some((i) => i.pilot?.id === p.id && i.pilot.host === p.host)));
  const kind = filters.some((f) => f.id === only) ? only : null;
  const offers = (view.offers ?? []).filter((i) => !gone.includes(i.id));
  const oneAtATime = Boolean(round && canAct && !first && !asked);
  /** one at a time, each question an Autopilot run keeps is a card of its own (rule 301) */
  const singles = askByAsk(waiting, Date.now(), SOON_MS).filter((i) => !gone.includes(i.id));
  const rows = shown.filter((i) => (!kind || waitGroup(i) === kind) && (!asked || i.draft !== asked) && !(first && (i.id === open?.id || (open?.session && i.sessionKey === open.session && i.id.startsWith("needs:")))));
  // rule 380: where the part begins that nothing stands still for; said only while both parts are there
  const drawn = withGroups(rows);
  const calm = kind ? -1 : drawn.findIndex((d) => !("items" in d ? d.items.some((i) => i.holds) : d.one.holds));
  const held = holdSay(waiting.filter((i) => i.holds).length, waiting.length);
  const start = () => {
    setOpen(null);
    setFocus(null);
    setRound(startRound(Date.now(), { kind }));
  };
  return (
    <div className="flex w-full flex-col gap-3">
      {/* it stays in sight wherever the answered card was: a long draft closes and leaves you halfway down the page */}
      {msg && (
        <div className={`${oneAtATime && !msg.bad ? "" : "sticky top-[64px] z-20 shadow-sm"} mx-auto flex w-full max-w-xl items-center gap-3 rounded-xl border bg-panel px-3 text-[13px]`} style={{ borderColor: ACCENTS[msg.bad ? "rose" : "lime"].border, color: ACCENTS[msg.bad ? "rose" : "lime"].base }}>
          <button type="button" onClick={() => setMsg(null)} aria-label={`${msg.text} (tap to hide)`} className="min-w-0 flex-1 cursor-pointer break-words py-2 text-left">
            <span role="status">{msg.text}</span>
          </button>
          {msg.back && (
            <button type="button" onClick={() => void undo(msg.back!)} className="min-h-[44px] shrink-0 cursor-pointer text-ink underline">
              Take it back
            </button>
          )}
        </div>
      )}
      <div className={`inbox-cols ${oneAtATime ? "inbox-one" : ""}`}>
      <div className="inbox-main">
      <div className="inbox-part inbox-head">
      {round && oneAtATime ? (
        <OneByOne round={round} setRound={setRound} waiting={singles} offers={offers} checking={Boolean(view.checking)} canAct={canAct} owner={view.me.role === "owner"} onDone={done} onList={() => setRound(null)} />
      ) : (
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-semibold tracking-tight text-ink">{waiting.length ? `${waiting.length} waiting on you` : view.checking ? "Looking at what waits on you…" : view.elsewhere?.length ? "Nothing waits on you here" : "Nothing waits on you"}</h2>
            <p className="text-[11px] text-ink-faint">{view.checking ? `from ${ago(view.at)} ago, looking again…` : `${held ? `${held} · ` : ""}${singles.length > waiting.length ? `${singles.length} to answer in all · ` : ""}${view.running} running${piloted.length ? ` · ${piloted.length} on Autopilot` : ""}${snoozed.length ? ` · ${snoozed.length} snoozed` : ""}`}</p>
          </div>
          {canAct && !first && !asked && singles.length > 1 && (
            <button type="button" onClick={start} className="min-h-[44px] shrink-0 cursor-pointer rounded-xl border px-4 text-[14px] font-medium" style={{ borderColor: ACCENTS.violet.border, background: ACCENTS.violet.soft, color: ACCENTS.violet.base }}>
              One at a time
            </button>
          )}
        </div>
      )}
      {err && <p className="text-[12px]" style={{ color: ACCENTS.rose.base }}>{err}</p>}
      {!canAct && <p className="text-[12px] text-ink-dim">You are signed in as {view.me.name} (viewer): you can read this, and the owner or a member answers.</p>}

      {first}
      {asked && (
        <DraftCard
          key={asked}
          id={asked}
          item={askedItem}
          startOpen
          canAct={canAct}
          onClose={() => {
            setFocus(null);
            setOpen(null);
          }}
          onDone={(m) => {
            if (!m.bad) {
              setFocus(null);
              setOpen(null);
            }
            done(m, askedItem?.id);
          }}
        />
      )}

      </div>

      {!oneAtATime && <div className="inbox-part inbox-list">
      {filters.length > 0 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show only">
          <button type="button" className="wait-chip" aria-pressed={!kind} onClick={() => setOnly(null)}>
            All
          </button>
          {filters.map((f) => (
            <button key={f.id} type="button" className="wait-chip" aria-pressed={kind === f.id} onClick={() => setOnly(kind === f.id ? null : f.id)}>
              {f.label} <span className="opacity-70">{f.n}</span>
            </button>
          ))}
        </div>
      )}
      {/* above the cards, whatever waits there: under twenty of them nobody would see it (rule 382) */}
      {!kind && <OtherNetworks nets={view.elsewhere} />}
      <Steady ids={rows.map((i) => i.id).join(" ")}>
      {drawn.flatMap((d, n) => {
        // beside the card, not around it: a card that moves from one part to the other keeps what is being typed in it
        const head = calm > 0 && (n === 0 || n === calm) ? [<PartHead key={n ? "part-rest" : "part-first"} first={!n} />] : [];
        if ("items" in d) return [...head, <SignInsCard key={d.id} kind={d.kind} items={d.items} canAct={canAct} owner={view.me.role === "owner"} onDone={done} />];
        const i = d.one;
        return [...head, i.draft && parseRef(i.draft) ? <DraftCard key={i.id} id={i.draft} item={i} canAct={canAct} onOpen={(o) => setReading((l) => [...l.filter((x) => x.id !== i.id), ...(o ? [i] : [])])} onDone={(m) => done(m, i.id)} /> : <Waiting key={i.pilot && i.id.startsWith("pilot-ask:") ? `pilot-ask:${i.pilot.host}:${i.pilot.id}` : i.id} item={i} canAct={canAct} owner={view.me.role === "owner"} onDone={(m) => done(m, i.id)} />];
      })}
      {waiting.length === 0 && !view.checking && <Nothing of={{ icon: "check", hue: "violet" }} seed="clear" className="rounded-2xl border border-dashed border-line px-4 py-8 text-center text-[13px] text-ink-dim">{view.elsewhere?.length ? "You're clear in this network." : "You're clear."} Approvals, questions and permission requests from every machine show here as they come.</Nothing>}

      {!kind && view.me.role === "owner" && <PilotsOn pilots={piloted} onDone={done} />}

      {offers.length > 0 && !kind && (
        <>
          <p className="mt-2 text-[12px] font-medium text-ink-dim">Finished, with a next step to offer</p>
          {offers.map((i) => (
            <Waiting key={i.id} item={i} slim canAct={canAct} owner={view.me.role === "owner"} onDone={(m) => done(m, i.id)} />
          ))}
        </>
      )}

      {failed.length > 0 && (
        <>
          <p className="mt-2 text-[12px] font-medium text-ink-dim">Didn&apos;t finish</p>
          {failed.map((i) => (
            <Card key={i.id} tone="rose">
              <div className="flex items-center gap-2 text-[11px] text-ink-faint">
                <Glyph of={glyphOf(i)} />
                <span>{i.kindLabel}</span>
                <span className="min-w-0 flex-1 truncate">{i.machine}</span>
                {i.at ? <span>{ago(i.at)}</span> : null}
              </div>
              <p className="mt-1 break-words text-[14px] text-ink">{i.title}</p>
              {i.detail && <p className="mt-1 line-clamp-4 break-words text-[12px] text-ink-dim">{i.detail}</p>}
              {i.words && <FullWords words={i.words} small />}
              <div className="mt-2 flex flex-wrap gap-2">
                {(i.actions ?? []).map((a) => (
                  <Btn key={a.label} small kind={a.style} disabled={!canAct} onClick={() => void post(a.path, a.body, a.method).then((r) => done(r.error ? { text: `${a.label}: ${r.error}`, bad: true } : { text: a.said ?? `${a.label}: done.` }, i.id))}>
                    {a.label}
                  </Btn>
                ))}
                {i.href && (
                  <CardLink href={i.href} className="flex min-h-[36px] items-center rounded-xl border border-line px-3 text-[12px] text-ink-dim">
                    {i.hrefLabel ?? "Open"}
                  </CardLink>
                )}
                {view.me.role === "owner" && <SnoozeButton item={i} onDone={(m) => done(m, i.id)} />}
              </div>
            </Card>
          ))}
        </>
      )}
      {!kind && <SnoozedList items={snoozed} canAct={canAct} onDone={done} />}
      </Steady>
      </div>}
      </div>

      <div className="inbox-side">
      <div className="inbox-part inbox-brief">
      <div id="brief" className="scroll-mt-20">
        <Card>
          <button type="button" className="flex w-full cursor-pointer items-center gap-2 text-left" onClick={toggleBrief} aria-expanded={briefOpen}>
            <span className="text-[13px] font-medium text-ink">Brief</span>
            <span className="text-[11px] text-ink-faint">{b.written ? `written ${new Date(b.written.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}${today.done && !today.all ? ` · ${today.done} of ${today.today} done` : ""}` : `the last ${Math.max(1, Math.round((Date.now() - b.since) / 3_600_000))} hours`}</span>
            <span className="flex-1" />
            <span className="text-[11px] text-ink-faint">{briefOpen ? "hide" : "show"}</span>
          </button>
          {b.written && (
            <div className={`mt-1 text-[14px] leading-relaxed text-ink ${briefOpen ? "mb-2 border-b border-line pb-2" : ""}`}>
              {briefOpen ? (
                points.some((p) => p.kind === "point") ? <BriefPoints parts={points} marks={marks} onMark={(id, done) => void tick(id, done)} /> : <Markdown>{b.written.text}</Markdown>
              ) : today.all ? (
                <p>
                  <span style={{ color: ACCENTS.lime.base }}>✓</span> {today.today === 1 ? "The one point for today is done." : today.today === 2 ? "Both points for today are done." : `All ${today.today} points for today are done.`}
                </p>
              ) : (
                <p className="line-clamp-2">{(today.next.length ? today.next.map(plainWords) : firstPoints(b.written.text)).join(" · ")}</p>
              )}
            </div>
          )}
          {briefOpen && b.written?.looked && !today.all && (
            <p className="mb-2 text-[11px] leading-snug text-ink-faint">
              {`Daedalus ${b.written.looked.error ? "couldn't check" : "checked"} these points at ${new Date(b.written.looked.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}${b.written.looked.error ? `: ${b.written.looked.error}` : "; it ticks off what is over."}`}
            </p>
          )}
          {briefOpen && <p className="mt-1 text-[14px] leading-relaxed text-ink-dim">{b.line}</p>}
          {/* rule 350: nothing is written yet: what the agents have for today, not once more how many wait */}
          {!briefOpen && !b.written && <p className="mt-1 line-clamp-2 break-words text-[13px] leading-relaxed text-ink-dim">{b.agents?.lines.length ? b.agents.lines.join(" · ") : b.line}</p>}
          {briefOpen && b.agents && b.agents.lines.length > 0 && (
            <div className="mt-2 flex flex-col gap-1 border-t border-line pt-2 text-[13px] leading-relaxed text-ink-dim">
              <p className="text-[11px] text-ink-faint">Today from your agents</p>
              {b.agents.lines.map((l, i) => (
                <p key={i}>{l}</p>
              ))}
            </div>
          )}
          {briefOpen && (
            <div className="mt-2 flex flex-col gap-2 text-[13px]">
              {b.did && b.did.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <p className="flex items-baseline justify-between gap-3 text-[11px] text-ink-faint">
                    What your sessions got done
                    <Link href="/#done" className="shrink-0 underline">
                      All of it
                    </Link>
                  </p>
                  {b.did.map((d, i) => (
                    <p key={i} className="break-words leading-snug text-ink-dim">
                      <span style={{ color: ACCENTS.lime.base }}>✓</span>{" "}
                      {d.key ? (
                        <Link href={sessionHref(d.key)} className="font-medium text-ink hover:underline">
                          {d.title}
                        </Link>
                      ) : (
                        <span className="font-medium text-ink">{d.title}</span>
                      )}
                      {`: ${d.text}`}
                      {d.n > 1 && <span className="text-ink-faint"> {`(and ${d.n - 1} more)`}</span>}
                    </p>
                  ))}
                  {b.didMore && (
                    <Link href="/#done" className="w-fit text-ink-faint hover:underline">
                      and {b.didMore.n} more from {counted(b.didMore.sessions, "other session")}
                    </Link>
                  )}
                </div>
              )}
              {b.finished.length > 0 && (
                <div>
                  <p className="text-[11px] text-ink-faint">Finished</p>
                  {b.finished.map((f, i) => (
                    <p key={i} className="truncate text-ink-dim">
                      <span style={{ color: ACCENTS.lime.base }}>✓</span> {f.title} <span className="text-ink-faint">{f.machine ? `· ${f.machine}` : ""}</span>
                    </p>
                  ))}
                  {b.finishedCount > b.finished.length && <p className="text-[11px] text-ink-faint">and {b.finishedCount - b.finished.length} more</p>}
                </div>
              )}
              {b.failed.length > 0 && (
                <div>
                  <p className="text-[11px] text-ink-faint">Didn&apos;t finish</p>
                  {b.failed.map((f, i) => (
                    <p key={i} className="truncate text-ink-dim">
                      <span style={{ color: ACCENTS.rose.base }}>✕</span> {f.title} <span className="text-ink-faint">{f.machine ? `· ${f.machine}` : ""}</span>
                    </p>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-ink-faint">
                Machines: {b.machinesUp} of {b.machines} on{b.machinesDown.length ? ` (off: ${b.machinesDown.join(", ")})` : ""}
                {b.upkeep ? ` · ${b.upkeep} update${b.upkeep === 1 ? "" : "s"} and quick checks went through` : ""}
                {b.yours ? ` · ${b.yours} of your own to-dos in Work` : ""}
              </p>
            </div>
          )}
        </Card>
      </div>

      </div>

      <div className="inbox-part inbox-rest">
      {view.finished.length > 0 && (
        <>
          <p className="mt-2 text-[12px] font-medium text-ink-dim">Finished in the last day</p>
          <Card>
            {view.finished.map((i) => (
              <Link key={i.id} href={i.href ?? "/city"} className="flex items-center gap-2 border-b border-line py-2 text-[13px] last:border-b-0">
                <span style={{ color: ACCENTS.lime.base }}>✓</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ink-dim">{i.title}</span>
                  {(i.answer ?? i.detail) && <span className="block truncate text-[11px] text-ink-faint">{i.answer ?? i.detail}</span>}
                </span>
                <span className="shrink-0 text-[11px] text-ink-faint">{i.at ? ago(i.at) : ""}</span>
              </Link>
            ))}
          </Card>
        </>
      )}

      {view.me.role === "owner" && <SetupLeftLine />}
      <Anchor id="notifications" className="mt-2">
        <Notifications view={view} reload={() => void load()} />
      </Anchor>
      {view.me.role === "owner" && <NotifySent />}
      {view.notes.length > 0 && <p className="text-[11px] text-ink-faint">{view.notes.join(" · ")}</p>}
      <p className="pb-6 text-center text-[11px] text-ink-faint">
        Everything, in every state, is on the <Link href="/city" className="underline">Board</Link>.
      </p>
      </div>
      </div>
      </div>
    </div>
  );
}
