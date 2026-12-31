/**
 * Rule 322: what the open page asked for and never got. A page that couldn't read its list draws an empty one, and "Nothing is blocked on
 * you" or "Nothing scheduled" is then not true: nobody looked. Client-safe, no imports; scripts/test-read-watch.mjs.
 *
 * Only a read that has had NO answer since the page was opened counts. A later look that fails leaves on the page what was there.
 */
export interface Missed {
  /** the server's own words, where it gave any */
  why: string[];
  /** the machine that answers doesn't know any of these addresses: it runs an older version than this page */
  old: boolean;
}
interface Miss {
  why?: string;
  old: boolean;
}
/** the frame around every page asks these once, for whichever page is open: a miss stands until it is answered */
const FRAME = new Set(["/api/registry", "/api/agents", "/api/system", "/api/vault/status"]);
/** …and these: no page shows an empty list because of them, or it says so itself (Shared Memory) */
const ASIDE = new Set(["/api/build", "/api/look", "/api/people", "/api/modules", "/api/network-settings", "/api/hub/pause", "/api/hub/permissions", "/api/approvals", "/api/memory"]);

/** The address a request reads from, when it is a read of Daedalus that a page could show. */
export function readPath(origin: string, input: RequestInfo | URL, init?: RequestInit): string | null {
  const own = typeof input === "object" && "method" in input ? input : null;
  if ((init?.method ?? own?.method ?? "GET").toUpperCase() !== "GET") return null;
  let url: URL;
  try {
    url = new URL(own ? own.url : String(input), origin);
  } catch {
    return null;
  }
  if (url.origin !== origin || !url.pathname.startsWith("/api/") || ASIDE.has(url.pathname)) return null;
  // the number beside the Inbox in the menu
  return url.pathname === "/api/board" && url.searchParams.has("count") ? null : url.pathname;
}
/** What an answer says about the read: null is an answer, also "no" and "there is none". */
async function missIn(res: Response): Promise<Miss | null> {
  if (res.status === 404 && !/json/.test(res.headers.get("content-type") ?? "")) return { old: true };
  if (res.status < 500 && res.status !== 408 && res.status !== 429) return null;
  const said = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return { old: false, why: typeof said?.error === "string" ? said.error : undefined };
}

export function readWatch() {
  let page = "";
  let missed: Missed | null = null;
  const misses = new Map<string, Miss>();
  const had = new Set<string>();
  const views = new Set<() => void>();
  const look = (): void => {
    const all = [...misses.values()];
    const now = all.length ? { why: [...new Set(all.flatMap((m) => m.why ?? []))], old: all.every((m) => m.old) } : null;
    if (JSON.stringify(now) === JSON.stringify(missed)) return;
    missed = now;
    for (const v of [...views]) v();
  };
  const opened = (here: string): void => {
    if (here === page) return;
    page = here;
    for (const p of [...misses.keys()]) if (!FRAME.has(p)) misses.delete(p);
    for (const p of [...had]) if (!FRAME.has(p)) had.delete(p);
    look();
  };
  return {
    /** A page is open at `here` and asks for `path`; `answer` as the browser gives it. */
    async asked(path: string, here: string, answer: Promise<Response>): Promise<void> {
      opened(here);
      let miss: Miss | null;
      try {
        // a copy, before whoever asked has taken the answer
        miss = await missIn((await answer).clone());
      } catch (e) {
        if ((e as Error)?.name === "AbortError") return; // taken back by the page
        miss = { old: false };
      }
      if (here !== page && !FRAME.has(path)) return;
      if (!miss) {
        had.add(path);
        misses.delete(path);
      } else if (!had.has(path)) misses.set(path, miss);
      look();
    },
    opened,
    missed: (): Missed | null => missed,
    watch: (view: () => void): (() => void) => {
      views.add(view);
      return () => void views.delete(view);
    },
  };
}

const SAYS = /isn.t answering|didn.t answer|took too long to answer|failed to fetch|can.t be (?:read|shown)|couldn.t (?:load|read|be read)/i;
/** Does the page say it by itself already? Then once is enough. ("couldn't be reached" is about another machine.) */
export const pageSays = (text: string, why: string[]): boolean => SAYS.test(text) || why.some((w) => text.includes(w));

export const reads = readWatch();
if (typeof window !== "undefined") {
  const plain = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const answer = plain(input, init);
    const path = readPath(location.origin, input, init);
    if (path) void reads.asked(path, location.pathname, answer);
    return answer;
  };
}
