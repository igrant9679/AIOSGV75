"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { pageShown } from "@/lib/peopleRules";
import { sayWhichDevice } from "./deviceSelf";
import { useMe } from "./hub/PeoplePanel";
import { useWaiting } from "./useWaiting";
import { countSay, menuCount } from "@/lib/menuGroups";

/**
 * The home-screen app's own parts (rule 137): the service worker on every page (notifications, and an offline page
 * instead of the browser's error) and a tab bar along the bottom on a phone. "Install app" is at the foot of the menu
 * (useInstall.ts), where the browser offers it: Chrome, Edge, Android. An iPhone's Safari has no such prompt, so the
 * Inbox explains Share → Add to Home Screen.
 */
const TABS: { href: string; label: string; icon: string }[] = [
  { href: "/", label: "Hub", icon: "M12 3l1.8 5.6H19l-4.6 3.4 1.8 5.6L12 14.2 7.8 17.6l1.8-5.6L5 8.6h5.2z" },
  { href: "/inbox", label: "Inbox", icon: "M3 13l3-8.2A1.2 1.2 0 0 1 7.1 4h9.8a1.2 1.2 0 0 1 1.1.8L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 13h5l1.6 2.6h4.8L16 13h5" },
  { href: "/workbench", label: "Workbench", icon: "M4 17l6-5-6-5M12 19h8" },
  { href: "/sessions", label: "Sessions", icon: "M20 4H4a1.5 1.5 0 0 0-1.5 1.5v10A1.5 1.5 0 0 0 4 17h3.5v4l5-4H20a1.5 1.5 0 0 0 1.5-1.5v-10A1.5 1.5 0 0 0 20 4zM7.5 9h9M7.5 12.5h5.5" },
];

export default function AppChrome() {
  const pathname = usePathname() ?? "/";
  const me = useMe();
  const counts = useWaiting();

  useEffect(() => {
    // the same worker the Inbox's notifications use, so a phone that switched them on keeps its subscription
    if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("/inbox-sw.js").catch(() => {});
    // rule 223: a phone or iPad on the list of devices puts its own name right, whatever page it opens
    const t = setTimeout(() => void sayWhichDevice(), 4000);
    // rule 258: an alert was tapped and the worker couldn't move this window itself. A page of this site only.
    const go = (e: MessageEvent) => {
      const m = e.data as { type?: unknown; url?: unknown } | null;
      if (m?.type === "mc-open" && typeof m.url === "string" && /^\/(?![/\\])/.test(m.url)) window.location.assign(m.url);
    };
    navigator.serviceWorker?.addEventListener("message", go);
    return () => {
      clearTimeout(t);
      navigator.serviceWorker?.removeEventListener("message", go);
    };
  }, []);

  const tabs = TABS.filter((t) => pageShown(me?.role, t.href === "/" ? "/hub" : t.href) || (t.href === "/" && (!me || me.role === "owner")));
  const active = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`) || (href === "/sessions" && pathname === "/session"));
  return (
    <>
      <nav className="phone-tabs md:hidden" aria-label="Main">
        {tabs.map((t) => (
          <Link key={t.href} href={t.href} aria-current={active(t.href) ? "page" : undefined} className="phone-tab">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d={t.icon} />
            </svg>
            <span>{t.label}</span>
            {menuCount(t.href, counts?.waiting) > 0 && <span className="phone-tab-count" aria-label={`${counts!.waiting} waiting on you`}>{countSay(counts!.waiting)}</span>}
          </Link>
        ))}
        <button type="button" className="phone-tab" onClick={() => window.dispatchEvent(new Event("mc-open-menu"))}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
          <span>Menu</span>
        </button>
      </nav>
    </>
  );
}
