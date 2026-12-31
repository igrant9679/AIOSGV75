/**
 * Rule 320: a page belongs to the network it was opened for. Client-safe; scripts/test-page-net.mjs.
 *
 * On the web front the picked network is a cookie, and a cookie is every tab's: switching in one tab sent what was pressed or typed in
 * another one, still showing the first network, to the second. So a page asks once which network it was opened for and names it in
 * every request (x-mc-net). At a machine there is nothing to name.
 */
export const NET_HEADER = "x-mc-net";

/** undefined: not known yet; null: a machine's own page, one network only; else the network's id */
let net: string | null | undefined;
let asking: Promise<string | null> | undefined;

export const netNow = (): string | null | undefined => net;

/** What a request of this page is sent with. Another site's address, or one that names a network already, is left as it is. */
export function namedFor(id: string, origin: string, input: RequestInfo | URL, init?: RequestInit): RequestInit | undefined {
  const own = typeof input === "object" && "headers" in input ? input : null;
  let url: URL;
  try {
    url = new URL(own ? own.url : String(input), origin);
  } catch {
    return init;
  }
  if (url.origin !== origin || !url.pathname.startsWith("/api/")) return init;
  const headers = new Headers(init?.headers ?? own?.headers);
  if (headers.has(NET_HEADER)) return init;
  headers.set(NET_HEADER, id);
  return { ...init, headers };
}

async function look(): Promise<string | null | undefined> {
  const root = document.documentElement;
  const r = await fetch("/_front/api/state", { cache: "no-store" }).catch(() => null);
  // only a machine has no such page; any other failure (the front having a bad moment) proves nothing
  if (r?.status === 404) {
    root.dataset.where = "machine";
    return null;
  }
  const j = r?.ok ? ((await r.json().catch(() => null)) as { machines?: unknown; env?: unknown } | null) : null;
  if (!j || typeof j.machines !== "number") return undefined;
  root.dataset.front = "1";
  root.dataset.where = "front";
  return typeof j.env === "string" ? j.env : undefined; // signed out: whose page it is comes with the sign-in
}

/** The network this page was opened for, as soon as it is known; null at a machine. */
export function pageNet(): Promise<string | null> {
  return (asking ??= (async () => {
    for (let wait = 1_000; ; wait = Math.min(wait * 2, 15_000)) {
      const id = await look();
      if (id !== undefined) {
        if (id !== null) {
          const plain = window.fetch.bind(window);
          window.fetch = (input, init) => plain(input, namedFor(id, location.origin, input, init));
        }
        net = id;
        return id;
      }
      await new Promise((r) => setTimeout(r, wait));
    }
  })());
}
