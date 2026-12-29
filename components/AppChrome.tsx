"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { pageShown } from "@/lib/peopleRules";
import { sayWhichDevice } from "./deviceSelf";
import { useMe } from "./hub/PeoplePanel";

/**
 * The home-screen app's own parts (rule 137): the service worker on every page (notifications, and an offline page
 * instead of the browser's error), a tab bar along the bottom on a phone, and "Install app" where the browser offers
 * it (Chrome, Edge, Android; an iPhone's Safari has no such prompt, so the Inbox explains Share → Add to Home Screen).
 */
const TABS: { href: string; label: string; icon: string }[] = [
  { href: "/", label: "Hub", icon: "M12 3l1.8 5.6H19l-4.6 3.4 1.8 5.6L12 14.2 7.8 17.6l1.8-5.6L5 8.6h5.2z" },
  { href: "/inbox", label: "Inbox", icon: "M3 11l18-8-8 18-2-8z" },
  { href: "/workbench", label: "Workbench", icon: "M4 6h16M4 12h10M4 18h7M17 15l3 3-3 3" },
  { href: "/sessions", label: "Sessions", icon: "M3 12h4l2-6 4 12 2-6h6" },
];

interface InstallEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}

export function useInstallPrompt() {
  const [ev, setEv] = useState<InstallEvent | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      e.preventDefault();
      setEv(e as InstallEvent);
    };
    const done = () => setEv(null);
    window.addEventListener("beforeinstallprompt", on);
    window.addEventListener("appinstalled", done);
    return () => {
      window.removeEventListener("beforeinstallprompt", on);
      window.removeEventListener("appinstalled", done);
    };
  }, []);
  return ev
    ? async () => {
        await ev.prompt();
        await ev.userChoice.catch(() => null);
        setEv(null);
      }
    : null;
}

export default function AppChrome() {
  const pathname = usePathname() ?? "/";
  const me = useMe();
  const install = useInstallPrompt();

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
  const active = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));
  return (
    <>
      <nav className="phone-tabs md:hidden" aria-label="Main">
        {tabs.map((t) => (
          <Link key={t.href} href={t.href} aria-current={active(t.href) ? "page" : undefined} className="phone-tab">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d={t.icon} />
            </svg>
            <span>{t.label}</span>
          </Link>
        ))}
        <button type="button" className="phone-tab" onClick={() => window.dispatchEvent(new Event("mc-open-menu"))}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
          <span>Menu</span>
        </button>
      </nav>
      {install && (
        <button type="button" className="app-install" onClick={() => void install()} title="Add Daedalus to this device as an app of its own: its own window and icon, and notifications">
          Install app
        </button>
      )}
    </>
  );
}
