/**
 * Rule 257: a link that opens one page of one network on the web front. Pure, no imports.
 *
 * The web front remembers which network the browser looks at (30 days), so an alert's bare "/inbox" opens the Inbox of
 * whichever network was looked at last. `/_front/env/<network>?to=<page>` switches first and then opens the page; the
 * front itself decides which pages it takes (`toPage` in front/server.mjs, the same rule as PAGE_RE here).
 */
export const HOME_NETWORK = "home";
/** a page of this app: a path, and what may follow it; never another site */
export const PAGE_RE = /^\/[a-z0-9][a-z0-9/-]{0,60}(?:\?[\w%=&:.,~!*'()+-]{1,400})?(?:#[\w%=&:.,~-]{1,120})?$/;
const LONGEST = 700;

export function frontLink(network: string, page: string): string {
  const id = /^[a-z0-9][a-z0-9-]{1,29}$/.test(network) ? network : HOME_NETWORK;
  const link = (p: string) => `/_front/env/${id}?to=${encodeURIComponent(p)}`;
  const good = PAGE_RE.test(page) && !page.includes("//");
  // a link no notification can carry: the Inbox, where the card is anyway
  return good && link(page).length <= LONGEST ? link(page) : link("/inbox");
}
/** a link this file makes, as it comes back from a notification */
export const ON_FRONT_RE = /^\/_front\/env\/[a-z0-9][a-z0-9-]{1,29}\?to=%2F[\w.~!*'()%-]{0,650}$/;
