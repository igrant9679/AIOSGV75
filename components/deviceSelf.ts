"use client";

import { deviceName } from "@/lib/alertRouteRules";

/**
 * What the device a page is open on says about itself (rules 219, 223): its name for the list of devices that get
 * notifications, and whether it has a touch screen, which is all that tells an iPad from a Mac.
 */
export const deviceLabel = () => deviceName(navigator.userAgent, navigator.maxTouchPoints ?? 0, Math.min(window.screen?.width ?? 0, window.screen?.height ?? 0));
export const deviceTouch = () => (navigator.maxTouchPoints ?? 0) > 1;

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
