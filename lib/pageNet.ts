/**
 * Rule 320: a page belongs to the network it was opened for. Client-safe; scripts/test-page-net.mjs.
 *
 * On the web front the picked network is a cookie, and a cookie is every tab's: switching in one tab sent what was pressed or typed in
 * another one, still showing the first network, to the second. So a page asks once which network it was opened for and names it in
 * every request (x-mc-net). At a machine there is nothing to name.
 * The tab remembers it as well: loaded anew, by hand or after an update, it is still that network's, whatever another tab picked since,
 * and names it from its first request on. A picture or a file that the browser fetches by its address says it there (`ofNet`).
 */
export const NET_HEADER = "x-mc-net";
const TAB = "mc-net";

/** undefined: not known yet; null: a machine's own page, one network only; else the network's id */
let net: string | null | undefined;
let asking: Promise<string | null> | undefined;
/** what requests are named with */
let named: string | undefined;
/** who is signed in on the web front ("owner", or a person's id); null at a machine */
let person: string | null = null;

export const netNow = (): string | null | undefined => net;
/** Known as soon as the network is. */
export const personNow = (): string | null => person;

/** This tab goes to another network: the page it loads next belongs to that one. */
export function pickNet(id: string): void {
  try {
    sessionStorage.setItem(TAB, id);
  } catch {
    /* no storage: then the cookie says it, as for a new tab */
  }
}
/** The network this tab was on before the page was loaded; none in a new tab. A link that opens a network (/_front/env/…, a redirect) goes
 *  before it, also when it was offline.html that loaded that address again; so does an address with ?mc-net=. */
function tabNet(): string | null {
  try {
    const [nav] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    if (nav?.redirectCount) sessionStorage.removeItem(TAB);
    const said = new URLSearchParams(location.search).get(TAB);
    if (said) sessionStorage.setItem(TAB, said);
    return sessionStorage.getItem(TAB);
  } catch {
    return null;
  }
}

/** What a request of this page is sent with. Another site's address, or one that names a network already, is left as it is. `who`: whose page
 *  it is; the front takes nothing from it once somebody else has signed in at this browser. */
export function namedFor(id: string, origin: string, input: RequestInfo | URL, init?: RequestInit, who?: string | null): RequestInit | undefined {
  const own = typeof input === "object" && "headers" in input ? input : null;
  let url: URL;
  try {
    url = new URL(own ? own.url : String(input), origin);
  } catch {
    return init;
  }
  if (url.origin !== origin || !(url.pathname.startsWith("/api/") || url.pathname === "/_front/api/status")) return init;
  const headers = new Headers(init?.headers ?? own?.headers);
  if (headers.has(NET_HEADER)) return init;
  headers.set(NET_HEADER, id);
  if (who) headers.set("x-mc-who", who);
  return { ...init, headers };
}

function nameAll(id: string): void {
  const first = !named;
  named = id;
  if (!first) return;
  const plain = window.fetch.bind(window);
  window.fetch = (input, init) => plain(input, namedFor(named as string, location.origin, input, init, person));
}
// before anything on the page asks: an answer for the network another tab picked would be shown here, and saved here
const tab = typeof window === "undefined" ? null : tabNet();
if (tab) nameAll(tab);
if (typeof window !== "undefined")
  // the way back to a page the browser had kept as it was: the tab is on that one's network again
  window.addEventListener("pageshow", (e) => {
    if (e.persisted && named) pickNet(named);
  });

/** The address of something the browser fetches by itself (a picture, a file to save): it can't name the network another way. */
export const ofNet = (href: string): string => (named ? `${href}${href.includes("?") ? "&" : "?"}mc-net=${encodeURIComponent(named)}` : href);

async function look(): Promise<string | null | undefined> {
  const root = document.documentElement;
  const r = await fetch("/_front/api/state", { cache: "no-store", ...(tab ? { headers: { [NET_HEADER]: tab } } : {}) }).catch(() => null);
  // only a machine has no such page; any other failure (the front having a bad moment) proves nothing
  if (r?.status === 404) {
    root.dataset.where = "machine";
    return null;
  }
  const j = r?.ok ? ((await r.json().catch(() => null)) as { machines?: unknown; env?: unknown; person?: unknown; away?: unknown } | null) : null;
  if (!j || typeof j.machines !== "number") return undefined;
  root.dataset.front = "1";
  root.dataset.where = "front";
  if (typeof j.env !== "string") return undefined; // signed out: whose page it is comes with the sign-in
  person = typeof j.person === "string" ? j.person : null;
  const there = new URL(location.href);
  if (there.searchParams.has(TAB)) {
    // it has served its turn
    there.searchParams.delete(TAB);
    history.replaceState(history.state, "", there);
  } else if (j.away) {
    // none of this network's machines is connected, and the front took the picked one for this page: it has a page of its own for that. Named in
    // the address, and not picked: the picked one is every tab's
    there.searchParams.set(TAB, j.env);
    location.replace(there);
  }
  return j.env;
}

/** The network this page was opened for, as soon as it is known; null at a machine. */
export function pageNet(): Promise<string | null> {
  return (asking ??= (async () => {
    for (let wait = 1_000; ; wait = Math.min(wait * 2, 15_000)) {
      const id = await look();
      if (id !== undefined) {
        if (id !== null) {
          pickNet(id);
          // the tab's network isn't one of theirs any more: what was asked in its name got no answer
          if (tab && tab !== id && tabNet() === id) location.reload();
          nameAll(id);
        }
        net = id;
        return id;
      }
      await new Promise((r) => setTimeout(r, wait));
    }
  })());
}
