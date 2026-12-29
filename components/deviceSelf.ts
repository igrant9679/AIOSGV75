"use client";

import { deviceName } from "@/lib/alertRouteRules";
import { leadsToInbox } from "@/lib/inboxRules";

/**
 * What the device a page is open on says about itself (rules 219, 223): its name for the list of devices that get
 * notifications, and whether it has a touch screen, which is all that tells an iPad from a Mac.
 */
export const deviceLabel = () => deviceName(navigator.userAgent, navigator.maxTouchPoints ?? 0, Math.min(window.screen?.width ?? 0, window.screen?.height ?? 0));
export const deviceTouch = () => (navigator.maxTouchPoints ?? 0) > 1;

/**
 * Rule 259: the Inbox is on screen, so this device's notifications that lead to it have done their work: what they said
 * stands on the page. Another network's stay until its own Inbox is opened. A browser that can't list them keeps them.
 */
export async function takeInboxAlertsAway(): Promise<void> {
  try {
    if (!("serviceWorker" in navigator) || !("Notification" in window) || Notification.permission !== "granted") return;
    const reg = await navigator.serviceWorker.getRegistration("/inbox-sw.js");
    const shown = (await reg?.getNotifications?.()) ?? [];
    if (!shown.length) return;
    // which network these pages show: only the web front answers this
    const st = await fetch("/_front/api/status", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const network = typeof st?.env === "string" && st.env ? st.env : "home";
    for (const n of shown) if (leadsToInbox((n.data as { url?: unknown } | null)?.url, network)) n.close();
  } catch {
    /* they stay, as they did before */
  }
}

const SAID = "mc-device-said";
/**
 * On any page, once a day: a device that already gets notifications tells Daedalus its name. The Inbox was the only
 * page that did, so an iPad filed as a Mac stayed one until somebody opened the Inbox on it. Signs nobody up.
 */
export async function sayWhichDevice(): Promise<void> {
  try {
    if (!("serviceWorker" in navigator) || !("Notification" in window) || Notification.permission !== "granted") return;
    const mark = `${deviceLabel()}|${new Date().toDateString()}`;
    if (window.localStorage.getItem(SAID) === mark) return;
    const reg = await navigator.serviceWorker.getRegistration("/inbox-sw.js");
    const sub = await reg?.pushManager?.getSubscription();
    if (!sub) return;
    const r = await fetch("/api/inbox", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "known", endpoint: sub.endpoint, label: deviceLabel(), touch: deviceTouch() }) });
    if (r.ok) window.localStorage.setItem(SAID, mark);
  } catch {
    /* no storage, no worker, no connection: asked again on the next page */
  }
}
