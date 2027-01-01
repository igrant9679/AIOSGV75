"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconSun, IconMoon, IconHelp, IconSearch } from "./icons";
import { openHelp } from "./HelpDrawer";
import { useMission } from "./store";
import { APPEARANCE_EVENT } from "@/lib/appearance";
import { metaForPath } from "@/lib/accents";
import { MeBadge } from "./hub/PeoplePanel";
import { usePastHeader } from "./usePastHeader";
import { usePageName } from "./usePageName";

/**
 * The Studio frame's top bar (Appearance → Frame → Studio): the page's title, one search box that opens the
 * quick search (Ctrl/⌘ K, rule 296), an engine that isn't ready, light / dark, Help. The title stands here and nowhere else, so
 * it is still there once the page has scrolled; how many things wait on you stands beside the Inbox, in the menu or on
 * the phone's tab bar, and nowhere else (rule 260). On a phone this is the only bar at the top.
 * Shown by CSS (.studio-only) so there is no flash; the Deck frame keeps Header.tsx.
 */
export default function TopBar() {
  const pathname = usePathname();
  const meta = metaForPath(pathname);
  // a page about one thing bears that thing's name (rule 343)
  const name = usePageName();
  const { system, agents } = useMission();
  const [theme, setTheme] = useState("light");

  useEffect(() => {
    const sync = () => setTheme(document.documentElement.dataset.theme ?? "light");
    sync();
    window.addEventListener(APPEARANCE_EVENT, sync);
    return () => window.removeEventListener(APPEARANCE_EVENT, sync);
  }, []);
  const pick = (next: "light" | "dark") => {
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("mc-theme", next);
    } catch {
      /* private mode */
    }
    window.dispatchEvent(new Event(APPEARANCE_EVENT));
  };
  const past = usePastHeader(pathname);
  const engines: { name: string; ok: boolean; why?: string }[] = [
    { name: "Claude", ok: Boolean(system?.claudeVersion) && !system?.claudeSignedOut, ...(system?.claudeSignedOut ? { why: "signed out here" } : {}) },
    ...agents.filter((a) => ["codex", "hermes", "openclaw"].includes(a.id)).map((a) => ({ name: a.name, ok: a.available })),
  ];
  // "3 of 3 ready" is what everyone expects: said only when it isn't so, by name
  const missing = system ? engines.filter((e) => !e.ok) : [];
  return (
    <div className="studio-only studio-bar" data-past={past ? "" : undefined}>
      <h1 className="studio-bar-title" title={name ?? undefined}>{name ?? meta.title}</h1>
      <MeBadge />
      <span className="flex-1" />
      <button type="button" className="studio-search" onClick={() => window.dispatchEvent(new Event("mc-open-palette"))} aria-label="Find anything, or ask how">
        <IconSearch width={14} height={14} />
        <span className="studio-search-text">Find anything, or ask how</span>
        <span className="studio-kbd">Ctrl K</span>
      </button>
      {missing.length > 0 && (
        <Link href="/connections" className="studio-chip studio-engines" title={engines.map((e) => `${e.name}: ${e.ok ? "ready" : (e.why ?? "not available here")}`).join(" · ")}>
          <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: "var(--ac-rose)" }} />
          {missing.length === 1 ? `${missing[0].name}: ${missing[0].why ?? "not on this machine"}` : `${missing.length} engines not ready here`}
        </Link>
      )}
      <span className="studio-seg" role="group" aria-label="Theme">
        <button type="button" aria-pressed={theme !== "dark"} aria-label="Light" title="Light" onClick={() => pick("light")}>
          <IconSun width={14} height={14} />
        </button>
        <button type="button" aria-pressed={theme === "dark"} aria-label="Dark" title="Dark" onClick={() => pick("dark")}>
          <IconMoon width={14} height={14} />
        </button>
      </span>
      <button type="button" onClick={() => openHelp()} className="studio-chip cursor-pointer" aria-label="Help" title="Help (F1)">
        <IconHelp width={14} height={14} /> <span className="studio-seg-text">Help</span>
      </button>
    </div>
  );
}
