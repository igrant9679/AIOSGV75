/**
 * The short menu (rule 165, re-architecture stage 3). Daedalus is the fleet layer under Hermes, so the menu
 * shows the fleet layer and nothing else until the owner presses "Show everything". Hidden means left out of
 * the menu only: every page still opens by its address, from the command palette (Ctrl+K) and from links on
 * other pages, and every background duty runs exactly as before. Nothing is deleted and nothing is gated.
 * Pure and client-safe, tested by scripts/test-core-menu.mjs.
 */

/** The pages the short menu keeps, in no particular order (the menu keeps its own order). */
export const CORE_PAGES: string[] = [
  "/", // the Hub: one box, answered by Hermes
  "/city", // Board: everything running or waiting, agents' items included
  "/inbox", // what waits on the owner, made for a phone
  "/sessions", // sessions across machines
  "/flow", // every request: where it is, which machine, the result
  "/projects", // session notes by project (shared memory)
  "/work", // Work
  "/agents", // the standing agents, as cards
  "/mail", // the email agent's page: back in the menu at the owner's word (2026-12-19)
  "/feedback", // Community: the MeYouSocial queue, forums and the AI team account (2026-12-19)
  "/incidents", // rule 191: an app's failures followed from the alert to the fix and the note (2026-12-20)
  "/fleet", // machines, health, versions and updates
  "/environments", // Networks: the other fleets managed from here
  "/reports", // reports
  "/connections",
  "/settings",
  "/appearance",
  "/guide",
];

const CORE = new Set(CORE_PAGES);

/** The browser's own choice, kept in localStorage under this key ("1" = show everything). */
export const MENU_ALL_KEY = "mc-menu-all";
/** Fired on window when the choice changes, so both frames' menus follow at once. */
export const MENU_ALL_EVENT = "mc-menu-all";

export function inShortMenu(href: string): boolean {
  return CORE.has(href);
}

/**
 * Whether the menu lists a page. `current` is the page that is open: it is always listed, so the menu never
 * leaves the owner on a page it doesn't show.
 */
export function menuLists(href: string, showAll: boolean, current?: string | null): boolean {
  return showAll || CORE.has(href) || (Boolean(current) && href === current);
}

/** How many of these pages the short menu leaves out: the number the switch names. */
export function leftOut(hrefs: string[], current?: string | null): number {
  return hrefs.filter((h) => !menuLists(h, false, current)).length;
}

/** "1" / "true" → true; anything else (unset, unreadable) → the short menu. */
export function readMenuAll(raw: string | null | undefined): boolean {
  return raw === "1" || raw === "true";
}
